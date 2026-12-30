import React, { useState, type FormEvent } from 'react';
import { observer } from 'mobx-react';
import useRootStore from '../../../hooks/useRootStore';
import { savedServers, switchTo, withNewServer, withoutServer } from '../../../tools/servers';
import moveToServer from '../../../tools/moveToServer';
import { getMessage } from '../../../tools/i18n';
import type { SavedServer } from '../../../types/servers';
import { useDraft } from './draftContext';
import { AddField, AddForm, ToolButton } from './listEditors';

const msg = (key: string, value?: string): string => getMessage(key, value);

interface ServerRowProps {
  server: SavedServer;
  active: boolean;
  /** Unsaved changes belong to the server at work: save or drop them first */
  locked: boolean;
  onUse: () => void;
  onRename: (name: string) => void;
  onRemove: () => void;
}

const ServerRow = ({ server, active, locked, onUse, onRename, onRemove }: ServerRowProps) => {
  const [name, setName] = useState(server.name);
  const [asking, setAsking] = useState(false);
  return (
    <li>
      <form
        className="row add-form"
        aria-label={server.name}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (name.trim()) onRename(name.trim());
        }}
      >
        <AddField wide label={server.profile.hostname || '…'} value={name} onChange={setName} />
        {name.trim() !== server.name && (
          <button type="submit" className="button" disabled={!name.trim()}>
            {msg('save')}
          </button>
        )}
        {active ? (
          <span className="status ok">✓ {msg('serverInUse')}</span>
        ) : asking ? (
          <button type="button" className="button" onClick={onRemove}>
            {msg('confirmRemove')}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="button"
              disabled={locked}
              title={locked ? msg('saveFirst') : undefined}
              onClick={onUse}
            >
              {msg('serverUse')}
            </button>
            <ToolButton
              icon="trash"
              name={msg('removeItem', server.name)}
              onClick={() => setAsking(true)}
            />
          </>
        )}
      </form>
    </li>
  );
};

/** Several qBittorrents, one at work at a time. Changed at once, unlike the rest */
const ServersEditor = observer(() => {
  const rootStore = useRootStore();
  const draft = useDraft();
  const config = rootStore.config;
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  if (!config) return null;

  const servers = config.servers.length ? savedServers(config) : [];
  const move = (settings: object | null) => {
    setError('');
    moveToServer(rootStore, settings).catch((err: Error) => setError(err.message));
  };

  return (
    <>
      <ul>
        {servers.map((server) => (
          <ServerRow
            key={`${server.id} ${server.name}`}
            server={server}
            active={server.id === config.serverId}
            locked={draft.dirty}
            onUse={() => move(switchTo(config, server.id))}
            onRename={(newName) =>
              void config.setOptions({
                servers: servers.map((other) =>
                  other.id === server.id ? { ...other, name: newName } : other
                ),
              })
            }
            onRemove={() => void config.setOptions(withoutServer(config, server.id))}
          />
        ))}
      </ul>
      <AddForm
        error={error || (draft.dirty ? msg('saveFirst') : '')}
        disabled={draft.dirty || !config.hostname}
        onSubmit={() => {
          if (!name.trim() || draft.dirty || !config.hostname) return;
          move(withNewServer(config, name.trim()));
          setName('');
        }}
      >
        <AddField wide required label={msg('serverName')} value={name} onChange={setName} />
      </AddForm>
    </>
  );
});

export default ServersEditor;
