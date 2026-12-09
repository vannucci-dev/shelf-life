import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import type { Item } from '../domain';
import { fakeAuth } from '../test/auth.ts';
import { fakeHousehold } from '../test/household.ts';
import { testRepository } from '../test/repository.ts';
import { resetMembersCache } from './members.ts';

/** "Added by <name>" on items (Req 11.13) and choosing your own name (Req 11.14). */

const user = { id: 'user-1', email: 'lorenzo@example.test' };

const ME = {
  user_id: 'user-1',
  name: 'Lorenzo',
  role: 'owner' as const,
  joined_at: '2026-12-01T09:00:00Z',
  is_me: true,
};
const BEN = {
  user_id: 'user-2',
  name: 'Ben',
  role: 'member' as const,
  joined_at: '2026-12-02T09:00:00Z',
  is_me: false,
};

/** An item as the server sent it, added by `createdBy`. */
function pulled(id: string, name: string, createdBy: string): Item {
  return {
    id,
    owner_id: 'local',
    created_by: createdBy,
    created_at: '2026-12-01T09:00:00.000Z',
    updated_at: '2026-12-01T09:00:00.000Z',
    name,
    location: 'fridge',
    expiry_kind: 'none',
    source: 'manual',
    status: 'active',
  };
}

async function openWith(household: ReturnType<typeof fakeHousehold>, path = '/inventory') {
  const repo = testRepository();
  await repo.sync.applyRemote('items', [
    pulled('aaaaaaaa-0000-4000-8000-000000000001', 'Milk', 'user-1'),
    pulled('aaaaaaaa-0000-4000-8000-000000000002', 'Yoghurt', 'user-2'),
  ]);
  await repo.items.create({ name: 'Butter', location: 'fridge' }); // not synced yet
  window.history.replaceState(null, '', path);
  render(<App repository={repo} auth={fakeAuth(user)} sync={null} household={household.remote} />);
}

afterEach(() => {
  resetMembersCache();
  localStorage.clear();
});

describe('Added by', () => {
  it('names other members on their items, and you in the detail sheet', async () => {
    await openWith(fakeHousehold({ members: [ME, BEN] }));
    const list = await screen.findByRole('list', { name: /items/i });
    await waitFor(() => expect(within(list).getByText(/added by Ben/)).toBeInTheDocument());
    const yoghurt = within(list).getByText('Yoghurt').closest('li')!;
    expect(yoghurt).toHaveTextContent('added by Ben');
    // Your own items, synced or not, stay uncluttered in the list.
    expect(within(list).getByText('Milk').closest('li')).not.toHaveTextContent(/added by/i);
    expect(within(list).getByText('Butter').closest('li')).not.toHaveTextContent(/added by/i);

    fireEvent.click(within(list).getByText('Butter'));
    expect(await screen.findByText(/^Added by you, /)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(within(list).getByText('Yoghurt'));
    expect(await screen.findByText(/^Added by Ben, /)).toBeInTheDocument();
  });

  it('is not shown in a household of one', async () => {
    const household = fakeHousehold();
    await openWith(household);
    const list = await screen.findByRole('list', { name: /items/i });
    await waitFor(() => expect(household.remote.get).toHaveBeenCalled());
    await within(list).findByText('Yoghurt');
    expect(screen.queryByText(/Added by/)).not.toBeInTheDocument();
  });
});

describe('Your name in Settings → Household', () => {
  it('lets you choose the name others see', async () => {
    const household = fakeHousehold({ members: [ME, BEN] });
    await openWith(household, '/settings');
    const heading = await screen.findByRole('heading', { name: 'Household' });
    const section = within(heading.closest('section')!);
    expect(await section.findByText('You appear as')).toBeInTheDocument();

    fireEvent.click(section.getByRole('button', { name: 'Change your name' }));
    const input = section.getByLabelText('Your name');
    expect(input).toHaveValue('Lorenzo');
    fireEvent.change(input, { target: { value: '  Enzo  ' } });
    fireEvent.click(section.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(household.remote.setDisplayName).toHaveBeenCalledWith('Enzo'));
    expect(
      await section.findByText('Others in your household now see you as Enzo.'),
    ).toBeInTheDocument();
    expect(section.getByRole('list', { name: 'Members' })).toHaveTextContent('Enzo (you)');
  });

  it('refuses a name over 40 characters', async () => {
    const household = fakeHousehold({ members: [ME, BEN] });
    await openWith(household, '/settings');
    const heading = await screen.findByRole('heading', { name: 'Household' });
    const section = within(heading.closest('section')!);
    fireEvent.click(await section.findByRole('button', { name: 'Change your name' }));
    fireEvent.change(section.getByLabelText('Your name'), { target: { value: 'x'.repeat(41) } });
    fireEvent.click(section.getByRole('button', { name: 'Save' }));
    expect(await section.findByRole('alert')).toHaveTextContent('up to 40 characters');
    expect(household.remote.setDisplayName).not.toHaveBeenCalled();
  });
});
