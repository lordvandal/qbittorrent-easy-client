import { describe, expect, it } from 'vitest';
import ruleWords from '../ruleWords';

describe('ruleWords', () => {
  it.each([
    ['My.Show.S01E02.1080p.WEB-GRP', 'My Show'],
    ['[Group] Some Anime - 07 [1080p].mkv', 'Some Anime'],
    ['Other Show 2x05 HDTV', 'Other Show'],
    ['A Film (2020) 720p', 'A Film'],
    ['ubuntu-26.04-desktop', 'ubuntu-26.04-desktop'],
    ['S01E02', 'S01E02'],
  ])('%s', (title, words) => expect(ruleWords(title)).toBe(words));
});
