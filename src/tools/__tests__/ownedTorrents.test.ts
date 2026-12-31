import { describe, expect, it } from 'vitest';
import findOwned from '../ownedTorrents';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const torrents = [
  {
    hash: A,
    name: 'Some.Film.2024.1080p-GRP',
    comment: 'https://www.site.org/details.php?id=12',
    progress: 1,
  },
  { hash: B, name: 'Short', comment: 'https://site.org/', progress: 0.5 },
];
const find = (links: [string, string][], page = 'https://site.org/browse.php') =>
  findOwned(
    links.map(([href, text]) => ({ href, text })),
    page,
    torrents
  ).map(({ index, hash }) => [index, hash]);

describe('findOwned', () => {
  it('knows a magnet by its hash, whatever it is called', () => {
    expect(
      find([
        [`magnet:?xt=urn:btih:${B.toUpperCase()}`, 'x'],
        [`magnet:?xt=urn:btih:${'c'.repeat(40)}`, 'Some.Film.2024.1080p-GRP'],
      ])
    ).toEqual([[0, B]]);
  });

  it('knows a page by the address in the comment, www or not, with more behind it', () => {
    expect(
      find([
        ['https://site.org/details.php?id=12&hit=1', 'x'],
        ['https://site.org/details.php?id=123', 'x'],
        ['https://other.org/details.php?id=12', 'x'],
      ])
    ).toEqual([[0, A]]);
  });

  it('does not take a front page in a comment for the torrent', () => {
    expect(
      find([
        ['https://site.org/', 'Home'],
        ['https://site.org/?page=2', '2'],
      ])
    ).toEqual([]);
  });

  it('knows a whole name, dots or spaces, but not a part of it or a short one', () => {
    expect(
      find([
        ['https://site.org/t/1', 'Some Film 2024 1080p-GRP'],
        ['https://site.org/t/2', 'Some.Film.2024.1080p-GRP.torrent'],
        ['https://site.org/t/3', 'Some.Film.2024.1080p-GRP2'],
        ['https://site.org/t/4', 'Short'],
      ])
    ).toEqual([
      [0, A],
      [1, A],
    ]);
  });

  it('marks the one download link on the page of a torrent, not one of several', () => {
    const page = 'https://site.org/details.php?id=12';
    expect(find([['https://site.org/download.php?id=12', 'Download']], page)).toEqual([[0, A]]);
    expect(
      find(
        [
          ['https://site.org/download.php?id=12', 'D'],
          ['https://site.org/download.php?id=13', 'D'],
        ],
        page
      )
    ).toEqual([]);
  });

  it('survives addresses that are none', () => {
    expect(
      find([
        ['', ''],
        ['javascript:void(0)', 'x'],
        ['http://[', 'x'],
      ])
    ).toEqual([]);
  });
});
