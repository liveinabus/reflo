import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type SetStateAction } from 'react';
import type { SQLiteDatabase } from 'expo-sqlite';
import { countHouseConflicts, syncHouses, syncUrl } from './houseSync';
import { listLocationItems, openLocationDatabase, type LocationItem } from './locationItems';
import { housesList } from './locationLists';

export type HouseProject = { db: SQLiteDatabase; items: LocationItem[] };
type Workspace = {
  project?: HouseProject;
  loadFailed: boolean;
  retry: () => void;
  setItems: (update: SetStateAction<LocationItem[]>) => void;
  syncing: boolean;
  syncMessage: string;
  conflicts: number;
  sync: () => Promise<void>;
};
const WorkspaceContext = createContext<Workspace | null>(null);

let projectPromise: Promise<HouseProject> | undefined;
function loadProject() {
  projectPromise ??= (async () => {
    const db = await openLocationDatabase();
    try {
      return { db, items: await listLocationItems(db, housesList.id) };
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  })();
  return projectPromise;
}

export function HouseWorkspaceProvider({ children }: { children: ReactNode }) {
  const [project, setProject] = useState<HouseProject>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [conflicts, setConflicts] = useState(0);
  const syncPending = useRef(false);
  const db = project?.db;

  useEffect(() => {
    let active = true;
    loadProject().then(
      (result) => { if (active) setProject(result); },
      () => {
        projectPromise = undefined;
        if (active) setLoadFailed(true);
      },
    );
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    if (!syncUrl || !db) return;
    let active = true;
    void countHouseConflicts(db).then((count) => {
      if (active && !syncPending.current) setConflicts(count);
    }).catch(() => {
      if (active && !syncPending.current) setSyncMessage('Could not read sync status.');
    });
    return () => { active = false; };
  }, [db]);

  function retry() {
    setLoadFailed(false);
    setAttempt((current) => current + 1);
  }

  function setItems(update: SetStateAction<LocationItem[]>) {
    setProject((current) => current && {
      ...current,
      items: typeof update === 'function' ? update(current.items) : update,
    });
  }

  async function sync() {
    if (!syncUrl || !db || syncPending.current) return;
    syncPending.current = true;
    setSyncing(true);
    setSyncMessage('');
    try {
      await syncHouses(db, syncUrl);
      setItems(await listLocationItems(db, housesList.id));
      const count = await countHouseConflicts(db);
      setConflicts(count);
      setSyncMessage(count ? '' : 'Sync complete.');
    } catch {
      const count = await countHouseConflicts(db).catch(() => undefined);
      if (count !== undefined) setConflicts(count);
      setSyncMessage('Sync failed. Saved edits are still on this device. Try Sync now again.');
    } finally {
      syncPending.current = false;
      setSyncing(false);
    }
  }

  return (
    <WorkspaceContext.Provider value={{ project, loadFailed, retry, setItems, syncing, syncMessage, conflicts, sync }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useHouseWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error('House workspace must be mounted above its screens');
  return workspace;
}
