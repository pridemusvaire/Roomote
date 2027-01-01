const { mockIsDiffUnchanged, mockFindLastReviewedHead } = vi.hoisted(() => ({
  mockIsDiffUnchanged: vi.fn(),
  mockFindLastReviewedHead: vi.fn(),
}));

vi.mock('@roomote/gitlab', () => ({
  isGitLabMergeRequestDiffUnchanged: mockIsDiffUnchanged,
}));

vi.mock('../findLastReviewedHead', () => ({
  findLastReviewedHead: mockFindLastReviewedHead,
}));

import { isMergeRequestPushUnchanged } from '../isMergeRequestPushUnchanged';
import type { GitLabMergeRequestWebhook } from '../types';

// What the merge request changes at each head. "merged" is a plain merge of
// the target branch into "fixed", so its own diff is the same.
const DIFF: Record<string, string> = {
  first: 'one',
  fixed: 'two',
  merged: 'two',
};

function push(oldrev: string, headSha: string): Promise<boolean> {
  return isMergeRequestPushUnchanged(
    {
      object_kind: 'merge_request',
      project: { id: 123, path_with_namespace: 'acme/backend' },
      object_attributes: {
        action: 'update',
        id: 999,
        iid: 42,
        title: 'Update backend',
        url: 'https://gitlab.com/acme/backend/-/merge_requests/42',
        oldrev,
      },
    } as GitLabMergeRequestWebhook,
    headSha,
  );
}

describe('isMergeRequestPushUnchanged', () => {
  beforeEach(() => {
    mockFindLastReviewedHead.mockReset();
    mockIsDiffUnchanged.mockReset();
    mockIsDiffUnchanged.mockImplementation(
      async (heads: { previousHeadSha: string; headSha: string }) =>
        DIFF[heads.previousHeadSha] === DIFF[heads.headSha],
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('is true when the diff equals the one at the last finished review', async () => {
    mockFindLastReviewedHead.mockResolvedValue('fixed');

    await expect(push('fixed', 'merged')).resolves.toBe(true);
    const target = { projectId: 123, mergeRequestIid: 42 };
    expect(mockFindLastReviewedHead).toHaveBeenCalledWith(target);
    expect(mockIsDiffUnchanged).toHaveBeenCalledWith({
      ...target,
      previousHeadSha: 'fixed',
      headSha: 'merged',
    });
  });

  it('is false for a merge of the target branch when the head before it was never reviewed', async () => {
    mockFindLastReviewedHead.mockResolvedValue('first');

    await expect(push('fixed', 'merged')).resolves.toBe(false);
  });

  it('is false when no review has finished yet, without comparing diffs', async () => {
    mockFindLastReviewedHead.mockResolvedValue(null);

    await expect(push('fixed', 'merged')).resolves.toBe(false);
    expect(mockIsDiffUnchanged).not.toHaveBeenCalled();
  });

  it('is true for a push back to the reviewed head itself', async () => {
    mockFindLastReviewedHead.mockResolvedValue('first');

    await expect(push('fixed', 'first')).resolves.toBe(true);
    expect(mockIsDiffUnchanged).not.toHaveBeenCalled();
  });

  it('is false without calling GitLab when the head is missing', async () => {
    await expect(push('fixed', '')).resolves.toBe(false);
    expect(mockFindLastReviewedHead).not.toHaveBeenCalled();
  });

  it.each([
    ['notes', mockFindLastReviewedHead],
    ['diffs', mockIsDiffUnchanged],
  ])('fails open when reading the %s throws', async (_, read) => {
    mockFindLastReviewedHead.mockResolvedValue('fixed');
    read.mockRejectedValue(new Error('403'));

    await expect(push('fixed', 'merged')).resolves.toBe(false);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('acme/backend!42'),
    );
  });
});
