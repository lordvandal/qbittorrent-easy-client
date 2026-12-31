import type { FormEvent } from 'react';
import allFolders, { withFolder } from '../../tools/allFolders';
import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { observer } from 'mobx-react';
import Dialog from './Dialog';
import DirectorySelect, { pathOption, readDirectoryChoice } from '../DirectorySelect';
import useRootStore from '../../hooks/useRootStore';
import showError from '../../tools/showError';
import stripBidiControls from '../../tools/stripBidiControls';
import { useDialogClose } from '../../hooks/useDialogClose';
import { MAX_FETCH_SIZE, TORRENT_ADD_FAILED } from '../../constants';
import type { Folder } from '../../types/bg';
import withoutEllipsis from '../../tools/withoutEllipsis';
import { getMessage } from '../../tools/i18n';
import FilePicker from './FilePicker';
import { listTorrentFiles } from '../../tools/infoHash';
import AddOptions, { readAddOptions } from './AddOptions';
import AddRuleNote from './AddRuleNote';
import SpaceNote, { isTooBig } from './SpaceNote';
import { findAddRule, originHosts } from '../../tools/addRules';
import type { AddRule } from '../../types/addRule';
import type { SendFilesOptions } from '../../types/messages';

interface PutFilesDialogStore {
  close: () => void;
  files: File[];
  setFiles: (files: File[]) => void;
  setReady: (ready: boolean) => void;
}

interface PutFilesDialogProps {
  dialogStore: PutFilesDialogStore;
}

async function sizeOfFiles(files: readonly File[]): Promise<number> {
  const sizes = await Promise.all(
    files.map(async (file) => {
      if (file.size > MAX_FETCH_SIZE) return 0;
      const listed = listTorrentFiles(new Uint8Array(await file.arrayBuffer()));
      return listed?.files.reduce((sum, { size }) => sum + size, 0) ?? 0;
    })
  ).catch(() => [0]);
  return sizes.reduce((sum, size) => sum + size, 0);
}

