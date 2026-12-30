import React, { useState, type FormEvent } from 'react';
import qbRequest from '../../tools/qbRequest';
import { getMessage } from '../../tools/i18n';
import type { QbRequests, SearchPlugin } from '../../types/qbRequest';

interface SearchPluginsProps {
  plugins: SearchPlugin[];
  onChange: () => Promise<unknown>;
  open: boolean;
}

/** qBittorrent installs in the background and says nothing: looked at again */
const INSTALL_CHECKS = 5;
const INSTALL_DELAY = 1500;

/** The search plugins of the server: turned on or off, installed, removed */
const SearchPlugins = ({ plugins, onChange, open }: SearchPluginsProps) => {
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const change = async (
    args: QbRequests['searchPluginChange']['args'],
    checks = 1
  ): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await qbRequest('searchPluginChange', args);
      for (let check = 0; check < checks; check++) {
        if (checks > 1) await new Promise((resolve) => setTimeout(resolve, INSTALL_DELAY));
        await onChange();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const install = (e: FormEvent) => {
    e.preventDefault();
    const name = address.trim();
    if (!name) return;
    setAddress('');
    void change({ change: 'install', name }, INSTALL_CHECKS);
  };

  return (
    // Keyed: opened by itself while there are none, and folded once there are
    <details className="search-plugins" open={open} key={String(open)}>
      <summary>{getMessage('searchPlugins')}</summary>
      {plugins.length === 0 && <p>{getMessage('searchNoPlugins')}</p>}
      <ul>
        {plugins.map((plugin) => (
          <li key={plugin.name}>
            <label>
              <input
                type="checkbox"
                checked={plugin.enabled}
                disabled={busy}
                onChange={(e) =>
                  change({ change: e.target.checked ? 'enable' : 'disable', name: plugin.name })
                }
              />
              <span>
                {plugin.title} {plugin.version}
              </span>
            </label>
            <button
              type="button"
              disabled={busy}
              aria-label={`${getMessage('searchUninstall')}: ${plugin.title}`}
              onClick={() => change({ change: 'remove', name: plugin.name })}
            >
              {getMessage('searchUninstall')}
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={install}>
        <label className="dialog-field">
          <span>
            {getMessage('searchPluginUrl')}{' '}
            <a href="https://plugins.qbittorrent.org" target="_blank" rel="noopener noreferrer">
              plugins.qbittorrent.org
            </a>
          </span>
          <input
            type="text"
            placeholder="https://example.org/plugin.py"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <button type="submit" disabled={busy || !address.trim()}>
          {busy ? '…' : getMessage('searchInstall')}
        </button>
        {plugins.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => change({ change: 'update' }, INSTALL_CHECKS)}
          >
            {getMessage('update')}
          </button>
        )}
      </form>
      {error && (
        <p role="alert" className="problem">
          {error}
        </p>
      )}
    </details>
  );
};

export default SearchPlugins;
