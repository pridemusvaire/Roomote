import {
  type TaskSpec,
  TaskPayloadKind,
  DEFAULT_TASK_MODEL_SETTINGS,
  getDefaultTaskModelId,
} from '@roomote/types';
import { describe, expect, it } from 'vitest';

import { resolveEffectiveHarnessModelState } from '../harness-model-overrides';

function makeTask(
  harnessModelOverrides?: TaskSpec['payload']['harnessModelOverrides'],
  type: TaskPayloadKind = TaskPayloadKind.StandardTask,
): TaskSpec {
  return {
    type,
    payload: {
      ...(harnessModelOverrides ? { harnessModelOverrides } : {}),
    },
  } as unknown as TaskSpec;
}

describe('resolveEffectiveHarnessModelState', () => {
  it('falls back to the current deployment default model when no OpenCode override is present', () => {
    const { model, task } = resolveEffectiveHarnessModelState({
      task: makeTask(),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
    });

    expect(model).toBe(getDefaultTaskModelId(DEFAULT_TASK_MODEL_SETTINGS));
    expect(task.payload.harnessModelOverrides).toEqual({
      'opencode-server': getDefaultTaskModelId(DEFAULT_TASK_MODEL_SETTINGS),
    });
  });

  it('resolves the persisted model from an OpenCode harness override', () => {
    const { model } = resolveEffectiveHarnessModelState({
      task: makeTask({
        'opencode-server': 'openrouter/z-ai/glm-5.3',
      }),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
    });

    expect(model).toBe('openrouter/z-ai/glm-5.3');
  });

  it('uses the deployment code review model for PR review tasks when no override is present', () => {
    const { model, task } = resolveEffectiveHarnessModelState({
      task: makeTask(undefined, TaskPayloadKind.GithubPrReview),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
      deploymentCodeReviewModelId: 'openrouter/z-ai/glm-5.2',
    });

    expect(model).toBe('openrouter/z-ai/glm-5.2');
    expect(task.payload.harnessModelOverrides).toEqual({
      'opencode-server': 'openrouter/z-ai/glm-5.2',
    });
  });

  it('uses the deployment code review model for PR review sync tasks', () => {
    const { model } = resolveEffectiveHarnessModelState({
      task: makeTask(undefined, TaskPayloadKind.GithubPrReviewSync),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
      deploymentCodeReviewModelId: 'openrouter/z-ai/glm-5.2',
    });

    expect(model).toBe('openrouter/z-ai/glm-5.2');
  });

  it('uses the sync code review model for PR review sync tasks and the code review model for initial reviews', () => {
    const common = {
      targetHarness: 'opencode-server' as const,
      isSnapshotResume: false,
      deploymentCodeReviewModelId: 'anthropic/claude-opus-5-5',
      deploymentCodeReviewSync: {
        modelId: 'anthropic/claude-sonnet-5-5',
        reasoningEffort: 'medium' as const,
      },
    };
    const sync = resolveEffectiveHarnessModelState({
      ...common,
      task: makeTask(undefined, TaskPayloadKind.GithubPrReviewSync),
    });
    const initial = resolveEffectiveHarnessModelState({
      ...common,
      task: makeTask(undefined, TaskPayloadKind.GithubPrReview),
    });

    expect(sync.model).toBe('anthropic/claude-sonnet-5-5');
    expect(initial.model).toBe('anthropic/claude-opus-5-5');
  });

  describe('review-sync reasoning effort on the default path', () => {
    const sync = (
      deploymentCodeReviewSync: {
        modelId: string | null;
        reasoningEffort: 'low' | 'medium' | null;
      },
      type: TaskPayloadKind = TaskPayloadKind.GithubPrReviewSync,
    ) =>
      resolveEffectiveHarnessModelState({
        task: makeTask(undefined, type),
        targetHarness: 'opencode-server',
        isSnapshotResume: false,
        deploymentCodeReviewModelId: 'anthropic/claude-opus-5-5',
        deploymentCodeReviewReasoningEffort: 'high',
        deploymentCodeReviewSync,
      });

    it('stamps the sync effort when a sync model and effort are set', () => {
      const { task } = sync({
        modelId: 'anthropic/claude-sonnet-5-5',
        reasoningEffort: 'medium',
      });

      expect(task.payload.reasoningEffort).toBe('medium');
    });

    it('falls back to the code review effort when only the sync model is set', () => {
      const { task } = sync({
        modelId: 'anthropic/claude-sonnet-5-5',
        reasoningEffort: null,
      });

      expect(task.payload.reasoningEffort).toBe('high');
    });

    it('stamps the sync effort on the code review model when only the effort is set', () => {
      const { model, task } = sync({ modelId: null, reasoningEffort: 'low' });

      expect(model).toBe('anthropic/claude-opus-5-5');
      expect(task.payload.reasoningEffort).toBe('low');
    });

    it('stamps nothing when no sync value is configured', () => {
      const { task } = sync({ modelId: null, reasoningEffort: null });

      expect(task.payload.reasoningEffort).toBeUndefined();
    });

    it('stamps nothing when the sync model does not support reasoning', () => {
      const modelId = 'openrouter/custom/no-reasoning-model';
      const { task } = resolveEffectiveHarnessModelState({
        task: makeTask(undefined, TaskPayloadKind.GithubPrReviewSync),
        targetHarness: 'opencode-server',
        isSnapshotResume: false,
        deploymentCodeReviewModelId: 'anthropic/claude-opus-5-5',
        deploymentCodeReviewSync: { modelId, reasoningEffort: 'medium' },
        deploymentTaskModelSettings: {
          models: [
            {
              id: modelId,
              displayName: 'No Reasoning Model',
              family: 'Custom',
              metadata: {
                contextWindow: null,
                inputTypes: null,
                inputPricePerToken: null,
                outputPricePerToken: null,
                lastRefreshedAt: null,
                supportsReasoning: false,
              },
            },
          ],
          allowedModelIds: [modelId],
          defaultModelId: modelId,
        },
      });

      expect(task.payload.reasoningEffort).toBeUndefined();
    });

    it('keeps an explicit per-task reasoning effort and model override over the sync settings', () => {
      const syncTask = makeTask(
        { 'opencode-server': 'openrouter/openai/gpt-5.6-terra' },
        TaskPayloadKind.GithubPrReviewSync,
      );
      syncTask.payload.reasoningEffort = 'max';

      const { model, task } = resolveEffectiveHarnessModelState({
        task: syncTask,
        targetHarness: 'opencode-server',
        isSnapshotResume: false,
        deploymentCodeReviewModelId: 'anthropic/claude-opus-5-5',
        deploymentCodeReviewSync: {
          modelId: 'anthropic/claude-sonnet-5-5',
          reasoningEffort: 'medium',
        },
      });

      expect(model).toBe('openrouter/openai/gpt-5.6-terra');
      expect(task.payload.reasoningEffort).toBe('max');
    });

    it('applies the sync effort to an explicit model override on a sync task', () => {
      const { task } = resolveEffectiveHarnessModelState({
        task: makeTask(
          { 'opencode-server': 'openrouter/openai/gpt-5.6-terra' },
          TaskPayloadKind.GithubPrReviewSync,
        ),
        targetHarness: 'opencode-server',
        isSnapshotResume: false,
        deploymentCodeReviewModelId: 'anthropic/claude-opus-5-5',
        deploymentCodeReviewReasoningEffort: 'high',
        deploymentCodeReviewSync: { modelId: null, reasoningEffort: 'low' },
      });

      expect(task.payload.reasoningEffort).toBe('low');
    });

    it('leaves follow-up reviews and non-review tasks on their own models and effort', () => {
      for (const type of [
        TaskPayloadKind.GithubPrReviewFollowUp,
        TaskPayloadKind.StandardTask,
      ]) {
        const { model, task } = sync(
          { modelId: 'anthropic/claude-sonnet-5-5', reasoningEffort: 'medium' },
          type,
        );

        expect(model).not.toBe('anthropic/claude-sonnet-5-5');
        expect(task.payload.reasoningEffort).toBeUndefined();
      }
    });

    it('does not stamp an effort when a sync snapshot resume has no source overrides', () => {
      const { model, task } = resolveEffectiveHarnessModelState({
        task: makeTask(undefined, TaskPayloadKind.StandardTask),
        targetHarness: 'opencode-server',
        isSnapshotResume: true,
        sourceTaskType: TaskPayloadKind.GithubPrReviewSync,
        deploymentCodeReviewModelId: 'anthropic/claude-opus-5-5',
        deploymentCodeReviewSync: {
          modelId: 'anthropic/claude-sonnet-5-5',
          reasoningEffort: 'medium',
        },
      });

      expect(model).toBe(getDefaultTaskModelId(DEFAULT_TASK_MODEL_SETTINGS));
      expect(task.payload.reasoningEffort).toBeUndefined();
    });

    it('stamps nothing for initial reviews even when sync values are set', () => {
      const { task } = sync(
        { modelId: 'anthropic/claude-sonnet-5-5', reasoningEffort: 'medium' },
        TaskPayloadKind.GithubPrReview,
      );

      expect(task.payload.reasoningEffort).toBeUndefined();
    });
  });

  it('uses the default coding model for PR review follow-up tasks', () => {
    const { model } = resolveEffectiveHarnessModelState({
      task: makeTask(undefined, TaskPayloadKind.GithubPrReviewFollowUp),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
      deploymentCodeReviewModelId: 'openrouter/z-ai/glm-5.2',
    });

    expect(model).toBe(getDefaultTaskModelId(DEFAULT_TASK_MODEL_SETTINGS));
  });

  it('falls back to the default task model for PR review tasks when no code review model is configured', () => {
    const { model } = resolveEffectiveHarnessModelState({
      task: makeTask(undefined, TaskPayloadKind.GithubPrReview),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
    });

    expect(model).toBe(getDefaultTaskModelId(DEFAULT_TASK_MODEL_SETTINGS));
  });

  it('keeps an explicit harness model override even for PR review tasks', () => {
    const { model } = resolveEffectiveHarnessModelState({
      task: makeTask(
        { 'opencode-server': 'openrouter/openai/gpt-5.6-terra' },
        TaskPayloadKind.GithubPrReview,
      ),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
      deploymentCodeReviewModelId: 'openrouter/z-ai/glm-5.2',
    });

    expect(model).toBe('openrouter/openai/gpt-5.6-terra');
  });

  it('keeps an explicit reasoning effort for a PR review model override', () => {
    const reviewTask = makeTask(
      { 'opencode-server': 'openrouter/openai/gpt-5.6-terra' },
      TaskPayloadKind.GithubPrReview,
    );
    reviewTask.payload.reasoningEffort = 'max';

    const { model, task } = resolveEffectiveHarnessModelState({
      task: reviewTask,
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
      deploymentCodeReviewModelId: 'openrouter/z-ai/glm-5.2',
      deploymentCodeReviewReasoningEffort: 'medium',
    });

    expect(model).toBe('openrouter/openai/gpt-5.6-terra');
    expect(task.payload.reasoningEffort).toBe('max');
  });

  it('stamps the default coding reasoning effort for a model override', () => {
    const { task } = resolveEffectiveHarnessModelState({
      task: makeTask({ 'opencode-server': 'openrouter/z-ai/glm-5.3' }),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
    });

    expect(task.payload.reasoningEffort).toBe('medium');
  });

  it('inherits the deployment coding reasoning effort for a model override', () => {
    const { task } = resolveEffectiveHarnessModelState({
      task: makeTask({ 'opencode-server': 'openrouter/z-ai/glm-5.3' }),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
      deploymentCodingReasoningEffort: 'xhigh',
    });

    expect(task.payload.reasoningEffort).toBe('xhigh');
  });

  it('keeps an explicit per-task reasoning effort over the deployment level', () => {
    const task = makeTask({ 'opencode-server': 'openrouter/z-ai/glm-5.3' });
    task.payload.reasoningEffort = 'low';

    const { task: nextTask } = resolveEffectiveHarnessModelState({
      task,
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
      deploymentCodingReasoningEffort: 'xhigh',
    });

    expect(nextTask.payload.reasoningEffort).toBe('low');
  });

  it('does not stamp a reasoning effort for models without reasoning support', () => {
    const { task } = resolveEffectiveHarnessModelState({
      task: makeTask({
        'opencode-server': 'openrouter/custom/no-reasoning-model',
      }),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
      deploymentTaskModelSettings: {
        models: [
          {
            id: 'openrouter/custom/no-reasoning-model',
            displayName: 'No Reasoning Model',
            family: 'Custom',
            metadata: {
              contextWindow: null,
              inputTypes: null,
              inputPricePerToken: null,
              outputPricePerToken: null,
              lastRefreshedAt: null,
              supportsReasoning: false,
            },
          },
        ],
        allowedModelIds: ['openrouter/custom/no-reasoning-model'],
        defaultModelId: 'openrouter/custom/no-reasoning-model',
      },
    });

    expect(task.payload.reasoningEffort).toBeUndefined();
  });

  it('does not stamp a reasoning effort when the deployment default model is applied', () => {
    const { task } = resolveEffectiveHarnessModelState({
      task: makeTask(),
      targetHarness: 'opencode-server',
      isSnapshotResume: false,
    });

    expect(task.payload.reasoningEffort).toBeUndefined();
  });

  it('stamps a reasoning effort when reusing snapshot-resume model overrides', () => {
    const { task } = resolveEffectiveHarnessModelState({
      task: makeTask(),
      targetHarness: 'opencode-server',
      isSnapshotResume: true,
      sourceRunHarnessModelOverrides: {
        'opencode-server': 'openrouter/z-ai/glm-5.2',
      },
      sourceTaskType: TaskPayloadKind.GithubPrReview,
      deploymentCodingReasoningEffort: 'high',
      deploymentCodeReviewReasoningEffort: 'xhigh',
    });

    expect(task.payload.reasoningEffort).toBe('xhigh');
  });

  it('migrates a legacy OpenCode model override during snapshot resume', () => {
    const { model, task } = resolveEffectiveHarnessModelState({
      task: makeTask(),
      targetHarness: 'opencode-server',
      isSnapshotResume: true,
      sourceRunHarnessModelOverrides: {
        'opencode-server': 'opencode/deepseek-v4-flash-0731',
      },
    });

    expect(model).toBe('opencode/deepseek-v4-flash');
    expect(task.payload.harnessModelOverrides).toEqual({
      'opencode-server': 'opencode/deepseek-v4-flash',
    });
  });
});
