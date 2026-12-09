/**
 * Account deletion (task 8, Req 8.3; households since task 20). Pure logic with
 * the Supabase calls injected, so it runs under Vitest as well as in the Deno
 * edge runtime.
 *
 * Storage goes first: if removing files fails, the account is still there and
 * the user can try again. Deleting the auth user then cascades through their
 * personal rows and their membership. The database takes care of the rest: a
 * household left empty is deleted with its items, overrides and recipes, and
 * one with other members keeps them (ownership passes on, "added by" empties).
 *
 * So files are removed only when the user is the household's last member:
 * the household folder and the user's own pre-household folder. When others
 * remain, the files stay, because the household's items still point to them.
 * Photos kept elsewhere (items someone else brought into the household) are
 * queued by the database when their items are deleted and removed by the
 * digest function's clean-up within 15 minutes (task 23).
 */

/** Buckets that hold household files under `<household id>/` (older ones under `<user id>/`). */
export const USER_BUCKETS = ['thumbnails'] as const;

const PAGE_SIZE = 100;

export interface StorageEntry {
  name: string;
  /** Folders have no id in Supabase listings. */
  id: string | null;
}

export interface AccountDeletionDeps {
  /** One page of entries directly inside `prefix`. */
  list(bucket: string, prefix: string, offset: number, limit: number): Promise<StorageEntry[]>;
  remove(bucket: string, paths: string[]): Promise<void>;
  /** The user's household and how many members it has, or null if they have none. */
  household(userId: string): Promise<{ id: string; members: number } | null>;
  deleteUser(userId: string): Promise<void>;
}

const UUID = /^[0-9a-f-]{36}$/i;

/** The folders to empty before the account goes. */
async function foldersToRemove(deps: AccountDeletionDeps, userId: string): Promise<string[]> {
  const household = await deps.household(userId);
  if (!household) return [userId];
  if (household.members > 1) return [];
  if (!UUID.test(household.id)) throw new Error('Invalid household id');
  return [household.id, userId];
}

/** Every file path under `prefix`, walking sub-folders. */
async function listFiles(deps: AccountDeletionDeps, bucket: string, prefix: string) {
  const files: string[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await deps.list(bucket, prefix, offset, PAGE_SIZE);
    for (const entry of page) {
      const path = `${prefix}/${entry.name}`;
      if (entry.id === null) files.push(...(await listFiles(deps, bucket, path)));
      else files.push(path);
    }
    if (page.length < PAGE_SIZE) return files;
  }
}

export async function deleteAccount(
  deps: AccountDeletionDeps,
  userId: string,
): Promise<{ removedFiles: number }> {
  if (!UUID.test(userId)) throw new Error('Invalid user id');
  const folders = await foldersToRemove(deps, userId);
  let removedFiles = 0;
  for (const bucket of USER_BUCKETS) {
    for (const folder of folders) {
      const files = await listFiles(deps, bucket, folder);
      for (let i = 0; i < files.length; i += PAGE_SIZE) {
        const batch = files.slice(i, i + PAGE_SIZE);
        await deps.remove(bucket, batch);
        removedFiles += batch.length;
      }
    }
  }
  await deps.deleteUser(userId);
  return { removedFiles };
}
