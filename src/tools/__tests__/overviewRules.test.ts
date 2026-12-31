import { describe, expect, it } from 'vitest';
import trackerTotals, { commonStart, ratioOf } from '../trackerTotals';
import isLeftover from '../cleanupRules';

describe('trackerTotals', () => {
  it('adds up each tracker, a torrent with two counting for both', () => {
    const torrent = { size: 10, uploaded: 30, downloaded: 10 };
    const totals = trackerTotals([
      { ...torrent, trackerHosts: ['a', 'b'] },
      { ...torrent, trackerHosts: ['a'], trackerIssue: 'error' },
      { ...torrent, trackerHosts: [] },
    ]);
    expect(totals).toEqual([
      { host: 'a', torrents: 2, problems: 1, size: 20, uploaded: 60, downloaded: 20 },
      { host: 'b', torrents: 1, problems: 0, size: 10, uploaded: 30, downloaded: 10 },
    ]);
    expect(ratioOf(totals[0])).toBe(3);
    expect(ratioOf({ uploaded: 1, downloaded: 0 })).toBe(Infinity);
    expect(ratioOf({ uploaded: 0, downloaded: 0 })).toBe(0);
  });
});

describe('commonStart', () => {
  it.each([
    [['https://t.org/key/announce'], 'https://t.org/key/announce'],
    [['https://t.org/k1/announce', 'https://t.org/k2/announce'], 'https://t.org/'],
    [['https://t.org/announce?k=1', 'https://t.org/announce?k=2'], 'https://t.org/'],
    [[], ''],
  ])('%j → %s', (urls, start) => {
    expect(commonStart(urls)).toBe(start);
  });
});

describe('isLeftover', () => {
  const now = 1_000_000_000;
  const torrent = { shared: 1000, uploaded: 5, completedTime: now - 10 * 86400 };
  const none = { unregistered: false, ratio: null, days: null };

  it('finds nothing without a rule', () => {
    expect(isLeftover({ ...torrent, trackerIssue: 'unregistered' }, none, now)).toBe(false);
  });

  it('is enough for one rule to match', () => {
    expect(isLeftover(torrent, { ...none, ratio: 1 }, now)).toBe(true);
    expect(isLeftover(torrent, { ...none, ratio: 1.1 }, now)).toBe(false);
    expect(isLeftover(torrent, { ...none, days: 10 }, now)).toBe(true);
    expect(isLeftover(torrent, { ...none, days: 11 }, now)).toBe(false);
    expect(
      isLeftover(
        { ...torrent, trackerIssue: 'unregistered' },
        { ...none, unregistered: true, ratio: 9 },
        now
      )
    ).toBe(true);
    expect(
      isLeftover({ ...torrent, trackerIssue: 'error' }, { ...none, unregistered: true }, now)
    ).toBe(false);
  });

  it('counts a ratio without end as past any, and nothing sent as none', () => {
    expect(isLeftover({ ...torrent, shared: -2 }, { ...none, ratio: 100 }, now)).toBe(true);
    expect(isLeftover({ ...torrent, shared: -2, uploaded: 0 }, { ...none, ratio: 0.1 }, now)).toBe(
      false
    );
  });

  it('leaves alone what was never completed', () => {
    expect(isLeftover({ ...torrent, completedTime: 0 }, { ...none, days: 0 }, now)).toBe(false);
  });
});
