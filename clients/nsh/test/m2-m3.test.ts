import { describe, expect, test } from "nsh/test";
import { parseMarkdown } from "../src/markdown/parser";
import {
  base64ToBytes,
  decodeTextBytesNative,
  inspectPdfFile,
  isPdfEngineAvailable,
  listOfflineDocs,
  loadOfflineDoc,
  removeOfflineDoc,
  renderPdfPage,
  renderPdfPageJpeg,
  saveOfflineDoc,
  searchPdfFile,
  selectPdfRange,
} from "../src/services/nativeBridge";
import { bytesToBase64 } from "../src/services/imageLoader";
import { consumeSseBuffer } from "../src/services/sse";
import {
  buildTranslationBatches,
  restoreTranslationPlaceholders,
} from "../src/stores/translationStore";
import {
  buildAnnotationsMarkdown,
  buildTextAnchor,
  resolveTextAnchor,
} from "../src/utils/annotations";

/** Builds a minimal valid 2-page PDF in pure JS with embedded Helvetica text for PDFium tests. */
function buildMinimalTwoPagePdf(): Uint8Array {
  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n",
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n",
    "5 0 obj\n<< /Length 73 >>\nstream\nBT /F1 24 Tf 72 700 Td (Hello Raft Consensus) Tj 0 -36 Td (Page One Text) Tj ET\nendstream\nendobj\n",
    "6 0 obj\n<< /Length 55 >>\nstream\nBT /F1 24 Tf 72 700 Td (Second Page Raft Leader) Tj ET\nendstream\nendobj\n",
    "7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(out.length);
    out += obj;
  }
  const xrefOffset = out.length;
  out += `xref\n0 ${objects.length + 1}\n`;
  out += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i += 1) {
    out += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe("M2 translation, annotation, and SSE core logic", () => {
  test("chunks translation batches and restores {{C0}}/{{M0}} placeholders safely", () => {
    const parsed = parseMarkdown(
      "Use `fetch()` with $O(n)$.\n\nSecond English paragraph here.\n\nThird English paragraph.",
    );
    const batches = buildTranslationBatches(parsed.segments, {});
    expect(batches.length).toBe(1);
    expect(batches[0]!.length).toBe(3);

    const restored = restoreTranslationPlaceholders(
      "使用 {{C0}} 实现 {{M0}} 复杂度。",
      ["fetch()"],
      ["O(n)"],
    );
    expect(restored).toEqual([
      { kind: "text", text: "使用 " },
      { kind: "code", text: "fetch()" },
      { kind: "text", text: " 实现 " },
      { kind: "math", text: "O(n)" },
      { kind: "text", text: " 复杂度。" },
    ]);
  });

  test("builds and resolves fuzzy text anchors and exports Markdown", () => {
    const text = "Prefix words before Raft consensus algorithm suffix words.";
    const idx = text.indexOf("Raft consensus");
    const anchor = buildTextAnchor(text, idx, idx + "Raft consensus".length);
    expect(anchor).not.toBeNull();

    // Even if leading text shifts, prefix+quote+suffix resolves accurately
    const shifted = `ADDED ${text}`;
    const resolved = resolveTextAnchor(shifted, anchor!);
    expect(resolved).not.toBeNull();
    expect(shifted.slice(resolved!.start, resolved!.end)).toBe(
      "Raft consensus",
    );

    const exported = buildAnnotationsMarkdown([
      {
        id: "a1",
        docPath: "books/raft.md",
        docKind: "markdown",
        targetType: "text",
        blockAnchor: "block-1",
        startOffset: idx,
        endOffset: idx + 14,
        quote: "Raft consensus",
        prefix: anchor!.prefix,
        suffix: anchor!.suffix,
        assetKey: "",
        color: "yellow",
        note: "核心概念",
        qa: [{ question: "为什么叫 Raft?", answer: "更容易理解的共识算法" }],
        createdAt: 1000,
        updatedAt: 1000,
      },
    ]);
    expect(exported).toContain("## books/raft.md");
    expect(exported).toContain("> Raft consensus");
    expect(exported).toContain("笔记：核心概念");
    expect(exported).toContain("- 问：为什么叫 Raft?");
  });

  test("parses incremental SSE frames across chunk boundaries", () => {
    const deltas: string[] = [];
    const first = consumeSseBuffer(
      'data: {"delta":"你好"}\n\ndata: {"del',
      { onDelta: (d) => deltas.push(d) },
    );
    expect(deltas).toEqual(["你好"]);
    expect(first.finished).toBe(false);

    const second = consumeSseBuffer(
      `${first.rest}ta":"世界"}\n\ndata: {"done":true}\n\n`,
      { onDelta: (d) => deltas.push(d) },
    );
    expect(deltas).toEqual(["你好", "世界"]);
    expect(second.finished).toBe(true);
    expect(second.error).toBeNull();
  });
});

describe("M2 + M3 native Rust bridge (encoding_rs, rusqlite, pdfium-render)", () => {
  test("decodes GB18030/GBK Chinese bytes via Rust encoding_rs", () => {
    // GBK bytes for "中文测试" = D6 D0 CE C4 B2 E2 CA D4
    const gbkBytes = new Uint8Array([
      0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4,
    ]);
    expect(decodeTextBytesNative(gbkBytes)).toBe("中文测试");
    expect(base64ToBytes(bytesToBase64(gbkBytes))).toEqual(gbkBytes);
  });

  test("persists and reloads offline documents via Rust SQLite OfflineStore", () => {
    const tempDir = `/tmp/any-reader-nsh-test-offline-${Date.now()}`;
    const payload = new TextEncoder().encode("# Offline Markdown Body");

    const saved = saveOfflineDoc("notes/test.md", payload, "etag-42", tempDir);
    expect(saved.ok).toBe(true);
    expect(saved.filePath.length).toBeGreaterThan(0);

    const loaded = loadOfflineDoc("notes/test.md", tempDir);
    expect(loaded.found).toBe(true);
    expect(new TextDecoder().decode(loaded.bytes!)).toBe(
      "# Offline Markdown Body",
    );

    const docs = listOfflineDocs(tempDir);
    expect(docs.some((d) => d.path === "notes/test.md")).toBe(true);

    expect(removeOfflineDoc("notes/test.md", tempDir)).toBe(true);
    expect(loadOfflineDoc("notes/test.md", tempDir).found).toBe(false);
  });

  test("renders, searches, exports JPEG, and selects text on a real 2-page PDF via PDFium", () => {
    if (!isPdfEngineAvailable()) {
      // Gracefully skip if libpdfium is absent in a stripped CI container
      return;
    }

    const tempDir = `/tmp/any-reader-nsh-test-pdf-${Date.now()}`;
    const pdfBytes = buildMinimalTwoPagePdf();
    const saved = saveOfflineDoc("files/sample.pdf", pdfBytes, "v1", tempDir);
    expect(saved.ok).toBe(true);

    const info = inspectPdfFile(saved.filePath);
    expect(info.ok).toBe(true);
    expect(info.page_count).toBe(2);

    const rendered = renderPdfPage(
      saved.filePath,
      0,
      612,
      `${tempDir}/page1.png`,
    );
    expect(rendered.ok).toBe(true);
    expect(rendered.width).toBe(612);
    expect(rendered.file_url.startsWith("file://")).toBe(true);

    const jpeg = renderPdfPageJpeg(saved.filePath, 0, 612);
    expect(jpeg.ok).toBe(true);
    expect(jpeg.data_url.startsWith("data:image/jpeg;base64,")).toBe(true);

    const hits = searchPdfFile(saved.filePath, "Raft", 20);
    expect(hits.ok).toBe(true);
    expect(hits.hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.hits[0]!.page).toBe(1);
    expect(hits.hits[1]!.page).toBe(2);

    // Approach A coordinate text selection over top band of page 1
    const sel = selectPdfRange(saved.filePath, 0, 0.05, 0.05, 0.95, 0.25);
    expect(sel.ok).toBe(true);
    expect(sel.text).toContain("Raft");
    expect(sel.rects.length).toBeGreaterThan(0);

    removeOfflineDoc("files/sample.pdf", tempDir);
  });
});
