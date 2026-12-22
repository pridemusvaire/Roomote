import { Env } from '@roomote/env';

import { countActiveDockerRuns } from './active-docker-runs';
import { captureControllerException } from './monitoring/sentry';

/**
 * Holds the dequeue loop while DOCKER_WORKER_MAX_ACTIVE Docker workers are
 * running. The queue pop cannot filter by provider, so at the cap queued runs
 * for other providers wait too. Waiting runs are left untouched in the queue.
 */
export class WorkerCapGate {
  private full = false;
  private failing = false;

  public async isFull(inFlightRunIds: number[]): Promise<boolean> {
    const cap = Env.DOCKER_WORKER_MAX_ACTIVE;
    if (cap === undefined) return false;

    let active: number;
    try {
      active = await countActiveDockerRuns(inFlightRunIds);
      this.failing = false;
    } catch (error) {
      // Fail closed, and report once: the loop retries every second.
      if (!this.failing) {
        captureControllerException(error, { phase: 'worker_cap_count' });
        console.error(
          `[WorkerCapGate] Could not count active workers, holding the queue: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      this.failing = true;
      return true;
    }

    const full = active >= cap;
    if (full !== this.full) {
      console.log(
        full
          ? `[WorkerCapGate] Active worker cap reached (${active}/${cap}), new task runs will wait`
          : `[WorkerCapGate] Active worker cap cleared (${active}/${cap}), resuming dequeue`,
      );
    }
    this.full = full;
    return full;
  }
}
