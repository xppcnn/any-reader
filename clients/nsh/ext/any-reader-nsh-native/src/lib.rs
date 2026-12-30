//! Native Rust module for the Any Reader NSH client (`any-reader-nsh-native`).
//!
//! Exposes five modules to TSX:
//! - `DeviceInfo`: target OS, default device token name, and OS cache directory.
//! - `TextEncoding`: GB18030/GBK/UTF-16/UTF-8 automatic text decoding via `encoding_rs`.
//! - `PdfEngine`: pure-native PDF rendering, bookmarks, full-text search, JPEG page
//!   snapshots for AI Vision, and Approach-A coordinate text selection via `pdfium-render`.
//! - `OfflineStore`: SQLite (`rusqlite`) + disk cache for offline documents and pending progress.
//! - `KeychainStore`: OS Keychain secret storage on macOS with graceful fallback elsewhere.

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use image::ImageFormat;
use nsh_core::prelude::*;
use pdfium_render::prelude::*;
use rusqlite::{Connection, params};
use serde::Serialize;

/// Exports native modules to TSX (`import { ... } from "any-reader-nsh-native"`).
#[native_module("any-reader-nsh-native")]
fn native(registry: &mut Registry) {
    registry
        .module::<DeviceInfo>()
        .module::<TextEncoding>()
        .module::<PdfEngine>()
        .module::<OfflineStore>()
        .module::<KeychainStore>();
}

fn unix_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn stable_hex_hash(input: &str) -> String {
    let mut h1: u32 = 0x811c_9dc5;
    let mut h2: u32 = 0x0100_0193;
    for b in input.as_bytes() {
        h1 = (h1 ^ (*b as u32)).wrapping_mul(0x0100_0193);
        h2 = (h2 ^ (*b as u32)).wrapping_mul(0x85eb_ca6b);
    }
    format!("{h1:08x}{h2:08x}")
}

// ── DeviceInfo ─────────────────────────────────────────────────────────────

/// Device metadata exposed to the NSH client for default token labels and cache paths.
#[module]
pub struct DeviceInfo;

#[module]
impl DeviceInfo {
    /// Returns the compile-time target OS identifier (e.g. `"macos"`, `"ios"`, `"android"`).
    pub fn platform() -> String {
        std::env::consts::OS.to_owned()
    }

    /// Returns a human-readable default device name for Bearer device tokens.
    pub fn default_name() -> String {
        let label = match std::env::consts::OS {
            "macos" => "macOS",
            "ios" => "iOS",
            "android" => "Android",
            "windows" => "Windows",
            "linux" => "Linux",
            other => other,
        };
        format!("Any Reader ({label})")
    }

    /// Returns an OS-appropriate writable cache directory for offline docs and rendered PDF pages.
    pub fn cache_dir() -> String {
        if let Ok(explicit) = std::env::var("ANY_READER_CACHE_DIR") {
            if !explicit.trim().is_empty() {
                let _ = std::fs::create_dir_all(&explicit);
                return explicit;
            }
        }
        if cfg!(target_os = "android") {
            let mut candidates: Vec<PathBuf> = Vec::new();
            if let Ok(tmp) = std::env::var("TMPDIR") {
                if !tmp.trim().is_empty() {
                    candidates.push(PathBuf::from(tmp).join("any-reader-nsh-cache"));
                }
            }
            if let Ok(home) = std::env::var("HOME") {
                if !home.trim().is_empty() {
                    candidates.push(PathBuf::from(home).join("cache/any-reader-nsh"));
                }
            }
            candidates.push(PathBuf::from("/data/user/0/com.anyreader.nsh/cache/any-reader-nsh"));
            candidates.push(PathBuf::from("/data/data/com.anyreader.nsh/cache/any-reader-nsh"));
            for dir in candidates {
                if std::fs::create_dir_all(&dir).is_ok() {
                    return dir.to_string_lossy().into_owned();
                }
            }
        }
        let base = if cfg!(target_os = "macos") {
            std::env::var("HOME")
                .map(|h| PathBuf::from(h).join("Library/Caches/com.anyreader.nsh"))
                .unwrap_or_else(|_| std::env::temp_dir().join("any-reader-nsh-cache"))
        } else {
            std::env::temp_dir().join("any-reader-nsh-cache")
        };
        let _ = std::fs::create_dir_all(&base);
        base.to_string_lossy().into_owned()
    }
}

