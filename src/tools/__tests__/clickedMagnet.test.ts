import { describe, it, expect } from 'vitest';
import clickedMagnet from '../clickedMagnet';

describe('clickedMagnet', () => {
  it('reads the link Firefox put in the address, trackers and all', () => {
    const link = 'magnet:?xt=urn:btih:abc&dn=A+B&tr=https%3A%2F%2Ft%2Fa';
    expect(clickedMagnet(`?magnet=${encodeURIComponent(link)}`)).toBe(link);
  });

  it('takes nothing but a magnet', () => {
    expect(clickedMagnet('?magnet=https%3A%2F%2Fx')).toBeNull();
    expect(clickedMagnet('?magnet=javascript%3Aalert(1)')).toBeNull();
    expect(clickedMagnet('')).toBeNull();
  });
});
