import { useEffect, useState } from "react";
import { watchSyncStatus, type SyncStatus } from "../sync/sync";
import { timeAgo } from "../library/timeleft";

// Everything syncs by itself now, so this just shows how the last sync went
function DriveSync() {
  const [status, setStatus] = useState<SyncStatus | null>(null);

  // so you can see sync is working, not just trust it. It updates by itself with every sync
  useEffect(() => watchSyncStatus(setStatus), []);
  const lastSync = status?.error ? `Last sync failed: ${status.error}` : status?.at ? `Synced ${timeAgo(status.at)}` : "";

  return <div className="sync">{lastSync && <span className="sync-note">{lastSync}</span>}</div>;
}

export default DriveSync;