// ── TextEncoding ───────────────────────────────────────────────────────────

/// Native text decoding supporting UTF-16 BOM, UTF-8, and GB18030/GBK via `encoding_rs`.
#[module]
pub struct TextEncoding;

#[module]
impl TextEncoding {
    /// Decodes base64-encoded raw file bytes into a UTF-8 string with automatic GB18030/GBK fallback.
    pub fn decode_base64(base64_bytes: String) -> String {
        let Ok(bytes) = BASE64.decode(base64_bytes.as_bytes()) else {
            return String::new();
        };
        decode_auto_bytes(&bytes)
    }
}

fn decode_auto_bytes(bytes: &[u8]) -> String {
    if bytes.len() >= 2 {
        if bytes[0] == 0xff && bytes[1] == 0xfe {
            let (cow, _) = encoding_rs::UTF_16LE.decode_without_bom_handling(&bytes[2..]);
            return cow.into_owned();
        }
        if bytes[0] == 0xfe && bytes[1] == 0xff {
            let (cow, _) = encoding_rs::UTF_16BE.decode_without_bom_handling(&bytes[2..]);
            return cow.into_owned();
        }
    }

    let utf8_slice = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        &bytes[3..]
    } else {
        bytes
    };
    if let Ok(valid) = std::str::from_utf8(utf8_slice) {
        return valid.to_owned();
    }

    let (cow, _, had_errors) = encoding_rs::GB18030.decode(bytes);
    if !had_errors {
        return cow.into_owned();
    }

    String::from_utf8_lossy(utf8_slice).into_owned()
}

// ── PdfEngine ──────────────────────────────────────────────────────────────

fn resolve_pdfium_library_dir() -> Option<PathBuf> {
    if let Ok(env_path) = std::env::var("PDFIUM_LIB_PATH") {
        let p = PathBuf::from(env_path);
        if p.is_file() {
            return p.parent().map(|dir| dir.to_path_buf());
        }
        if p.is_dir() {
            return Some(p);
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("vendor/pdfium"));
        candidates.push(cwd.join("clients/nsh/vendor/pdfium"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.to_path_buf());
            candidates.push(dir.join("vendor/pdfium"));
            candidates.push(dir.join("../Resources"));
        }
    }

    for dir in candidates {
        let lib_file = Pdfium::pdfium_platform_library_name_at_path(&dir);
        if Path::new(&lib_file).exists() {
            return Some(dir);
        }
    }
    None
}

fn bind_pdfium_auto() -> Result<Pdfium, String> {
    if let Some(dir) = resolve_pdfium_library_dir() {
        let bindings = Pdfium::bind_to_library(Pdfium::pdfium_platform_library_name_at_path(&dir))
            .map_err(|e| format!("PDFium 动态库加载失败（{}）: {e}", dir.display()))?;
        return Ok(Pdfium::new(bindings));
    }
    let bindings = Pdfium::bind_to_system_library()
        .map_err(|e| format!("未找到 libpdfium 动态库（可设置 PDFIUM_LIB_PATH）: {e}"))?;
    Ok(Pdfium::new(bindings))
}

#[derive(Serialize)]
struct PdfPageSize {
    width_pt: f32,
    height_pt: f32,
}

#[derive(Serialize)]
struct PdfBookmarkItem {
    title: String,
    page: u32,
}

#[derive(Serialize)]
struct PdfInspectResponse {
    ok: bool,
    error: Option<String>,
    page_count: usize,
    page_sizes: Vec<PdfPageSize>,
    bookmarks: Vec<PdfBookmarkItem>,
}

#[derive(Serialize)]
struct PdfRenderResponse {
    ok: bool,
    error: Option<String>,
    width: u32,
    height: u32,
    file_url: String,
    render_ms: u128,
}

#[derive(Serialize)]
struct PdfJpegResponse {
    ok: bool,
    error: Option<String>,
    data_url: String,
    width: u32,
    height: u32,
}

#[derive(Serialize)]
struct PdfNormRect {
    left: f32,
    top: f32,
    width: f32,
    height: f32,
}

