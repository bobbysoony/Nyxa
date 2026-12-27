import { currentAccount, forgetPass, onPhone, SignInError } from "./googleAccount";
import { pcPass, pcSignIn } from "./googlePc";
import { phonePass, phoneSignIn } from "./googlePhone";

// Everything else in Nyxa imports from this file, so it doesn't need to know if it's on the PC or the phone
export { currentAccount, googleReady, onPhone, restoreSignIn, SignInError, signOut, type GoogleAccount } from "./googleAccount";
export { cancelSignIn } from "./googlePc";

export function signInWithGoogle() {
  return onPhone ? phoneSignIn() : pcSignIn();
}

// Gives back a working short pass, getting a new one a minute before the old one runs out.
// fresh = true skips the clock check, for when Google already said no to the old one
export async function accessToken(fresh = false) {
  const account = currentAccount();
  if (!account) throw new SignInError("Sign in first.");
  if (fresh || Date.now() > account.expiresAt - 60_000) {
    if (onPhone) {
      // fresh = Google just turned the pass down, so make Android throw its copy away first
      if (fresh) await forgetPass(account.accessToken).catch(console.error);
      return phonePass(true);
    }
    return pcPass(account);
  }
  return account.accessToken;
}
