import {
  AUTH_SESSION_EVENT,
  AuthSessionEventDetail,
  clearToken,
  getToken,
  setSessionTokens,
} from './api';
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { ActiveContext, CurrentUser, SessionRole, SessionUser } from './types';

interface AuthState {
  token: string | null;
  user?: SessionUser;
  roles: SessionRole[];
  activeContext?: ActiveContext;
  signIn(session: {
    accessToken: string;
    refreshToken: string;
    user: SessionUser;
    roles: SessionRole[];
    activeContext?: ActiveContext;
  }): void;
  restoreIdentity(identity: CurrentUser): void;
  signOut(): void;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [user, setUser] = useState<SessionUser | undefined>();
  const [roles, setRoles] = useState<SessionRole[]>([]);
  const [activeContext, setActiveContextState] = useState<ActiveContext | undefined>();

  const signIn = useCallback((session: {
    accessToken: string;
    refreshToken: string;
    user: SessionUser;
    roles: SessionRole[];
    activeContext?: ActiveContext;
  }) => {
    setSessionTokens(session.accessToken, session.refreshToken);
    setTokenState(session.accessToken);
    setUser(session.user);
    setRoles(session.roles);
    setActiveContextState(session.activeContext);
  }, []);

  const restoreIdentity = useCallback((identity: CurrentUser) => {
    setUser({
      id: identity.sub,
      email: identity.email ?? '',
      emailVerifiedAt: identity.emailVerifiedAt ?? null,
      displayName: identity.displayName,
    });
    setRoles(identity.roles ?? []);
    setActiveContextState(identity.activeContext);
  }, []);

  const signOut = useCallback(() => {
    clearToken();
    setTokenState(null);
    setUser(undefined);
    setRoles([]);
    setActiveContextState(undefined);
  }, []);

  useEffect(() => {
    function onAuthSession(event: Event) {
      const detail = (event as CustomEvent<AuthSessionEventDetail>).detail;
      if (detail.type === "refreshed") {
        setTokenState(detail.session.accessToken);
        setUser(detail.session.user);
        setRoles(detail.session.roles);
        setActiveContextState(detail.session.activeContext);
        return;
      }
      setTokenState(null);
      setUser(undefined);
      setRoles([]);
      setActiveContextState(undefined);
    }
    window.addEventListener(AUTH_SESSION_EVENT, onAuthSession);
    return () => window.removeEventListener(AUTH_SESSION_EVENT, onAuthSession);
  }, []);

  const value = useMemo<AuthState>(
    () => ({ token, user, roles, activeContext, signIn, restoreIdentity, signOut }),
    [activeContext, restoreIdentity, roles, signIn, signOut, token, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
