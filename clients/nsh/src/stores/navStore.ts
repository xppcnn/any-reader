import { computed, signal, windowSize } from "nsh";
import { createNavStack } from "nsh/base";

export type PrimaryTab = "bookshelf" | "clips" | "annotations";
export type AppRoute = PrimaryTab | "reader";
export type StackRoute = { kind: "tabs" } | { kind: "reader" };

export const activeRoute = signal<AppRoute>("bookshelf");
export const lastPrimaryTab = signal<PrimaryTab>("bookshelf");
export const navStack = createNavStack<StackRoute>([{ kind: "tabs" }]);

export const sidebarOpen = signal<boolean>(true);
export const tocOpen = signal<boolean>(false);
export const settingsOpen = signal<boolean>(false);
export const uploadOpen = signal<boolean>(false);
export const askOpen = signal<boolean>(false);
export const annotationsDrawerOpen = signal<boolean>(false);
export const translationBarOpen = signal<boolean>(false);

/** Desktop layout threshold (>= 840 pt width: three-pane workspace; < 840 pt: mobile stack + sheets). */
export const isDesktop = computed(() => windowSize().width >= 840);

function closeReaderOverlays(): void {
  tocOpen.set(false);
  askOpen.set(false);
  annotationsDrawerOpen.set(false);
  translationBarOpen.set(false);
}

export function navigateToTab(tab: PrimaryTab): void {
  lastPrimaryTab.set(tab);
  activeRoute.set(tab);
  closeReaderOverlays();
  if (navStack.routes().length > 1) {
    navStack.popToRoot();
  }
}

export function navigateToReader(): void {
  activeRoute.set("reader");
  const routes = navStack.routes();
  if (routes[routes.length - 1]?.kind !== "reader") {
    navStack.push({ kind: "reader" });
  }
}

export function syncReaderPopped(): void {
  closeReaderOverlays();
  if (activeRoute() === "reader") {
    activeRoute.set(lastPrimaryTab());
  }
}

export function syncStackRoutes(routes: readonly StackRoute[]): void {
  const top = routes[routes.length - 1];
  if (!top || top.kind === "tabs") {
    syncReaderPopped();
  } else if (top.kind === "reader") {
    activeRoute.set("reader");
  }
}

export function navigateBackFromReader(): void {
  closeReaderOverlays();
  activeRoute.set(lastPrimaryTab());
  if (navStack.routes().length > 1) {
    navStack.pop();
  }
}

export function resetNavState(): void {
  closeReaderOverlays();
  settingsOpen.set(false);
  uploadOpen.set(false);
  lastPrimaryTab.set("bookshelf");
  activeRoute.set("bookshelf");
  navStack.setRoutes([{ kind: "tabs" }]);
}
