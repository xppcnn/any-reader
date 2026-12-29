import { describe, expect, test } from "nsh/test";
import { parseMarkdown, slugifyHeading } from "../src/markdown/parser";
import {
  bytesToBase64,
  clearImageCache,
  resolveImageSource,
} from "../src/services/imageLoader";
import { hashTranslationSource } from "../../../src/shared/translation";
import {
  computeAnchorFromMetrics,
  folderMetaLabel,
  folderProgress,
  progressPercent,
  resolveAnchorIndex,
} from "../src/utils/progress";

describe("two-level Markdown AST parser & Web anchor/hash parity", () => {
  test("extracts frontmatter, Unicode TOC slugs, collision suffixes, and Level-1 block anchors", () => {
    const md = [
      "---",
      "title: 分布式系统导论",
      "date: 2026-12-29",
      "tags: [raft, consensus]",
      "---",
      "",
      "# Overview",
      "",
      "Consensus algorithms allow a collection of machines to work together.",
      "",
      "## Overview",
      "",
      "### 中文标题 1",
      "",
      "```rust",
      "fn main() {}",
      "```",
    ].join("\n");

    const parsed = parseMarkdown(md);
    expect(parsed.frontmatter?.title).toBe("分布式系统导论");
    expect(parsed.frontmatter?.tags).toEqual(["raft", "consensus"]);

    expect(parsed.toc.map((t) => t.id)).toEqual([
      "overview",
      "overview-2",
      "中文标题-1",
    ]);
    expect(parsed.blocks.map((b) => b.anchor)).toEqual([
      "h:overview",
      "block-1",
      "h:overview-2",
      "h:中文标题-1",
      "block-4",
    ]);
    expect(slugifyHeading("Hello, World! 中文")).toBe("hello-world-中文");
  });

  test("extracts {{C0}} and {{M0}} placeholders matching shared hashTranslationSource", () => {
    const md = [
      "Use `fetch()` with $O(n)$ complexity to sync state.",
      "",
      "这是一段纯中文说明，不需要翻译。",
      "",
      "- First item with `code` token",
      "- [x] Completed task item in English",
    ].join("\n");

    const parsed = parseMarkdown(md);
    expect(parsed.segments.length).toBe(3);

    const first = parsed.segments[0]!;
    expect(first.sourceText).toBe(
      "Use {{C0}} with {{M0}} complexity to sync state.",
    );
    expect(first.codeTexts).toEqual(["fetch()"]);
    expect(first.mathTexts).toEqual(["O(n)"]);
    expect(first.hash).toBe(
      hashTranslationSource("Use {{C0}} with {{M0}} complexity to sync state."),
    );

    expect(parsed.segments[1]!.kind).toBe("list");
    expect(parsed.segments[1]!.sourceText).toBe(
      "First item with {{C0}} token",
    );
    expect(parsed.segments[2]!.sourceText).toBe(
      "Completed task item in English",
    );
  });

  test("lifts standalone R2 images and resolves clip reference definitions", () => {
    const md = [
      "![Architecture](./assets/arch.png)",
      "",
      "![Clip photo][clip-img-1]",
      "",
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      "[clip-img-1]: <https://example.com/photo.jpg>",
    ].join("\n");

    const parsed = parseMarkdown(md);
    expect(parsed.hasMermaid).toBe(true);
    expect(parsed.blocks[0]?.kind).toBe("image");
    if (parsed.blocks[0]?.kind === "image") {
      expect(resolveImageSource(parsed.blocks[0].src, "notes/intro.md")).toEqual(
        { kind: "r2", key: "notes/assets/arch.png" },
      );
    }
    expect(parsed.blocks[1]?.kind).toBe("image");
    if (parsed.blocks[1]?.kind === "image") {
      expect(resolveImageSource(parsed.blocks[1].src, "剪藏/post.md")).toEqual({
        kind: "direct",
        uri: "https://example.com/photo.jpg",
      });
    }
    expect(parsed.blocks[2]?.kind).toBe("mermaid");
  });
});

describe("progress and imageLoader utilities", () => {
  test("computes and resolves block anchors identically to Web baseline", () => {
    const blocks = [
      { anchor: "h:intro", top: 0, height: 100 },
      { anchor: "block-1", top: 114, height: 200 },
      { anchor: "h:next", top: 328, height: 80 },
    ];
    expect(computeAnchorFromMetrics(blocks, 214)).toEqual({
      index: 1,
      anchor: "block-1",
      fraction: 0.5,
    });
    expect(
      resolveAnchorIndex(blocks, { anchor: "h:next", index: 0 }),
    ).toBe(2);
    expect(
      progressPercent({ kind: "markdown", index: 1, fraction: 0.5, total: 3 }),
    ).toBe(50);

    const fp = folderProgress(
      [
        {
          path: "rust/ch1.md",
          kind: "markdown",
          anchor: "block-2",
          index: 2,
          fraction: 0.3,
          total: 10,
          updatedAt: 1_700_000_000_000,
          device: "mac",
        },
      ],
      "rust/",
    );
    expect(fp?.started).toBe(1);
    expect(folderMetaLabel(fp, 3, 1_700_000_010_000)).toBe(
      "已读 1 / 3 篇 · 刚刚",
    );
  });

  test("base64 encoder produces valid RFC4648 encoding", () => {
    clearImageCache();
    const bytes = new TextEncoder().encode("AnyReader");
    expect(bytesToBase64(bytes)).toBe("QW55UmVhZGVy");
  });
});
