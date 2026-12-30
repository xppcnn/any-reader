import { appInfo, openUrl, signal } from "nsh";
import {
  checkForPackage,
  checkForUpdate,
  downloadPackage,
  downloadUpdate,
  installAndRestart,
  restartToPackage,
  runningPackage,
  shellInfo,
  type AppUpdate,
  type PackageUpdate,
  type RunningPackage,
  type ShellInfo,
  type UpdateProgress,
} from "nsh/updater";

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "up_to_date"
  | "package_available"
  | "shell_available"
  | "downloading"
  | "applying"
  | "dev_mode"
  | "error";

export interface UpdaterAdapter {
  isDevelopment(): boolean;
  getShellInfo(): ShellInfo;
  getRunningPackage(): RunningPackage | null;
  checkForPackage(): Promise<PackageUpdate | null>;
  downloadPackage(
    onProgress?: (p: UpdateProgress) => void,
  ): Promise<void>;
  restartToPackage(): Promise<void>;
  checkForUpdate(): Promise<AppUpdate | null>;
  downloadUpdate(
    onProgress?: (p: UpdateProgress) => void,
  ): Promise<void>;
  installAndRestart(): Promise<void>;
  openUrl(url: string): Promise<void>;
}

const defaultAdapter: UpdaterAdapter = {
  isDevelopment() {
    try {
      return Boolean(appInfo().development);
    } catch {
      return true;
    }
  },
  getShellInfo() {
    try {
      return shellInfo();
    } catch {
      return {
        version: "0.1.0",
        build: 1,
        nshVersion: "0.12.0",
        packages: false,
      };
    }
  },
  getRunningPackage() {
    try {
      return runningPackage();
    } catch {
      return null;
    }
  },
  checkForPackage: () => checkForPackage(),
  downloadPackage: (onProgress) => downloadPackage(onProgress),
  restartToPackage: () => restartToPackage(),
  checkForUpdate: () => checkForUpdate(),
  downloadUpdate: (onProgress) => downloadUpdate(onProgress),
  installAndRestart: () => installAndRestart(),
  openUrl: async (url) => {
    await openUrl(url);
  },
};

let adapter: UpdaterAdapter = defaultAdapter;

/** Replaces the updater backend in unit tests. Pass `null` to restore real `nsh/updater`. */
export function setUpdaterAdapterForTest(next: UpdaterAdapter | null): void {
  adapter = next ?? defaultAdapter;
}

export const updaterStatus = signal<UpdaterStatus>("idle");
export const availablePackage = signal<PackageUpdate | null>(null);
export const availableShellUpdate = signal<AppUpdate | null>(null);
export const updaterError = signal<string | null>(null);
export const updaterProgress = signal<{
  received: number;
  total: number | null;
}>({ received: 0, total: null });
export const updateBannerDismissed = signal<boolean>(false);

export function resetUpdaterState(): void {
  updaterStatus.set("idle");
  availablePackage.set(null);
  availableShellUpdate.set(null);
  updaterError.set(null);
  updaterProgress.set({ received: 0, total: null });
  updateBannerDismissed.set(false);
}

export function currentRuntimeSummary(): {
  version: string;
  build: number;
  nshVersion: string;
  isHotPackage: boolean;
  otaCapable: boolean;
  isDev: boolean;
} {
  const shell = adapter.getShellInfo();
  const pkg = adapter.getRunningPackage();
  return {
    version: pkg?.version ?? shell.version ?? "0.1.0",
    build: pkg?.build ?? shell.build ?? 1,
    nshVersion: shell.nshVersion || "0.12.0",
    isHotPackage: Boolean(pkg),
    otaCapable: Boolean(shell.packages),
    isDev: adapter.isDevelopment(),
  };
}

export function downloadPercent(): number {
  const { received, total } = updaterProgress();
  if (!total || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((received / total) * 100)));
}

/**
 * Checks GitHub Releases (`latest.json`) for:
 * 1. A signed `.nshpkg` OTA bytecode hot update (`checkForPackage`) — preferred (~500 KB, no reinstall)
 * 2. A full app shell update (`checkForUpdate`) — when native Rust or NSH runtime changed
 */
export async function checkUpdates(
  options: { silent?: boolean } = {},
): Promise<void> {
  const cur = updaterStatus();
  if (cur === "checking" || cur === "downloading" || cur === "applying") {
    return;
  }

  if (adapter.isDevelopment()) {
    if (!options.silent) {
      updaterStatus.set("dev_mode");
      updaterError.set(null);
    }
    return;
  }

  updaterStatus.set("checking");
  updaterError.set(null);
  availablePackage.set(null);
  availableShellUpdate.set(null);

  try {
    const pkg = await adapter.checkForPackage().catch(() => null);
    if (pkg) {
      availablePackage.set(pkg);
      updateBannerDismissed.set(false);
      updaterStatus.set("package_available");
      return;
    }

    const shellUpd = await adapter.checkForUpdate();
    if (shellUpd) {
      availableShellUpdate.set(shellUpd);
      updateBannerDismissed.set(false);
      updaterStatus.set("shell_available");
      return;
    }

    updaterStatus.set("up_to_date");
  } catch (err) {
    if (options.silent) {
      updaterStatus.set("idle");
      return;
    }
    updaterStatus.set("error");
    updaterError.set(
      err instanceof Error && err.message
        ? err.message
        : "检查更新失败，请检查网络连接",
    );
  }
}

export async function applyPackageUpdate(): Promise<void> {
  if (!availablePackage()) return;
  updaterStatus.set("downloading");
  updaterError.set(null);
  updaterProgress.set({
    received: 0,
    total: availablePackage()?.size ?? null,
  });

  try {
    await adapter.downloadPackage((p) => {
      updaterProgress.set({
        received: p.received,
        total: p.total ?? availablePackage()?.size ?? null,
      });
    });
    updaterStatus.set("applying");
    await adapter.restartToPackage();
  } catch (err) {
    updaterStatus.set("error");
    updaterError.set(
      err instanceof Error && err.message
        ? err.message
        : "热更新下载或应用失败",
    );
  }
}

export async function applyShellUpdate(): Promise<void> {
  const upd = availableShellUpdate();
  if (!upd) return;
  if (!upd.canInstall) {
    await adapter.openUrl(upd.url).catch(() => {});
    return;
  }

  updaterStatus.set("downloading");
  updaterError.set(null);
  updaterProgress.set({ received: 0, total: null });

  try {
    await adapter.downloadUpdate((p) => {
      updaterProgress.set({
        received: p.received,
        total: p.total ?? null,
      });
    });
    updaterStatus.set("applying");
    await adapter.installAndRestart();
  } catch (err) {
    updaterStatus.set("error");
    updaterError.set(
      err instanceof Error && err.message
        ? err.message
        : "安装整包更新失败",
    );
  }
}
