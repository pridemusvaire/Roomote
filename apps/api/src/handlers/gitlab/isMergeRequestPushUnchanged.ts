import { isGitLabMergeRequestDiffUnchanged } from '@roomote/gitlab';

import type { GitLabMergeRequestWebhook } from './types';

/**
 * True when this update webhook came from a push that left the merge
 * request's own diff as it was (typically a merge of the target branch), so
 * a sync review would re-read a change that was already reviewed.
 *
 * Any doubt, including a GitLab API failure, answers `false` so the push is
 * still reviewed.
 */
export async function isMergeRequestPushUnchanged(
  payload: GitLabMergeRequestWebhook,
  headSha: string,
): Promise<boolean> {
  const { object_attributes: mergeRequest } = payload;
  const previousHeadSha = mergeRequest.oldrev;

  if (!previousHeadSha || !headSha) {
    return false;
  }

  try {
    return await isGitLabMergeRequestDiffUnchanged({
      projectId: payload.project.id,
      mergeRequestIid: mergeRequest.iid,
      previousHeadSha,
      headSha,
    });
  } catch (error) {
    console.warn(
      `[handleGitLabMergeRequest] Could not compare MR diffs for ${payload.project.path_with_namespace}!${mergeRequest.iid}; reviewing: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );

    return false;
  }
}
