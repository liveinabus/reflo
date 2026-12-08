import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { AuthRequest, exchangeCodeAsync, fetchDiscoveryAsync } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { getLinkingURL, useLinkingURL } from 'expo-linking';
import { Linking } from 'react-native';
import { getSyncMembership, syncUrl } from './houseSync';

const key = 'reflo.local.session';
const pendingKey = 'reflo.local.signin';
const oidcIssuer = 'http://127.0.0.1:8080/realms/reflo';
const oidcRedirect = 'reflo-sync-test://oidc';
const clientId = 'reflo-android';
type PendingSignIn = { state: string; verifier: string; expiresAt: number };
type Session = { databaseName: string; token: string; expiresAt: number };
type LocalSession = {
  ready: boolean;
  session: Session | null;
  token?: string;
  signIn: () => Promise<void>;
  signingIn: boolean;
  signInError: string;
  expire: (token: string) => void;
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

  const accept = useCallback(async (token: string, expiresAt: number) => {
    if (!syncUrl || expiresAt <= Date.now()) throw new Error('Session expired');
    const { accountId, workspaceId } = await getSyncMembership(syncUrl, token);
    const partition = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([accountId, workspaceId]));
    const next = { databaseName: `reflo-${partition}.db`, token, expiresAt };
    await store(next);
    current.current = next;
    setSession(next);
    setExpired(false);
  }, [store]);

  useEffect(() => {
    if (!syncUrl || !ready) return;
    async function finish(url: string | null) {
      if (!url?.startsWith(`${oidcRedirect}?`) || finishing.current) return;
      finishing.current = true;
      try {
        const stored = await SecureStore.getItemAsync(pendingKey);
        if (!stored) return;
        const pending = JSON.parse(stored) as PendingSignIn;
        const query = new URLSearchParams(url.slice(oidcRedirect.length + 1));
        const code = query.get('code');
        if (query.has('error') || query.getAll('state').length !== 1 || query.get('state') !== pending.state ||
            query.getAll('code').length !== 1 || !code || pending.expiresAt <= Date.now()) {
          throw new Error('Invalid sign-in callback');
        }
        await SecureStore.deleteItemAsync(pendingKey);
        setSigningIn(true);
        const discovery = await fetchDiscoveryAsync(oidcIssuer);
        const response = await exchangeCodeAsync({
          clientId, code, redirectUri: oidcRedirect,
          extraParams: { code_verifier: pending.verifier },
        }, discovery);
        await accept(response.accessToken, Date.now() + (response.expiresIn ?? 0) * 1000);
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
      await SecureStore.setItemAsync(pendingKey, JSON.stringify({
        state: request.state, verifier: request.codeVerifier, expiresAt: Date.now() + 10 * 60 * 1000,
      }));
      await WebBrowser.openBrowserAsync(url);
    } catch {
      setSignInError('Could not open local sign-in. Try again.');
    } finally {
      if (!finishing.current) setSigningIn(false);
    }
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
      signIn, signingIn, signInError, expire, signOut,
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
