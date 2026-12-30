import React, { useState } from 'react';
import { observer } from 'mobx-react';
import useRootStore from '../../hooks/useRootStore';
import moveToServer from '../../tools/moveToServer';
import { switchTo } from '../../tools/servers';
import showError from '../../tools/showError';
import { getMessage } from '../../tools/i18n';

/** Which server the list is of, once there are several */
const ServerSelect = observer(() => {
  const rootStore = useRootStore();
  const config = rootStore?.config;
  const [moving, setMoving] = useState(false);
  if (!config || config.servers.length < 2) return null;

  const change = async (id: string) => {
    setMoving(true);
    // Files on screen are of a torrent the other server does not have
    rootStore.destroyFileList();
    try {
      await moveToServer(rootStore, switchTo(config, id));
    } catch (err) {
      showError(getMessage('OV_FL_ERROR'), err as Error);
    } finally {
      setMoving(false);
    }
  };

  return (
    <li className="server-select">
      <select
        aria-label={getMessage('optServer')}
        title={getMessage('optServer')}
        disabled={moving}
        value={config.serverId}
        onChange={(e) => void change(e.target.value)}
      >
        {config.servers.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </li>
  );
});

export default ServerSelect;