#[derive(Serialize)]
struct PdfSearchHit {
    page: u32,
    left: f32,
    top: f32,
    width: f32,
    height: f32,
    snippet: String,
}

#[derive(Serialize)]
struct PdfSearchResponse {
    ok: bool,
    error: Option<String>,
    hits: Vec<PdfSearchHit>,
}

#[derive(Serialize)]
struct PdfSelectResponse {
    ok: bool,
    error: Option<String>,
    text: String,
    full_page_text: String,
    start_offset: usize,
    end_offset: usize,
    rects: Vec<PdfNormRect>,
}

/// Pure-native PDF rendering, search, bookmarks, and Approach-A coordinate text selection.
#[module]
pub struct PdfEngine;

#[module]
impl PdfEngine {
    /// Returns true when the PDFium runtime library can be bound on this device.
    pub fn available() -> bool {
        bind_pdfium_auto().is_ok()
    }

    /// Inspects a local PDF file and returns JSON with page count, sizes, and bookmarks.
    pub fn inspect_file(pdf_path: String) -> String {
        let res = (|| -> Result<PdfInspectResponse, String> {
            let pdfium = bind_pdfium_auto()?;
            let doc = pdfium
                .load_pdf_from_file(&pdf_path, None)
                .map_err(|e| format!("无法解析 PDF 文档: {e}"))?;
            let page_count = doc.pages().len() as usize;
            let mut page_sizes = Vec::with_capacity(page_count);
            for page in doc.pages().iter() {
                page_sizes.push(PdfPageSize {
                    width_pt: page.width().value,
                    height_pt: page.height().value,
                });
            }
            let mut bookmarks = Vec::new();
            for bm in doc.bookmarks().iter().take(200) {
                if let Some(title) = bm.title() {
                    let page = bm
                        .destination()
                        .and_then(|d| d.page_index().ok())
                        .map(|idx| idx as u32 + 1)
                        .unwrap_or(1);
                    bookmarks.push(PdfBookmarkItem { title, page });
                }
            }
            Ok(PdfInspectResponse {
                ok: true,
                error: None,
                page_count,
                page_sizes,
                bookmarks,
            })
        })();

        match res {
            Ok(v) => serde_json::to_string(&v).unwrap_or_default(),
            Err(err) => serde_json::to_string(&PdfInspectResponse {
                ok: false,
                error: Some(err),
                page_count: 0,
                page_sizes: vec![],
                bookmarks: vec![],
            })
            .unwrap_or_default(),
        }
    }

    /// Renders a 0-based PDF page to a PNG file at `out_png_path` and returns JSON metadata.
    pub fn render_page(
        pdf_path: String,
        page_index: u32,
        target_width: i32,
        out_png_path: String,
    ) -> String {
        let start = Instant::now();
        let res = (|| -> Result<PdfRenderResponse, String> {
            let pdfium = bind_pdfium_auto()?;
            let doc = pdfium
                .load_pdf_from_file(&pdf_path, None)
                .map_err(|e| format!("打开 PDF 失败: {e}"))?;
            let page = doc
                .pages()
                .get(page_index as u16)
                .map_err(|e| format!("页码越界 ({page_index}): {e}"))?;
            let clamped_width = target_width.clamp(240, 2800);
            let config = PdfRenderConfig::new()
                .set_target_width(clamped_width)
                .render_form_data(true)
                .render_annotations(true);
            let bitmap = page
                .render_with_config(&config)
                .map_err(|e| format!("页面渲染失败: {e}"))?;
            let dyn_img = bitmap.as_image();
            let width = dyn_img.width();
            let height = dyn_img.height();

            if let Some(parent) = Path::new(&out_png_path).parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let mut png_buf = Vec::new();
            dyn_img
                .write_to(&mut Cursor::new(&mut png_buf), ImageFormat::Png)
                .map_err(|e| format!("PNG 编码失败: {e}"))?;
            std::fs::write(&out_png_path, &png_buf)
                .map_err(|e| format!("写入 PNG 缓存失败: {e}"))?;

            Ok(PdfRenderResponse {
                ok: true,
                error: None,
                width,
                height,
                file_url: format!("file://{out_png_path}"),
                render_ms: start.elapsed().as_millis(),
            })
        })();

        match res {
            Ok(v) => serde_json::to_string(&v).unwrap_or_default(),
            Err(err) => serde_json::to_string(&PdfRenderResponse {
                ok: false,
                error: Some(err),
                width: 0,
                height: 0,
                file_url: String::new(),
                render_ms: start.elapsed().as_millis(),
            })
            .unwrap_or_default(),
        }
    }

