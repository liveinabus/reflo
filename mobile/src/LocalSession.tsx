import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { getSyncMembership, syncUrl } from './houseSync';

const key = 'reflo.local.session';
export const oidcIssuer = 'http://127.0.0.1:8080/realms/reflo';
export const oidcRedirect = 'reflo-sync-test://oidc';
type Session = { databaseName: string; token: string; expiresAt: number };
type LocalSession = {
  ready: boolean;
  session: Session | null;
  token?: string;
  accept: (token: string, expiresAt: number) => Promise<void>;
  expire: (token: string) => void;
  signOut: () => Promise<void>;
};
const SessionContext = createContext<LocalSession | null>(null);

export function LocalSessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(!syncUrl);
  const [session, setSession] = useState<Session | null>(null);
  const [expired, setExpired] = useState(false);
  const current = useRef<Session | null>(null);
  const storage = useRef(Promise.resolve());
  const store = useCallback((next: Session | null) => {
    const write = storage.current.then(() => next
      ? SecureStore.setItemAsync(key, JSON.stringify(next))
      : SecureStore.deleteItemAsync(key));
    storage.current = write.catch(() => undefined);
    return write;
  }, []);

  useEffect(() => {
    if (!syncUrl) return;
    let active = true;
    void SecureStore.getItemAsync(key).then((value) => {
      if (active && value) {
        const saved = JSON.parse(value) as Session;
        current.current = saved;
        setSession(saved);
        setExpired(saved.expiresAt <= Date.now());
      }
    }).catch(() => undefined).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);

  const expire = useCallback((token: string) => {
    if (current.current?.token !== token) return;
    const next = { ...current.current, expiresAt: 0 };
    current.current = next;
    setSession(next);
    setExpired(true);
    void store(next).catch(() => undefined);
  }, [store]);

  useEffect(() => {
    if (!session || expired) return;
    const timer = setTimeout(() => expire(session.token), Math.max(0, session.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expire, expired, session]);

  async function accept(token: string, expiresAt: number) {
    if (!syncUrl || expiresAt <= Date.now()) throw new Error('Session expired');
    const { accountId, workspaceId } = await getSyncMembership(syncUrl, token);
    const partition = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([accountId, workspaceId]));
    const next = { databaseName: `reflo-${partition}.db`, token, expiresAt };
    await store(next);
    current.current = next;
    setSession(next);
    setExpired(false);
  }

  async function signOut() {
    await store(null);
    current.current = null;
    setSession(null);
    setExpired(false);
  }

  return (
    <SessionContext.Provider value={{
      ready, session, token: session && !expired ? session.token : undefined,
      accept, expire, signOut,
    }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useLocalSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('Missing local session provider');
  return context;
}
