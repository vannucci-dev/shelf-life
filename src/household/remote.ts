import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../supabase/client';

/**
 * The household RPCs (task 22, design §4.5), behind a small interface so the
 * screens can be tested without a server. Every call needs a signed-in user;
 * the server checks who may do what.
 */

export interface HouseholdMember {
  user_id: string;
  name: string;
  role: 'owner' | 'member';
  joined_at: string;
  is_me: boolean;
}

export interface HouseholdInvite {
  code: string;
  expires_at: string;
}

export interface HouseholdDetails {
  id: string;
  name: string;
  /** The caller's role. */
  role: 'owner' | 'member';
  members: HouseholdMember[];
  /** Open invites; always empty for a member who isn't the owner. */
  invites: HouseholdInvite[];
}

export type InviteFailure = 'invalid' | 'expired' | 'revoked' | 'rate_limited' | 'full';

export type InvitePreview =
  | {
      status: 'ok' | 'already_member';
      household_name: string;
      members: string[];
      expires_at: string;
      /** False when the joiner is in a shared household, which keeps its items. */
      can_bring_items: boolean;
      /** The joiner's active items, as the server has them. */
      my_item_count: number;
      leaving_shared: boolean;
    }
  | { status: InviteFailure; retry_after_seconds?: number };

export type JoinResult =
  | { status: 'joined'; household_id: string; brought_items: number }
  | { status: 'already_member'; household_id: string }
  | { status: InviteFailure; retry_after_seconds?: number };

export interface HouseholdRemote {
  get(): Promise<HouseholdDetails>;
  createInvite(): Promise<HouseholdInvite>;
  revokeInvite(code: string): Promise<void>;
  preview(code: string): Promise<InvitePreview>;
  join(code: string, bringItems: boolean): Promise<JoinResult>;
  leave(): Promise<void>;
  removeMember(userId: string): Promise<void>;
  rename(name: string): Promise<void>;
  /** Sets the name other members see (Req 11.14); blank goes back to the sign-in name. Returns the name now shown. */
  setDisplayName(name: string): Promise<string>;
}

export class HouseholdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HouseholdError';
  }
}

/** The server's own messages are written for people; network failures are not. */
function friendly(error: { message?: string }): HouseholdError {
  const message = error.message ?? '';
  if (/fetch|network|load failed/i.test(message)) {
    return new HouseholdError('Could not reach the server. Check your connection.');
  }
  return new HouseholdError(message || 'Something went wrong. Please try again.');
}

export function createSupabaseHouseholdRemote(client: SupabaseClient): HouseholdRemote {
  async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
    let result;
    try {
      result = await client.rpc(fn, args);
    } catch (e) {
      throw friendly(e instanceof Error ? e : {});
    }
    if (result.error) throw friendly(result.error);
    return result.data as T;
  }

  return {
    get: () => call<HouseholdDetails>('get_household'),
    createInvite: () => call<HouseholdInvite>('create_invite'),
    revokeInvite: (code) => call<void>('revoke_invite', { p_code: code }),
    preview: (code) => call<InvitePreview>('preview_invite', { p_code: code }),
    join: (code, bringItems) =>
      call<JoinResult>('join_household', { p_code: code, p_bring_items: bringItems }),
    leave: () => call<void>('leave_household').then(() => undefined),
    removeMember: (userId) => call<void>('remove_member', { p_user: userId }),
    rename: (name) => call<void>('rename_household', { p_name: name }),
    setDisplayName: (name) => call<string>('set_display_name', { p_name: name }),
  };
}

let remote: HouseholdRemote | null | undefined;

/** The app-wide household remote, or `null` when this build has no Supabase settings. */
export function getHouseholdRemote(): HouseholdRemote | null {
  if (remote !== undefined) return remote;
  const client = getSupabaseClient();
  remote = client ? createSupabaseHouseholdRemote(client) : null;
  return remote;
}

/** Invite codes: 6 characters from A–Z and 2–9 without 0/O and 1/I, any case, spaces ignored. */
export function normaliseCode(text: string): string | null {
  const code = text.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-HJ-NP-Z2-9]{6}$/.test(code) ? code : null;
}

export function inviteLink(code: string, origin = window.location.origin): string {
  return `${origin}/join/${code}`;
}

/** What to tell someone whose code didn't work. */
export function inviteFailureMessage(status: InviteFailure, retryAfterSeconds = 0): string {
  switch (status) {
    case 'invalid':
      return 'No household has that code. Check the letters and try again.';
    case 'expired':
      return 'This invite has expired. Ask whoever invited you for a new one.';
    case 'revoked':
      return 'This invite was cancelled by the household owner.';
    case 'full':
      return 'That household is full (20 people).';
    case 'rate_limited': {
      const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
      return `Too many tries. Wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} and try again.`;
    }
  }
}
