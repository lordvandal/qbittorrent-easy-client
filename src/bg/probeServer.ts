import fetchWithTimeout from '../tools/fetchWithTimeout';
import { buildServerUrl, type ServerConnection } from '../tools/serverUrl';
import type { ProbeResult, ProbeStatus } from '../types/probe';
import { installOriginFix, removeOriginFix } from './qbittorrent/originFix';

/** Someone is watching a spinner: less patient than the requests of the list */
const PROBE_TIMEOUT_MS = 10_000;
/** How much longer a better candidate is waited for, once another one answered */
const GRACE_MS = 1500;

interface Credentials {
  login: string;
  password: string;
}

const found = (status: ProbeStatus | undefined) => status === 'ok' || status === 'auth';

/** When none is the one: what says most about why comes first */
const FAILURES: ProbeStatus[] = ['denied', 'host', 'notTransmission', 'unreachable'];

interface Answer {
  status: number;
  text: string;
}

/**
 * Asks one address whether a qBittorrent Web UI answers there.
 *
 * /api/v2/app/version is the cheapest call of the API and answers a version
 * string such as "v5.1.2". Without an account, 403 is qBittorrent asking to
 * sign in, which is how it is recognised. An account with an empty username is
 * an API key (qBittorrent 5.2+), sent as a Bearer token; otherwise the account
 * signs in through /api/v2/auth/login first, as the Web UI itself does.
 */
async function probeOne(server: ServerConnection, account?: Credentials): Promise<ProbeStatus> {
  const base = buildServerUrl(server).replace(/\/+$/, '');
  const apiKey = account && account.login.trim() === '' && account.password ? account.password : '';
  const useCookie = Boolean(account && !apiKey);

  const call = (path: string, init: RequestInit = {}): Promise<Answer> =>
    fetchWithTimeout(
      `${base}/api/v2/${path}`,
      {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
        },
        // The browser's own sign-ins must not answer for the account typed
        // here, but a login made by this very probe has to be carried on
        credentials: useCookie ? 'include' : 'omit',
        redirect: 'manual',
      },
      PROBE_TIMEOUT_MS,
      async (response) => ({ status: response.status, text: await response.text() })
    );

  // Without it a login is refused as a cross-site request (see originFix)
  const slot = `probe:${base}`;
  installOriginFix(base, slot);
  try {
    if (useCookie && account) {
      const login = await call('auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          username: account.login,
          password: account.password,
        }).toString(),
      });
      // Too many failed logins: qBittorrent bans the address for a while
      if (login.status === 403) return 'denied';
      // From 5.2 on, 401 is both a wrong password and a refused host name. Any
      // other call tells them apart: only the name makes that one a 401 too
      if (login.status === 401) {
        return (await call('app/version')).status === 401 ? 'host' : 'auth';
      }
      if (login.status === 404) return 'notTransmission';
      const ok = login.status === 204 || (login.status === 200 && /^ok/i.test(login.text.trim()));
      if (!ok) return login.status === 200 ? 'auth' : 'notTransmission';
    }

    const answer = await call('app/version');
    if (answer.status === 200) {
      return /^v?\d+\.\d+/.test(answer.text.trim()) ? 'ok' : 'notTransmission';
    }
    // Not signed in, or a key it does not know
    if (answer.status === 403) return 'auth';
    if (answer.status === 401) return apiKey ? 'auth' : 'host';
    return 'notTransmission';
  } catch {
    return 'unreachable';
  } finally {
    removeOriginFix(slot);
  }
}

/**
 * Finds which of these servers is a qBittorrent, without saving anything.
 *
 * All are asked at once and the first of the list wins, not the fastest: an
 * encrypted connection must not lose to a plain one by a few milliseconds.
 */
export default function probeServer(
  servers: ServerConnection[],
  account?: Credentials
): Promise<ProbeResult> {
  const statuses: (ProbeStatus | undefined)[] = servers.map(() => undefined);
  if (!servers.length) return Promise.resolve({ status: 'unreachable' });

  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      clearTimeout(timer);
      const index = statuses.findIndex(found);
      resolve(
        index === -1
          ? { status: FAILURES.find((status) => statuses.includes(status)) ?? 'unreachable' }
          : { status: statuses[index] as ProbeStatus, server: servers[index] }
      );
    };

    servers.forEach(async (server, index) => {
      statuses[index] = await probeOne(server, account);
      const leader = statuses.findIndex((status) => status === undefined || found(status));
      if (leader === -1 || statuses[leader]) finish();
      else if (statuses.some(found)) timer ??= setTimeout(finish, GRACE_MS);
    });
  });
}