    /// Exports a 0-based PDF page as a compressed JPEG `data:image/jpeg;base64,...` URL for AI Vision.
    pub fn render_page_jpeg_data_url(
        pdf_path: String,
        page_index: u32,
        target_width: i32,
    ) -> String {
        let res = (|| -> Result<PdfJpegResponse, String> {
            let pdfium = bind_pdfium_auto()?;
            let doc = pdfium
                .load_pdf_from_file(&pdf_path, None)
                .map_err(|e| format!("打开 PDF 失败: {e}"))?;
            let page = doc
                .pages()
                .get(page_index as u16)
                .map_err(|e| format!("页码越界 ({page_index}): {e}"))?;
            let config = PdfRenderConfig::new()
                .set_target_width(target_width.clamp(400, 1400))
                .render_form_data(true)
                .render_annotations(true);
            let bitmap = page
                .render_with_config(&config)
                .map_err(|e| format!("页面渲染失败: {e}"))?;
            let rgb = bitmap.as_image().to_rgb8();
            let width = rgb.width();
            let height = rgb.height();
            let mut jpeg_buf = Vec::new();
            image::DynamicImage::ImageRgb8(rgb)
                .write_to(&mut Cursor::new(&mut jpeg_buf), ImageFormat::Jpeg)
                .map_err(|e| format!("JPEG 编码失败: {e}"))?;
            Ok(PdfJpegResponse {
                ok: true,
                error: None,
                data_url: format!("data:image/jpeg;base64,{}", BASE64.encode(&jpeg_buf)),
                width,
                height,
            })
        })();

        match res {
            Ok(v) => serde_json::to_string(&v).unwrap_or_default(),
            Err(err) => serde_json::to_string(&PdfJpegResponse {
                ok: false,
                error: Some(err),
                data_url: String::new(),
                width: 0,
                height: 0,
            })
            .unwrap_or_default(),
        }
    }

    /// Searches text across all pages and returns normalized top-left bounding boxes.
    pub fn search_file(pdf_path: String, query: String, max_hits: u32) -> String {
        let res = (|| -> Result<PdfSearchResponse, String> {
            let trimmed = query.trim();
            if trimmed.is_empty() {
                return Ok(PdfSearchResponse {
                    ok: true,
                    error: None,
                    hits: vec![],
                });
            }
            let pdfium = bind_pdfium_auto()?;
            let doc = pdfium
                .load_pdf_from_file(&pdf_path, None)
                .map_err(|e| format!("打开 PDF 失败: {e}"))?;
            let opts = PdfSearchOptions::new().match_case(false);
            let limit = max_hits.clamp(1, 200) as usize;
            let mut hits = Vec::new();

            'outer: for (page_idx, page) in doc.pages().iter().enumerate() {
                let pw = page.width().value.max(1.0);
                let ph = page.height().value.max(1.0);
                let Ok(text) = page.text() else { continue };
                let Ok(search) = text.search(trimmed, &opts) else {
                    continue;
                };
                for segments in search.iter(PdfSearchDirection::SearchForward) {
                    if let Some(seg) = segments.iter().next() {
                        let b = seg.bounds();
                        hits.push(PdfSearchHit {
                            page: page_idx as u32 + 1,
                            left: (b.left().value / pw).clamp(0.0, 1.0),
                            top: (1.0 - (b.top().value / ph)).clamp(0.0, 1.0),
                            width: (b.width().value / pw).clamp(0.0, 1.0),
                            height: (b.height().value / ph).clamp(0.0, 1.0),
                            snippet: seg.text(),
                        });
                        if hits.len() >= limit {
                            break 'outer;
                        }
                    }
                }
            }
            Ok(PdfSearchResponse {
                ok: true,
                error: None,
                hits,
            })
        })();

