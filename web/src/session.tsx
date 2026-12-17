import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ErrorResponse, OidcClient, User, UserManager } from 'oidc-client-ts';
import { createApi, type Account, type Api } from './api';

const settings = {
  authority: import.meta.env.VITE_REFLO_OIDC_ISSUER || 'http://127.0.0.1:8080/realms/reflo',
  client_id: 'reflo-web',
  redirect_uri: location.origin + '/',
  response_type: 'code' as const,
  scope: 'openid profile email',
  automaticSilentRenew: false,
};
const manager = new UserManager(settings);
const oidc = new OidcClient(settings);

export async function initializeSession() {
  const callback = new URLSearchParams(location.search).has('state');
  try {
    const user = callback ? await manager.signinRedirectCallback() : await manager.getUser();
    if (callback) {
      const destination = user?.state;
      history.replaceState(null, '', destination === '/admin' || destination === '/account' || destination === '/archived' ? destination : '/');
    }
    if (location.hash === '#admin') history.replaceState(null, '', '/admin');
    return { user: user && (!user.expired || user.refresh_token) ? user : null, error: '' };
  } catch {
    if (callback) history.replaceState(null, '', '/');
    return { user: null, error: 'Sign-in failed. Try again.' };
  }
}

type Session = {
  signedIn: boolean;
  loading: boolean;
  account: Account | null;
  api: Api | null;
  error: string;
  signIn: (signup?: boolean) => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ initial, children }: { initial: { user: User | null; error: string }; children: ReactNode }) {
  const navigate = useNavigate();
  const route = useLocation();
  const [user, setUser] = useState(initial.user);
  const [identity, setIdentity] = useState<Account | null>(null);
  const [error, setError] = useState(initial.error);
  const current = useRef(user);
  const renewal = useRef<Promise<void> | null>(null);
  const retryAfter = useRef(0);

  const getToken = useCallback(async (rejected?: string): Promise<string> => {
    const original = current.current;
    if (!original) throw new Error('Sign in required.');
    if (original.access_token !== rejected && (original.expires_in ?? 0) > 25) return original.access_token;
    if (!original.refresh_token) {
      if (!rejected && !original.expired) return original.access_token;
      current.current = null;
      setUser(null);
      await manager.removeUser();
      throw new Error('Sign in required.');
    }
    const refreshToken = original.refresh_token;
    if (!renewal.current && (rejected || Date.now() >= retryAfter.current)) {
      renewal.current = (async () => {
        try {
          const response = await oidc.useRefreshToken({
            state: { ...original, data: original.state, refresh_token: refreshToken },
            timeoutInSeconds: 10,
          });
          if (current.current !== original) return;
          const next = new User({ ...response, refresh_token: response.refresh_token ?? refreshToken });
          await manager.storeUser(next);
          if (current.current !== original) return;
          current.current = next;
          retryAfter.current = 0;
        } catch (failure) {
          if (current.current !== original) return;
          if (failure instanceof ErrorResponse &&
              ['invalid_grant', 'login_required', 'interaction_required'].includes(failure.error ?? '')) {
            current.current = null;
            setUser(null);
            await manager.removeUser();
            setError('Session ended. Sign in again.');
          } else {
            retryAfter.current = Date.now() + 5000;
          }
        }
      })().finally(() => { renewal.current = null; });
    }
    await renewal.current;
    const next = current.current;
    if (!next || next.profile.sub !== original.profile.sub || next.expired || next.access_token === rejected) {
      throw new Error('Could not renew your session. Try again when connected.');
    }
    return next.access_token;
  }, []);

  useEffect(() => {
    if (!user) return;
    const check = () => { if (!document.hidden) void getToken().catch(() => undefined); };
    check();
    const timer = window.setInterval(check, 5000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [getToken, user]);

  const api = useMemo(() => user ? createApi(getToken) : null, [getToken, user]);

  useEffect(() => {
    if (!api) {
      setIdentity(null);
      return;
    }
    const controller = new AbortController();
    api.account(controller.signal).then(value => {
      if (!controller.signal.aborted) setIdentity(value);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Could not load your account. Reload to try again.');
    });
    return () => controller.abort();
  }, [api]);

  async function signIn(signup = false) {
    setError('');
    try {
      await manager.signinRedirect({
        prompt: signup ? 'create' : 'login',
        state: signup ? '/account' : route.pathname,
      });
    } catch {
      setError('Could not open sign-in. Try again.');
    }
  }

  async function signOut() {
    current.current = null;
    setUser(null);
    setError('');
    navigate('/', { replace: true });
    try {
      await manager.removeUser();
    } catch {
      setError('Could not clear the stored sign-in.');
    }
  }

  const account = user ? identity : null;
  return (
    <SessionContext.Provider value={{
      signedIn: Boolean(user),
      loading: Boolean(user && !account && !error),
      account, api, error, signIn, signOut,
    }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('Session provider missing');
  return session;
}
