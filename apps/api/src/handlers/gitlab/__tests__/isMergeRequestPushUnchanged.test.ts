const { mockIsGitLabMergeRequestDiffUnchanged } = vi.hoisted(() => ({
  mockIsGitLabMergeRequestDiffUnchanged: vi.fn(),
}));

vi.mock('@roomote/gitlab', () => ({
  isGitLabMergeRequestDiffUnchanged: mockIsGitLabMergeRequestDiffUnchanged,
}));

import { isMergeRequestPushUnchanged } from '../isMergeRequestPushUnchanged';
import type { GitLabMergeRequestWebhook } from '../types';

function makePayload(oldrev?: string): GitLabMergeRequestWebhook {
  return {
    object_kind: 'merge_request',
    project: { id: 123, path_with_namespace: 'acme/backend' },
    object_attributes: {
      action: 'update',
      id: 999,
      iid: 42,
      title: 'Update backend',
      url: 'https://gitlab.com/acme/backend/-/merge_requests/42',
      ...(oldrev ? { oldrev } : {}),
    },
  } as GitLabMergeRequestWebhook;
}

describe('isMergeRequestPushUnchanged', () => {
  beforeEach(() => {
    mockIsGitLabMergeRequestDiffUnchanged.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('asks GitLab to compare the previous and new head by project id', async () => {
    mockIsGitLabMergeRequestDiffUnchanged.mockResolvedValue(true);

    await expect(
      isMergeRequestPushUnchanged(makePayload('oldsha'), 'newsha'),
    ).resolves.toBe(true);
    expect(mockIsGitLabMergeRequestDiffUnchanged).toHaveBeenCalledWith({
      projectId: 123,
      mergeRequestIid: 42,
      previousHeadSha: 'oldsha',
      headSha: 'newsha',
    });
  });

  it('passes a changed diff through as false', async () => {
    mockIsGitLabMergeRequestDiffUnchanged.mockResolvedValue(false);

    await expect(
      isMergeRequestPushUnchanged(makePayload('oldsha'), 'newsha'),
    ).resolves.toBe(false);
  });

  it('is false without calling GitLab when a sha is missing', async () => {
    await expect(
      isMergeRequestPushUnchanged(makePayload(), 'newsha'),
    ).resolves.toBe(false);
    await expect(
      isMergeRequestPushUnchanged(makePayload('oldsha'), ''),
    ).resolves.toBe(false);
    expect(mockIsGitLabMergeRequestDiffUnchanged).not.toHaveBeenCalled();
  });

  it('fails open when the GitLab read throws', async () => {
    mockIsGitLabMergeRequestDiffUnchanged.mockRejectedValue(new Error('403'));

    await expect(
      isMergeRequestPushUnchanged(makePayload('oldsha'), 'newsha'),
    ).resolves.toBe(false);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('acme/backend!42'),
    );
  });
});
