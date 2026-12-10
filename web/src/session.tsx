import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { UserManager, type User } from 'oidc-client-ts';
import { createApi, type Account, type Api } from './api';

const manager = new UserManager({
  authority: import.meta.env.VITE_REFLO_OIDC_ISSUER || 'http://127.0.0.1:8080/realms/reflo',
  client_id: 'reflo-web',
  redirect_uri: location.origin + '/',
  response_type: 'code',
  scope: 'openid profile email',
  automaticSilentRenew: false,
});

export async function initializeSession() {
  const callback = new URLSearchParams(location.search).has('state');
  try {
    const user = callback ? await manager.signinRedirectCallback() : await manager.getUser();
    if (callback) {
      const destination = user?.state;
      history.replaceState(null, '', destination === '/admin' || destination === '/account' || destination === '/archived' ? destination : '/');
    }
    if (location.hash === '#admin') history.replaceState(null, '', '/admin');
    return { user: user && !user.expired ? user : null, error: '' };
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
  const [identity, setIdentity] = useState<{ token: string; value: Account } | null>(null);
  const [error, setError] = useState(initial.error);
  const token = user?.access_token;

  useEffect(() => manager.events.addAccessTokenExpired(() => setUser(null)), []);

  const api = useMemo(() => token ? createApi(token, () => {
    setUser(current => current?.access_token === token ? null : current);
  }) : null, [token]);

  useEffect(() => {
    if (!api || !token) {
      setIdentity(null);
      return;
    }
    const controller = new AbortController();
    api.account(controller.signal).then(value => {
      if (!controller.signal.aborted) setIdentity({ token, value });
    }).catch(() => {
      if (!controller.signal.aborted) setError('Could not load your account. Reload to try again.');
    });
    return () => controller.abort();
  }, [api, token]);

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
    setUser(null);
    setError('');
    navigate('/', { replace: true });
    try {
      await manager.removeUser();
    } catch {
      setError('Could not clear the stored sign-in.');
    }
  }

  const account = identity && identity.token === token ? identity.value : null;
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
