use std::io::{Read, Write};
use std::sync::Mutex;

use flate2::Compression;
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use rusqlite::{Connection, OptionalExtension, params};
use tauri::Manager;

/// The open chapters.db, empty until the first chapter is saved or read.
/// The Mutex lets one command use it at a time.
#[derive(Default)]
pub struct ChaptersDb(Mutex<Option<Connection>>);

/// Squash text into fewer bytes.
fn compress(text: &str) -> Vec<u8> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(text.as_bytes())
        .expect("writing to memory can't fail");
    encoder.finish().expect("writing to memory can't fail")
}

/// Turn squashed bytes back into the text they came from.
fn decompress(bytes: &[u8]) -> Result<String, String> {
    let mut text = String::new();
    ZlibDecoder::new(bytes)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    Ok(text)
}

/// Open chapters.db in Nyxa's app data folder, making the table the first time.
fn open_db(app: &tauri::AppHandle) -> Result<Connection, String> {
    let folder = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let db = Connection::open(folder.join("chapters.db")).map_err(|e| e.to_string())?;
    db.execute(
        "CREATE TABLE IF NOT EXISTS chapter_text (
            chapter_id INTEGER PRIMARY KEY,
            body BLOB NOT NULL
        )",
        [],
    )
    .map_err(|e| e.to_string())?;
    Ok(db)
}

/// Do something with chapters.db, opening it the first time and keeping it open after that.
fn with_db<T>(
    app: &tauri::AppHandle,
    work: impl FnOnce(&Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let state = app.state::<ChaptersDb>();
    let mut slot = state.0.lock().map_err(|e| e.to_string())?;
    let db = match &mut *slot {
        Some(db) => db,
        empty => empty.insert(open_db(app)?),
    };
    work(db).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_chapter_text(
    app: tauri::AppHandle,
    chapter_id: i64,
    html: String,
) -> Result<usize, String> {
    let body = compress(&html);
    with_db(&app, |db| {
        db.execute(
            "INSERT OR REPLACE INTO chapter_text (chapter_id, body) VALUES (?1, ?2)",
            params![chapter_id, body],
        )
    })?;
    Ok(body.len())
}

#[tauri::command]
pub async fn load_chapter_text(
    app: tauri::AppHandle,
    chapter_id: i64,
) -> Result<Option<String>, String> {
    let body: Option<Vec<u8>> = with_db(&app, |db| {
        db.query_row(
            "SELECT body FROM chapter_text WHERE chapter_id = ?1",
            params![chapter_id],
            |row| row.get(0),
        )
        .optional()
    })?;

    match body {
        Some(bytes) => Ok(Some(decompress(&bytes)?)),
        None => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_survives_a_round_trip() {
        let text = "<p>The lamp by the window was the only light left.</p>".repeat(200);
        let squashed = compress(&text);
        assert!(squashed.len() < text.len() / 5);
        assert_eq!(decompress(&squashed).unwrap(), text);
    }

    #[test]
    fn damaged_bytes_give_an_error() {
        assert!(decompress(b"hello").is_err());
    }
}
