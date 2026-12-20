import { TaskPayloadKind } from '@roomote/types';
import { describe, expect, it } from 'vitest';

import {
  readCodeReviewSyncEnv,
  withCodeReviewSyncSettings,
} from '../code-review-sync-settings';

const base = {
  deploymentCodeReviewModelId: 'anthropic/claude-opus-5-5',
  deploymentCodeReviewReasoningEffort: 'high' as const,
  deploymentCodeReviewSync: {
    modelId: 'anthropic/claude-sonnet-5-5',
    reasoningEffort: 'medium' as const,
  },
};

describe('withCodeReviewSyncSettings', () => {
  it('swaps in the sync model and effort for review-sync tasks', () => {
    const result = withCodeReviewSyncSettings({
      ...base,
      task: { type: TaskPayloadKind.GithubPrReviewSync },
    });

    expect(result.deploymentCodeReviewModelId).toBe(
      'anthropic/claude-sonnet-5-5',
    );
    expect(result.deploymentCodeReviewReasoningEffort).toBe('medium');
  });

  it('leaves initial reviews on the code review model', () => {
    const options = {
      ...base,
      task: { type: TaskPayloadKind.GithubPrReview },
    };

    expect(withCodeReviewSyncSettings(options)).toBe(options);
  });

  it('returns the same options when no sync value is configured', () => {
    const options = {
      ...base,
      deploymentCodeReviewSync: { modelId: null, reasoningEffort: null },
      task: { type: TaskPayloadKind.GithubPrReviewSync },
    };

    expect(withCodeReviewSyncSettings(options)).toBe(options);
  });

  it('falls back per field, so an effort-only sync setting keeps the model', () => {
    const result = withCodeReviewSyncSettings({
      ...base,
      deploymentCodeReviewSync: { modelId: null, reasoningEffort: 'low' },
      task: { type: TaskPayloadKind.GithubPrReviewSync },
    });

    expect(result.deploymentCodeReviewModelId).toBe(
      'anthropic/claude-opus-5-5',
    );
    expect(result.deploymentCodeReviewReasoningEffort).toBe('low');
  });

  it('uses the source task type when a snapshot resume continues a sync review', () => {
    const result = withCodeReviewSyncSettings({
      ...base,
      task: { type: TaskPayloadKind.StandardTask },
      sourceTaskType: TaskPayloadKind.GithubPrReviewSync,
    });

    expect(result.deploymentCodeReviewModelId).toBe(
      'anthropic/claude-sonnet-5-5',
    );
  });

  it('does nothing when the sync settings are absent', () => {
    const options = {
      deploymentCodeReviewModelId: 'anthropic/claude-opus-5-5',
      task: { type: TaskPayloadKind.GithubPrReviewSync },
    };

    expect(withCodeReviewSyncSettings(options)).toBe(options);
  });
});

describe('readCodeReviewSyncEnv', () => {
  it('reads the sync model and effort from the environment', () => {
    expect(
      readCodeReviewSyncEnv({
        R_CODE_REVIEW_SYNC_MODEL: ' anthropic/claude-sonnet-5-5 ',
        R_CODE_REVIEW_SYNC_MODEL_REASONING_EFFORT: 'medium',
      }),
    ).toEqual({
      modelId: 'anthropic/claude-sonnet-5-5',
      reasoningEffort: 'medium',
    });
  });

  it('treats blank values and unknown efforts as unset', () => {
    expect(
      readCodeReviewSyncEnv({
        R_CODE_REVIEW_SYNC_MODEL: '  ',
        R_CODE_REVIEW_SYNC_MODEL_REASONING_EFFORT: 'turbo',
      }),
    ).toEqual({ modelId: null, reasoningEffort: null });
  });
});
