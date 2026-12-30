import { computed, signal, windowSize } from "nsh";

export type PrimaryTab = "bookshelf" | "clips" | "annotations";
export type AppRoute = PrimaryTab | "reader";

export const activeRoute = signal<AppRoute>("bookshelf");
export const lastPrimaryTab = signal<PrimaryTab>("bookshelf");

export const sidebarOpen = signal<boolean>(true);
export const tocOpen = signal<boolean>(false);
export const settingsOpen = signal<boolean>(false);
export const uploadOpen = signal<boolean>(false);
export const askOpen = signal<boolean>(false);
export const annotationsDrawerOpen = signal<boolean>(false);
export const translationBarOpen = signal<boolean>(false);

/** Desktop layout threshold (>= 840 pt width: three-pane workspace; < 840 pt: mobile stack + sheets). */
export const isDesktop = computed(() => windowSize().width >= 840);

export function navigateToTab(tab: PrimaryTab): void {
  lastPrimaryTab.set(tab);
  activeRoute.set(tab);
  tocOpen.set(false);
  askOpen.set(false);
  annotationsDrawerOpen.set(false);
  translationBarOpen.set(false);
}

export function navigateToReader(): void {
  activeRoute.set("reader");
}

export function navigateBackFromReader(): void {
  activeRoute.set(lastPrimaryTab());
  tocOpen.set(false);
  askOpen.set(false);
  annotationsDrawerOpen.set(false);
  translationBarOpen.set(false);
}
