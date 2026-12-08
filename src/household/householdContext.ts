import { createContext, useContext } from 'react';
import { getHouseholdRemote, type HouseholdRemote } from './remote';

/** `undefined` means the app-wide remote; tests pass a fake, or `null` for no backend. */
export const HouseholdContext = createContext<HouseholdRemote | null | undefined>(undefined);

export function useHouseholdRemote(): HouseholdRemote | null {
  const remote = useContext(HouseholdContext);
  return remote === undefined ? getHouseholdRemote() : remote;
}
