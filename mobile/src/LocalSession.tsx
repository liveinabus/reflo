import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { AuthRequest, exchangeCodeAsync, fetchDiscoveryAsync, refreshAsync, TokenError } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { getLinkingURL, useLinkingURL } from 'expo-linking';
import { AppState, Linking } from 'react-native';
import { getSyncMembership, syncUrl, TransientSyncError } from './houseSync';

const key = 'reflo.local.session';
const pendingKey = 'reflo.local.signin';
const oidcIssuer = 'http://127.0.0.1:8080/realms/reflo';
const oidcRedirect = 'reflo-sync-test://oidc';
const clientId = 'reflo-android';
type PendingSignIn = { state: string; verifier: string; expiresAt: number };
type Session = { databaseName: string; token: string; expiresAt: number; refreshToken?: string };
type LocalSession = {
  ready: boolean;
  session: Session | null;
  token?: string;
  signIn: () => Promise<void>;
  signingIn: boolean;
  signInError: string;
  getToken: (databaseName: string, rejected?: string) => Promise<string | undefined>;
  ownsSession: (databaseName: string) => boolean;
  signOut: () => Promise<void>;
};
const SessionContext = createContext<LocalSession | null>(null);

export function LocalSessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(!syncUrl);
  const [session, setSession] = useState<Session | null>(null);
  const [expired, setExpired] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState('');
  const incomingUrl = useLinkingURL();
  const finishing = useRef(false);
  const current = useRef<Session | null>(null);
  const renewal = useRef<{ session: Session; result: Promise<string | undefined> } | undefined>(undefined);
  const generation = useRef(0);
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
        setExpired(!saved.refreshToken && saved.expiresAt <= Date.now());
      }
    }).catch(() => undefined).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);

  const ownsSession = useCallback((databaseName: string) => current.current?.databaseName === databaseName, []);

  const getToken = useCallback(async (databaseName: string, rejected?: string) => {
    const original = current.current;
    if (!original || original.databaseName !== databaseName) return;
    if (rejected !== original.token && original.expiresAt > Date.now() + 25_000) return original.token;
    if (renewal.current?.session === original) return renewal.current.result;

    function requireSignIn() {
      if (current.current !== original) return;
      const next = { ...original!, expiresAt: 0, refreshToken: undefined };
      current.current = next;
      setSession(next);
      setExpired(true);
      void store(next).catch(() => undefined);
    }

    if (!original.refreshToken) {
      if (original.expiresAt > Date.now() && rejected !== original.token) return original.token;
      if (original.expiresAt !== 0) requireSignIn();
      return;
    }

    const result = (async () => {
      try {
        const response = await refreshAsync({ clientId, refreshToken: original.refreshToken }, {
          tokenEndpoint: `${oidcIssuer}/protocol/openid-connect/token`,
        });
        if (current.current !== original) return;
        const next = {
          ...original,
          token: response.accessToken,
          expiresAt: Date.now() + (response.expiresIn ?? 0) * 1000,
          refreshToken: response.refreshToken ?? original.refreshToken,
        };
        await store(next);
        if (current.current !== original) return;
        current.current = next;
        setSession(next);
        return next.token;
      } catch (error) {
        if (current.current !== original) return;
        if (error instanceof TokenError && ['invalid_grant', 'login_required', 'interaction_required'].includes(error.code)) {
          requireSignIn();
          return;
        }
        if (rejected !== original.token && original.expiresAt > Date.now()) return original.token;
        throw new TransientSyncError('Could not renew the local session');
      } finally {
        if (renewal.current?.session === original) renewal.current = undefined;
      }
    })();
    renewal.current = { session: original, result };
    return result;
  }, [store]);

  const databaseName = session?.databaseName;
  useEffect(() => {
    if (!databaseName || expired) return;
    function renew() {
      if (AppState.currentState === 'active' || AppState.currentState === null) {
        void getToken(databaseName!).catch(() => undefined);
      }
    }
    renew();
    const timer = setInterval(renew, 5000);
    const subscription = AppState.addEventListener('change', renew);
    return () => { clearInterval(timer); subscription.remove(); };
  }, [databaseName, expired, getToken]);

  const accept = useCallback(async (token: string, expiresAt: number, refreshToken: string | undefined, attempt: number) => {
    if (!syncUrl || expiresAt <= Date.now()) throw new Error('Session expired');
    const { accountId, workspaceId } = await getSyncMembership(syncUrl, token);
    const partition = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([accountId, workspaceId]));
    if (attempt !== generation.current) return;
    const next = { databaseName: `reflo-${partition}.db`, token, expiresAt, refreshToken };
    await store(next);
    if (attempt !== generation.current) return;
    current.current = next;
    setSession(next);
    setExpired(false);
  }, [store]);

  useEffect(() => {
    if (!syncUrl || !ready) return;
    async function finish(url: string | null) {
      if (!url?.startsWith(`${oidcRedirect}?`) || finishing.current) return;
      finishing.current = true;
      const attempt = generation.current;
      try {
        const stored = await SecureStore.getItemAsync(pendingKey);
        if (!stored || attempt !== generation.current) return;
        const pending = JSON.parse(stored) as PendingSignIn;
        const query = new URLSearchParams(url.slice(oidcRedirect.length + 1));
        const code = query.get('code');
        if (query.has('error') || query.getAll('state').length !== 1 || query.get('state') !== pending.state ||
            query.getAll('code').length !== 1 || !code || pending.expiresAt <= Date.now()) {
          throw new Error('Invalid sign-in callback');
        }
        await SecureStore.deleteItemAsync(pendingKey);
        if (attempt !== generation.current) return;
        setSigningIn(true);
        const discovery = await fetchDiscoveryAsync(oidcIssuer);
        const response = await exchangeCodeAsync({
          clientId, code, redirectUri: oidcRedirect,
          extraParams: { code_verifier: pending.verifier },
        }, discovery);
        await accept(response.accessToken, Date.now() + (response.expiresIn ?? 0) * 1000, response.refreshToken, attempt);
        setSignInError('');
      } catch {
        setSignInError('Could not complete local sign-in. Try again.');
      } finally {
        finishing.current = false;
        setSigningIn(false);
      }
    }
    const subscription = Linking.addEventListener('url', ({ url }) => { void finish(url); });
    // The Expo native cache can hold an intent delivered before React started.
    const cachedUrl = incomingUrl ?? getLinkingURL();
    if (cachedUrl) void finish(cachedUrl);
    else void Linking.getInitialURL().then(finish).catch(() => undefined);
    return () => subscription.remove();
  }, [accept, incomingUrl, ready]);

  async function signIn() {
    if (signingIn) return;
    const attempt = generation.current;
    setSigningIn(true);
    setSignInError('');
    try {
      const discovery = await fetchDiscoveryAsync(oidcIssuer);
      const request = new AuthRequest({
        clientId, redirectUri: oidcRedirect, scopes: ['openid'], usePKCE: true,
        extraParams: { prompt: 'login' },
      });
      const url = await request.makeAuthUrlAsync(discovery);
      if (!request.codeVerifier) throw new Error('Missing PKCE verifier');
      if (attempt !== generation.current) return;
      await SecureStore.setItemAsync(pendingKey, JSON.stringify({
        state: request.state, verifier: request.codeVerifier, expiresAt: Date.now() + 10 * 60 * 1000,
      }));
      if (attempt === generation.current) await WebBrowser.openBrowserAsync(url);
    } catch {
      setSignInError('Could not open local sign-in. Try again.');
    } finally {
      if (!finishing.current) setSigningIn(false);
    }
  }

  async function signOut() {
    generation.current += 1;
    current.current = null;
    setSession(null);
    setExpired(false);
    await Promise.all([store(null), SecureStore.deleteItemAsync(pendingKey)]);
  }

  return (
    <SessionContext.Provider value={{
      ready, session, token: session && !expired ? session.token : undefined,
      signIn, signingIn, signInError, getToken, ownsSession, signOut,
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
