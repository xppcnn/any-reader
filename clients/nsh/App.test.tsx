import { describe, expect, open, test } from "nsh/test";
import { STORAGE_KEYS } from "./src/services/storage";

const TEST_SERVER = "https://reader.example.com";
const FAKE_DEV_TOKEN = "ar_dev_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const FAKE_READ_PAT = "ar_pat_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const FAKE_CLIP_PAT = "ar_pat_CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";

const SAMPLE_MD = [
  "---",
  "title: Raft 论文导读",
  "tags: [distributed]",
  "---",
  "",
  "# Introduction",
  "",
  "Raft is a consensus algorithm designed to be easy to understand.",
  "",
  "## Leader Election",
  "",
  "Each server starts as a follower.",
].join("\n");

describe("M0 auth flows", () => {
  test("password login exchanges device token, loads bookshelf, and logout revokes token", async () => {
    let revokeAuthHeader: string | null = null;

    const app = await open("./App.tsx", {
      width: 1100,
      height: 760,
      network: {
        [`POST ${TEST_SERVER}/api/auth/token`]: (req) => {
          const body = JSON.parse(req.body ?? "{}") as {
            username?: string;
            password?: string;
            name?: string;
            scope?: string;
          };
          if (body.username !== "owner" || body.password !== "secret-pass") {
            return { status: 401, body: { error: "用户名或密码错误" } };
          }
          return {
            status: 201,
            body: {
              token: FAKE_DEV_TOKEN,
              tokenInfo: {
                id: "tok_dev_1",
                name: body.name ?? "Any Reader",
                kind: "device",
                tokenPrefix: "ar_dev_AAAA",
                scope: body.scope ?? "full",
                expiresAt: Date.now() + 90 * 86400_000,
                lastUsedAt: null,
                createdAt: Date.now(),
                revokedAt: null,
              },
            },
          };
        },
        [`GET ${TEST_SERVER}/api/auth/me`]: (req) => {
          if (req.headers.authorization !== `Bearer ${FAKE_DEV_TOKEN}`) {
            return { status: 401, body: { error: "Unauthorized" } };
          }
          return {
            status: 200,
            body: {
              authenticated: true,
              username: "owner",
              role: "owner",
              authKind: "bearer",
              scope: "full",
              tokenId: "tok_dev_1",
              tokenName: "Any Reader (macOS)",
              expiresAt: Date.now() + 90 * 86400_000,
              features: { ai: true, aiVision: true },
            },
          };
        },
        [`GET ${TEST_SERVER}/api/tree*`]: (req) => {
          if (req.url.includes("prefix=books")) {
            return {
              status: 200,
              body: {
                prefix: "books/",
                folders: [],
                files: [
                  { name: "raft.md", path: "books/raft.md", size: 220 },
                ],
                truncated: false,
              },
            };
          }
          return {
            status: 200,
            body: {
              prefix: "",
              folders: [{ name: "books", path: "books/" }],
              files: [{ name: "readme.md", path: "readme.md", size: 120 }],
              truncated: false,
            },
          };
        },
        [`GET ${TEST_SERVER}/api/progress*`]: () => ({
          status: 200,
          body: { entries: [], progress: null },
        }),
        [`POST ${TEST_SERVER}/api/auth/token/revoke`]: (req) => {
          revokeAuthHeader = req.headers.authorization ?? null;
          return {
            status: 200,
            body: { ok: true, id: "tok_dev_1", revokedAt: Date.now() },
          };
        },
      },
    });

    await app.waitFor("id:input-server-url");

    // Public HTTP should be rejected client-side without issuing network requests
    await app.type("id:input-server-url", "http://reader.example.com");
    await app.type("id:input-username", "owner");
    await app.type("id:input-password", "secret-pass");
    await app.press("id:btn-login-submit");
    await app.waitFor("id:login-error");
    expect(app.texts("id:login-error")[0]).toContain("HTTPS");
    expect(app.requests().length).toBe(0);

    // Fix server URL (including trailing /api to verify normalization) and submit
    await app.clear("id:input-server-url");
    await app.type("id:input-server-url", `${TEST_SERVER}/api/`);
    await app.press("id:btn-login-submit");

    await app.waitFor("id:bookshelf-screen");
    expect(app.shows("id:readonly-banner")).toBe(false);
    expect(app.storage()[STORAGE_KEYS.serverUrl]).toBe(TEST_SERVER);
    expect(app.storage()[STORAGE_KEYS.authToken]).toBe(FAKE_DEV_TOKEN);

    await app.waitFor("id:book-card-books/");
    expect(app.texts()).toContain("books");

    // Logout must call POST /api/auth/token/revoke and wipe local token while keeping serverUrl
    await app.press("id:btn-logout");
    await app.waitFor("id:input-server-url");
    expect(revokeAuthHeader).toBe(`Bearer ${FAKE_DEV_TOKEN}`);
    expect(app.storage()[STORAGE_KEYS.authToken]).toBeUndefined();
    expect(app.storage()[STORAGE_KEYS.serverUrl]).toBe(TEST_SERVER);
  });

  test("PAT login rejects clip scope and enters read-only mode for read scope", async () => {
    const app = await open("./App.tsx", {
      network: {
        [`GET ${TEST_SERVER}/api/auth/me`]: (req) => {
          const auth = req.headers.authorization;
          if (auth === `Bearer ${FAKE_CLIP_PAT}`) {
            return {
              status: 200,
              body: {
                authenticated: true,
                username: "owner",
                role: "owner",
                authKind: "bearer",
                scope: "clip",
                tokenId: "tok_clip",
                tokenName: "Web Clipper",
              },
            };
          }
          if (auth === `Bearer ${FAKE_READ_PAT}`) {
            return {
              status: 200,
              body: {
                authenticated: true,
                username: "owner",
                role: "owner",
                authKind: "bearer",
                scope: "read",
                tokenId: "tok_read",
                tokenName: "iPad Reader",
                features: { ai: false, aiVision: false },
              },
            };
          }
          return { status: 401, body: { error: "Unauthorized" } };
        },
        [`GET ${TEST_SERVER}/api/tree*`]: () => ({
          status: 200,
          body: { prefix: "", folders: [], files: [], truncated: false },
        }),
        [`GET ${TEST_SERVER}/api/progress*`]: () => ({
          status: 200,
          body: { entries: [], progress: null },
        }),
      },
    });

    await app.waitFor("id:mode-pat");
    await app.press("id:mode-pat");
    await app.type("id:input-server-url", TEST_SERVER);
    await app.type("id:input-pat", FAKE_CLIP_PAT);
    await app.press("id:btn-login-submit");

    await app.waitFor("id:login-error");
    expect(app.texts("id:login-error")[0]).toContain("clip");
    expect(app.storage()[STORAGE_KEYS.authToken]).toBeUndefined();

    // Switch to read-scoped PAT
    await app.clear("id:input-pat");
    await app.type("id:input-pat", FAKE_READ_PAT);
    await app.press("id:btn-login-submit");

    await app.waitFor("id:readonly-banner");
    expect(app.texts("id:readonly-banner")[0]).toContain("只读模式");
    expect(app.storage()[STORAGE_KEYS.authToken]).toBe(FAKE_READ_PAT);
    // Read-only mode must hide Upload button
    expect(app.shows("id:btn-open-upload")).toBe(false);
  });

  test("503 on boot preserves local token and recovers on retry", async () => {
    let meAttempts = 0;

    const app = await open("./App.tsx", {
      storage: {
        [STORAGE_KEYS.serverUrl]: TEST_SERVER,
        [STORAGE_KEYS.authToken]: FAKE_DEV_TOKEN,
      },
      network: {
        [`GET ${TEST_SERVER}/api/auth/me`]: () => {
          meAttempts += 1;
          if (meAttempts === 1) {
            return {
              status: 503,
              body: { error: "Token store temporarily unavailable" },
            };
          }
          return {
            status: 200,
            body: {
              authenticated: true,
              username: "owner",
              role: "owner",
              authKind: "bearer",
              scope: "full",
              tokenId: "tok_dev_1",
              tokenName: "Saved Mac",
              features: { ai: true, aiVision: false },
            },
          };
        },
        [`GET ${TEST_SERVER}/api/tree*`]: () => ({
          status: 200,
          body: { prefix: "", folders: [], files: [], truncated: false },
        }),
        [`GET ${TEST_SERVER}/api/progress*`]: () => ({
          status: 200,
          body: { entries: [], progress: null },
        }),
      },
    });

    await app.waitFor("id:degraded-banner");
    expect(app.storage()[STORAGE_KEYS.authToken]).toBe(FAKE_DEV_TOKEN);

    await app.press("id:btn-retry-auth");
    await app.waitFor("id:bookshelf-screen");
    expect(app.storage()[STORAGE_KEYS.authToken]).toBe(FAKE_DEV_TOKEN);
  });

  test("401 on boot clears invalid token and shows login screen", async () => {
    const app = await open("./App.tsx", {
      storage: {
        [STORAGE_KEYS.serverUrl]: TEST_SERVER,
        [STORAGE_KEYS.authToken]: FAKE_DEV_TOKEN,
      },
      network: {
        [`GET ${TEST_SERVER}/api/auth/me`]: () => ({
          status: 401,
          body: { error: "Token revoked" },
        }),
      },
    });

    await app.waitFor("id:login-error");
    expect(app.storage()[STORAGE_KEYS.authToken]).toBeUndefined();
    expect(app.storage()[STORAGE_KEYS.serverUrl]).toBe(TEST_SERVER);
  });

  test("theme switcher persists preference to storage", async () => {
    const app = await open("./App.tsx");
    await app.waitFor("id:theme-dark");
    await app.press("id:theme-dark");
    await app.waitUntil(
      () => app.storage()[STORAGE_KEYS.themePref] === "dark",
    );
    await app.press("id:theme-light");
    await app.waitUntil(
      () => app.storage()[STORAGE_KEYS.themePref] === "light",
    );
  });
});

