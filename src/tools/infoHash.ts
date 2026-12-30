/**
 * The v1 info-hash of a .torrent file, and of a magnet link.
 *
 * qBittorrent's /torrents/add answers "Ok." and nothing else on most versions,
 * so the torrent that was just added has to be found by its hash. Computing it
 * here is exact; looking for "the newest torrent" afterwards would race with
 * anything else adding torrents at the same time.
 */

/** Byte offset just past the bencoded value that starts at `pos` */
function skipValue(data: Uint8Array, pos: number): number {
  const c = data[pos];
  if (c === 0x69 /* i */) {
    const end = data.indexOf(0x65 /* e */, pos);
    if (end === -1) throw new Error('Bad bencode integer');
    return end + 1;
  }
  if (c === 0x6c /* l */ || c === 0x64 /* d */) {
    let p = pos + 1;
    while (data[p] !== 0x65) {
      if (p >= data.length) throw new Error('Unterminated bencode container');
      p = skipValue(data, p);
    }
    return p + 1;
  }
  if (c >= 0x30 && c <= 0x39) {
    const colon = data.indexOf(0x3a /* : */, pos);
    if (colon === -1) throw new Error('Bad bencode string');
    let len = 0;
    for (let i = pos; i < colon; i++) len = len * 10 + (data[i] - 0x30);
    return colon + 1 + len;
  }
  throw new Error('Bad bencode value');
}

function readString(data: Uint8Array, pos: number): [string, number] {
  const colon = data.indexOf(0x3a, pos);
  let len = 0;
  for (let i = pos; i < colon; i++) len = len * 10 + (data[i] - 0x30);
  const start = colon + 1;
  return [new TextDecoder().decode(data.subarray(start, start + len)), start + len];
}

/** The raw bytes of the top-level "info" dictionary, or null */
export function findInfoDict(data: Uint8Array): Uint8Array | null {
  if (data[0] !== 0x64) return null;
  let p = 1;
  while (p < data.length && data[p] !== 0x65) {
    const [key, valueStart] = readString(data, p);
    const valueEnd = skipValue(data, valueStart);
    if (key === 'info') return data.subarray(valueStart, valueEnd);
    p = valueEnd;
  }
  return null;
}

