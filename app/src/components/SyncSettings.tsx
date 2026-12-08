import { useEffect, useState } from "react";
import {
  preferenceLabels, preferences, type Preference, type Selection,
} from "../sync/look";
import { getSyncSelection, selectPreference } from "../sync/settingsStore";
import { scheduleSync } from "../sync/sync";

export default function SyncSettings() {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let current = true;

    getSyncSelection()
      .then(value => { if (current) setSelection(value); })
      .catch(() => { if (current) setError("Couldn't load sync settings."); });

    return () => { current = false; };
  }, [open]);

  async function toggle(key: Preference, enabled: boolean) {
    // show the tick right away, saving it takes a moment
    setSelection(current => current && { ...current, [key]: enabled });
    setError("");

    try {
      await selectPreference(key, enabled);
      scheduleSync();
    } catch {
      setError("Couldn't save that choice.");
      // it didn't save, so put the box back to what's really saved
      getSyncSelection().then(setSelection).catch(console.error);
    }
  }

  return (
    <>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        Sync settings
      </button>

      {open && (
        <div className="sync-options">
          <span className="sync-note">
            Enable a setting on both devices to share it.
          </span>

          {selection && preferences.map(key => (
            <label key={key}>
              <input
                type="checkbox"
                checked={selection[key]}
                onChange={event => toggle(key, event.target.checked)}
              />
              {preferenceLabels[key]}
            </label>
          ))}

          {error && <span role="alert">{error}</span>}
        </div>
      )}
    </>
  );
}
