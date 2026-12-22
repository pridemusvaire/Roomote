import {
  ORPHANED_AFTER_DEQUEUE_THRESHOLD_MS,
  resolveComputeProviderTarget,
  RunStatus,
} from '@roomote/types';
import {
  db,
  inArray,
  or,
  resolveDefaultComputeProvider,
  taskRuns,
} from '@roomote/db/server';

// Idle keeps its container but uses almost no CPU, and can stay idle for
// hours, so it must not hold a slot.
const CONTAINER_STATUSES: RunStatus[] = [
  RunStatus.Dequeued,
  RunStatus.Processing,
  RunStatus.Preparing,
  RunStatus.Spawning,
  RunStatus.Connecting,
  RunStatus.Running,
];

type Candidate = {
  status: RunStatus;
  dequeuedAt: Date | null;
  startedAt: Date | null;
  workerHeartbeatAt: Date | null;
};

/**
 * A row that has been silent this long must not block the queue. Stale
 * Dequeued rows are rescued by orphan recovery, which the cap itself gates.
 * For later statuses sleep-check reaps dead workers much sooner, but skips
 * some rows (for example ones already claimed for sleep). The bound is kept
 * long so that a live worker on an overloaded host is still counted.
 */
function isAlive(run: Candidate, now: Date): boolean {
  if (!CONTAINER_STATUSES.includes(run.status)) return false;

  const lastSignal =
    run.status === RunStatus.Dequeued
      ? run.dequeuedAt
      : (run.workerHeartbeatAt ?? run.startedAt ?? run.dequeuedAt);

  return (
    lastSignal !== null &&
    now.getTime() - lastSignal.getTime() < ORPHANED_AFTER_DEQUEUE_THRESHOLD_MS
  );
}

/**
 * Docker workers occupying the host: the union, by run id, of this
 * controller's in-flight spawns and the runs the database shows as holding a
 * container. A run popped from Redis stays Pending until its spawn
 * transaction lands, so neither source is enough on its own.
 */
export async function countActiveDockerRuns(
  inFlightRunIds: number[],
  now: Date = new Date(),
): Promise<number> {
  const holding = inArray(taskRuns.status, CONTAINER_STATUSES);
  const runs = await db.query.taskRuns.findMany({
    where: inFlightRunIds.length
      ? or(holding, inArray(taskRuns.id, inFlightRunIds))
      : holding,
    columns: {
      id: true,
      status: true,
      vendor: true,
      dequeuedAt: true,
      startedAt: true,
      workerHeartbeatAt: true,
    },
  });
  const inFlight = new Set(inFlightRunIds);
  const occupying = runs.filter(
    (run) => inFlight.has(run.id) || isAlive(run, now),
  );
  // Only unstamped rows need the deployment default, which costs a query.
  const defaultProvider = occupying.some((run) => !run.vendor)
    ? await resolveDefaultComputeProvider()
    : undefined;

  return occupying.filter(
    (run) =>
      resolveComputeProviderTarget(run.vendor, defaultProvider) === 'docker',
  ).length;
}
