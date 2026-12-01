import { createContext, useContext, useEffect, useState } from 'react';
import { getAuthService, type AuthService, type AuthUser } from './authService';

/**
 * The auth service screens use. `undefined` means "use the app-wide one";
 * tests provide a fake, or `null` to simulate a build without a backend.
 */
export const AuthContext = createContext<AuthService | null | undefined>(undefined);

export function useAuthService(): AuthService | null {
  const provided = useContext(AuthContext);
  return provided === undefined ? getAuthService() : provided;
}

export type AuthState =
  | { status: 'unavailable' }
  | { status: 'loading' }
  | { status: 'signed_out' }
  | { status: 'signed_in'; user: AuthUser };

/** The signed-in user, kept up to date as the session changes. */
export function useAuthState(auth: AuthService | null): AuthState {
  const [state, setState] = useState<AuthState>(
    auth ? { status: 'loading' } : { status: 'unavailable' },
  );

  useEffect(() => {
    if (!auth) return;
    let cancelled = false;
    const apply = (user: AuthUser | null) => {
      if (!cancelled) setState(user ? { status: 'signed_in', user } : { status: 'signed_out' });
    };
    const stop = auth.onChange(apply);
    auth.currentUser().then(apply, () => apply(null));
    return () => {
      cancelled = true;
      stop();
    };
  }, [auth]);

  return state;
}
