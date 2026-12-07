import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { canReachSync, countHouseConflicts, syncHouses, syncUrl, TransientSyncError } from './houseSync';
import { listLocationItems, openLocationDatabase, saveLocationItem, type LocationItem, type LocationItemDetails } from './locationItems';
import { withLocationAccess } from './locationAccess';
import { housesList } from './locationLists';
import { createSyncCoordinator } from './syncCoordinator';

export type HouseProject = { db: SQLiteDatabase; items: LocationItem[] };
type Workspace = {
  project?: HouseProject;
  loadFailed: boolean;
  retry: () => void;
  save: (coordinates: Pick<LocationItem, 'longitude' | 'latitude'>, details: LocationItemDetails, base?: LocationItem) => Promise<void>;
  syncing: boolean;
  syncMessage: string;
  conflicts: number;
  sync: () => void;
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
  const coordinator = useRef<ReturnType<typeof createSyncCoordinator> | null>(null);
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
    const url = syncUrl;
    if (!url || !db) return;
    let mounted = true;
    const scheduler = createSyncCoordinator(async () => {
      setSyncing(true);
      setSyncMessage('');
      try {
        await syncHouses(db, url);
        await withLocationAccess(db, async () => {
          const items = await listLocationItems(db, housesList.id);
          const count = await countHouseConflicts(db);
          if (!mounted) return;
          setProject({ db, items });
          setConflicts(count);
          setSyncMessage(count ? '' : 'Sync complete.');
        });
        return false;
      } catch (error) {
        const count = await withLocationAccess(db, () => countHouseConflicts(db)).catch(() => undefined);
        if (mounted) {
          if (count !== undefined) setConflicts(count);
          setSyncMessage('Sync failed. Saved edits are still on this device. Try Sync now again.');
        }
        return error instanceof TransientSyncError;
      } finally {
        if (mounted) setSyncing(false);
      }
    }, () => canReachSync(url));

    coordinator.current = scheduler;
    scheduler.setActive(AppState.currentState === 'active' || AppState.currentState === null);
    const subscription = AppState.addEventListener('change', (state) => scheduler.setActive(state === 'active'));
    return () => {
      subscription.remove();
      mounted = false;
      scheduler.setActive(false);
      coordinator.current = null;
    };
  }, [db]);

  function retry() {
    setLoadFailed(false);
    setAttempt((current) => current + 1);
  }

  const save: Workspace['save'] = async (coordinates, details, base) => {
    if (!db) throw new Error('Saved locations are unavailable');
    await withLocationAccess(db, async () => {
      const item = await saveLocationItem(db, housesList, coordinates, details, base);
      setProject((current) => current && {
        ...current,
        items: base ? current.items.map((row) => row.id === item.id ? item : row) : [item, ...current.items],
      });
    });
    coordinator.current?.saved();
  };

  function sync() {
    coordinator.current?.syncNow();
  }

  return (
    <WorkspaceContext.Provider value={{ project, loadFailed, retry, save, syncing, syncMessage, conflicts, sync }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useHouseWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error('House workspace must be mounted above its screens');
  return workspace;
}
