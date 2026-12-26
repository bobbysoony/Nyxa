mod chapters;
mod phone_sign_in;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

/// One step that brings nyxa.db up to date.
fn up(version: i64, description: &'static str, sql: &'static str) -> Migration {
    Migration {
        version,
        description,
        sql,
        kind: MigrationKind::Up,
    }
}

// One line each reads better here, so the formatter leaves this list alone
#[rustfmt::skip]
fn migrations() -> Vec<Migration> {
    vec![
        up(1, "novels and chapters", include_str!("../migrations/001_novels_and_chapters.sql")),
        up(2, "reading position", include_str!("../migrations/002_reading_position.sql")),
        up(3, "read chapters", include_str!("../migrations/003_read_chapters.sql")),
        up(4, "books", include_str!("../migrations/004_books.sql")),
        up(5, "book chapters", include_str!("../migrations/005_book_chapters.sql")),
        up(6, "chapter found at", include_str!("../migrations/006_found_at.sql")),
        up(7, "download state", include_str!("../migrations/007_download_state.sql")),
        up(8, "auto download", include_str!("../migrations/008_auto_download.sql")),
        up(9, "cleared updates", include_str!("../migrations/009_cleared.sql")),
        up(10, "opened at", include_str!("../migrations/010_opened_at.sql")),
        up(11, "reading lists", include_str!("../migrations/011_list.sql")),
        up(12, "series status", include_str!("../migrations/012_status.sql")),
        up(13, "back from hiatus", include_str!("../migrations/013_back_from_hiatus.sql")),
        up(14, "changed at", include_str!("../migrations/014_changed_at.sql")),
        up(15, "book changed at", include_str!("../migrations/015_book_changed_at.sql")),
    ]
}

// The computer's name as Windows calls it, so a synced phone can say where your place came from.
// Empty anywhere that doesn't set COMPUTERNAME, and the app falls back to "a computer"
#[tauri::command]
fn computer_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_default()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Opening Nyxa twice crashes WebView2, so focus the open window instead.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }));
    }

    builder
        .manage(chapters::ChaptersDb::default())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:nyxa.db", migrations())
                .build(),
        )
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_oauth::init())
        .plugin(phone_sign_in::init())
        .invoke_handler(tauri::generate_handler![
            chapters::save_chapter_text,
            chapters::load_chapter_text,
            computer_name,
            phone_sign_in::phone_sign_in,
            phone_sign_in::phone_forget
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
