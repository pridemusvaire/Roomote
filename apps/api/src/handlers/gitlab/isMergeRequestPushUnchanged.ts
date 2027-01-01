import { isGitLabMergeRequestDiffUnchanged } from '@roomote/gitlab';

import { findLastReviewedHead } from './findLastReviewedHead';
import type { GitLabMergeRequestWebhook } from './types';

/**
 * True when the merge request's own diff is the one its last finished review
 * read (typically after a merge of the target branch), so a sync review
 * would re-read the same change.
 *
 * The comparison is with the last reviewed head, never with the head before
 * this push: that one may never have been reviewed, and skipping then leaves
 * the change unreviewed for good.
 *
 * Any doubt, including no finished review or a GitLab API failure, answers
 * `false` so the push is still reviewed.
 */
export async function isMergeRequestPushUnchanged(
  payload: GitLabMergeRequestWebhook,
  headSha: string,
): Promise<boolean> {
  const { object_attributes: mergeRequest, project } = payload;

  if (!headSha) {
    return false;
  }

  try {
    const target = { projectId: project.id, mergeRequestIid: mergeRequest.iid };
    const reviewedHeadSha = await findLastReviewedHead(target);

    if (!reviewedHeadSha) {
      return false;
    }

    return (
      reviewedHeadSha === headSha ||
      (await isGitLabMergeRequestDiffUnchanged({
        ...target,
        previousHeadSha: reviewedHeadSha,
        headSha,
      }))
    );
  } catch (error) {
    console.warn(
      `[handleGitLabMergeRequest] Could not compare MR diffs for ${project.path_with_namespace}!${mergeRequest.iid}; reviewing: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );

    return false;
  }
}
