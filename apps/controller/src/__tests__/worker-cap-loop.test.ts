import type { TaskRun } from '@roomote/db/server';

const mocks = vi.hoisted(() => ({
  env: {} as { DOCKER_WORKER_MAX_ACTIVE?: number },
  count: vi.fn(),
  dequeue: vi.fn(),
  orphan: vi.fn(),
  findFirst: vi.fn(),
  findMany: vi.fn(),
  recover: vi.fn(),
  redisSet: vi.fn(),
}));

vi.mock('@roomote/env', () => ({ Env: mocks.env }));
vi.mock('@roomote/db/server', async () => ({
  ...(await vi.importActual<object>('@roomote/db/server')),
  db: {
    query: {
      taskRuns: { findFirst: mocks.findFirst, findMany: mocks.findMany },
    },
  },
}));
vi.mock('@roomote/redis', () => ({
  getRedis: () => ({ set: mocks.redisSet }),
  REDIS_KEYS: { CONTROLLER_HEARTBEAT: 'controller:heartbeat' },
}));
vi.mock('@roomote/cloud-agents/server', () => ({
  dequeueTaskRun: mocks.dequeue,
  releaseTaskRun: vi.fn(),
}));
vi.mock('@roomote/sdk/server', () => ({ finishRun: vi.fn() }));
vi.mock('../active-docker-runs', () => ({
  countActiveDockerRuns: mocks.count,
}));
vi.mock('../orphaned-task-runs', () => ({ getOrphanedTaskRun: mocks.orphan }));
vi.mock('../worker-bootstrap-restarts', () => ({
  findPersistedWorkerBootstrapRestarts: mocks.recover,
}));
vi.mock('../monitoring/sentry', () => ({
  captureControllerException: vi.fn(),
  captureControllerMessage: vi.fn(),
}));

import { BaseController } from '../BaseController';

const makeRun = (id: number) =>
  ({ id, payloadKind: 'standard', payload: { repo: 'acme/widgets' } }) as never;

class TestController extends BaseController {
  public spawned: number[] = [];
  private finishers: Array<() => void> = [];

  constructor() {
    super('production');
  }

  protected override async spawnWorker(taskRun: TaskRun): Promise<boolean> {
    this.spawned.push(taskRun.id);
    await new Promise<void>((resolve) => this.finishers.push(resolve));
    return true;
  }

  protected async spawnFreshWorker(): Promise<void> {}

  public queueRestart(id: number) {
    this.scheduleWorkerBootstrapRestart(makeRun(id));
  }

  public finishAll() {
    this.finishers.splice(0).forEach((finish) => finish());
  }
}

describe('BaseController active worker cap', () => {
  let controller: TestController;
  let loop: Promise<void>;

  async function run(ms = 3_000) {
    loop = controller.start();
    await vi.advanceTimersByTimeAsync(ms);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mocks.env.DOCKER_WORKER_MAX_ACTIVE = 2;
    mocks.count.mockResolvedValue(0);
    mocks.dequeue.mockResolvedValue(null);
    mocks.orphan.mockResolvedValue(null);
    mocks.recover.mockResolvedValue([]);
    mocks.findMany.mockResolvedValue([]);
    mocks.findFirst.mockImplementation(async () => makeRun(1));
    controller = new TestController();
  });

  afterEach(async () => {
    controller.finishAll();
    const stopping = controller.stop();
    await vi.advanceTimersByTimeAsync(2_000);
    await stopping;
    await loop;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('dequeues while under the cap', async () => {
    mocks.count.mockResolvedValue(1);
    mocks.dequeue.mockResolvedValueOnce(1);

    await run();

    expect(controller.spawned).toEqual([1]);
    expect(mocks.orphan).toHaveBeenCalled();
  });

  it('neither pops the queue nor scans for orphans at the cap', async () => {
    mocks.count.mockResolvedValue(2);

    await run(60_000);

    expect(mocks.dequeue).not.toHaveBeenCalled();
    expect(mocks.orphan).not.toHaveBeenCalled();
    // Liveness and bootstrap recovery stay above the gate.
    expect(mocks.redisSet.mock.calls.length).toBeGreaterThan(30);
    expect(mocks.recover.mock.calls.length).toBeGreaterThan(1);
    // At the cap the database is asked about once a second.
    expect(mocks.count.mock.calls.length).toBeLessThanOrEqual(61);
  });

  it('resumes once a slot frees', async () => {
    mocks.count.mockResolvedValue(2);
    await run();
    mocks.count.mockResolvedValue(1);
    mocks.dequeue.mockResolvedValueOnce(7);
    mocks.findFirst.mockResolvedValue(makeRun(7));

    await vi.advanceTimersByTimeAsync(2_000);

    expect(controller.spawned).toEqual([7]);
  });

  it('stops a queue burst exactly at the cap', async () => {
    mocks.count.mockImplementation(async (ids: number[]) => ids.length);
    let next = 0;
    mocks.dequeue.mockImplementation(async () => (next < 5 ? ++next : null));
    mocks.findFirst.mockImplementation(async () => makeRun(next));

    await run();

    expect(controller.spawned).toEqual([1, 2]);
    expect(mocks.dequeue).toHaveBeenCalledTimes(2);
  });

  it('keeps upstream behaviour and skips the count when unset', async () => {
    delete mocks.env.DOCKER_WORKER_MAX_ACTIVE;
    mocks.count.mockResolvedValue(99);
    mocks.dequeue.mockResolvedValueOnce(1);

    await run();

    expect(controller.spawned).toEqual([1]);
    expect(mocks.count).not.toHaveBeenCalled();
  });

  it('still retries a pending worker bootstrap at the cap', async () => {
    mocks.count.mockResolvedValue(2);
    controller.queueRestart(5);

    await run();

    expect(controller.spawned).toEqual([5]);
    expect(mocks.dequeue).not.toHaveBeenCalled();
  });
});