        match res {
            Ok(v) => serde_json::to_string(&v).unwrap_or_default(),
            Err(err) => serde_json::to_string(&PdfSearchResponse {
                ok: false,
                error: Some(err),
                hits: vec![],
            })
            .unwrap_or_default(),
        }
    }

    /// Approach A pure-native PDF text selection: maps normalized top-left drag coordinates
    /// `[x1, y1] -> [x2, y2]` to exact PDFium character bounds and merged per-line highlight rects.
    pub fn select_range(
        pdf_path: String,
        page_index: u32,
        x1_norm: f64,
        y1_norm: f64,
        x2_norm: f64,
        y2_norm: f64,
    ) -> String {
        let res = (|| -> Result<PdfSelectResponse, String> {
            let pdfium = bind_pdfium_auto()?;
            let doc = pdfium
                .load_pdf_from_file(&pdf_path, None)
                .map_err(|e| format!("打开 PDF 失败: {e}"))?;
            let page = doc
                .pages()
                .get(page_index as u16)
                .map_err(|e| format!("页码越界 ({page_index}): {e}"))?;
            let pw = page.width().value.max(1.0);
            let ph = page.height().value.max(1.0);
            let page_text_obj = page
                .text()
                .map_err(|e| format!("读取页面文本层失败: {e}"))?;
            let full_page_text = page_text_obj.all();

            // Convert normalized top-left coordinates to PDF bottom-left point coordinates
            let x1_pt = (x1_norm.clamp(0.0, 1.0) as f32) * pw;
            let y1_pt = (1.0 - y1_norm.clamp(0.0, 1.0) as f32) * ph;
            let x2_pt = (x2_norm.clamp(0.0, 1.0) as f32) * pw;
            let y2_pt = (1.0 - y2_norm.clamp(0.0, 1.0) as f32) * ph;

            let min_x = x1_pt.min(x2_pt);
            let max_x = x1_pt.max(x2_pt);
            let min_y = y1_pt.min(y2_pt);
            let max_y = y1_pt.max(y2_pt);

            let chars = page_text_obj.chars();
            let mut matched_indices: Vec<usize> = Vec::new();
            for (idx, ch) in chars.iter().enumerate() {
                let Ok(b) = ch.tight_bounds() else { continue };
                let cx = (b.left().value + b.right().value) * 0.5;
                let cy = (b.top().value + b.bottom().value) * 0.5;
                if cx >= min_x - 4.0 && cx <= max_x + 4.0 && cy >= min_y - 4.0 && cy <= max_y + 4.0 {
                    matched_indices.push(idx);
                }
            }

            if matched_indices.is_empty() {
                return Ok(PdfSelectResponse {
                    ok: true,
                    error: None,
                    text: String::new(),
                    full_page_text,
                    start_offset: 0,
                    end_offset: 0,
                    rects: vec![],
                });
            }

            let start_idx = *matched_indices.first().unwrap();
            let end_idx = *matched_indices.last().unwrap();

            let mut selected_text = String::new();
            let mut rects: Vec<PdfNormRect> = Vec::new();

            for idx in start_idx..=end_idx {
                let Ok(ch) = chars.get(idx) else { continue };
                if let Some(c) = ch.unicode_char() {
                    selected_text.push(c);
                }
                if let Ok(b) = ch.tight_bounds() {
                    let left = (b.left().value / pw).clamp(0.0, 1.0);
                    let top = (1.0 - (b.top().value / ph)).clamp(0.0, 1.0);
                    let width = (b.width().value / pw).clamp(0.0, 1.0);
                    let height = (b.height().value / ph).clamp(0.0, 1.0);
                    if width <= 0.0 || height <= 0.0 {
                        continue;
                    }
                    // Merge adjacent characters on the same visual line into clean line rects
                    if let Some(last) = rects.last_mut() {
                        let same_line = (last.top - top).abs() <= height.max(last.height) * 0.55;
                        if same_line {
                            let new_left = last.left.min(left);
                            let new_right = (last.left + last.width).max(left + width);
                            let new_top = last.top.min(top);
                            let new_bottom = (last.top + last.height).max(top + height);
                            last.left = new_left;
                            last.width = new_right - new_left;
                            last.top = new_top;
                            last.height = new_bottom - new_top;
                            continue;
                        }
                    }
                    rects.push(PdfNormRect {
                        left,
                        top,
                        width,
                        height,
                    });
                }
            }

            let trimmed = selected_text.trim().to_owned();
            let start_offset = if !trimmed.is_empty() {
                full_page_text.find(&trimmed).unwrap_or(0)
            } else {
                0
            };
            let end_offset = start_offset + trimmed.len();

            Ok(PdfSelectResponse {
                ok: true,
                error: None,
                text: trimmed,
                full_page_text,
                start_offset,
                end_offset,
                rects,
            })
        })();

        match res {
            Ok(v) => serde_json::to_string(&v).unwrap_or_default(),
            Err(err) => serde_json::to_string(&PdfSelectResponse {
                ok: false,
                error: Some(err),
                text: String::new(),
                full_page_text: String::new(),
                start_offset: 0,
                end_offset: 0,
                rects: vec![],
            })
            .unwrap_or_default(),
        }
    }

    /// Extracts all plain text from a 0-based PDF page.
    pub fn page_text(pdf_path: String, page_index: u32) -> String {
        let Ok(pdfium) = bind_pdfium_auto() else {
            return String::new();
        };
        let Ok(doc) = pdfium.load_pdf_from_file(&pdf_path, None) else {
            return String::new();
        };
        let Ok(page) = doc.pages().get(page_index as u16) else {
            return String::new();
        };
        page.text().map(|t| t.all()).unwrap_or_default()
    }
}

