import { start, cancel, onUrl } from "@fabianlars/tauri-plugin-oauth";
import { openUrl } from "@tauri-apps/plugin-opener";
import { fetch } from "@tauri-apps/plugin-http";
import { CLIENT_ID, CLIENT_SECRET, currentAccount, saveSignIn, setAccount, SignInError, signOut, whoIs, type GoogleAccount } from "./googleAccount";

const SIGN_IN_PAGE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

// drive.file means Nyxa only ever sees the files it made itself, nothing else in your Drive
const SCOPE = "https://www.googleapis.com/auth/drive.file";

// If you close the browser tab, Google never comes back, so we give up after 5 minutes
const WAIT = 5 * 60_000;

// The page your browser shows once Google sends you back. It needs a <body> because the plugin adds its bit of code there.
const DONE_PAGE = `<html><body style="font-family: sans-serif; background: #111; color: #eee; text-align: center; padding-top: 20vh">
<h1>All done here</h1><p>You can close this tab and go back to Nyxa.</p></body></html>`;

// Ends the sign-in that's waiting, if there is one. Set inside pcSignIn, the same trick as gotUrl
let stopWaiting: (err: SignInError) => void = () => {};

export function cancelSignIn() {
  stopWaiting(new SignInError("Sign-in was cancelled."));
}

// Turns bytes into text that's safe inside a link (base64 with - and _ instead of + and /, and no = on the end)
function linkSafe(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomText() {
  return linkSafe(crypto.getRandomValues(new Uint8Array(32)));
}

// Google gets this scrambled copy now and the real verifier later, so a stolen code is useless on its own
export async function makeChallenge(verifier: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return linkSafe(new Uint8Array(hash));
}

// Swaps the long pass for a new short one
export async function pcPass(account: GoogleAccount) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: account.refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });
  const text = await res.text();
  // invalid_grant means the long pass is dead too. You removed Nyxa in your Google account, or it's been 7 days while the app is in Testing
  if (text.includes("invalid_grant")) {
    await signOut();
    throw new SignInError("Google signed you out. Sign in again.");
  }
  if (!res.ok) throw new Error(`refresh ${res.status}: ${text}`);
  const token = JSON.parse(text);
  // you signed out or switched account while Google was answering, so this pass isn't for the account you have now
  if (currentAccount() !== account) throw new SignInError("Sign in first.");
  account.accessToken = token.access_token;
  account.expiresAt = Date.now() + token.expires_in * 1000;
  return account.accessToken;
}

export async function pcSignIn(): Promise<GoogleAccount> {
  // A tiny server on your own computer that Google sends you back to
  const port = await start({ response: DONE_PAGE });
  const redirect = `http://127.0.0.1:${port}`;
  const verifier = randomText();
  // Any app on your computer could knock on that port, so we only trust an answer that brings this back
  const state = randomText();

  let gotUrl: (url: string) => void = () => {};
  const answer = new Promise<string>((resolve) => (gotUrl = resolve));
  const unlisten = await onUrl(gotUrl);
  let timer = 0;
  const tooLong = new Promise<never>((_, reject) => {
    stopWaiting = reject;
    timer = window.setTimeout(() => reject(new SignInError("Sign-in took too long. Try again.")), WAIT);
  });

  try {
    const signInLink = new URL(SIGN_IN_PAGE);
    signInLink.search = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: redirect,
      response_type: "code",
      scope: SCOPE,
      state,
      code_challenge: await makeChallenge(verifier),
      code_challenge_method: "S256",
    }).toString();
    await openUrl(signInLink.toString());

    const back = new URL(await Promise.race([answer, tooLong]));
    if (back.searchParams.get("state") !== state) throw new SignInError("Sign-in didn't match. Try again.");
    if (back.searchParams.get("error") === "access_denied") throw new SignInError("Sign-in was cancelled.");
    const code = back.searchParams.get("code");
    if (!code) throw new SignInError("Google didn't sign you in. Try again.");

    // Swap the one-time code for a token, the pass that lets Nyxa use your Drive
    const tokenRes = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: redirect,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }).toString(),
    });
    if (!tokenRes.ok) throw new Error(`token ${tokenRes.status}: ${await tokenRes.text()}`);
    const token = await tokenRes.json();

    const { name, email } = await whoIs(token.access_token);
    const account = {
      name,
      email,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? "",
      expiresAt: Date.now() + token.expires_in * 1000,
    };
    setAccount(account);
    // Google nearly always sends a long pass back. If it didn't, you just stay signed in until you close Nyxa
    if (token.refresh_token) {
      // Saved straight away, so closing Nyxa right after signing in still keeps it
      await saveSignIn({ name, email, refreshToken: account.refreshToken });
    }
    return account;
  } finally {
    window.clearTimeout(timer);
    unlisten();
    // The server stops by itself once Google comes back, this is for when it never did
    cancel(port).catch(() => {});
  }
}
