import { useEffect, useState } from "react";
import { setSyncOn, syncIsOn, watchSyncStatus, type SyncStatus } from "../sync/sync";
import { timeAgo } from "../library/timeleft";

// Everything syncs by itself, so this shows how the last sync went, and lets you pause it
function DriveSync() {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [on, setOn] = useState(true);

  // so you can see sync is working, not just trust it. It updates by itself with every sync
  useEffect(() => watchSyncStatus(setStatus), []);
  useEffect(() => {
    syncIsOn().then(setOn).catch(console.error);
  }, []);

  function toggle(next: boolean) {
    setOn(next);
    setSyncOn(next).catch(console.error);
  }

  const lastSync = !on
    ? "Sync is off. Your reading stays on this device, and it all goes up when you turn it back on"
    : status?.error
      ? `Last sync failed: ${status.error}`
      : status?.at
        ? `Synced ${timeAgo(status.at)}`
        : "";

  return (
    <div className="sync">
      <div className="sync-options">
        <label>
          <input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} />
          Sync this device
        </label>
      </div>
      {lastSync && <span className="sync-note">{lastSync}</span>}
    </div>
  );
}

export default DriveSync;
