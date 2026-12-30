import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import probeServer from '../probeServer';
import type { ServerConnection } from '../../tools/serverUrl';

const server = (hostname: string, ssl = false): ServerConnection => ({
  ssl,
  hostname,
  port: 8080,
  pathname: '',
});

type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

/** One answer per host, whatever is asked */
let hosts: Record<string, Answer>;

const header = (init: RequestInit, name: string) =>
  (init.headers as Record<string, string>)[name] ?? '';

/** A qBittorrent without authentication (or this computer whitelisted) */
const open: Answer = (path) =>
  path.endsWith('/app/version') ? new Response('v5.1.2') : new Response('', { status: 404 });

/** A qBittorrent that asks to sign in: user "me", password "pass", key "qbt_key" */
const guarded: Answer = (path, init) => {
  if (path.endsWith('/auth/login')) {
    const form = new URLSearchParams(String(init.body));
    return form.get('username') === 'me' && form.get('password') === 'pass'
      ? new Response(null, { status: 204 })
      : new Response('Fails.');
  }
  if (header(init, 'Authorization') === 'Bearer qbt_key') return new Response('v5.2.0');
  if (header(init, 'Authorization')) return new Response('Unauthorized', { status: 401 });
  return new Response('Forbidden', { status: 403 });
};

const says =
  (status: number, body = ''): Answer =>
  () =>
    new Response(body, { status });

const after =
  (ms: number, answer: Answer): Answer =>
  async (path, init) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return answer(path, init);
  };

const fetchMock = vi.fn((url: string, init: RequestInit) => {
  const parsed = new URL(url);
  const answer = hosts[parsed.hostname];
  return answer
    ? Promise.resolve(answer(parsed.pathname, init))
    : Promise.reject(new TypeError('Failed to fetch'));
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  hosts = {};
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('probeServer', () => {
  it('recognises a qBittorrent by its version', async () => {
    hosts = { nas: open };
    await expect(probeServer([server('nas')])).resolves.toEqual({
      status: 'ok',
      server: server('nas'),
    });
    expect(fetchMock.mock.calls[0][0]).toBe('http://nas:8080/api/v2/app/version');
  });

  it('asks for an account when qBittorrent wants a sign-in', async () => {
    hosts = { nas: guarded };
    expect((await probeServer([server('nas')])).status).toBe('auth');
  });

  it('tells a wrong password from a refused host name, both 401 since 5.2', async () => {
    const account = { login: 'me', password: 'wrong' };
    hosts = {
      nas: (path) => new Response('', { status: path.endsWith('/auth/login') ? 401 : 403 }),
      alias: says(401),
    };
    expect((await probeServer([server('nas')], account)).status).toBe('auth');
    expect((await probeServer([server('alias')], account)).status).toBe('host');
  });

  it.each([
    [401, 'host'],
    [404, 'notTransmission'],
    [500, 'notTransmission'],
  ])('reads a %i as %s', async (status, expected) => {
    hosts = { nas: says(status) };
    expect((await probeServer([server('nas')])).status).toBe(expected);
  });

  it.each(['<html>', '{"result":"success"}', 'null', ''])(
    'is not fooled by a page that answers %j',
    async (body) => {
      hosts = { nas: says(200, body) };
      expect((await probeServer([server('nas')])).status).toBe('notTransmission');
    }
  );

  it('says that nothing answers, for no candidate too', async () => {
    expect(await probeServer([server('gone')])).toEqual({ status: 'unreachable' });
    expect(await probeServer([])).toEqual({ status: 'unreachable' });
  });

  it('signs in with a username and a password, carrying the cookie', async () => {
    hosts = { nas: guarded };
    // The mock keeps no cookie, so what is checked is how the login is sent
    await probeServer([server('nas')], { login: 'me', password: 'pass' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://nas:8080/api/v2/auth/login');
    expect(init.method).toBe('POST');
    expect(String(init.body)).toBe('username=me&password=pass');
    expect(init.credentials).toBe('include');
    expect(header(init, 'Authorization')).toBe('');
  });

  it('turns down a wrong password', async () => {
    hosts = { nas: guarded };
    expect((await probeServer([server('nas')], { login: 'me', password: 'no' })).status).toBe(
      'auth'
    );
  });

  it('sends an API key as a Bearer token when the username is empty', async () => {
    hosts = { nas: guarded };
    const result = await probeServer([server('nas')], { login: '', password: 'qbt_key' });
    expect(result.status).toBe('ok');
    for (const [, init] of fetchMock.mock.calls) {
      expect(header(init, 'Authorization')).toBe('Bearer qbt_key');
      expect(init.credentials).toBe('omit');
      // A redirect could take it to another host
      expect(init.redirect).toBe('manual');
    }
  });

  it('turns down a key qBittorrent does not know', async () => {
    hosts = { nas: guarded };
    expect((await probeServer([server('nas')], { login: '', password: 'qbt_bad' })).status).toBe(
      'auth'
    );
  });

  it('reads a banned address from the login', async () => {
    hosts = { nas: says(403) };
    expect((await probeServer([server('nas')], { login: 'me', password: 'pass' })).status).toBe(
      'denied'
    );
  });

  it('sends no account when it is given none', async () => {
    hosts = { nas: open };
    await probeServer([server('nas')]);
    expect(fetchMock.mock.calls.every(([, init]) => !header(init, 'Authorization'))).toBe(true);
    expect(fetchMock.mock.calls.every(([, init]) => init.credentials === 'omit')).toBe(true);
  });

  it('prefers the first of the list, even when it is slower', async () => {
    hosts = { first: after(500, open), second: open };
    const result = probeServer([server('first', true), server('second')]);
    await vi.advanceTimersByTimeAsync(1200);
    expect((await result).server?.hostname).toBe('first');
  });

  it('does not wait forever for a better one', async () => {
    hosts = { first: after(60_000, open), second: open };
    const result = probeServer([server('first', true), server('second')]);
    await vi.advanceTimersByTimeAsync(1600);
    expect((await result).server?.hostname).toBe('second');
  });

  it('tells the most useful of several failures', async () => {
    hosts = { page: says(200, '<html>'), closed: says(401) };
    const result = probeServer([server('gone'), server('page'), server('closed')]);
    expect(await result).toEqual({ status: 'host' });
  });
});
