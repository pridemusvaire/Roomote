import { z } from 'zod';

import { requestGitLabJson, resolveGitLabToken } from './api';
import {
  haveSameMergeRequestChange,
  mergeRequestVersionDetailSchema,
  mergeRequestVersionSchema,
} from './merge-request-diff-fingerprint';

/**
 * True when the merge request's own diff is the same at two heads, such as
 * before and after a merge of the target branch into the source branch with
 * no conflict edits. Whether the earlier head was reviewed is the caller's
 * to know.
 *
 * Answers `false` whenever it cannot be certain (a version missing, a diff
 * too large to render, no token): the caller then reviews. Transport errors
 * throw, and the caller treats those as `false` too.
 */
export async function isGitLabMergeRequestDiffUnchanged({
  projectId,
  mergeRequestIid,
  previousHeadSha,
  headSha,
  token,
  apiBaseUrl,
  fetchImpl,
  signal,
}: {
  projectId: string | number;
  mergeRequestIid: number;
  previousHeadSha: string;
  headSha: string;
  token?: string;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<boolean> {
  if (!previousHeadSha || !headSha || previousHeadSha === headSha) {
    return false;
  }

  const gitLabToken = token ?? (await resolveGitLabToken());

  if (!gitLabToken?.trim()) {
    return false;
  }

  const versionsPath = `/projects/${encodeURIComponent(String(projectId))}/merge_requests/${mergeRequestIid}/versions`;
  const read = <T>(path: string, schema: z.ZodType<T>) =>
    requestGitLabJson({
      apiBaseUrl,
      fetchImpl,
      signal,
      bounded: true,
      params: {},
      token: gitLabToken,
      path,
      schema,
    }).then(({ data }) => data);

  const versions = await read(versionsPath, z.array(mergeRequestVersionSchema));
  const previous = versions.find((v) => v.head_commit_sha === previousHeadSha);
  const current = versions.find((v) => v.head_commit_sha === headSha);

  if (!previous || !current || previous.id === current.id) {
    return false;
  }

  const [previousDetail, currentDetail] = await Promise.all([
    read(`${versionsPath}/${previous.id}`, mergeRequestVersionDetailSchema),
    read(`${versionsPath}/${current.id}`, mergeRequestVersionDetailSchema),
  ]);

  return haveSameMergeRequestChange(previousDetail, currentDetail);
}
