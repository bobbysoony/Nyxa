// Google's own sign-in on Android. The Kotlin side is GoogleSignInPlugin.kt in gen/android,
// this file just plugs it into Nyxa and gives the app a command to call it
use tauri::plugin::{Builder, TauriPlugin};
#[cfg(target_os = "android")]
use tauri::Manager;

// What the Kotlin side sends back
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] // only read on Android
struct Pass {
    access_token: String,
}

// Holds the line to the Kotlin plugin, so the command below can reach it
#[cfg(target_os = "android")]
struct Phone(tauri::plugin::PluginHandle<tauri::Wry>);

pub fn init() -> TauriPlugin<tauri::Wry> {
    Builder::new("google-sign-in")
        .setup(|_app, _api| {
            // only phones have the Kotlin side, on the PC this plugin does nothing
            #[cfg(target_os = "android")]
            _app.manage(Phone(_api.register_android_plugin("com.bobbysoony.nyxa", "GoogleSignInPlugin")?));
            Ok(())
        })
        .build()
}

#[tauri::command]
pub async fn phone_sign_in(app: tauri::AppHandle, silent: bool) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        let phone = app.state::<Phone>();
        let pass: Pass = phone
            .0
            .run_mobile_plugin_async("signIn", serde_json::json!({ "silent": silent }))
            .await
            .map_err(|err| err.to_string())?;
        Ok(pass.access_token)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, silent);
        Err("Google's phone sign-in only works on Android.".into())
    }
}

// Tells Android to throw away a pass it kept (see forget in GoogleSignInPlugin.kt)
#[tauri::command]
pub async fn phone_forget(app: tauri::AppHandle, token: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let phone = app.state::<Phone>();
        phone
            .0
            .run_mobile_plugin_async::<serde_json::Value>("forget", serde_json::json!({ "token": token }))
            .await
            .map_err(|err| err.to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, token);
        Err("Only phones keep a pass to forget.".into())
    }
}
