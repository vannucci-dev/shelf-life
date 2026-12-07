import { createContext, useContext } from 'react';
import { createBrowserPushDevice, type PushDevice } from './device';
import { getPushRemote, type PushRemote } from './remote';

export interface Push {
  device: PushDevice;
  /** `null` when this build has no backend, so nothing can send notifications. */
  remote: PushRemote | null;
}

/** `undefined` means "use the browser and the app-wide remote"; tests provide fakes. */
export const PushContext = createContext<Push | undefined>(undefined);

let appPush: Push | undefined;

export function getAppPush(): Push {
  appPush ??= { device: createBrowserPushDevice(), remote: getPushRemote() };
  return appPush;
}

export function usePush(): Push {
  return useContext(PushContext) ?? getAppPush();
}
