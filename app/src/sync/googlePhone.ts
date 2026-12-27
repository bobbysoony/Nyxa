import { invoke } from "@tauri-apps/api/core";
import { currentAccount, forgetPass, saveSignIn, setAccount, SignInError, signOut, whoIs, type GoogleAccount } from "./googleAccount";

// Asks Android for a short pass. silent = a background sync asking, so Google never pops anything up
export async function phonePass(silent: boolean) {
  try {
    const token = await invoke<string>("phone_sign_in", { silent });
    // Android doesn't say when it runs out, Google's passes last an hour so ask again after 50 minutes
    const account = currentAccount();
    if (account) {
      account.accessToken = token;
      account.expiresAt = Date.now() + 50 * 60_000;
    }
    return token;
  } catch (err) {
    // the Kotlin side says this when Google wants you to say yes again (you removed Nyxa in your Google account)
    if (String(err).includes("Sign in again")) {
      await signOut();
      throw new SignInError("Google signed you out. Sign in again.");
    }
    throw new SignInError(String(err));
  }
}

// Phone sign-in: Google's pop-up gives a short pass, then the same Drive call as the PC says who you are.
// There's no long pass to save, Android remembers you said yes, so phonePass(true) gets a new one without asking
export async function phoneSignIn(): Promise<GoogleAccount> {
  setAccount(null); // so a sign-in that fails leaves you signed out, not half in
  let token = await phonePass(false);
  // Android can hand back a pass Google already killed (like after signing out on an older version of Nyxa),
  // so if Google turns it down, throw it away and ask once more
  const { name, email } = await whoIs(token).catch(async () => {
    await forgetPass(token);
    token = await phonePass(false);
    return whoIs(token);
  });
  const account = { name, email, accessToken: token, refreshToken: "", expiresAt: Date.now() + 50 * 60_000 };
  setAccount(account);
  await saveSignIn({ name, email, refreshToken: "" });
  return account;
}
