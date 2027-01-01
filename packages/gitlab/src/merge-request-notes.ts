import { z } from 'zod';

import { requestGitLabJson, resolveGitLabToken } from './api';

const mergeRequestNoteSchema = z
  .object({
    id: z.number(),
    body: z.string(),
    author: z.object({ id: z.number() }).passthrough(),
  })
  .passthrough();

export type GitLabMergeRequestNote = z.infer<typeof mergeRequestNoteSchema>;

// Small pages keep one response of long notes under the bounded 1 MiB limit.
const NOTES_PER_PAGE = 20;
const MAX_NOTE_PAGES = 10;

/**
 * The most recently updated note that `matches`, or `null` when none of the
 * newest 200 does. Sorted by update time because a status note is edited in
 * place. Transport errors throw.
 */
export async function findLatestGitLabMergeRequestNote({
  projectId,
  mergeRequestIid,
  matches,
  token,
  apiBaseUrl,
  fetchImpl,
  signal,
}: {
  projectId: string | number;
  mergeRequestIid: number;
  matches: (note: GitLabMergeRequestNote) => boolean;
  token?: string;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<GitLabMergeRequestNote | null> {
  const gitLabToken = token ?? (await resolveGitLabToken());

  if (!gitLabToken?.trim()) {
    return null;
  }

  for (let page = 1; page <= MAX_NOTE_PAGES; page += 1) {
    const { data: notes, response } = await requestGitLabJson({
      apiBaseUrl,
      fetchImpl,
      signal,
      bounded: true,
      path: `/projects/${encodeURIComponent(String(projectId))}/merge_requests/${mergeRequestIid}/notes`,
      params: {
        order_by: 'updated_at',
        sort: 'desc',
        per_page: NOTES_PER_PAGE,
        page,
      },
      token: gitLabToken,
      schema: z.array(mergeRequestNoteSchema),
    });
    const match = notes.find(matches);

    if (match) {
      return match;
    }

    if (!response.headers.get('x-next-page')) {
      return null;
    }
  }

  return null;
}
