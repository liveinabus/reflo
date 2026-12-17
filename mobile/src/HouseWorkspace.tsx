import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { canReachSync, countHouseConflicts, syncHouses, SyncSessionError, SyncWorkspaceError, syncUrl, TransientSyncError } from './houseSync';
import { listLocationItems, openLocationDatabase, saveLocationItem, type LocationItem, type LocationItemDetails } from './locationItems';
import { withLocationAccess } from './locationAccess';
import { housesList } from './locationLists';
import { createSyncCoordinator } from './syncCoordinator';
import { useLocalSession } from './LocalSession';

export type HouseProject = { db: SQLiteDatabase; items: LocationItem[] };
type Workspace = {
  project?: HouseProject;
  loadFailed: boolean;
  retry: () => void;
  save: (coordinates: Pick<LocationItem, 'longitude' | 'latitude'>, details: LocationItemDetails, base?: LocationItem, archived?: boolean, movePin?: boolean) => Promise<LocationItem>;
  syncing: boolean;
  syncMessage: string;
  conflicts: number;
  sync: () => void;
};
const WorkspaceContext = createContext<Workspace | null>(null);

const databases = new Map<string, Promise<SQLiteDatabase>>();
async function loadProject(name: string) {
  const pending = databases.get(name) ?? openLocationDatabase(name);
  databases.set(name, pending);
  const db = await pending;
  return withLocationAccess(db, async () => ({ db, items: await listLocationItems(db, housesList.id) }));
}

export function HouseWorkspaceProvider({ children }: { children: ReactNode }) {
  const { session, ready } = useLocalSession();
  const name = session?.databaseName ?? 'reflo.db';
  return ready ? <HouseWorkspace key={name} name={name}>{children}</HouseWorkspace> : null;
}

function HouseWorkspace({ children, name }: { children: ReactNode; name: string }) {
  const { token, getToken, ownsSession } = useLocalSession();
  const connected = Boolean(token);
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
    loadProject(name).then(
      (result) => { if (active) setProject(result); },
      () => {
        databases.delete(name);
        if (active) setLoadFailed(true);
      },
    );
    return () => { active = false; };
  }, [attempt, name]);

  useEffect(() => {
    const url = syncUrl;
    if (!url || !db || !connected) return;
    let mounted = true;
    const canContinue = () => mounted && ownsSession(name);
    const scheduler = createSyncCoordinator(async () => {
      setSyncing(true);
      setSyncMessage('');
      try {
        const bearer = await getToken(name);
        if (!bearer || !canContinue()) return false;
        try {
          await syncHouses(db, url, bearer, canContinue);
        } catch (error) {
          if (!(error instanceof SyncSessionError) || !canContinue()) throw error;
          const renewed = await getToken(name, bearer);
          if (!renewed || !canContinue()) return false;
          await syncHouses(db, url, renewed, canContinue);
        }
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
          setSyncMessage(error instanceof SyncWorkspaceError
            ? 'Workspace access denied. Saved edits are still on this device.'
            : 'Sync failed. Saved edits are still on this device. Try Sync now again.');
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
  }, [connected, db, getToken, name, ownsSession]);

  function retry() {
    setLoadFailed(false);
    setAttempt((current) => current + 1);
  }

  const save: Workspace['save'] = async (coordinates, details, base, archived, movePin) => {
    if (!db) throw new Error('Saved locations are unavailable');
    const saved = await withLocationAccess(db, async () => {
      const item = await saveLocationItem(db, housesList, coordinates, details, base, archived, movePin);
      setProject((current) => current && {
        ...current,
        items: base ? current.items.map((row) => row.id === item.id ? item : row) : [item, ...current.items],
      });
      return item;
    });
    coordinator.current?.saved();
    return saved;
  };

  function sync() {
    coordinator.current?.syncNow();
  }

  return (
    <WorkspaceContext.Provider value={{ project, loadFailed, retry, save, syncing: Boolean(token && syncing), syncMessage, conflicts, sync }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useHouseWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error('House workspace must be mounted above its screens');
  return workspace;
}
