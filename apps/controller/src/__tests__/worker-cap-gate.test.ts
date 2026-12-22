const mocks = vi.hoisted(() => ({
  env: {} as { DOCKER_WORKER_MAX_ACTIVE?: number },
  count: vi.fn(),
  capture: vi.fn(),
}));

vi.mock('@roomote/env', () => ({ Env: mocks.env }));
vi.mock('../active-docker-runs', () => ({
  countActiveDockerRuns: mocks.count,
}));
vi.mock('../monitoring/sentry', () => ({
  captureControllerException: mocks.capture,
}));

import { WorkerCapGate } from '../worker-cap-gate';

describe('WorkerCapGate', () => {
  const log = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'log').mockImplementation(log);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.env.DOCKER_WORKER_MAX_ACTIVE = 2;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs once when the cap is hit and once when it clears', async () => {
    const gate = new WorkerCapGate();
    const results: boolean[] = [];

    for (const active of [1, 2, 3, 2, 1, 0]) {
      mocks.count.mockResolvedValue(active);
      results.push(await gate.isFull([]));
    }

    expect(results).toEqual([false, true, true, true, false, false]);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('holds the queue and reports once while the count fails', async () => {
    const gate = new WorkerCapGate();
    mocks.count.mockRejectedValue(new Error('db down'));

    expect(await gate.isFull([])).toBe(true);
    expect(await gate.isFull([])).toBe(true);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
  });
});
