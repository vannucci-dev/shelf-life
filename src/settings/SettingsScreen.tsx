import { useState } from 'react';
import { toLocalIsoDate } from '../domain';
import { downloadFile, exportFileName, itemsToCsv, toJsonExport } from '../export/exportData';
import { InviteSheet } from '../household/InviteSheet';
import { memberLine, useHousehold } from '../household/useHousehold';
import { useRepository } from '../inventory/repositoryContext';
import { BottomSheet, Button, CheckIcon, Skeleton } from '../ui';
import { DIETARY_OPTIONS, MAX_SOON_DAYS } from './options';
import { dietValue, reminderValue, soonValue } from './values';
import { AddRow, Group, ListRow, PersonRow, SwitchRow } from './parts';
import { useSettings } from './useSettings';

type Sheet = 'soon' | 'diet' | 'export' | 'invite' | null;

interface Props {
  onHousehold(): void;
  onAccount(): void;
  onNotifications(): void;
  onSignIn(): void;
  onJoin(): void;
}

const SOON_CHOICES = [0, 1, 2, 3, 5, 7, 14];

/**
 * Settings as a grouped list (Settings board, task 30): the household on top,
 * then what is just for you (Req 11.8: reminders, the use-soon window, diet,
 * keeping photos), then the account and export. Rows open a page or a sheet;
 * every change saves straight away.
 */
export function SettingsScreen({
  onHousehold,
  onAccount,
  onNotifications,
  onSignIn,
  onJoin,
}: Props) {
  const repo = useRepository();
  const { settings, save, status, announce, error, setError } = useSettings();
  const { auth, remote, household, error: householdError, reload } = useHousehold();
  const [sheet, setSheet] = useState<Sheet>(null);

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
      setSheet(null);
      announce(`Exported ${items.length} ${items.length === 1 ? 'item' : 'items'} to ${name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    }
  }

  if (!settings) return <Skeleton rows={4} />;

  const signedIn = auth.status === 'signed_in';
  const me = household?.members.find((m) => m.is_me);
  const owner = household?.role === 'owner';
  const alone = household?.members.length === 1;

  let householdGroup = null;
  if (auth.status === 'signed_out') {
    householdGroup = (
      <Group title="Household">
        <div className="group-note">
          <p>
            Sign in to share your kitchen with the people you live with, and to keep it on all your
            devices.
          </p>
          <Button block onClick={onSignIn}>
            Sign in
          </Button>
        </div>
      </Group>
    );
  } else if (signedIn && remote) {
    householdGroup = household ? (
      <Group title={`Household · ${household.name}`} label="Household">
        <button
          type="button"
          className="group-press"
          aria-label={`${household.name}: ${household.members.map((m) => m.name).join(', ')}. Manage household`}
          onClick={onHousehold}
        >
          {household.members.map((m) => (
            <PersonRow key={m.user_id} name={m.name} line={memberLine(m)} />
          ))}
        </button>
        {owner && <AddRow label="Invite someone" onPress={() => setSheet('invite')} />}
        {alone && <AddRow label="Join a household" onPress={onJoin} />}
      </Group>
    ) : (
      <Group title="Household">
        {householdError ? (
          <div className="group-note">
            <p className="form-error" role="alert">
              {householdError}
            </p>
            <Button variant="secondary" block onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        ) : (
          <Skeleton rows={2} />
        )}
      </Group>
    );
  }

  return (
    <div className="settings">
      {householdGroup}

      <Group title="Just for you">
        <ListRow label="Notifications" value={reminderValue(settings)} onPress={onNotifications} />
        <ListRow
          label="Use soon window"
          value={soonValue(settings.expiring_soon_days)}
          onPress={() => setSheet('soon')}
        />
        <ListRow
          label="Diet"
          value={dietValue(settings.dietary)}
          onPress={() => setSheet('diet')}
        />
        <SwitchRow
          label="Keep original photos"
          sub={settings.keep_photos ? 'Kept with their items' : 'Read, then discarded'}
          checked={settings.keep_photos}
          onChange={(on) => void save({ keep_photos: on })}
        />
      </Group>

      <Group title="App">
        {auth.status !== 'unavailable' && (
          <ListRow
            label="Account"
            value={signedIn ? (me?.name ?? auth.user.email) : 'Not signed in'}
            onPress={signedIn ? onAccount : onSignIn}
          />
        )}
        <ListRow label="Export my data" onPress={() => setSheet('export')} />
      </Group>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p className="visually-hidden" role="status">
        {status}
      </p>

      {sheet === 'soon' && (
        <BottomSheet title="Use soon window" onClose={() => setSheet(null)}>
          <p className="sheet-text">
            Food this close to its date shows under Use soon and in your reminder.
          </p>
          <div className="choice-list" role="radiogroup" aria-label="Use soon window">
            {[...new Set([...SOON_CHOICES, settings.expiring_soon_days])]
              .filter((d) => d <= MAX_SOON_DAYS)
              .sort((a, b) => a - b)
              .map((days) => (
                <button
                  key={days}
                  type="button"
                  role="radio"
                  aria-checked={settings.expiring_soon_days === days}
                  className="choice-row"
                  onClick={() => {
                    void save({ expiring_soon_days: days });
                    setSheet(null);
                  }}
                >
                  {soonValue(days)}
                  <span className="choice-tick" aria-hidden="true">
                    <CheckIcon size={18} />
                  </span>
                </button>
              ))}
          </div>
        </BottomSheet>
      )}

      {sheet === 'diet' && (
        <BottomSheet title="Diet" onClose={() => setSheet(null)}>
          <p className="sheet-text">Recipe ideas follow these. Just for you.</p>
          <div className="choice-list">
            {DIETARY_OPTIONS.map((option) => {
              const on = settings.dietary.includes(option.id);
              return (
                <button
                  key={option.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  className="choice-row"
                  onClick={() =>
                    void save({
                      dietary: on
                        ? settings.dietary.filter((d) => d !== option.id)
                        : [...settings.dietary, option.id],
                    })
                  }
                >
                  {option.label}
                  <span className="choice-tick" aria-hidden="true">
                    <CheckIcon size={18} />
                  </span>
                </button>
              );
            })}
          </div>
          <Button block onClick={() => setSheet(null)}>
            Done
          </Button>
        </BottomSheet>
      )}

      {sheet === 'export' && (
        <BottomSheet title="Export my data" onClose={() => setSheet(null)}>
          <p className="sheet-text">
            Everything you have recorded, including food you used up or threw away. The file is made
            on this phone, so it works offline.
          </p>
          <div className="stack-actions">
            <Button block onClick={() => void exportAs('csv')}>
              Download a spreadsheet (CSV)
            </Button>
            <Button block variant="secondary" onClick={() => void exportAs('json')}>
              Download everything (JSON)
            </Button>
          </div>
        </BottomSheet>
      )}

      {sheet === 'invite' && household && remote && (
        <InviteSheet
          household={household}
          remote={remote}
          onCreated={() => void reload()}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}
