import { vi } from 'vitest';
import type {
  HouseholdDetails,
  HouseholdRemote,
  InvitePreview,
  JoinResult,
} from '../household/remote';

const ME = 'user-1';

/** An in-memory HouseholdRemote: the signed-in user owns "Flat 3" unless told otherwise. */
export function fakeHousehold(initial: Partial<HouseholdDetails> = {}) {
  let details: HouseholdDetails = {
    id: 'household-1',
    name: 'Flat 3',
    role: 'owner',
    members: [
      {
        user_id: ME,
        name: 'Lorenzo',
        role: 'owner',
        joined_at: '2026-12-01T09:00:00Z',
        is_me: true,
      },
    ],
    invites: [],
    ...initial,
  };
  let preview: InvitePreview = { status: 'invalid' };
  let joinResult: JoinResult = { status: 'invalid' };

  const remote = {
    get: vi.fn(async () => structuredClone(details)),
    createInvite: vi.fn(async () => {
      const invite = { code: 'K7MPQ2', expires_at: '2026-12-15T09:00:00Z' };
      details = { ...details, invites: [invite, ...details.invites] };
      return invite;
    }),
    revokeInvite: vi.fn(async (code: string) => {
      details = { ...details, invites: details.invites.filter((i) => i.code !== code) };
    }),
    preview: vi.fn(async (code: string): Promise<InvitePreview> => {
      void code;
      return preview;
    }),
    join: vi.fn(async (code: string, bringItems: boolean) => {
      void code;
      void bringItems;
      return joinResult;
    }),
    leave: vi.fn(async () => {
      details = { ...details, members: details.members.filter((m) => m.is_me), role: 'owner' };
    }),
    removeMember: vi.fn(async (userId: string) => {
      details = { ...details, members: details.members.filter((m) => m.user_id !== userId) };
    }),
    rename: vi.fn(async (name: string) => {
      details = { ...details, name };
    }),
    setDisplayName: vi.fn(async (name: string) => {
      const shown = name.trim() || 'lorenzo';
      details = {
        ...details,
        members: details.members.map((m) => (m.is_me ? { ...m, name: shown } : m)),
      };
      return shown;
    }),
  } satisfies HouseholdRemote;

  return {
    remote,
    set(next: Partial<HouseholdDetails>) {
      details = { ...details, ...next };
    },
    answerPreview(next: InvitePreview) {
      preview = next;
    },
    answerJoin(next: JoinResult) {
      joinResult = next;
    },
  };
}