/** The torrent's name from its info dictionary, when it has one */
export function findName(data: Uint8Array): string | null {
  const info = findInfoDict(data);
  if (!info) return null;
  let p = 1;
  while (p < info.length && info[p] !== 0x65) {
    const [key, valueStart] = readString(info, p);
    const valueEnd = skipValue(info, valueStart);
    if (key === 'name' && info[valueStart] >= 0x30 && info[valueStart] <= 0x39) {
      return readString(info, valueStart)[0];
    }
    p = valueEnd;
  }
  return null;
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** SHA-1 of the info dictionary, lower-case hex; null when it is not a torrent */
export async function torrentInfoHash(data: Uint8Array): Promise<string | null> {
  try {
    const info = findInfoDict(data);
    if (!info) return null;
    // A copy: subtle.digest wants a plain ArrayBuffer-backed view
    const digest = await crypto.subtle.digest('SHA-1', new Uint8Array(info));
    return toHex(digest);
  } catch {
    return null;
  }
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32ToHex(text: string): string | null {
  let bits = '';
  for (const ch of text.toUpperCase()) {
    const v = BASE32.indexOf(ch);
    if (v === -1) return null;
    bits += v.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex.slice(0, 40);
}

/** The v1 hash (btih) and display name of a magnet link */
export function magnetInfo(url: string): { hash: string | null; name: string | null } {
  if (!/^magnet:/i.test(url)) return { hash: null, name: null };
  const query = url.slice(url.indexOf('?') + 1);
  let hash: string | null = null;
  let name: string | null = null;
  for (const part of query.split('&')) {
    const eq = part.indexOf('=');
    const key = (eq === -1 ? part : part.slice(0, eq)).toLowerCase();
    let value = eq === -1 ? '' : part.slice(eq + 1);
    try {
      value = decodeURIComponent(value.replace(/\+/g, ' '));
    } catch {
      // Left as it came
    }
    if (key === 'xt' && /^urn:btih:/i.test(value) && !hash) {
      const id = value.slice('urn:btih:'.length);
      if (/^[0-9a-f]{40}$/i.test(id)) hash = id.toLowerCase();
      else if (/^[a-z2-7]{32}$/i.test(id)) hash = base32ToHex(id);
    } else if (key === 'dn' && !name) {
      name = value;
    }
  }
  return { hash, name };
}

export interface TorrentFile {
  name: string;
  size: number;
}

/** The announce URLs of a .torrent */
export function listTrackers(data: Uint8Array): string[] {
  const found = new Set<string>();
  const collect = (value: Bencode): void => {
    if (ArrayBuffer.isView(value)) found.add(text(value));
    else if (Array.isArray(value)) value.forEach(collect);
  };
  try {
    if (data[0] !== 0x64) return [];
    let p = 1;
    while (p < data.length && data[p] !== 0x65) {
      const [key, valueStart] = readString(data, p);
      if (key === 'announce' || key === 'announce-list') collect(decode(data, valueStart)[0]);
      p = skipValue(data, valueStart);
    }
  } catch {
    // What was read before it broke off still counts
  }
  return [...found];
}

/** A bencoded value: numbers, byte strings, lists and dictionaries */
type Bencode = number | Uint8Array | Bencode[] | Map<string, Bencode>;

function decode(data: Uint8Array, pos: number, depth = 0): [Bencode, number] {
  if (depth > 32) throw new Error('Bencode nested too deep');
  const c = data[pos];
  if (c === 0x69) {
    const end = data.indexOf(0x65, pos);
    if (end === -1) throw new Error('Bad bencode integer');
    return [Number(new TextDecoder().decode(data.subarray(pos + 1, end))), end + 1];
  }
  if (c === 0x6c) {
    const list: Bencode[] = [];
    let p = pos + 1;
    while (data[p] !== 0x65) {
      const [value, next] = decode(data, p, depth + 1);
      list.push(value);
      p = next;
    }
    return [list, p + 1];
  }
  if (c === 0x64) {
    const map = new Map<string, Bencode>();
    let p = pos + 1;
    while (data[p] !== 0x65) {
      const [key, valueStart] = readString(data, p);
      const [value, next] = decode(data, valueStart, depth + 1);
      map.set(key, value);
      p = next;
    }
    return [map, p + 1];
  }
  const end = skipValue(data, pos);
  if (end > data.length) throw new Error('Bad bencode string');
  return [data.subarray(data.indexOf(0x3a, pos) + 1, end), end];
}

const text = (value: Bencode | undefined): string =>
  ArrayBuffer.isView(value) ? new TextDecoder().decode(value) : '';

/**
 * The files of a .torrent in the order qBittorrent numbers them: padding files
 * are not counted. Null when it is not a torrent, or has only the v2 layout.
 */
export function listTorrentFiles(data: Uint8Array): { name: string; files: TorrentFile[] } | null {
  try {
    const raw = findInfoDict(data);
    if (!raw) return null;
    const [info] = decode(raw, 0);
    if (!(info instanceof Map)) return null;
    const name = text(info.get('name.utf-8')) || text(info.get('name'));
    const length = info.get('length');
    if (typeof length === 'number') return { name, files: [{ name, size: length }] };
    const list = info.get('files');
    if (!Array.isArray(list)) return null;
    const files: TorrentFile[] = [];
    for (const file of list) {
      if (!(file instanceof Map)) return null;
      if (text(file.get('attr')).includes('p')) continue;
      const path = file.get('path.utf-8') ?? file.get('path');
      const size = file.get('length');
      if (!Array.isArray(path) || typeof size !== 'number') return null;
      files.push({ name: [name, ...path.map(text)].join('/'), size });
    }
    return { name, files };
  } catch {
    return null;
  }
}
