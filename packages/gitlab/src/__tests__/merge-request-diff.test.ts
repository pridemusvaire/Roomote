import { describe, expect, it, vi } from 'vitest';

vi.mock('@roomote/db/server', () => ({}));

import { isGitLabMergeRequestDiffUnchanged } from '../merge-request-diff';

type FileDiff = Record<string, unknown>;

const options = {
  projectId: 'acme/backend',
  mergeRequestIid: 7,
  previousHeadSha: 'old-sha',
  headSha: 'new-sha',
  token: 'glpat-test',
  apiBaseUrl: 'https://gitlab.example.com/api/v4',
};

function file(diff: string, overrides: FileDiff = {}): FileDiff {
  return {
    old_path: 'src/a.ts',
    new_path: 'src/a.ts',
    a_mode: '100644',
    b_mode: '100644',
    new_file: false,
    renamed_file: false,
    deleted_file: false,
    diff,
    ...overrides,
  };
}

const edit = (start: number) =>
  `@@ -${start},3 +${start},4 @@ function f() {\n a\n+b\n c\n`;

function gitlab(
  previous: FileDiff[],
  current: FileDiff[],
  versions = [
    { id: 12, head_commit_sha: 'new-sha' },
    { id: 11, head_commit_sha: 'old-sha' },
  ],
) {
  return vi.fn<typeof fetch>(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/versions')) return Response.json(versions);
    if (path.endsWith('/versions/11'))
      return Response.json({ diffs: previous });
    if (path.endsWith('/versions/12')) return Response.json({ diffs: current });
    return new Response('unexpected', { status: 500 });
  });
}

const unchanged = (fetchImpl: typeof fetch, extra = {}) =>
  isGitLabMergeRequestDiffUnchanged({ ...options, fetchImpl, ...extra });

describe('isGitLabMergeRequestDiffUnchanged', () => {
  it('is true when only hunk line numbers moved (merge from the target branch)', async () => {
    const fetchImpl = gitlab([file(edit(10))], [file(edit(42))]);
    expect(await unchanged(fetchImpl)).toBe(true);
  });

  it('ignores file order', async () => {
    const b = file(edit(1), { old_path: 'b.ts', new_path: 'b.ts' });
    const fetchImpl = gitlab([file(edit(1)), b], [b, file(edit(9))]);
    expect(await unchanged(fetchImpl)).toBe(true);
  });

  it('is false when a hunk body changed', async () => {
    const changed = edit(10).replace('+b', '+B');
    expect(await unchanged(gitlab([file(edit(10))], [file(changed)]))).toBe(
      false,
    );
  });

  it('is false when a file was added or removed', async () => {
    const extra = file(edit(1), { old_path: 'x.ts', new_path: 'x.ts' });
    expect(
      await unchanged(gitlab([file(edit(1))], [file(edit(1)), extra])),
    ).toBe(false);
    expect(
      await unchanged(gitlab([file(edit(1)), extra], [file(edit(1))])),
    ).toBe(false);
  });

  it('is false when a file mode changed', async () => {
    const exec = file(edit(1), { b_mode: '100755' });
    expect(await unchanged(gitlab([file(edit(1))], [exec]))).toBe(false);
  });

  it('is false when a diff was not rendered (empty, not a rename or mode change)', async () => {
    expect(await unchanged(gitlab([file('')], [file('')]))).toBe(false);
  });

  it('accepts a pure rename, which has an empty diff', async () => {
    const rename = file('', {
      old_path: 'a.ts',
      new_path: 'b.ts',
      renamed_file: true,
    });
    expect(await unchanged(gitlab([rename], [rename]))).toBe(true);
  });

  it('is false when either head has no version', async () => {
    const onlyNew = [{ id: 12, head_commit_sha: 'new-sha' }];
    const onlyOld = [{ id: 11, head_commit_sha: 'old-sha' }];
    expect(
      await unchanged(gitlab([file(edit(1))], [file(edit(1))], onlyNew)),
    ).toBe(false);
    expect(
      await unchanged(gitlab([file(edit(1))], [file(edit(1))], onlyOld)),
    ).toBe(false);
  });

  it('does not call GitLab for a missing or repeated sha', async () => {
    const fetchImpl = gitlab([], []);
    expect(await unchanged(fetchImpl, { previousHeadSha: '' })).toBe(false);
    expect(await unchanged(fetchImpl, { previousHeadSha: 'new-sha' })).toBe(
      false,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('is false without a token and makes no request', async () => {
    const fetchImpl = gitlab([], []);
    expect(await unchanged(fetchImpl, { token: '  ' })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads the two versions with bounded, authenticated requests', async () => {
    const fetchImpl = gitlab([file(edit(1))], [file(edit(1))]);
    await unchanged(fetchImpl);
    expect(
      fetchImpl.mock.calls.map(([url]) => new URL(String(url)).pathname).sort(),
    ).toEqual([
      '/api/v4/projects/acme%2Fbackend/merge_requests/7/versions',
      '/api/v4/projects/acme%2Fbackend/merge_requests/7/versions/11',
      '/api/v4/projects/acme%2Fbackend/merge_requests/7/versions/12',
    ]);
    for (const [, init] of fetchImpl.mock.calls) {
      expect(init?.redirect).toBe('error');
      expect(init?.headers).toMatchObject({ 'PRIVATE-TOKEN': 'glpat-test' });
    }
  });

  it('rejects when GitLab refuses the read, so the caller can fail open', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response('no', { status: 403 }),
    );
    await expect(unchanged(fetchImpl)).rejects.toThrow();
  });
});
