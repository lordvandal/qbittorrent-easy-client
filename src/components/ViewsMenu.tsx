import type { FocusEvent, FormEvent, KeyboardEvent } from 'react';
import React, { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import useRootStore from '../hooks/useRootStore';
import { getMessage } from '../tools/i18n';

/** The filters, the search and the order of the list, kept under a name */
const ViewsMenu = observer(() => {
  const config = useRootStore()?.config;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const refRoot = useRef<HTMLDivElement>(null);
  const refButton = useRef<HTMLButtonElement>(null);
  const refPanel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    refPanel.current?.querySelector<HTMLElement>('button, input')?.focus();
    const handlePointerDown = (e: PointerEvent) => {
      if (!refRoot.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  if (!config) return null;

  const close = () => {
    setOpen(false);
    refButton.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    // Left alone, the key would close the whole popup
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  const handleBlur = (e: FocusEvent) => {
    if (e.relatedTarget && !refRoot.current?.contains(e.relatedTarget as Node)) setOpen(false);
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    void config.saveView(name.trim());
    setName('');
    close();
  };

  const title = getMessage('views');

  return (
    <div className="sort-menu views-menu" ref={refRoot} onBlur={handleBlur}>
      <button
        ref={refButton}
        type="button"
        className="btn views"
        title={title}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <div
          ref={refPanel}
          className="sort-list"
          role="dialog"
          aria-label={title}
          onKeyDown={handleKeyDown}
        >
          {config.views.length > 0 && (
            <ul role="group">
              {config.views.map((view) => (
                <li key={view.name}>
                  <button
                    type="button"
                    className="view"
                    onClick={() => {
                      void config.applyView(view);
                      close();
                    }}
                  >
                    {view.name}
                  </button>
                  <button
                    type="button"
                    className="remove"
                    title={getMessage('removeItem', view.name)}
                    aria-label={getMessage('removeItem', view.name)}
                    onClick={() => {
                      // The button goes with its view: the focus stays in here
                      refPanel.current?.querySelector('input')?.focus();
                      void config.removeView(view.name);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
          <form role="group" onSubmit={save}>
            <input
              type="text"
              required
              maxLength={60}
              aria-label={getMessage('OV_COL_NAME')}
              placeholder={getMessage('viewSave')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className="save" disabled={!name.trim()}>
              {getMessage('save')}
            </button>
          </form>
        </div>
      )}
    </div>
  );
});

export default ViewsMenu;