// ── OfflineStore (SQLite + Disk Cache) ─────────────────────────────────────

fn open_offline_db(db_dir: &str) -> Result<Connection, String> {
    let dir = PathBuf::from(db_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建离线目录失败: {e}"))?;
    std::fs::create_dir_all(dir.join("blobs")).map_err(|e| format!("创建缓存子目录失败: {e}"))?;
    let conn = Connection::open(dir.join("offline.db"))
        .map_err(|e| format!("打开离线数据库失败: {e}"))?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cached_docs (
            path TEXT PRIMARY KEY,
            etag TEXT NOT NULL,
            file_path TEXT NOT NULL,
            byte_size INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pending_progress (
            path TEXT PRIMARY KEY,
            payload_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );",
    )
    .map_err(|e| format!("初始化离线表失败: {e}"))?;
    Ok(conn)
}

#[derive(Serialize)]
struct OfflineSaveResult {
    ok: bool,
    error: Option<String>,
    file_path: String,
    bytes: usize,
}

#[derive(Serialize)]
struct OfflineLoadResult {
    ok: bool,
    found: bool,
    error: Option<String>,
    base64: String,
    file_path: String,
    etag: String,
}

#[derive(Serialize)]
struct OfflineDocMeta {
    path: String,
    file_path: String,
    size: i64,
    etag: String,
    updated_at: i64,
}

#[derive(Serialize)]
struct OfflineListResult {
    ok: bool,
    docs: Vec<OfflineDocMeta>,
}

#[derive(Serialize)]
struct PendingProgressItem {
    path: String,
    payload_json: String,
}

#[derive(Serialize)]
struct PendingProgressList {
    ok: bool,
    items: Vec<PendingProgressItem>,
}

/// Local SQLite + disk offline cache for downloaded books, PDFs, and queued reading progress.
#[module]
pub struct OfflineStore;

#[module]
impl OfflineStore {
    /// Saves a base64-encoded document into the local SQLite index and disk blob store.
    pub fn save_doc_base64(
        db_dir: String,
        doc_path: String,
        base64_bytes: String,
        etag: String,
    ) -> String {
        let res = (|| -> Result<OfflineSaveResult, String> {
            let bytes = BASE64
                .decode(base64_bytes.as_bytes())
                .map_err(|e| format!("base64 解码失败: {e}"))?;
            let conn = open_offline_db(&db_dir)?;
            let ext = Path::new(&doc_path)
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("bin");
            let blob_name = format!("{}.{ext}", stable_hex_hash(&doc_path));
            let file_path = PathBuf::from(&db_dir).join("blobs").join(blob_name);
            std::fs::write(&file_path, &bytes).map_err(|e| format!("写入本地缓存文件失败: {e}"))?;
            let file_path_str = file_path.to_string_lossy().into_owned();
            conn.execute(
                "INSERT INTO cached_docs (path, etag, file_path, byte_size, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(path) DO UPDATE SET
                   etag = excluded.etag,
                   file_path = excluded.file_path,
                   byte_size = excluded.byte_size,
                   updated_at = excluded.updated_at",
                params![doc_path, etag, file_path_str, bytes.len() as i64, unix_now_ms()],
            )
            .map_err(|e| format!("写入离线索引失败: {e}"))?;

            Ok(OfflineSaveResult {
                ok: true,
                error: None,
                file_path: file_path_str,
                bytes: bytes.len(),
            })
        })();

        match res {
            Ok(v) => serde_json::to_string(&v).unwrap_or_default(),
            Err(err) => serde_json::to_string(&OfflineSaveResult {
                ok: false,
                error: Some(err),
                file_path: String::new(),
                bytes: 0,
            })
            .unwrap_or_default(),
        }
    }

    /// Loads a cached document by its R2 key, returning base64 bytes and its local disk file path.
    pub fn load_doc_base64(db_dir: String, doc_path: String) -> String {
        let res = (|| -> Result<OfflineLoadResult, String> {
            let conn = open_offline_db(&db_dir)?;
            let row: Option<(String, String)> = conn
                .query_row(
                    "SELECT file_path, etag FROM cached_docs WHERE path = ?1",
                    params![doc_path],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            let Some((file_path, etag)) = row else {
                return Ok(OfflineLoadResult {
                    ok: true,
                    found: false,
                    error: None,
                    base64: String::new(),
                    file_path: String::new(),
                    etag: String::new(),
                });
            };
            let bytes = std::fs::read(&file_path)
                .map_err(|e| format!("读取本地缓存文件失败: {e}"))?;
            Ok(OfflineLoadResult {
                ok: true,
                found: true,
                error: None,
                base64: BASE64.encode(&bytes),
                file_path,
                etag,
            })
        })();

        match res {
            Ok(v) => serde_json::to_string(&v).unwrap_or_default(),
            Err(err) => serde_json::to_string(&OfflineLoadResult {
                ok: false,
                found: false,
                error: Some(err),
                base64: String::new(),
                file_path: String::new(),
                etag: String::new(),
            })
            .unwrap_or_default(),
        }
    }

    /// Lists all cached offline documents ordered by most recently updated.
    pub fn list_cached_docs(db_dir: String) -> String {
        let docs = (|| -> Result<Vec<OfflineDocMeta>, String> {
            let conn = open_offline_db(&db_dir)?;
            let mut stmt = conn
                .prepare("SELECT path, file_path, byte_size, etag, updated_at FROM cached_docs ORDER BY updated_at DESC")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(OfflineDocMeta {
                        path: r.get(0)?,
                        file_path: r.get(1)?,
                        size: r.get(2)?,
                        etag: r.get(3)?,
                        updated_at: r.get(4)?,
                    })
                })
                .map_err(|e| e.to_string())?;
            let mut out = Vec::new();
            for item in rows.flatten() {
                out.push(item);
            }
            Ok(out)
        })()
        .unwrap_or_default();

        serde_json::to_string(&OfflineListResult { ok: true, docs }).unwrap_or_default()
    }

    /// Removes one cached document from SQLite and deletes its blob on disk.
    pub fn remove_cached_doc(db_dir: String, doc_path: String) -> bool {
        let Ok(conn) = open_offline_db(&db_dir) else {
            return false;
        };
        if let Ok(file_path) = conn.query_row::<String, _, _>(
            "SELECT file_path FROM cached_docs WHERE path = ?1",
            params![doc_path],
            |r| r.get(0),
        ) {
            let _ = std::fs::remove_file(file_path);
        }
        conn.execute("DELETE FROM cached_docs WHERE path = ?1", params![doc_path])
            .is_ok()
    }

    /// Queues a reading progress JSON payload locally while offline for later sync.
    pub fn enqueue_progress(db_dir: String, doc_path: String, payload_json: String) -> bool {
        let Ok(conn) = open_offline_db(&db_dir) else {
            return false;
        };
        conn.execute(
            "INSERT INTO pending_progress (path, payload_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(path) DO UPDATE SET
               payload_json = excluded.payload_json,
               updated_at = excluded.updated_at",
            params![doc_path, payload_json, unix_now_ms()],
        )
        .is_ok()
    }

    /// Reads and clears all queued offline progress items.
    pub fn drain_pending_progress(db_dir: String) -> String {
        let items = (|| -> Result<Vec<PendingProgressItem>, String> {
            let conn = open_offline_db(&db_dir)?;
            let mut stmt = conn
                .prepare("SELECT path, payload_json FROM pending_progress ORDER BY updated_at ASC")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(PendingProgressItem {
                        path: r.get(0)?,
                        payload_json: r.get(1)?,
                    })
                })
                .map_err(|e| e.to_string())?;
            let mut out = Vec::new();
            for item in rows.flatten() {
                out.push(item);
            }
            let _ = conn.execute("DELETE FROM pending_progress", []);
            Ok(out)
        })()
        .unwrap_or_default();

        serde_json::to_string(&PendingProgressList { ok: true, items }).unwrap_or_default()
    }
}

