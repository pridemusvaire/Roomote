const { mockGetGitLabDeploymentUser, mockFindLatestNote } = vi.hoisted(() => ({
  mockGetGitLabDeploymentUser: vi.fn(),
  mockFindLatestNote: vi.fn(),
}));

vi.mock('@roomote/gitlab', () => ({
  getGitLabDeploymentUser: mockGetGitLabDeploymentUser,
  findLatestGitLabMergeRequestNote: mockFindLatestNote,
}));

import { findLastReviewedHead } from '../findLastReviewedHead';

type Note = { id: number; body: string; author: { id: number } };

const ROOMOTE = 5;
const SHA = { first: 'a'.repeat(40), second: 'b'.repeat(40) };
const marker = (sha: string, rest: string) =>
  `<!-- roomote-review-summary sha=${sha} mode=sync agent=roomote version=3 ${rest} -->\nText.`;
const clean = (sha: string) =>
  marker(sha, 'phase=reviewed outcome=clean finding_count=0');

/** The notes of the merge request, latest updated first. */
function notes(...list: Array<[body: string, author?: number]>) {
  mockFindLatestNote.mockImplementation(
    async ({ matches }: { matches: (note: Note) => boolean }) =>
      list
        .map(([body, author = ROOMOTE], id) => ({
          id,
          body,
          author: { id: author },
        }))
        .find(matches) ?? null,
  );
}

const find = () =>
  findLastReviewedHead({ projectId: 123, mergeRequestIid: 42 });

describe('findLastReviewedHead', () => {
  beforeEach(() => {
    mockFindLatestNote.mockReset();
    mockGetGitLabDeploymentUser.mockReset();
    mockGetGitLabDeploymentUser.mockResolvedValue({
      id: ROOMOTE,
      username: 'roomote',
    });
  });

  it('is the head of a clean review, read from the right merge request', async () => {
    notes(['Thanks!'], [clean(SHA.first)]);

    expect(await find()).toBe(SHA.first);
    expect(mockFindLatestNote).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 123, mergeRequestIid: 42 }),
    );
  });

  it('counts a review that left findings', async () => {
    notes([
      marker(
        SHA.first,
        'phase=reviewed outcome=findings_remain finding_count=2',
      ),
    ]);

    expect(await find()).toBe(SHA.first);
  });

  it('is the latest of several finished reviews', async () => {
    notes([clean(SHA.second)], [clean(SHA.first)]);

    expect(await find()).toBe(SHA.second);
  });

  it.each([
    ['still running', marker(SHA.second, 'phase=reviewing')],
    [
      'broken off',
      marker(SHA.second, 'phase=reviewed outcome=incomplete finding_count=0'),
    ],
    ['without a readable result', marker(SHA.second, 'phase=reviewed')],
    [
      'of an old marker version',
      `<!-- roomote-review-summary sha=${SHA.second} version=2 phase=reviewed -->`,
    ],
    ['only quoted', `> ${clean(SHA.second)}`],
    ['with an unusable head', clean('not-a-sha')],
  ])('does not count a review %s', async (_, body) => {
    notes([body]);

    expect(await find()).toBeNull();
  });

  it('looks past an unfinished review to the finished one before it', async () => {
    notes([marker(SHA.second, 'phase=reviewing')], [clean(SHA.first)]);

    expect(await find()).toBe(SHA.first);
  });

  it('ignores a marker that someone else posted', async () => {
    notes([clean(SHA.second), 99]);

    expect(await find()).toBeNull();
  });

  it('is null without a GitLab connection and reads no notes', async () => {
    mockGetGitLabDeploymentUser.mockResolvedValue(null);

    expect(await find()).toBeNull();
    expect(mockFindLatestNote).not.toHaveBeenCalled();
  });
});
