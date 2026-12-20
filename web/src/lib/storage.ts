// Token storage behind one interface. On Capacitor, swap this for
// @capacitor/preferences (or secure storage); on Electron, for safeStorage via IPC.
export const TOKEN_KEY = "konvo.token";
const KEY = TOKEN_KEY;

export const tokenStore = {
  get(): string | null {
    try { return localStorage.getItem(KEY); } catch { return null; }
  },
  set(token: string) {
    try { localStorage.setItem(KEY, token); } catch { /* private mode */ }
  },
  clear() {
    try { localStorage.removeItem(KEY); } catch { /* private mode */ }
  },
};
