import { describe, expect, it } from 'vitest';
import { isMarkedPage, patternsOf } from '../pageMarks';

describe('pageMarks', () => {
  it('covers a site with its subdomains, and an address as it is', () => {
    expect(patternsOf(['example.org', '192.168.1.5', 'nas', '[::1]'])).toEqual([
      '*://*.example.org/*',
      '*://192.168.1.5/*',
      '*://nas/*',
      '*://[::1]/*',
    ]);
  });

  it('answers only the pages of the sites listed', () => {
    const sites = ['example.org'];
    expect(isMarkedPage('https://www.example.org/x', sites)).toBe(true);
    expect(isMarkedPage('https://badexample.org/x', sites)).toBe(false);
    expect(isMarkedPage('https://example.org.evil.net/', sites)).toBe(false);
    expect(isMarkedPage(undefined, sites)).toBe(false);
    expect(isMarkedPage('https://example.org/', [])).toBe(false);
  });
});