const PutFilesDialog = observer(({ dialogStore }: PutFilesDialogProps) => {
  const rootStore = useRootStore();
  const config = rootStore?.config;
  const client = rootStore?.client;
  // Memoised: a fresh [] per render would rebuild the handlers below each time
  const serverFolders = rootStore?.client?.settings?.serverFolders;
  const folders = useMemo(
    () =>
      allFolders(config?.folders as Folder[] | undefined, serverFolders as Folder[] | undefined),
    [config?.folders, serverFolders]
  );
  // Only configured folders decide whether to ask: a drop with none sends at
  // once, and the destinations torrents use are offered when the dialog shows
  const hasDirectorySelect = folders.length > 0;
  const autoSubmittedRef = useRef(false);
  const [sending, setSending] = useState(false);
  const choice = useRef<Pick<SendFilesOptions, 'filesUnwanted' | 'fileCount'> | null>(null);
  const [size, setSize] = useState(0);
  const doesNotFit = useRef(false);
  // With no folder to choose the files go at once, unless they do not fit
  const [held, setHeld] = useState(false);
  const [weighing, setWeighing] = useState(true);
  const cancelled = useRef(false);
  const close = useDialogClose(dialogStore);
  const handleClose = () => {
    cancelled.current = true;
    close();
  };
  const addRules = config?.addRules;
  // The one rule all the files fall under fills in the fields. Undefined while
  // they are read, null when there is none, or not the same one for all
  const [rule, setRule] = useState<AddRule | null | undefined>(addRules?.length ? undefined : null);
  const byRules = rule === null && (addRules?.length ?? 0) > 0;
  useEffect(() => {
    if (!addRules?.length) return;
    let gone = false;
    const read = async (file: File) => {
      if (file.size > MAX_FETCH_SIZE) return undefined;
      const bytes = new Uint8Array(await file.arrayBuffer());
      return findAddRule(addRules, originHosts({ file: bytes }));
    };
    Promise.all(dialogStore.files.map(read)).then(
      ([first, ...others]) => {
        if (!gone) setRule(first && others.every((other) => other === first) ? first : null);
      },
      () => !gone && setRule(null)
    );
    return () => {
      gone = true;
    };
  }, [addRules, dialogStore]);

  const handleSubmit = useCallback(
    (e?: FormEvent<HTMLFormElement>) => {
      let directory: string | undefined = undefined;
      let options: SendFilesOptions | undefined = undefined;
      if (e) {
        e.preventDefault();
        const form = e.currentTarget;

        const directorySelect = form.elements.namedItem('directory') as HTMLSelectElement | null;
        if (directorySelect) {
          const choice = readDirectoryChoice(directorySelect.value, folders);
          if (choice.kind === 'path') directory = choice.path;
        }
        options = readAddOptions(form);
        if (choice.current && dialogStore.files.length === 1) {
          options = { ...options, ...choice.current };
        }
      }
      if (doesNotFit.current) options = { ...options, spaceKnown: true };
      if (byRules || (!e && addRules?.length)) options = { ...options, useRules: true };

      // Same size cap as the tab-fetch path: oversized files would be read
      // fully into memory before upload
      const files = dialogStore.files.filter((file: File) => file.size <= MAX_FETCH_SIZE);
      // Nothing to send: sendFiles([]) reached the daemon, added nothing and
      // still closed on a success path
      if (!dialogStore.files.length) {
        dialogStore.close();
        return;
      }
      if (files.length < dialogStore.files.length) {
        showError(getMessage('OV_FL_ERROR') || 'File too large', new Error('FILE_SIZE_EXCEEDED'));
        if (!files.length) {
          dialogStore.close();
          return;
        }
      }
      const urls = files.map((file: File) => URL.createObjectURL(file));
      const revokeAll = () => {
        for (const url of urls) {
          URL.revokeObjectURL(url);
        }
      };

      if (!client) {
        // Blob URLs were created but nothing will consume them
        revokeAll();
        showError(
          getMessage('OV_FL_ERROR') || 'Failed to send files',
          new Error('Client not ready')
        );
        dialogStore.close();
        return;
      }

      // Stay open until the background has read the blobs: closing immediately
      // let the popup document unload mid-transfer, which revokes the URLs and
      // silently loses the add
      setSending(true);
      // No options, no third argument: the server's defaults decide
      const request = options
        ? client.sendFiles(urls, directory, options)
        : client.sendFiles(urls, directory);
      request
        .then(
          () => {
            revokeAll();
            dialogStore.close();
          },
          (err) => {
            revokeAll();
            // The background already notified a failed add
            if (err?.code !== TORRENT_ADD_FAILED) {
              showError(getMessage('OV_FL_ERROR') || 'Failed to send files', err);
            }
            dialogStore.close();
          }
        )
        .catch(() => {
          /* close() on a destroyed store */
        });
    },
    [client, folders, dialogStore, byRules, addRules]
  );

  // Auto-submit when there is no directory to choose. The ref, not the empty
  // dependency array, is what makes this idempotent: React runs a mount effect
  // twice under StrictMode, preserving refs across the remount, and a second
  // submit here uploads the same torrents again.
  useEffect(() => {
    if (autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    const weigh = async () => {
      const total = await sizeOfFiles(dialogStore.files);
      setSize(total);
      const tooBig = !hasDirectorySelect && (await isTooBig(client, total));
      setWeighing(false);
      if (hasDirectorySelect || cancelled.current) return;
      if (tooBig) setHeld(true);
      else handleSubmit();
    };
    void weigh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { files } = dialogStore;
  const asks = hasDirectorySelect || held;
  const subject =
    files.length === 1
      ? stripBidiControls(files[0].name)
      : getMessage('selectedCount', [String(files.length)]);

  const directorySelect = hasDirectorySelect ? (
    <DirectorySelect
      // Keyed: a rule found meanwhile has other values to start with
      key={rule?.site}
      folders={withFolder(folders, rule?.folder)}
      defaultValue={rule?.folder ? pathOption(rule.folder) : undefined}
      knownDirectories={client?.knownDirectories}
      defaultDirectory={client?.settings?.downloadDir}
    />
  ) : null;

  return (
    <Dialog onClose={handleClose} title={withoutEllipsis(getMessage('Open_file'))}>
      <form onSubmit={handleSubmit}>
        <div className="dialog-main">
          <p className="dialog-subject" title={subject}>
            {subject}
          </p>
          <SpaceNote
            size={size}
            onKnown={(short) => {
              doesNotFit.current = short;
            }}
          />
          {asks && files.length === 1 && (
            <FilePicker
              source={files[0].name}
              load={async () => {
                const listed = listTorrentFiles(new Uint8Array(await files[0].arrayBuffer()));
                if (!listed) throw new Error(getMessage('previewUnreadable'));
                return listed;
              }}
              onChange={(value) => {
                choice.current = value;
              }}
              onSize={setSize}
            />
          )}
          {hasDirectorySelect && (
            <AddRuleNote rule={rule ?? undefined} several={byRules && files.length > 1} />
          )}
          {directorySelect}
          {hasDirectorySelect && <AddOptions key={rule?.site} rule={rule ?? undefined} />}
        </div>
        <div className="dialog-foot">
          <button type="button" onClick={handleClose}>
            {getMessage('DLG_BTN_CANCEL')}
          </button>
          <button
            type="submit"
            className="primary"
            disabled={sending || (weighing && !hasDirectorySelect)}
            data-autofocus
          >
            {sending ? '...' : getMessage('add')}
          </button>
        </div>
      </form>
    </Dialog>
  );
});

export default PutFilesDialog;