// ── KeychainStore ──────────────────────────────────────────────────────────

#[derive(Serialize)]
struct KeychainReadResult {
    ok: bool,
    value: Option<String>,
}

/// OS Keychain wrapper (macOS `/usr/bin/security` generic password; graceful fallback elsewhere).
#[module]
pub struct KeychainStore;

#[module]
impl KeychainStore {
    /// Returns true on platforms with native OS Keychain integration enabled.
    pub fn available() -> bool {
        cfg!(target_os = "macos")
            && std::env::var("ANY_READER_DISABLE_KEYCHAIN").ok().as_deref() != Some("1")
            && Path::new("/usr/bin/security").exists()
    }

    /// Reads a secret from OS Keychain; returns JSON `{ ok, value }`.
    pub fn get_secret(service: String, account: String) -> String {
        if !Self::available() {
            return serde_json::to_string(&KeychainReadResult {
                ok: false,
                value: None,
            })
            .unwrap_or_default();
        }
        let output = std::process::Command::new("/usr/bin/security")
            .args(["find-generic-password", "-s", &service, "-a", &account, "-w"])
            .output();
        match output {
            Ok(out) if out.status.success() => {
                let val = String::from_utf8_lossy(&out.stdout).trim().to_owned();
                serde_json::to_string(&KeychainReadResult {
                    ok: true,
                    value: if val.is_empty() { None } else { Some(val) },
                })
                .unwrap_or_default()
            }
            _ => serde_json::to_string(&KeychainReadResult {
                ok: true,
                value: None,
            })
            .unwrap_or_default(),
        }
    }

