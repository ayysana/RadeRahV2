import { apiUrl } from "./api";

/**
 * SpotPlayer web player (https://spotplayer.ir/help/api → "web player").
 * The script is loaded on demand on the learner page only; it is never bundled.
 * Session cookie sync goes through our own `/api/v1/spotx` route (see apps/api/src/spotplayer).
 */
export const SPOT_COOKIE_NAME = "raderah_sp";
export const SPOT_APP_API_SRC =
  "https://app.spotplayer.ir/assets/js/app-api.js?7ac1be27d53a2096e34d602f96f66747";

export interface SpotPlayerHandle {
  Open(key: string, course?: string, item?: string): Promise<void>;
  Stop(): Promise<void>;
  Hide(): Promise<void>;
}

declare global {
  interface Window {
    SpotPlayer?: new (el: HTMLElement, cookieUrl: string, side: boolean, cookieName?: string) => SpotPlayerHandle;
  }
}

let loading: Promise<void> | null = null;

/** Loads app-api.js once; resolves when `window.SpotPlayer` is available. */
export function loadSpotPlayer(): Promise<void> {
  if (typeof window !== "undefined" && window.SpotPlayer) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SPOT_APP_API_SRC;
    script.async = true;
    script.onload = () => (window.SpotPlayer ? resolve() : reject(new Error("player api missing")));
    script.onerror = () => {
      loading = null;
      reject(new Error("player script failed to load"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Creates the player bound to our cookie-sync route; the caller awaits `Open(key, course, item)`. */
export async function createPlayer(el: HTMLElement): Promise<SpotPlayerHandle> {
  await loadSpotPlayer();
  const Ctor = window.SpotPlayer!;
  return new Ctor(el, apiUrl("spotx"), false, SPOT_COOKIE_NAME);
}
