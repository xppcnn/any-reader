#!/usr/bin/env node
/**
 * Publishes a signed NSH OTA bytecode package (`.nshpkg`) and signed `latest.json`
 * ready for GitHub Releases (`xppcnn/any-reader`).
 *
 * Usage:
 *   node scripts/publish-ota.mjs --build 2 [--version 0.1.1] [--notes "更新说明"] [--tag v0.1.1-b2] [--upload]
 *
 * Prerequisites:
 *   - Signing keys in `clients/nsh/.keys/` (`release.secret`, `release.cert`, `manifest.secret`)
 *   - `gh` CLI authenticated when using `--upload`
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cargoBin = path.join(os.homedir(), ".cargo", "bin");
const childEnv = {
  ...process.env,
  PATH: process.env.PATH?.includes(cargoBin)
    ? process.env.PATH
    : `${cargoBin}:${process.env.PATH ?? ""}`,
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");
const keysDir = path.join(appDir, ".keys");
const outDir = path.join(appDir, ".nsh", "ota-release");

const args = process.argv.slice(2);
function getFlag(name, fallback = null) {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return fallback;
}
const hasFlag = (name) => args.includes(name);

const nshJson = JSON.parse(
  fs.readFileSync(path.join(appDir, "nsh.json"), "utf8"),
);
const repo = nshJson.updater?.github ?? "xppcnn/any-reader";
const appId = nshJson.id ?? "com.anyreader.nsh";
const version = getFlag("--version", nshJson.version ?? "0.1.0");
const buildNum = Number(getFlag("--build", String((nshJson.build ?? 1) + 1)));
const tag = getFlag("--tag", `nsh-v${version}-b${buildNum}`);
const notesText = getFlag("--notes", `Any Reader OTA 热更新 v${version} (build ${buildNum})`);
const shouldUpload = hasFlag("--upload");

if (!Number.isInteger(buildNum) || buildNum <= 0) {
  console.error("Invalid --build number");
  process.exit(1);
}

const releaseSecret = path.join(keysDir, "release.secret");
const releaseCert = path.join(keysDir, "release.cert");
const manifestSecret = path.join(keysDir, "manifest.secret");
const rootPub = path.join(keysDir, "root.pub");

for (const reqFile of [releaseSecret, releaseCert, manifestSecret, rootPub]) {
  if (!fs.existsSync(reqFile)) {
    console.error(`Missing signing key file: ${reqFile}`);
    process.exit(1);
  }
}

fs.mkdirSync(outDir, { recursive: true });
const pkgPath = path.join(outDir, `${appId}-${buildNum}.nshpkg`);
const notesPath = path.join(outDir, "notes.md");
fs.writeFileSync(notesPath, `${notesText}\n`, "utf8");

console.log(`1/3 Building & signing OTA package (v${version}, build ${buildNum})...`);
execFileSync(
  "nsh",
  [
    "publish",
    "--key",
    releaseSecret,
    "--cert",
    releaseCert,
    "--app-version",
    version,
    "--build",
    String(buildNum),
    "-o",
    pkgPath,
  ],
  { cwd: appDir, env: childEnv, stdio: "inherit" },
);

console.log("2/3 Verifying signed package against root.pub...");
execFileSync("nsh", ["verify", "--root", rootPub, pkgPath], {
  cwd: appDir,
  stdio: "inherit",
});

const baseUrl = `https://github.com/${repo}/releases/download/${tag}`;
console.log(`3/3 Writing signed latest.json (baseUrl=${baseUrl})...`);
execFileSync(
  "nsh",
  [
    "update-manifest",
    "--entry",
    appDir,
    "--key",
    manifestSecret,
    "--package",
    pkgPath,
    "--notes",
    notesPath,
    "--base-url",
    baseUrl,
    "-o",
    outDir,
  ],
  { cwd: appDir, env: childEnv, stdio: "inherit" },
);

const manifestPath = path.join(outDir, "latest.json");
const manifestSigPath = path.join(outDir, "latest.json.sig");
const uploadFiles = [manifestPath, pkgPath, notesPath].filter((p) =>
  fs.existsSync(p),
);
if (fs.existsSync(manifestSigPath)) uploadFiles.push(manifestSigPath);

console.log("\nOTA artifacts ready:");
for (const f of uploadFiles) {
  const sizeKb = (fs.statSync(f).size / 1024).toFixed(1);
  console.log(`  - ${f} (${sizeKb} KB)`);
}

if (shouldUpload) {
  console.log(`\nPublishing GitHub Release ${tag} to ${repo}...`);
  execFileSync(
    "gh",
    [
      "release",
      "create",
      tag,
      ...uploadFiles,
      "--repo",
      repo,
      "--title",
      `Any Reader NSH v${version} (build ${buildNum})`,
      "--notes",
      notesText,
      "--latest",
    ],
    { cwd: appDir, env: childEnv, stdio: "inherit" },
  );
  console.log("OTA release published! Installed apps can now hot-update from Settings.");
} else {
  console.log("\nTo publish to GitHub Releases, run:");
  console.log(
    `  gh release create ${tag} ${uploadFiles.map((f) => `"${f}"`).join(" ")} --repo ${repo} --title "Any Reader NSH v${version} (build ${buildNum})" --notes "${notesText}" --latest`,
  );
}
