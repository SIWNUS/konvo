// Sign-in helpers: remembered accounts, email typo hints, passkeys.
import { api } from "./api";
import type { Me } from "./types";

// ── remembered accounts ─────────────────────────────────────────────────
export type Recent = { email: string; name: string; id: number };
const RECENT_KEY = "konvo.recent";

export const recent = {
  list(): Recent[] {
    try {
      const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(v) ? v.filter((r) => r && typeof r.email === "string").slice(0, 3) : [];
    } catch { return []; }
  },
  remember(me: Pick<Me, "email" | "name" | "id">) {
    const rest = recent.list().filter((r) => r.email !== me.email);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify([{ email: me.email, name: me.name, id: me.id }, ...rest].slice(0, 3))); } catch { /* private mode */ }
  },
  forget(email: string) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent.list().filter((r) => r.email !== email))); } catch { /* private mode */ }
  },
};

// ── email typo hint ─────────────────────────────────────────────────────
const COMMON = ["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "proton.me", "live.com", "protonmail.com"];
// Real domains that sit close to a common one; never "correct" these.
const REAL = new Set(["yahoo.in", "yahoo.co.in", "yahoo.co.uk", "yahoo.fr", "outlook.in", "outlook.co.uk", "hotmail.co.uk",
  "hotmail.fr", "live.in", "live.co.uk", "gmx.com", "me.com", "msn.com", "pm.me", "rediffmail.com", "zoho.com"]);

/** Damerau–Levenshtein (adjacent swaps count as one edit): "gmial" is one slip from "gmail". */
function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

export function suggestEmail(email: string): string | null {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(email.trim().toLowerCase());
  if (!m) return null;
  const [, user, domain] = m;
  if (COMMON.includes(domain) || REAL.has(domain)) return null;
  let best: { d: string; dist: number } | null = null;
  for (const c of COMMON) {
    const dist = editDistance(domain, c);
    if (dist <= 2 && (!best || dist < best.dist)) best = { d: c, dist };
  }
  return best ? `${user}@${best.d}` : null;
}

// ── "open your inbox" shortcut ──────────────────────────────────────────
export function mailProvider(email: string): { name: string; url: string } | null {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  if (domain === "gmail.com" || domain === "googlemail.com") return { name: "Gmail", url: "https://mail.google.com/" };
  if (/^(outlook|hotmail|live|msn)\./.test(domain)) return { name: "Outlook", url: "https://outlook.live.com/mail/" };
  if (/^yahoo\./.test(domain)) return { name: "Yahoo Mail", url: "https://mail.yahoo.com/" };
  if (domain === "icloud.com" || domain === "me.com") return { name: "iCloud Mail", url: "https://www.icloud.com/mail" };
  if (["proton.me", "protonmail.com", "pm.me"].includes(domain)) return { name: "Proton Mail", url: "https://mail.proton.me/" };
  return null;
}

/** Only follow `?next=` to a page inside this app, never to another site. */
export function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.startsWith("/login")) return null;
  return next;
}

// ── passkeys (WebAuthn) ─────────────────────────────────────────────────
export function b64urlToBuf(s: string): ArrayBuffer {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function bufToB64url(buf: ArrayBuffer | null | undefined): string {
  if (!buf) return "";
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Passkeys are tied to the site's domain, so the native shells (file://, capacitor://) can't use them. */
export function passkeysSupported(): boolean {
  const w = window as unknown as { Capacitor?: unknown; electron?: unknown };
  return typeof window.PublicKeyCredential === "function" && window.isSecureContext
    && !w.Capacitor && !w.electron && !navigator.userAgent.includes("Electron");
}

type CreationJSON = {
  challenge: string; user: { id: string; name: string; displayName: string };
  excludeCredentials?: { id: string; type: "public-key" }[];
} & Omit<PublicKeyCredentialCreationOptions, "challenge" | "user" | "excludeCredentials">;
type RequestJSON = { challenge: string; allowCredentials?: { id: string; type: "public-key" }[] }
  & Omit<PublicKeyCredentialRequestOptions, "challenge" | "allowCredentials">;

export class PasskeyCancelled extends Error {}

function asCancel(err: unknown): never {
  if (err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError")) throw new PasskeyCancelled();
  throw err;
}

export async function addPasskey(name?: string) {
  const o = await api<CreationJSON>("/auth/passkeys/register/options/", { method: "POST" });
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        ...o, challenge: b64urlToBuf(o.challenge),
        user: { ...o.user, id: b64urlToBuf(o.user.id) },
        excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({ ...c, id: b64urlToBuf(c.id) })),
      },
    })) as PublicKeyCredential | null;
  } catch (err) { asCancel(err); }
  if (!cred) throw new PasskeyCancelled();
  const r = cred.response as AuthenticatorAttestationResponse;
  return api<import("./types").Passkey>("/auth/passkeys/register/verify/", {
    method: "POST",
    json: {
      name,
      credential: {
        id: cred.id, rawId: bufToB64url(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults(),
        response: {
          clientDataJSON: bufToB64url(r.clientDataJSON), attestationObject: bufToB64url(r.attestationObject),
          transports: r.getTransports?.() ?? [],
        },
      },
    },
  });
}

export async function passkeySignIn(device: string) {
  const { challenge_id, options } = await api<{ challenge_id: string; options: RequestJSON }>(
    "/auth/passkeys/login/options/", { method: "POST" });
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.get({
      publicKey: { ...options, challenge: b64urlToBuf(options.challenge),
        allowCredentials: (options.allowCredentials ?? []).map((c) => ({ ...c, id: b64urlToBuf(c.id) })) },
    })) as PublicKeyCredential | null;
  } catch (err) { asCancel(err); }
  if (!cred) throw new PasskeyCancelled();
  const r = cred.response as AuthenticatorAssertionResponse;
  return api<{ token: string; user: Me }>("/auth/passkeys/login/verify/", {
    method: "POST",
    json: {
      challenge_id, device,
      credential: {
        id: cred.id, rawId: bufToB64url(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults(),
        response: {
          clientDataJSON: bufToB64url(r.clientDataJSON), authenticatorData: bufToB64url(r.authenticatorData),
          signature: bufToB64url(r.signature), userHandle: bufToB64url(r.userHandle),
        },
      },
    },
  });
}
