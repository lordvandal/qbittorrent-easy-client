import React, { useEffect, useState } from 'react';
import { CLIPBOARD_PERMISSION } from '../../../tools/readClipboard';
import { getMessage } from '../../../tools/i18n';
import { Switch } from './fields';

const msg = (key: string): string => getMessage(key);

const LABELS: Record<string, string> = {
  _execute_action: 'shortcutOpen',
  _execute_sidebar_action: 'shortcutSidebar',
  'add-clipboard': 'shortcutPaste',
  'toggle-alt-speed': 'shortcutSpeed',
};

/** Firefox only, from 137 on: Chrome has a page of its own for it */
const openShortcutSettings = (): void => {
  const { commands } = (
    globalThis as { browser?: { commands?: { openShortcutSettings?: () => Promise<void> } } }
  ).browser ?? { commands: undefined };
  if (commands?.openShortcutSettings) void commands.openShortcutSettings();
  else chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
};

/** The keys as they are now, and the permission one of them works better with */
const ShortcutsPanel = () => {
  const [commands, setCommands] = useState<chrome.commands.Command[]>([]);
  const [clipboard, setClipboard] = useState(false);

  useEffect(() => {
    const read = () => {
      chrome.commands?.getAll((list) => setCommands(list ?? []));
      chrome.permissions?.contains(CLIPBOARD_PERMISSION, (allowed) => setClipboard(allowed));
    };
    read();
    // Back from the browser's own page, where they are changed
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, []);

  const allowClipboard = (on: boolean) => {
    const answer = (changed: boolean) => {
      void chrome.runtime.lastError;
      if (changed) setClipboard(on);
    };
    if (on) chrome.permissions.request(CLIPBOARD_PERMISSION, answer);
    else chrome.permissions.remove(CLIPBOARD_PERMISSION, answer);
  };

  return (
    <>
      <ul>
        {commands
          .filter(({ name }) => name && LABELS[name])
          .map(({ name, shortcut }) => (
            <li key={name} className="row item-row">
              <div className="text">{msg(LABELS[name as string])}</div>
              <div className="control">
                <kbd>{shortcut || msg('shortcutNone')}</kbd>
              </div>
            </li>
          ))}
      </ul>
      <div className="row">
        <div className="text">
          <label htmlFor="clipboard-permission">{msg('clipboardAllow')}</label>
          <div className="hint">{msg('clipboardAllowHint')}</div>
        </div>
        <div className="control">
          <Switch
            id="clipboard-permission"
            checked={clipboard}
            onChange={(e) => allowClipboard(e.currentTarget.checked)}
          />
        </div>
      </div>
      <div className="row">
        <button type="button" className="button" onClick={openShortcutSettings}>
          {msg('shortcutsChange')}
        </button>
      </div>
    </>
  );
};

export default ShortcutsPanel;
