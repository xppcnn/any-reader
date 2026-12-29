import { describe, expect, test } from "nsh/test";
import { normalizeServerUrl } from "../src/utils/url";
import {
  isValidTokenScope,
  normalizeTokenName,
} from "../../../src/shared/auth";
import { isValidKey, naturalCompare } from "../../../src/shared/path";
import {
  hashTranslationSource,
  shouldTranslateEnToZh,
} from "../../../src/shared/translation";

describe("normalizeServerUrl", () => {
  test("accepts public HTTPS URLs and strips trailing slashes and /api", () => {
    expect(normalizeServerUrl("  https://reader.example.com/  ")).toEqual({
      ok: true,
      url: "https://reader.example.com",
    });
    expect(normalizeServerUrl("https://reader.example.com/api/")).toEqual({
      ok: true,
      url: "https://reader.example.com",
    });
    expect(normalizeServerUrl("https://reader.example.com/api")).toEqual({
      ok: true,
      url: "https://reader.example.com",
    });
  });

  test("rejects insecure HTTP for public hosts", () => {
    const res = normalizeServerUrl("http://reader.example.com");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("HTTPS");
    }
  });

  test("allows HTTP for localhost, RFC1918 LAN, .local, and Tailscale CGNAT", () => {
    expect(normalizeServerUrl("http://localhost:5188/")).toEqual({
      ok: true,
      url: "http://localhost:5188",
    });
    expect(normalizeServerUrl("http://127.0.0.1:5188/api")).toEqual({
      ok: true,
      url: "http://127.0.0.1:5188",
    });
    expect(normalizeServerUrl("http://192.168.1.42:5188")).toEqual({
      ok: true,
      url: "http://192.168.1.42:5188",
    });
    expect(normalizeServerUrl("http://10.0.0.8:8787")).toEqual({
      ok: true,
      url: "http://10.0.0.8:8787",
    });
    expect(normalizeServerUrl("http://172.16.4.9:8787")).toEqual({
      ok: true,
      url: "http://172.16.4.9:8787",
    });
    expect(normalizeServerUrl("http://100.100.10.2:5188")).toEqual({
      ok: true,
      url: "http://100.100.10.2:5188",
    });
    expect(normalizeServerUrl("http://macmini.local:5188")).toEqual({
      ok: true,
      url: "http://macmini.local:5188",
    });
  });

  test("rejects empty, scheme-less, credentialed, and query/hash URLs", () => {
    expect(normalizeServerUrl("   ").ok).toBe(false);
    expect(normalizeServerUrl("reader.example.com").ok).toBe(false);
    expect(normalizeServerUrl("https://user:pass@reader.example.com").ok).toBe(
      false,
    );
    expect(normalizeServerUrl("https://reader.example.com/?a=1").ok).toBe(
      false,
    );
    expect(normalizeServerUrl("https://reader.example.com/#top").ok).toBe(
      false,
    );
  });
});

describe("read-only src/shared/* interop in NSH QuickJS", () => {
  test("shared auth, path, and Unicode translation helpers work identically", () => {
    expect(normalizeTokenName("  My   MacBook  ")).toBe("My MacBook");
    expect(normalizeTokenName("My\nMacBook")).toBe("MyMacBook");
    expect(isValidTokenScope("full")).toBe(true);
    expect(isValidTokenScope("admin")).toBe(false);

    expect(isValidKey("notes/chapter-1.md")).toBe(true);
    expect(isValidKey("../secret.md")).toBe(false);
    expect(naturalCompare("ch2.md", "ch10.md")).toBeLessThan(0);

    const h1 = hashTranslationSource("Hello   world\n");
    const h2 = hashTranslationSource("Hello world");
    expect(h1).toBe(h2);
    expect(h1.length).toBe(16);

    expect(
      shouldTranslateEnToZh(
        "Consensus algorithms allow a collection of machines to work together.",
      ),
    ).toBe(true);
    expect(
      shouldTranslateEnToZh(
        "这是一段纯中文技术文档，讨论 React Server Components 的渲染机制。",
      ),
    ).toBe(false);
  });
});