    /// Writes or updates a secret in OS Keychain; returns true on success.
    pub fn set_secret(service: String, account: String, value: String) -> bool {
        if !Self::available() {
            return false;
        }
        std::process::Command::new("/usr/bin/security")
            .args([
                "add-generic-password",
                "-U",
                "-s",
                &service,
                "-a",
                &account,
                "-w",
                &value,
            ])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    /// Removes a secret from OS Keychain; returns true if removed or absent.
    pub fn delete_secret(service: String, account: String) -> bool {
        if !Self::available() {
            return false;
        }
        std::process::Command::new("/usr/bin/security")
            .args(["delete-generic-password", "-s", &service, "-a", &account])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_and_gb18030_bytes() {
        let utf8 = "你好 Any Reader".as_bytes();
        assert_eq!(decode_auto_bytes(utf8), "你好 Any Reader");

        let (gbk_bytes, _, _) = encoding_rs::GB18030.encode("中文GBK编码测试");
        assert_eq!(decode_auto_bytes(&gbk_bytes), "中文GBK编码测试");
    }

    #[test]
    fn offline_store_roundtrip() {
        let dir = std::env::temp_dir().join(format!("any-reader-test-{}", unix_now_ms()));
        let dir_str = dir.to_string_lossy().into_owned();
        let payload = BASE64.encode(b"# Hello Offline");

        let saved = OfflineStore::save_doc_base64(
            dir_str.clone(),
            "notes/offline.md".to_owned(),
            payload.clone(),
            "etag-1".to_owned(),
        );
        assert!(saved.contains("\"ok\":true"));

        let loaded = OfflineStore::load_doc_base64(dir_str.clone(), "notes/offline.md".to_owned());
        assert!(loaded.contains("\"found\":true"));
        assert!(loaded.contains(&payload));

        assert!(OfflineStore::remove_cached_doc(
            dir_str.clone(),
            "notes/offline.md".to_owned()
        ));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
