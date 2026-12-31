import { describe, expect, test } from "nsh/test";
import { bookScopeFor } from "../src/components/SidebarTree";
import { parseMarkdown, slugifyHeading } from "../src/markdown/parser";
import {
  bytesToBase64,
  clearImageCache,
  encodeImageBytesToUri,
  registerImageDiskCacheHook,
  resolveImageSource,
} from "../src/services/imageLoader";
import { hashTranslationSource } from "../../../src/shared/translation";
import {
  computeAnchorFromMetrics,
  folderMetaLabel,
  folderProgress,
  parsePdfPageAnchor,
  progressPercent,
  resolveAnchorIndex,
  resolveTargetBlockIndex,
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

  test("parses HTML <img>, parentheses in paths, titles, linked images, and consecutive images", () => {
    const md = [
      '![带括号](../assets/图 1 (100%).svg)',
      "",
      '<img src="../assets/图 1 (100%).svg" alt="HTML 图片" width="520" />',
      "",
      '![](https://static001.geekbang.org/infoq/8f/demo.png "诺兰的电影《记忆碎片》")',
      "",
      "[![封面](images/995629/cover.jpeg)](https://u.geekbang.org/subject/intro/1011642)",
      "",
      "![](images/985303/a.jpg)  ",
      "![](images/985303/b.jpg)",
      "",
      "![](images/985721/c.jpg)![](images/985721/d.jpg)",
    ].join("\n");

    const parsed = parseMarkdown(md);
    const images = parsed.blocks.filter((b) => b.kind === "image");
    expect(images.length).toBe(8);

    expect(images[0]).toMatchObject({
      kind: "image",
      alt: "带括号",
      src: "../assets/图 1 (100%).svg",
    });
    expect(images[1]).toMatchObject({
      kind: "image",
      alt: "HTML 图片",
      src: "../assets/图 1 (100%).svg",
    });
    expect(images[2]).toMatchObject({
      kind: "image",
      alt: "诺兰的电影《记忆碎片》",
      src: "https://static001.geekbang.org/infoq/8f/demo.png",
    });
    expect(images[3]).toMatchObject({
      kind: "image",
      alt: "封面",
      src: "images/995629/cover.jpeg",
      href: "https://u.geekbang.org/subject/intro/1011642",
    });
    expect(images[4]).toMatchObject({ kind: "image", src: "images/985303/a.jpg" });
    expect(images[5]).toMatchObject({ kind: "image", src: "images/985303/b.jpg" });
    expect(images[6]).toMatchObject({ kind: "image", src: "images/985721/c.jpg" });
    expect(images[7]).toMatchObject({ kind: "image", src: "images/985721/d.jpg" });
  });

  test("base64 encoder, SVG percent-encoding, disk cache file:// URI, and WeChat HTTPS upgrade", () => {
    clearImageCache();
    const bytes = new TextEncoder().encode("AnyReader");
    expect(bytesToBase64(bytes)).toBe("QW55UmVhZGVy");

    expect(
      resolveImageSource("http://mmbiz.qpic.cn/mmbiz_png/abc/640", "剪藏/a.md"),
    ).toEqual({
      kind: "direct",
      uri: "https://mmbiz.qpic.cn/mmbiz_png/abc/640",
    });

    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const svgUri = encodeImageBytesToUri("assets/raft.svg", svgBytes, "image/svg+xml");
    expect(svgUri.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(svgUri.slice("data:image/svg+xml,".length))).toContain("<svg");

    registerImageDiskCacheHook({
      saveImage: (key) => `/tmp/cache/${key.replace(/\//g, "_")}`,
    });
    try {
      const pngUri = encodeImageBytesToUri("assets/pic.png", new Uint8Array([137, 80, 78, 71]), "image/png");
      expect(pngUri).toBe("file:///tmp/cache/assets_pic.png");
    } finally {
      registerImageDiskCacheHook(null);
    }
  });

  test("bookScopeFor scopes sidebar strictly to the active book or single root file", () => {
    expect(bookScopeFor(null)).toEqual({
      prefix: "",
      bookName: null,
      singleFile: false,
    });
    expect(bookScopeFor("README.md")).toEqual({
      prefix: "",
      bookName: null,
      singleFile: true,
    });
    expect(bookScopeFor("Agent设计模式之美/01｜范式之变.md")).toEqual({
      prefix: "Agent设计模式之美/",
      bookName: "Agent设计模式之美",
      singleFile: false,
    });
    expect(bookScopeFor("读书笔记/数据密集型应用/第5章-复制.md")).toEqual({
      prefix: "读书笔记/",
      bookName: "读书笔记",
      singleFile: false,
    });
  });

  test("resolveTargetBlockIndex calibrates drifted Web block anchors via quote, assetKey, and PDF page", () => {
    const blocks = [
      { anchor: "h:intro", plainText: "布局与间距", kind: "heading" },
      { anchor: "block-1", plainText: "16px 是个很好的起点。", kind: "paragraph" },
      { anchor: "block-2", plainText: "先留白再收紧。", kind: "paragraph" },
      { anchor: "block-3", plainText: "", kind: "image", src: "images/grid.png" },
      { anchor: "block-4", plainText: "放下“一切都必须等比缩放”的执念。", kind: "paragraph" },
      { anchor: "block-5", plainText: "", kind: "mermaid", hash: "mmd_abc" },
      { anchor: "block-6", plainText: "重复段落：16px 是个很好的起点。", kind: "paragraph" },
    ];

    // Exact heading jump without quote
    expect(resolveTargetBlockIndex(blocks, { anchor: "h:intro" })).toBe(0);

    // Drifted Web blockAnchor (Web recorded block-2, NSH has quote at block-4)
    expect(
      resolveTargetBlockIndex(blocks, {
        anchor: "block-2",
        quote: "放下“一切都必须等比缩放”的执念",
      }),
    ).toBe(4);

    // Duplicate quote picks the match closest to numeric block anchor
    expect(
      resolveTargetBlockIndex(blocks, {
        anchor: "block-5",
        quote: "16px 是个很好的起点",
      }),
    ).toBe(6);

    // Normalized whitespace match
    expect(
      resolveTargetBlockIndex(blocks, {
        anchor: "block-99",
        quote: "放下“一切都必须等比缩放”的执念。",
      }),
    ).toBe(4);

    // Image & Mermaid assetKey matches
    expect(
      resolveTargetBlockIndex(blocks, {
        anchor: "block-1",
        assetKey: "images/grid.png",
      }),
    ).toBe(3);
    expect(
      resolveTargetBlockIndex(blocks, {
        assetKey: "mmd_abc",
      }),
    ).toBe(5);

    // PDF page anchor parser
    expect(parsePdfPageAnchor("page-7")).toBe(7);
    expect(parsePdfPageAnchor("", "page-12")).toBe(12);
    expect(parsePdfPageAnchor("block-3")).toBeNull();
  });
});
