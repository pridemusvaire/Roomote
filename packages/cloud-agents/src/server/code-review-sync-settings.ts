import {
  type ReasoningEffort,
  TaskPayloadKind,
  isConfiguredEnvValue,
  isReasoningEffort,
} from '@roomote/types';

/**
 * Optional model and reasoning level for review-sync runs, the re-reviews that
 * follow new commits. They read only the delta since the last review, so a
 * deployment can run them on a cheaper model than the initial review.
 */
export interface CodeReviewSyncSettings {
  modelId: string | null;
  reasoningEffort: ReasoningEffort | null;
}

type CodeReviewSyncOptions = {
  task: { type: TaskPayloadKind };
  sourceTaskType?: TaskPayloadKind;
  deploymentCodeReviewModelId?: string | null;
  deploymentCodeReviewReasoningEffort?: ReasoningEffort | null;
  deploymentCodeReviewSync?: CodeReviewSyncSettings | null;
};

export function readCodeReviewSyncEnv(
  env: Record<string, string | undefined> = process.env,
): CodeReviewSyncSettings {
  const model = env.R_CODE_REVIEW_SYNC_MODEL;
  const effort = env.R_CODE_REVIEW_SYNC_MODEL_REASONING_EFFORT?.trim();

  return {
    modelId: isConfiguredEnvValue(model) ? model.trim() : null,
    reasoningEffort: isReasoningEffort(effort) ? effort : null,
  };
}

/**
 * For a review-sync task, replaces the code review model and effort with the
 * sync ones, each falling back to the code review value when unset. Every
 * other task type, and a deployment with no sync value configured, gets the
 * same options object back, so callers can tell whether anything changed.
 */
export function withCodeReviewSyncSettings<O extends CodeReviewSyncOptions>(
  options: O,
): O {
  const sync = options.deploymentCodeReviewSync;
  const taskType = options.sourceTaskType ?? options.task.type;

  if (
    !sync ||
    (!sync.modelId && !sync.reasoningEffort) ||
    taskType !== TaskPayloadKind.GithubPrReviewSync
  ) {
    return options;
  }

  return {
    ...options,
    deploymentCodeReviewModelId:
      sync.modelId ?? options.deploymentCodeReviewModelId,
    deploymentCodeReviewReasoningEffort:
      sync.reasoningEffort ?? options.deploymentCodeReviewReasoningEffort,
  };
}
