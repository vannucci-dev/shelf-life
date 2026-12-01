/**
 * Account deletion (task 8, Req 8.3). Pure logic with the Supabase calls
 * injected, so it runs under Vitest as well as in the Deno edge runtime.
 *
 * Storage goes first: if removing files fails, the account is still there and
 * the user can try again. Deleting the auth user then cascades through every
 * table through the `owner_id` foreign keys.
 */

/** Buckets that hold per-user files under a `<user id>/` folder. */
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
  deleteUser(userId: string): Promise<void>;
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
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error('Invalid user id');
  let removedFiles = 0;
  for (const bucket of USER_BUCKETS) {
    const files = await listFiles(deps, bucket, userId);
    for (let i = 0; i < files.length; i += PAGE_SIZE) {
      const batch = files.slice(i, i + PAGE_SIZE);
      await deps.remove(bucket, batch);
      removedFiles += batch.length;
    }
  }
  await deps.deleteUser(userId);
  return { removedFiles };
}
