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
