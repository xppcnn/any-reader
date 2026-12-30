import { describe, expect, test } from "nsh/test";
import {
  applyPackageUpdate,
  applyShellUpdate,
  availablePackage,
  availableShellUpdate,
  checkUpdates,
  currentRuntimeSummary,
  downloadPercent,
  resetUpdaterState,
  setUpdaterAdapterForTest,
  updaterError,
  updaterStatus,
  type UpdaterAdapter,
} from "../src/stores/updaterStore";

function createMockAdapter(
  overrides: Partial<UpdaterAdapter> = {},
): UpdaterAdapter {
  return {
    isDevelopment: () => false,
    getShellInfo: () => ({
      version: "0.1.0",
      build: 1,
      nshVersion: "0.12.0",
      packages: true,
    }),
    getRunningPackage: () => null,
    checkForPackage: async () => null,
    downloadPackage: async () => {},
    restartToPackage: async () => {},
    checkForUpdate: async () => null,
    downloadUpdate: async () => {},
    installAndRestart: async () => {},
    openUrl: async () => {},
    ...overrides,
  };
}

describe("OTA updaterStore (nsh/updater)", () => {
  test("reports dev_mode on manual check during development builds and stays idle on silent check", async () => {
    resetUpdaterState();
    setUpdaterAdapterForTest(
      createMockAdapter({ isDevelopment: () => true }),
    );
    try {
      await checkUpdates({ silent: true });
      expect(updaterStatus()).toBe("idle");

      await checkUpdates({ silent: false });
      expect(updaterStatus()).toBe("dev_mode");
      expect(currentRuntimeSummary().isDev).toBe(true);
    } finally {
      setUpdaterAdapterForTest(null);
      resetUpdaterState();
    }
  });

  test("discovers signed .nshpkg OTA package, reports progress, and restarts into package", async () => {
    resetUpdaterState();
    let restarted = false;
    setUpdaterAdapterForTest(
      createMockAdapter({
        checkForPackage: async () => ({
          version: "0.1.1",
          build: 2,
          notes: "优化移动端布局与翻译条",
          size: 520_000,
        }),
        downloadPackage: async (onProgress) => {
          onProgress?.({ received: 260_000, total: 520_000 });
          expect(downloadPercent()).toBe(50);
          onProgress?.({ received: 520_000, total: 520_000 });
        },
        restartToPackage: async () => {
          restarted = true;
        },
      }),
    );

    try {
      await checkUpdates();
      expect(updaterStatus()).toBe("package_available");
      expect(availablePackage()?.build).toBe(2);

      await applyPackageUpdate();
      expect(downloadPercent()).toBe(100);
      expect(restarted).toBe(true);
      expect(updaterStatus()).toBe("applying");
    } finally {
      setUpdaterAdapterForTest(null);
      resetUpdaterState();
    }
  });

  test("falls back to shell update when no package is available and opens URL if canInstall is false", async () => {
    resetUpdaterState();
    let openedUrl: string | null = null;
    setUpdaterAdapterForTest(
      createMockAdapter({
        checkForUpdate: async () => ({
          version: "0.2.0",
          notes: "升级 NSH 0.13 与新 PDFium",
          url: "https://github.com/xppcnn/any-reader/releases/latest",
          canInstall: false,
          shell: true,
        }),
        openUrl: async (url) => {
          openedUrl = url;
        },
      }),
    );

    try {
      await checkUpdates();
      expect(updaterStatus()).toBe("shell_available");
      expect(availableShellUpdate()?.version).toBe("0.2.0");

      await applyShellUpdate();
      expect(openedUrl).toBe(
        "https://github.com/xppcnn/any-reader/releases/latest",
      );
    } finally {
      setUpdaterAdapterForTest(null);
      resetUpdaterState();
    }
  });

  test("handles network failure gracefully on manual check and suppresses noise on silent check", async () => {
    resetUpdaterState();
    setUpdaterAdapterForTest(
      createMockAdapter({
        checkForUpdate: async () => {
          throw new Error("无法连接 GitHub Releases");
        },
      }),
    );

    try {
      await checkUpdates({ silent: true });
      expect(updaterStatus()).toBe("idle");
      expect(updaterError()).toBeNull();

      await checkUpdates({ silent: false });
      expect(updaterStatus()).toBe("error");
      expect(updaterError()).toContain("GitHub Releases");
    } finally {
      setUpdaterAdapterForTest(null);
      resetUpdaterState();
    }
  });
});
