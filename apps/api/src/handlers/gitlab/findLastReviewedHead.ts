import {
  parseReviewSummaryMarkerSha,
  parseReviewSummaryResultMetadata,
} from '@roomote/cloud-agents/server';
import {
  findLatestGitLabMergeRequestNote,
  getGitLabDeploymentUser,
} from '@roomote/gitlab';

// A run that broke off also ends as "reviewed", with the outcome
// "incomplete": it has not read the whole change.
function isFinishedReview(noteBody: string): boolean {
  const parsed = parseReviewSummaryResultMetadata(noteBody);

  return (
    parsed.format === 'structured' &&
    parsed.result !== null &&
    parsed.result.outcome !== 'incomplete'
  );
}

/**
 * The head of the last finished review of a merge request, read from the
 * marker in our own summary note, or `null` when no review has finished.
 * Notes by anyone else are ignored, so a pasted marker cannot stand in for
 * a review.
 */
export async function findLastReviewedHead({
  projectId,
  mergeRequestIid,
}: {
  projectId: string | number;
  mergeRequestIid: number;
}): Promise<string | null> {
  const self = await getGitLabDeploymentUser();

  if (!self) {
    return null;
  }

  const note = await findLatestGitLabMergeRequestNote({
    projectId,
    mergeRequestIid,
    matches: ({ author, body }) =>
      author.id === self.id && isFinishedReview(body),
  });

  return (note && parseReviewSummaryMarkerSha(note.body)) || null;
}
