import { useEffect, useId, useRef, useState } from 'react';
import type { Settings } from '../domain';
import { toLocalIsoDate } from '../domain';
import { downloadFile, exportFileName, itemsToCsv, toJsonExport } from '../export/exportData';
import { HouseholdSection } from '../household/HouseholdSection';
import { useRepository } from '../inventory/repositoryContext';
import { AccountSection } from './AccountSection';
import { NotificationsSection } from './NotificationsSection';
import { DIETARY_OPTIONS, MAX_SOON_DAYS } from './options';

function parseDays(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const days = Number(text);
  return days <= MAX_SOON_DAYS ? days : null;
}

/**
 * App settings and data export (task 7): the expiring-soon window (Req 3.1),
 * dietary preferences for recipes, keeping original photos (Req 8.2),
 * CSV / JSON export generated on the device (Req 7.4), the account (task 8) and
 * daily reminders (task 14, Req 5.2) and the household (task 22, Req 11.11).
 * Every change saves straight away; there is no Save button.
 */
export function SettingsScreen() {
  const repo = useRepository();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [daysText, setDaysText] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const statusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const ids = { days: useId(), daysHelp: useId(), photosHelp: useId() };

  useEffect(() => {
    let cancelled = false;
    void repo.settings.get().then((s) => {
      if (cancelled) return;
      setSettings(s);
      setDaysText(String(s.expiring_soon_days));
    });
    return () => {
      cancelled = true;
      clearTimeout(statusTimer.current);
    };
  }, [repo]);

  function announce(message: string) {
    setStatus(message);
    clearTimeout(statusTimer.current);
    statusTimer.current = setTimeout(() => setStatus(''), 2500);
  }

  async function save(patch: Partial<Settings>) {
    setSettings((s) => (s ? { ...s, ...patch } : s));
    setError('');
    try {
      setSettings(await repo.settings.update(patch));
      announce('Saved');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the setting');
    }
  }

  async function exportAs(format: 'csv' | 'json') {
    setError('');
    try {
      const [items, current, recipes] = await Promise.all([
        repo.items.listAll(),
        repo.settings.get(),
        repo.recipes.list(),
      ]);
      const name = exportFileName(toLocalIsoDate(), format);
      if (format === 'csv') downloadFile(itemsToCsv(items), name, 'text/csv;charset=utf-8');
      else
        downloadFile(
          toJsonExport(items, current, new Date().toISOString(), recipes),
          name,
          'application/json',
        );
      announce(`Exported ${items.length} ${items.length === 1 ? 'item' : 'items'} to ${name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    }
  }

  if (!settings) return <p className="muted">Loading…</p>;

  const daysInvalid = parseDays(daysText) === null;

  return (
    <div className="settings">
      <section className="settings-section" aria-labelledby="settings-expiry">
        <h3 id="settings-expiry">Expiry</h3>
        <div className="field">
          <label htmlFor={ids.days}>Expiring soon window (days)</label>
          <input
            id={ids.days}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_SOON_DAYS}
            step={1}
            value={daysText}
            aria-invalid={daysInvalid || undefined}
            aria-describedby={ids.daysHelp}
            onChange={(e) => {
              setDaysText(e.target.value);
              const days = parseDays(e.target.value);
              if (days !== null && days !== settings.expiring_soon_days) {
                void save({ expiring_soon_days: days });
              }
            }}
            onBlur={() => {
              if (parseDays(daysText) === null) setDaysText(String(settings.expiring_soon_days));
            }}
          />
          <span id={ids.daysHelp} className={daysInvalid ? 'form-error' : 'muted'}>
            {daysInvalid
              ? `Enter a whole number from 0 to ${MAX_SOON_DAYS}.`
              : 'Items within this many days of their date are marked “Use soon”. 0 means today only.'}
          </span>
        </div>
      </section>

      <NotificationsSection settings={settings} onSave={save} />

      <section className="settings-section" aria-labelledby="settings-dietary">
        <h3 id="settings-dietary">Dietary preferences</h3>
        <p className="muted">Recipe suggestions follow these.</p>
        <div className="check-list">
          {DIETARY_OPTIONS.map((option) => (
            <label key={option.id} className="check">
              <input
                type="checkbox"
                checked={settings.dietary.includes(option.id)}
                onChange={(e) => {
                  const dietary = e.target.checked
                    ? [...settings.dietary, option.id]
                    : settings.dietary.filter((d) => d !== option.id);
                  void save({ dietary });
                }}
              />
              {option.label}
            </label>
          ))}
        </div>
      </section>

      <section className="settings-section" aria-labelledby="settings-photos">
        <h3 id="settings-photos">Photos</h3>
        <label className="check">
          <input
            type="checkbox"
            role="switch"
            checked={settings.keep_photos}
            aria-describedby={ids.photosHelp}
            onChange={(e) => void save({ keep_photos: e.target.checked })}
          />
          Keep original photos
        </label>
        <p id={ids.photosHelp} className="muted">
          {settings.keep_photos
            ? 'Photos are kept with their items after the details are read, at the size sent for reading.'
            : 'Off: a photo is used only to read the item’s details, then discarded. You can still keep a small thumbnail.'}
        </p>
      </section>

      <section className="settings-section" aria-labelledby="settings-export">
        <h3 id="settings-export">Export</h3>
        <p className="muted">
          Download everything you have recorded, including used and thrown-away items. The file is
          made on this device, so it works offline.
        </p>
        <div className="chip-row">
          <button type="button" className="button secondary" onClick={() => void exportAs('csv')}>
            Export CSV
          </button>
          <button type="button" className="button secondary" onClick={() => void exportAs('json')}>
            Export JSON
          </button>
        </div>
      </section>

      <HouseholdSection />

      <AccountSection />

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p className="settings-status muted" role="status">
        {status}
      </p>
    </div>
  );
}
