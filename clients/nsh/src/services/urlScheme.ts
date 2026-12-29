import { UrlScheme } from "nsh";
import { extractSharedUrls } from "../../../../src/shared/clips";
import { authSession } from "../stores/authStore";
import { submitNewClip } from "../stores/clipsStore";
import { navigateToTab } from "../stores/navStore";

/**
 * Handles OS URL scheme & share-extension deep links (e.g. `anyreader://clip?url=https://...`).
 * Automatically creates clips when authenticated with write permission.
 */
export function registerClipUrlSchemeHandler(): () => void {
  return UrlScheme.on("open", ({ url }) => {
    const session = authSession();
    if (!session || session.readOnly) return;
    try {
      const parsed = new URL(url);
      const urls = extractSharedUrls(parsed.searchParams);
      if (urls.length === 0) return;
      navigateToTab("clips");
      for (const target of urls) {
        void submitNewClip(target);
      }
    } catch {
      // ignore invalid scheme URL
    }
  });
}
