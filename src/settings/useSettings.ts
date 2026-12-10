import { useCallback, useEffect, useRef, useState } from 'react';
import type { Settings } from '../domain';
import { useRepository } from '../inventory/repositoryContext';

/**
 * This person's settings on this device (task 7), saved as soon as they
 * change; there is no Save button. `status` reads "Saved" for a moment after
 * each change, for screen readers.
 */
export function useSettings() {
  const repo = useRepository();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    let cancelled = false;
    void repo.settings.get().then((s) => !cancelled && setSettings(s));
    return () => {
      cancelled = true;
      clearTimeout(timer.current);
    };
  }, [repo]);

  const announce = useCallback((message: string) => {
    setStatus(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus(''), 2500);
  }, []);

  const save = useCallback(
    async (patch: Partial<Settings>) => {
      setSettings((s) => (s ? { ...s, ...patch } : s));
      setError('');
      try {
        setSettings(await repo.settings.update(patch));
        announce('Saved');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not save the setting');
      }
    },
    [repo, announce],
  );

  return { settings, save, status, announce, error, setError };
}