describe("M1 bookshelf & reader workflows", () => {
  test("opens folder book into Markdown reader with desktop sidebar, TOC, and settings", async () => {
    const app = await open("./App.tsx", {
      width: 1120,
      height: 780,
      storage: {
        [STORAGE_KEYS.serverUrl]: TEST_SERVER,
        [STORAGE_KEYS.authToken]: FAKE_DEV_TOKEN,
      },
      network: {
        [`GET ${TEST_SERVER}/api/auth/me`]: () => ({
          status: 200,
          body: {
            authenticated: true,
            username: "owner",
            role: "owner",
            authKind: "bearer",
            scope: "full",
            features: { ai: true, aiVision: true },
          },
        }),
        [`GET ${TEST_SERVER}/api/tree*`]: (req) => {
          if (req.url.includes("prefix=distributed")) {
            return {
              status: 200,
              body: {
                prefix: "distributed/",
                folders: [],
                files: [
                  { name: "raft.md", path: "distributed/raft.md", size: 320 },
                  { name: "notes.txt", path: "distributed/notes.txt", size: 42 },
                ],
                truncated: false,
              },
            };
          }
          return {
            status: 200,
            body: {
              prefix: "",
              folders: [{ name: "distributed", path: "distributed/" }],
              files: [],
              truncated: false,
            },
          };
        },
        [`GET ${TEST_SERVER}/api/progress*`]: () => ({
          status: 200,
          body: { entries: [], progress: null },
        }),
        [`GET ${TEST_SERVER}/api/annotations*`]: () => ({
          status: 200,
          body: { annotations: [] },
        }),
        [`GET ${TEST_SERVER}/api/qa*`]: () => ({
          status: 200,
          body: { entries: [] },
        }),
        [`GET ${TEST_SERVER}/api/translations*`]: () => ({
          status: 200,
          body: { items: {}, promptVersion: 1, job: null },
        }),
        [`GET ${TEST_SERVER}/api/file*`]: (req) => {
          if (req.url.includes("notes.txt")) {
            return {
              status: 200,
              headers: { "content-type": "text/plain; charset=utf-8" },
              body: "Plain text note line 1\nLine 2",
            };
          }
          return {
            status: 200,
            headers: { "content-type": "text/markdown; charset=utf-8" },
            body: SAMPLE_MD,
          };
        },
      },
    });

    await app.waitFor("id:book-card-distributed/");
    await app.press("id:book-card-distributed/");

    await app.waitFor("id:reader-screen");
    await app.waitFor("id:md-frontmatter");
    expect(app.shows("id:desktop-sidebar")).toBe(true);
    expect(app.texts()).toContain("Raft 论文导读");
    expect(app.texts("id:reader-title")[0]).toBe("raft.md");

    // Open TOC and verify headings
    await app.press("id:btn-toggle-toc");
    await app.waitFor("id:toc-item-introduction");
    expect(app.shows("id:toc-item-leader-election")).toBe(true);

    // Navigate to next sibling plain-text file
    await app.press("id:btn-next-chapter");
    await app.waitFor("id:plaintext-body");
    expect(app.texts("id:plaintext-body")[0]).toContain("Plain text note line 1");

    // Return to bookshelf
    await app.press("id:btn-reader-back");
    await app.waitFor("id:bookshelf-screen");
  });
});

