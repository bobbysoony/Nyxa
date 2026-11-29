package com.bobbysoony.nyxa

import android.app.Activity
import androidx.activity.result.ActivityResult
import androidx.activity.result.IntentSenderRequest
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope

// Google's own sign-in on Android, it pops up inside Nyxa so you never leave for the browser
@TauriPlugin
class GoogleSignInPlugin(private val activity: Activity) : Plugin(activity) {
  // same as the PC, Nyxa only ever sees the files it made in your Drive
  private val request = AuthorizationRequest.builder()
    .setRequestedScopes(listOf(Scope("https://www.googleapis.com/auth/drive.file")))
    .build()

  @Command
  fun signIn(invoke: Invoke) {
    // silent = a background sync asking, so never pop anything up
    val silent = invoke.getArgs().getBoolean("silent", false)
    Identity.getAuthorizationClient(activity).authorize(request)
      .addOnSuccessListener { result ->
        val popUp = result.pendingIntent
        if (!result.hasResolution()) {
          // you said yes before, so Google just hands over a pass
          answer(invoke, result)
        } else if (silent || popUp == null) {
          invoke.reject("Sign in again.")
        } else {
          // first time, Google shows its pop-up and popUpClosed runs when it's gone
          startIntentSenderForResult(invoke, IntentSenderRequest.Builder(popUp.intentSender).build(), "popUpClosed")
        }
      }
      .addOnFailureListener { invoke.reject(it.message ?: "Google sign-in failed.") }
  }

  @ActivityCallback
  fun popUpClosed(invoke: Invoke, result: ActivityResult) {
    if (result.resultCode != Activity.RESULT_OK) {
      invoke.reject("Sign-in was cancelled.")
      return
    }
    try {
      answer(invoke, Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(result.data))
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Google sign-in failed.")
    }
  }

  // Android keeps the last pass and hands it back until it runs out, even one Google has killed.
  // This throws it away, so the next signIn gets a new one
  @Command
  fun forget(invoke: Invoke) {
    val token = invoke.getArgs().optString("token")
    // clearToken waits on Google Play services, and Android doesn't allow that on the main thread
    Thread {
      try {
        GoogleAuthUtil.clearToken(activity, token)
        invoke.resolve()
      } catch (e: Exception) {
        invoke.reject(e.message ?: "Couldn't throw the old pass away.")
      }
    }.start()
  }

  private fun answer(invoke: Invoke, result: AuthorizationResult) {
    val token = result.accessToken
    if (token == null) {
      invoke.reject("Google didn't send a pass back.")
      return
    }
    val reply = JSObject()
    reply.put("accessToken", token)
    invoke.resolve(reply)
  }
}
