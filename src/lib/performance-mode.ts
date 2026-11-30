export const IS_DEVELOPMENT_BUILD = import.meta.env.MODE === "development";
export const IS_DATA_DIRECTORY_ISOLATED = IS_DEVELOPMENT_BUILD;
/**
 * Non-production builds (`npm run tauri:dev` / `npm run dev`).
 *
 * Rollup only folds `import.meta.env.MODE !== "production"` when the literal
 * appears directly at a dynamic-import gating site, so `App.tsx` inlines the
 * literal where it loads the Debug page and Floating HUD chunks.
 */
export const IS_DEBUG_BUILD = import.meta.env.MODE !== "production";

const CUSTOM_DATA_DIRECTORY_KEY = "media-logger-data-directory";

/**
 * Runs before providers mount so an isolated development build cannot inherit
 * or retain a path to a real library and marks the document root for dev CSS.
 */
export function prepareIsolatedBuildEnvironment(): void {
  if (!IS_DATA_DIRECTORY_ISOLATED) return;

  localStorage.removeItem(CUSTOM_DATA_DIRECTORY_KEY);
  document.documentElement.setAttribute("data-development-build", "true");
}
