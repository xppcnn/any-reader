# Any Reader — NSH Native Client (`clients/nsh`)

Cross-platform native client for **Any Reader**, built with [longbridge/nsh](https://github.com/longbridge/nsh) (Rust + TSX) without modifying any existing Web/Mobile Web or Cloudflare Worker baseline files.

## Implemented Milestones (M0 – M3)

- **M0 · Scaffold & Bearer Auth**: Warm Paper / Ink Night dual theme (`theme.json`), `normalizeServerUrl` (HTTPS enforced on public hosts; HTTP allowed for `localhost` / RFC1918 / `.local` / Tailscale), password-to-device-token exchange (`POST /api/auth/token`), PAT direct login with `full` / `read` / `clip` scope gating, `503` token preservation, and logout revocation (`POST /api/auth/token/revoke`).
- **M1 · Core Reading Loop**: Bookshelf (`BookshelfScreen`), lazy-expanding directory tree (`SidebarTree`), two-level AST Markdown viewer (`MdReader` with exact Web `h:<slug>` / `block-N` anchors), Bearer-authenticated LRU image loader (`AuthImage`), plain text & pinch-to-zoom image viewers, typography/width/theme settings, and cross-device progress sync (`/api/progress`).
- **M2 · Full Feature Parity**: Bilingual EN→ZH translation engine (`TranslationBar` + `{{C0}}`/`{{M0}}` placeholder restoration + D1 cache + batch & background Queue jobs), native `<View selectable onSelectionChange>` + `<Overlay>` three-color highlights & global `AnnotationsScreen` with Markdown export, independent `ClipsLibraryScreen`, streaming AI Ask (`AskSheet` SSE + `<TextView streaming>` + Q&A history), Rust `encoding_rs` GBK/GB18030 decoding, and pure-native Rust `pdfium-render` PDF viewer (PNG rendering, bookmarks, full-text search, JPEG Vision snapshots, and Approach A `PanResponder` coordinate text selection).
- **M3 · Native Enhancements**: Native file picker upload (`Picker.pickFiles` → `PUT /api/upload`), Rust `rusqlite` SQLite + disk offline document cache (`OfflineStore`), macOS Keychain secret storage (`KeychainStore`), and `anyreader://clip?url=...` system URL scheme clipping.

## Local Development & Testing

```bash
cd clients/nsh

# Static check (Rust nshm + TypeScript)
nsh check

# Run Rust unit tests + headless UI & native PDFium/SQLite/GBK integration tests
nsh test

# Launch native macOS desktop window
nsh run
```

## PDFium Native Runtime Setup

Place the platform `libpdfium` binary in `clients/nsh/vendor/pdfium/` (ignored by git) or set `PDFIUM_LIB_PATH`:

- **macOS arm64**: download `pdfium-mac-arm64.tgz` from [bblanchon/pdfium-binaries](https://github.com/bblanchon/pdfium-binaries/releases) and extract `lib/libpdfium.dylib` to `clients/nsh/vendor/pdfium/libpdfium.dylib`.
- **Android / iOS (M4 packaging)**: bundle 16KB page-aligned `libpdfium.so` / PDFium `XCFramework` during `nsh package`.