describe("M2 + M3 feature integration (bilingual, clips, annotations, AI SSE, upload, URL scheme)", () => {
  test("bilingual toggle translates segments via /api/translations/batch and AI Ask streams SSE", async () => {
    let batchCalled = false;
    let qaSaved = false;

    const app = await open("./App.tsx", {
      width: 1120,
      height: 780,
      storage: {
        [STORAGE_KEYS.serverUrl]: TEST_SERVER,
        [STORAGE_KEYS.authToken]: FAKE_DEV_TOKEN,
      },
      network: {
        [`GET ${TEST_SERVER}/api/auth/me`]: () => ({
          status: 200,
          body: {
            authenticated: true,
            username: "owner",
            role: "owner",
            authKind: "bearer",
            scope: "full",
            features: { ai: true, aiVision: true },
          },
        }),
        [`GET ${TEST_SERVER}/api/tree*`]: () => ({
          status: 200,
          body: {
            prefix: "",
            folders: [],
            files: [{ name: "raft.md", path: "raft.md", size: 220 }],
            truncated: false,
          },
        }),
        [`GET ${TEST_SERVER}/api/progress*`]: () => ({
          status: 200,
          body: { entries: [], progress: null },
        }),
        [`GET ${TEST_SERVER}/api/file*`]: () => ({
          status: 200,
          headers: { "content-type": "text/markdown; charset=utf-8" },
          body: SAMPLE_MD,
        }),
        [`GET ${TEST_SERVER}/api/annotations*`]: () => ({
          status: 200,
          body: { annotations: [] },
        }),
        [`GET ${TEST_SERVER}/api/qa*`]: () => ({
          status: 200,
          body: { entries: [] },
        }),
        [`GET ${TEST_SERVER}/api/translations*`]: () => ({
          status: 200,
          body: { items: {}, promptVersion: 1, job: null },
        }),
        [`POST ${TEST_SERVER}/api/translations/batch`]: (req) => {
          batchCalled = true;
          const body = JSON.parse(req.body ?? "{}") as {
            items: Array<{ hash: string; text: string }>;
          };
          const translations: Record<string, string> = {};
          for (const item of body.items) {
            translations[item.hash] = `【译】${item.text}`;
          }
          return {
            status: 200,
            body: { translations, failed: [], cached: [] },
          };
        },
        [`POST ${TEST_SERVER}/api/ai/ask`]: () => ({
          status: 200,
          headers: { "content-type": "text/event-stream; charset=utf-8" },
          body: [
            'data: {"delta":"Raft 通过领导者选举"}\n\n',
            'data: {"delta":"与日志复制保证一致性。"}\n\n',
            'data: {"done":true}\n\n',
          ].join(""),
        }),
        [`POST ${TEST_SERVER}/api/qa`]: (req) => {
          qaSaved = true;
          const body = JSON.parse(req.body ?? "{}") as {
            question: string;
            answer: string;
          };
          return {
            status: 201,
            body: {
              entry: {
                id: "qa-1",
                docPath: "raft.md",
                targetType: "text",
                blockAnchor: "",
                startOffset: 0,
                endOffset: 0,
                quote: "",
                assetKey: "",
                question: body.question,
                answer: body.answer,
                createdAt: Date.now(),
              },
            },
          };
        },
      },
    });

    await app.waitFor("id:book-card-raft.md");
    await app.press("id:book-card-raft.md");
    await app.waitFor("id:btn-toggle-translate");
    expect(app.shows("id:translation-bar")).toBe(false);
    await app.press("id:btn-toggle-translate");
    await app.waitFor("id:translation-bar");

    // Switch to bilingual mode -> triggers /api/translations/batch and displays translations
    await app.press("id:tr-mode-bilingual");
    await app.waitUntil(
      () =>
        batchCalled &&
        app.texts().some((t) => t.includes("【译】Raft is a consensus algorithm")),
    );

    // Open AI Ask Sheet, send question, receive streamed SSE reply, and save Q&A
    await app.press("id:btn-toggle-ask");
    await app.waitFor("id:ask-input");
    await app.type("id:ask-input", "Raft 的核心机制是什么？");
    await app.press("id:btn-ask-send");

    await app.waitFor("id:ask-answer-0");
    await app.press("id:btn-save-qa-0");
    await app.waitUntil(() => qaSaved);
  });

  test("clips library, annotations tab, native file upload, and anyreader:// URL scheme clipping work", async () => {
    let uploadedPath: string | null = null;
    let clippedUrls: string[] = [];

    const app = await open("./App.tsx", {
      width: 1120,
      height: 780,
      storage: {
        [STORAGE_KEYS.serverUrl]: TEST_SERVER,
        [STORAGE_KEYS.authToken]: FAKE_DEV_TOKEN,
      },
      network: {
        [`GET ${TEST_SERVER}/api/auth/me`]: () => ({
          status: 200,
          body: {
            authenticated: true,
            username: "owner",
            role: "owner",
            authKind: "bearer",
            scope: "full",
            features: { ai: true, aiVision: true },
          },
        }),
        [`GET ${TEST_SERVER}/api/tree*`]: () => ({
          status: 200,
          body: { prefix: "", folders: [], files: [], truncated: false },
        }),
        [`GET ${TEST_SERVER}/api/progress*`]: () => ({
          status: 200,
          body: { entries: [], progress: null },
        }),
        [`PUT ${TEST_SERVER}/api/upload*`]: (req) => {
          uploadedPath = req.url;
          return {
            status: 200,
            body: { ok: true, path: "notes/picked.md", size: 14 },
          };
        },
        [`GET ${TEST_SERVER}/api/clips*`]: () => ({
          status: 200,
          body: {
            clips: [
              {
                id: "clip-1",
                sourceUrl: "https://example.com/article",
                title: "Deep Dive into NSH",
                status: "ready",
                filePath: "剪藏/Deep Dive into NSH.md",
                createdAt: Date.now(),
                updatedAt: Date.now(),
                error: "",
                warnings: [],
                images: [],
                archivedAt: null,
                tags: ["Rust"],
              },
            ],
            counts: { active: 1, archived: 0 },
            tags: [{ name: "Rust", count: 1 }],
          },
        }),
        [`POST ${TEST_SERVER}/api/clips`]: (req) => {
          const body = JSON.parse(req.body ?? "{}") as { url: string };
          clippedUrls.push(body.url);
          return {
            status: 201,
            body: {
              created: true,
              clip: {
                id: "clip-2",
                sourceUrl: body.url,
                title: body.url,
                status: "queued",
                filePath: "",
                createdAt: Date.now(),
                updatedAt: Date.now(),
                error: "",
                warnings: [],
                images: [],
                archivedAt: null,
                tags: [],
              },
            },
          };
        },
        [`GET ${TEST_SERVER}/api/annotations*`]: () => ({
          status: 200,
          body: {
            annotations: [
              {
                id: "ann-1",
                docPath: "raft.md",
                docKind: "markdown",
                targetType: "text",
                blockAnchor: "block-1",
                startOffset: 0,
                endOffset: 10,
                quote: "Raft quote",
                prefix: "",
                suffix: "",
                assetKey: "",
                color: "yellow",
                note: "重点",
                qa: [],
                createdAt: Date.now(),
                updatedAt: Date.now(),
              },
            ],
          },
        }),
      },
    });

    await app.waitFor("id:bookshelf-screen");

    // 1. Native File Picker Upload
    app.onPick(() => [
      {
        name: "picked.md",
        type: "text/markdown",
        data: new TextEncoder().encode("# Picked File\n"),
      },
    ]);
    await app.press("id:btn-open-upload");
    await app.waitFor("id:upload-sheet");
    await app.type("id:upload-folder-input", "notes");
    await app.press("id:btn-pick-upload");
    await app.waitUntil(() => uploadedPath !== null);
    expect(uploadedPath).toContain("notes%2Fpicked.md");
    await app.press("id:btn-close-upload");

    // 2. Clips Library Tab
    await app.press("id:tab-clips");
    await app.waitFor("id:clip-card-clip-1");
    expect(app.texts()).toContain("Deep Dive into NSH");

    // 3. Annotations Tab + Export Markdown to Clipboard
    await app.press("id:tab-annotations");
    await app.waitFor("id:global-ann-ann-1");
    await app.press("id:btn-export-all-anns");
    await app.waitUntil(() => (app.clipboard() ?? "").includes("> Raft quote"));

    // 4. System URL Scheme Share Clip (`anyreader://clip?url=...`)
    await app.openWithUrl(
      "anyreader://clip?url=https%3A%2F%2Fblog.rust-lang.org%2Fpost",
    );
    await app.waitUntil(() =>
      clippedUrls.includes("https://blog.rust-lang.org/post"),
    );
  });
});
