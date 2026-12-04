import { useEffect } from 'react';
import { useAuthState } from '../auth/authContext';
import type { AuthService } from '../auth/authService';
import { getAppPush, type Push } from './pushContext';
import { refreshPush } from './pushService';

/**
 * Once signed in, re-saves this device's push subscription, so the server has
 * its current endpoint and the right account after switching accounts.
 */
export function usePushRefresh(auth: AuthService | null, push: Push | undefined) {
  const state = useAuthState(auth);
  const userId = state.status === 'signed_in' ? state.user.id : null;

  useEffect(() => {
    if (!userId) return;
    const { device, remote } = push ?? getAppPush();
    if (!remote) return;
    refreshPush(device, remote).catch((e: unknown) =>
      console.warn('could not refresh the push subscription', e),
    );
  }, [userId, push]);
}
