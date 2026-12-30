import { describe, expect, it } from 'vitest';
import { applyAddRule, findAddRule, isAddRule, originHosts } from '../addRules';
import type { AddRule } from '../../types/addRule';

const rule = (site: string, part: Partial<AddRule> = {}): AddRule => ({
  site,
  category: '',
  labels: '',
  folder: '',
  start: '',
  ...part,
});

const bytes = (text: string) => new TextEncoder().encode(text);

describe('originHosts', () => {
  it('reads the page and the trackers of a magnet', () => {
    expect(
      originHosts({
        pageUrl: 'https://www.example.org/t/1',
        url: 'magnet:?xt=urn:btih:abc&tr=udp%3A%2F%2Ftracker.one%3A6969%2Fannounce&tr=https://two.net/a',
      })
    ).toEqual(['www.example.org', 'tracker.one', 'two.net']);
  });

  it('reads both tracker lists of a .torrent', () => {
    const file = bytes(
      'd8:announce19:http://one.org:80/a13:announce-listll19:http://one.org:80/ael16:udp://two.net:1/ee4:infod4:name1:xee'
    );
    expect(originHosts({ file })).toEqual(['one.org', 'two.net']);
  });

  it('gives nothing for what is not an address', () => {
    expect(originHosts({ url: 'not a link', file: bytes('garbage') })).toEqual([]);
  });
});

describe('findAddRule', () => {
  it('covers subdomains, not look-alikes', () => {
    const rules = [rule('example.org')];
    expect(findAddRule(rules, ['tracker.example.org'])).toBe(rules[0]);
    expect(findAddRule(rules, ['badexample.org'])).toBeUndefined();
  });

  it('prefers the rule that says more about where', () => {
    const rules = [rule('example.org'), rule('films.example.org')];
    expect(findAddRule(rules, ['films.example.org'])).toBe(rules[1]);
  });
});

describe('applyAddRule', () => {
  const films = rule('a.org', {
    category: 'films',
    labels: 'hd, new',
    folder: '/films',
    start: 'paused',
  });

  it('fills in what was not chosen', () => {
    expect(applyAddRule(films, undefined, { useRules: true } as object)).toEqual({
      directory: '/films',
      options: { category: 'films', labels: ['hd', 'new'], paused: true, useRules: true },
    });
  });

  it('gives way to what was chosen, the default folder included', () => {
    const { directory, options } = applyAddRule(films, '', { category: 'other', paused: false });
    expect(directory).toBe('');
    expect(options).toEqual({ category: 'other', labels: ['hd', 'new'], paused: false });
  });
});

describe('isAddRule', () => {
  it('refuses what a backup could have wrong', () => {
    expect(isAddRule(rule('example.org'))).toBe(true);
    expect(isAddRule(rule('https://example.org/x'))).toBe(false);
    expect(isAddRule({ ...rule('example.org'), start: 'later' })).toBe(false);
    expect(isAddRule(null)).toBe(false);
  });
});
