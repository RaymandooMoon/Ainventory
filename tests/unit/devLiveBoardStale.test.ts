import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { boardCounts, type DevBoardDto } from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';

describe('boardCounts stale GitHub repos', () => {
  it('excludes stale repos from failing count and reports them as missing', () => {
    const board: DevBoardDto = {
      ok: true,
      generatedAtIso: '2026-12-26T10:00:00.000Z',
      github: {
        auth: 'token',
        refreshSeconds: 60,
        repos: [
          {
            id: 'invtry',
            labelKo: 'Ainventory',
            status: 'ok',
            reason: null,
            stale: false,
            measuredAtIso: '2026-12-26T10:00:00.000Z',
            openPrs: [],
            failures: [
              {
                name: 'ci',
                where: 'main',
                url: null,
                failedAtIso: '2026-12-26T09:50:00.000Z',
                retrying: false,
              },
            ],
            failuresReason: null,
          },
          {
            id: 'chemi',
            labelKo: '케미',
            status: 'ok',
            reason: 'RATE_LIMITED',
            stale: true,
            measuredAtIso: '2026-12-26T09:00:00.000Z',
            openPrs: [],
            failures: [
              {
                name: 'old-ci',
                where: 'main',
                url: null,
                failedAtIso: '2026-12-26T08:50:00.000Z',
                retrying: false,
              },
            ],
            failuresReason: null,
          },
        ],
      },
      approvals: { measuredAtIso: '2026-12-26T10:00:00.000Z', count: 0, items: [] },
    };

    const counts = boardCounts(board);
    assert.equal(counts.failing, 1);
    assert.deepEqual(counts.missingRepos, ['케미']);
    assert.equal(counts.missingReasons.length, 1);
    assert.match(counts.missingReasons[0], /^케미:/);
  });

  it('returns null failing count when every readable repo is stale', () => {
    const board: DevBoardDto = {
      ok: true,
      generatedAtIso: '2026-12-26T10:00:00.000Z',
      github: {
        auth: 'token',
        refreshSeconds: 60,
        repos: [
          {
            id: 'chemi',
            labelKo: '케미',
            status: 'ok',
            reason: 'UNREACHABLE',
            stale: true,
            measuredAtIso: '2026-12-26T09:00:00.000Z',
            openPrs: [],
            failures: [
              {
                name: 'old-ci',
                where: 'main',
                url: null,
                failedAtIso: '2026-12-26T08:50:00.000Z',
                retrying: false,
              },
            ],
            failuresReason: null,
          },
        ],
      },
      approvals: { measuredAtIso: '2026-12-26T10:00:00.000Z', count: 0, items: [] },
    };

    const counts = boardCounts(board);
    assert.equal(counts.failing, null);
    assert.deepEqual(counts.missingRepos, ['케미']);
  });
});
