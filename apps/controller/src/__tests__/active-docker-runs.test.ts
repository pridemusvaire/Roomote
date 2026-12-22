import {
  ORPHANED_AFTER_DEQUEUE_THRESHOLD_MS as STALE_MS,
  RunStatus,
} from '@roomote/types';
import { drizzle, taskRuns } from '@roomote/db/server';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  resolveDefault: vi.fn(),
}));

vi.mock('@roomote/db/server', async () => ({
  ...(await vi.importActual<object>('@roomote/db/server')),
  db: { query: { taskRuns: { findMany: mocks.findMany } } },
  resolveDefaultComputeProvider: mocks.resolveDefault,
}));

import { countActiveDockerRuns } from '../active-docker-runs';

const now = new Date('2026-01-01T12:00:00Z');
const fresh = new Date(now.getTime() - 1_000);
const stale = new Date(now.getTime() - STALE_MS - 1_000);

function row(id: number, status: RunStatus, extra: object = {}) {
  return {
    id,
    status,
    vendor: 'docker',
    dequeuedAt: fresh,
    startedAt: null,
    workerHeartbeatAt: null,
    ...extra,
  };
}

async function count(rows: object[], inFlight: number[] = []) {
  mocks.findMany.mockResolvedValue(rows);
  return countActiveDockerRuns(inFlight, now);
}

describe('countActiveDockerRuns', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.resolveDefault.mockResolvedValue('docker');
  });

  it('selects container-holding rows and the in-flight ids', async () => {
    const holding = [
      RunStatus.Dequeued,
      RunStatus.Processing,
      RunStatus.Preparing,
      RunStatus.Spawning,
      RunStatus.Connecting,
      RunStatus.Running,
    ];
    const where = async (ids: number[]) => {
      await count([], ids);
      const filter = mocks.findMany.mock.lastCall![0].where;
      return drizzle.mock().select().from(taskRuns).where(filter).toSQL();
    };

    expect((await where([])).params).toEqual(holding);

    const withInFlight = await where([11, 12]);
    expect(withInFlight.params).toEqual([...holding, 11, 12]);
    expect(withInFlight.sql).toContain(' or "task_runs"."id" in ');
  });

  it('asks for the default provider only for unstamped runs', async () => {
    await count([row(1, RunStatus.Running)]);

    expect(mocks.resolveDefault).not.toHaveBeenCalled();
  });

  it('counts every status that holds a container', async () => {
    const statuses = [
      RunStatus.Dequeued,
      RunStatus.Processing,
      RunStatus.Preparing,
      RunStatus.Spawning,
      RunStatus.Connecting,
      RunStatus.Running,
    ];

    expect(await count(statuses.map((s, i) => row(i + 1, s)))).toBe(6);
  });

  it('does not count idle, pending or exited runs', async () => {
    expect(
      await count([
        row(1, RunStatus.Idle, { workerHeartbeatAt: fresh }),
        row(2, RunStatus.Pending),
        row(3, RunStatus.Completed),
        row(4, RunStatus.Failed),
      ]),
    ).toBe(0);
  });

  it('counts an in-flight run once, even while still pending', async () => {
    expect(await count([row(1, RunStatus.Pending)], [1])).toBe(1);
    expect(await count([row(1, RunStatus.Running)], [1])).toBe(1);
  });

  it('counts an in-flight run whatever its age', async () => {
    const old = row(1, RunStatus.Dequeued, { dequeuedAt: stale });

    expect(await count([old], [1])).toBe(1);
  });

  it('ignores dequeued runs that orphan recovery has to rescue', async () => {
    expect(
      await count([
        row(1, RunStatus.Dequeued, { dequeuedAt: stale }),
        row(2, RunStatus.Dequeued, { dequeuedAt: null }),
      ]),
    ).toBe(0);
  });

  it('ignores active runs whose worker stopped reporting long ago', async () => {
    expect(
      await count([
        row(1, RunStatus.Running, { workerHeartbeatAt: stale }),
        row(2, RunStatus.Preparing, { dequeuedAt: stale }),
        row(3, RunStatus.Running, { dequeuedAt: null }),
      ]),
    ).toBe(0);
  });

  it('counts long-lived runs with a fresh heartbeat', async () => {
    const long = row(1, RunStatus.Running, {
      dequeuedAt: stale,
      startedAt: stale,
      workerHeartbeatAt: fresh,
    });

    expect(await count([long])).toBe(1);
  });

  it('counts only docker runs, resolving a null vendor', async () => {
    const rows = [
      row(1, RunStatus.Running, { vendor: 'modal' }),
      row(2, RunStatus.Pending, { vendor: null }),
    ];

    expect(await count(rows, [1, 2])).toBe(1);

    mocks.resolveDefault.mockResolvedValue('modal');
    expect(await count(rows, [1, 2])).toBe(0);
  });
});
