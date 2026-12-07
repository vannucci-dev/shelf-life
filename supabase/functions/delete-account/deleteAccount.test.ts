import { describe, expect, it, vi } from 'vitest';
import { deleteAccount, type AccountDeletionDeps, type StorageEntry } from './deleteAccount';

const USER = '11111111-1111-4111-8111-111111111111';
const HOUSEHOLD = '33333333-3333-4333-8333-333333333333';

/** A fake bucket store: a map of full paths. Folders are implied by the paths. */
function fakeDeps(
  paths: string[],
  household: { id: string; members: number } | null = { id: HOUSEHOLD, members: 1 },
) {
  const files = new Set(paths);
  const calls: string[] = [];
  const deps: AccountDeletionDeps = {
    list: vi.fn(async (bucket: string, prefix: string, offset: number, limit: number) => {
      const entries = new Map<string, StorageEntry>();
      for (const path of [...files].sort()) {
        const [b, ...rest] = path.split(':');
        const full = rest.join(':');
        if (b !== bucket || !full.startsWith(`${prefix}/`)) continue;
        const [head, ...tail] = full.slice(prefix.length + 1).split('/');
        entries.set(head!, { name: head!, id: tail.length ? null : `id-${full}` });
      }
      return [...entries.values()].slice(offset, offset + limit);
    }),
    remove: vi.fn(async (bucket: string, removed: string[]) => {
      calls.push(`remove ${bucket} ${removed.length}`);
      for (const p of removed) files.delete(`${bucket}:${p}`);
    }),
    household: vi.fn(async () => household),
    deleteUser: vi.fn(async (id: string) => {
      calls.push(`deleteUser ${id}`);
    }),
  };
  return { deps, files, calls };
}

describe('deleteAccount', () => {
  it('removes every file in the user folder, including sub-folders, then the user', async () => {
    const { deps, files, calls } = fakeDeps([
      `thumbnails:${USER}/a.jpg`,
      `thumbnails:${USER}/b.jpg`,
      `thumbnails:${USER}/old/c.jpg`,
      'thumbnails:22222222-2222-4222-8222-222222222222/keep.jpg',
    ]);

    await expect(deleteAccount(deps, USER)).resolves.toEqual({ removedFiles: 3 });

    expect([...files]).toEqual(['thumbnails:22222222-2222-4222-8222-222222222222/keep.jpg']);
    expect(calls.at(-1)).toBe(`deleteUser ${USER}`);
  });

  it("also empties the household's folder when the user is its last member", async () => {
    const { deps, files } = fakeDeps([
      `thumbnails:${HOUSEHOLD}/a-thumb.jpg`,
      `thumbnails:${HOUSEHOLD}/a.jpg`,
      `thumbnails:${USER}/old-thumb.jpg`,
    ]);

    await expect(deleteAccount(deps, USER)).resolves.toEqual({ removedFiles: 3 });
    expect(files.size).toBe(0);
  });

  it('keeps every file when others are still in the household', async () => {
    const { deps, files, calls } = fakeDeps(
      [`thumbnails:${HOUSEHOLD}/a-thumb.jpg`, `thumbnails:${USER}/old-thumb.jpg`],
      { id: HOUSEHOLD, members: 2 },
    );

    await expect(deleteAccount(deps, USER)).resolves.toEqual({ removedFiles: 0 });
    expect(files.size).toBe(2);
    expect(calls).toEqual([`deleteUser ${USER}`]);
  });

  it('empties the user folder when they have no household', async () => {
    const { deps, files } = fakeDeps([`thumbnails:${USER}/a.jpg`], null);
    await expect(deleteAccount(deps, USER)).resolves.toEqual({ removedFiles: 1 });
    expect(files.size).toBe(0);
  });

  it('pages through large folders', async () => {
    const paths = Array.from({ length: 250 }, (_, i) => `thumbnails:${USER}/${i}.jpg`);
    const { deps, files, calls } = fakeDeps(paths);

    await expect(deleteAccount(deps, USER)).resolves.toEqual({ removedFiles: 250 });

    expect(files.size).toBe(0);
    expect(calls).toEqual([
      'remove thumbnails 100',
      'remove thumbnails 100',
      'remove thumbnails 50',
      `deleteUser ${USER}`,
    ]);
  });

  it('deletes the user even when they have no files', async () => {
    const { deps, calls } = fakeDeps([]);
    await deleteAccount(deps, USER);
    expect(calls).toEqual([`deleteUser ${USER}`]);
  });

  it('keeps the account when removing files fails, so the user can retry', async () => {
    const { deps } = fakeDeps([`thumbnails:${USER}/a.jpg`]);
    vi.mocked(deps.remove).mockRejectedValueOnce(new Error('storage down'));

    await expect(deleteAccount(deps, USER)).rejects.toThrow('storage down');
    expect(deps.deleteUser).not.toHaveBeenCalled();
  });

  it('refuses a malformed user id', async () => {
    const { deps } = fakeDeps([]);
    await expect(deleteAccount(deps, '../everyone')).rejects.toThrow('Invalid user id');
    expect(deps.list).not.toHaveBeenCalled();
  });
});
