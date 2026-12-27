import { fetch } from "@tauri-apps/plugin-http";
import { load } from "@tauri-apps/plugin-store";
import { invoke } from "@tauri-apps/api/core";

// These two come from app/.env.local, which git never uploads
export const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "";
export const CLIENT_SECRET = import.meta.env.VITE_GOOGLE_CLIENT_SECRET ?? "";

const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const ABOUT_URL = "https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)";

export const googleReady = CLIENT_ID !== "" && CLIENT_SECRET !== "";
// Phones use Google's own pop-up inside Nyxa (googlePhone.ts), the PC goes through the browser
export const onPhone = navigator.userAgent.includes("Android");

// accessToken is the short pass (1 hour), refreshToken is the long one Nyxa uses to get new short ones
export type GoogleAccount = { name: string; email: string; accessToken: string; refreshToken: string; expiresAt: number };

// What gets written to disk. The short pass isn't worth saving, it'd be dead by next time anyway
type SavedSignIn = { name: string; email: string; refreshToken: string };

// Its own file, not nyxa.json, so your sign-in can never end up in the sync file by accident
const SAVED = "google.json";

// Kept out here, not in the menu, so closing the menu doesn't sign you out
let account: GoogleAccount | null = null;

export function currentAccount() {
  return account;
}

export function setAccount(now: GoogleAccount | null) {
  account = now;
}

// Reads the saved sign-in from last time. No internet needed, the first Drive call gets a fresh pass
export async function restoreSignIn() {
  if (account) return account;
  const store = await load(SAVED);
  const saved = await store.get<SavedSignIn>("account");
  if (saved) account = { ...saved, accessToken: "", expiresAt: 0 };
  return account;
}

export async function saveSignIn(saved: SavedSignIn) {
  const store = await load(SAVED);
  await store.set("account", saved);
  await store.save();
}

export async function signOut() {
  const old = account;
  account = null;
  const store = await load(SAVED);
  await store.delete("account");
  await store.save();
  // Tells Google to kill the long pass too, so a copy of it is useless. If you're offline it just fails, that's fine
  // A phone has no long pass, so it kills the short one
  const pass = old?.refreshToken || old?.accessToken;
  if (pass) {
    const revoked = fetch(REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: pass }).toString(),
    }).catch(() => {});
    // Android kept its own copy of that pass and would hand the dead one back next sign-in, so throw that away too.
    // After the revoke, or the new pass could get killed along with the old one
    if (onPhone) revoked.then(() => forgetPass(pass)).catch(console.error);
  }
}

// Thrown for problems the user can understand, so the button can show the message as it is
export class SignInError extends Error {}

// Throws away the pass Android kept, so the next phonePass gets a new one
export function forgetPass(token: string) {
  return invoke("phone_forget", { token });
}

// First real Drive call, it tells us who signed in
export async function whoIs(accessToken: string) {
  const aboutRes = await fetch(ABOUT_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!aboutRes.ok) throw new Error(`about ${aboutRes.status}: ${await aboutRes.text()}`);
  const { user } = await aboutRes.json();
  return { name: user.displayName as string, email: user.emailAddress as string };
}
