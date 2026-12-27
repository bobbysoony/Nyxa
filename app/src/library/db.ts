import Database from "@tauri-apps/plugin-sql";

let opening: Promise<Database> | undefined;

// Open nyxa.db once, then keep using the same connection.
export function getDb() {
  opening ??= Database.load("sqlite:nyxa.db").catch((error) => {
    opening = undefined;
    throw error;
  });
  return opening;
}
