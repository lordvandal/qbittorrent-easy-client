import { beforeEach, describe, expect, it } from 'vitest';
import { readPage, torrentsOf } from '../pageLinks';

const HASH = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

/** As it reaches the page: only its own text, with nothing around it */
const sentReadPage = new Function(`return (${readPage.toString()})()`) as typeof readPage;

describe('the torrents of a page', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <table>
        <tr><td><a href="/t/1">Some Film 2020</a></td>
            <td><a href="magnet:?xt=urn:btih:${HASH}&amp;tr=x">Magnet</a></td>
            <td><a href="/download.php?id=1">Download</a></td></tr>
        <tr><td><a href="/files/second.torrent" title="Second">dl</a></td></tr>
      </table>
      <p>magnet:?xt=urn:btih:${OTHER}&dn=Written+out</p>
      <a href="/about">About</a>`;
  });

  it('lists each once, named after its row', () => {
    const links = torrentsOf([sentReadPage()]);
    expect(links.map(({ name }) => name)).toEqual([
      'Some Film 2020',
      'Some Film 2020',
      'Second',
      'Written out',
    ]);
    expect(links[0].url).toContain(HASH);
    expect(links[1].url).toMatch(/download\.php\?id=1$/);
    expect(links[3].url).toContain(OTHER);
  });

  it('finds none where there are none', () => {
    document.body.innerHTML = '<a href="/about">About</a>';
    expect(torrentsOf([readPage()])).toEqual([]);
  });
});
