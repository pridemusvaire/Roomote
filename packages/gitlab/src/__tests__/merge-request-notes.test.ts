import { describe, expect, it, vi } from 'vitest';

vi.mock('@roomote/db/server', () => ({}));

import { findLatestGitLabMergeRequestNote } from '../merge-request-notes';

const note = (id: number, body = 'text') => ({ id, body, author: { id: 5 } });

/** One array per page; every page but the last names a next one. */
function gitlab(pages: ReturnType<typeof note>[][]) {
  return vi.fn<typeof fetch>(async (input) => {
    const page = Number(new URL(String(input)).searchParams.get('page'));
    return Response.json(pages[page - 1] ?? [], {
      headers: { 'x-next-page': page < pages.length ? String(page + 1) : '' },
    });
  });
}

const find = (fetchImpl: typeof fetch, body: string, extra = {}) =>
  findLatestGitLabMergeRequestNote({
    projectId: 'acme/backend',
    mergeRequestIid: 7,
    matches: (candidate) => candidate.body === body,
    token: 'glpat-test',
    apiBaseUrl: 'https://gitlab.example.com/api/v4',
    fetchImpl,
    ...extra,
  });

describe('findLatestGitLabMergeRequestNote', () => {
  it('asks for the latest updated notes first and returns the first match', async () => {
    const fetchImpl = gitlab([[note(3), note(2, 'x'), note(1, 'x')]]);

    expect((await find(fetchImpl, 'x'))?.id).toBe(2);
    const url = new URL(String(fetchImpl.mock.calls[0]![0]));
    expect(url.pathname).toBe(
      '/api/v4/projects/acme%2Fbackend/merge_requests/7/notes',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      order_by: 'updated_at',
      sort: 'desc',
      per_page: '20',
      page: '1',
    });
  });

  it('reads on to a later page, and no further than the match', async () => {
    const fetchImpl = gitlab([[note(3)], [note(2, 'x')], [note(1, 'x')]]);

    expect((await find(fetchImpl, 'x'))?.id).toBe(2);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('is null when no note matches', async () => {
    expect(await find(gitlab([[note(2)], [note(1)]]), 'x')).toBeNull();
  });

  it('gives up after ten pages', async () => {
    const pages = Array.from({ length: 12 }, (_, i) => [note(12 - i)]);
    pages[10] = [note(2, 'x')];
    const fetchImpl = gitlab(pages);

    expect(await find(fetchImpl, 'x')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(10);
  });

  it('is null without a token and makes no request', async () => {
    const fetchImpl = gitlab([[note(1, 'x')]]);

    expect(await find(fetchImpl, 'x', { token: ' ' })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects when GitLab refuses the read', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response('no', { status: 403 }),
    );

    await expect(find(fetchImpl, 'x')).rejects.toThrow();
  });
});
