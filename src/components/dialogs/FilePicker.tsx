import React, { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../../tools/format';
import stripBidiControls from '../../tools/stripBidiControls';
import { getMessage } from '../../tools/i18n';
import type { TorrentPreview } from '../../types/messages';

const RETRY_DELAY = 2000;
/** A magnet with no peers never answers: a minute and a half is a fair try */
const MAX_TRIES = 45;

type PreviewFiles = NonNullable<TorrentPreview['files']>;

interface FilePickerProps {
  /** What the files belong to: another one starts over */
  source: string;
  load: (source: string) => Promise<TorrentPreview>;
  /** The files left out, and how many there are; null while there is no choice */
  onChange: (choice: { filesUnwanted: number[]; fileCount: number } | null) => void;
  /** What the chosen files take, once they are known */
  onSize?: (size: number) => void;
}

/**
 * The files of a torrent before it is added, to leave some out. Fetched only
 * when asked for: a magnet's come from other peers and can take a while.
 */
const FilePicker = ({ source, load, onChange, onSize }: FilePickerProps) => {
  const [files, setFiles] = useState<PreviewFiles | null>(null);
  const [unwanted, setUnwanted] = useState<ReadonlySet<number>>(new Set());
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [error, setError] = useState('');
  // The fetch at work: another one, or a closed window, makes it stop
  const run = useRef(0);

  useEffect(
    () => () => {
      run.current++;
    },
    []
  );

  const choose = (list: PreviewFiles, next: ReadonlySet<number>) => {
    setUnwanted(next);
    onSize?.(list.reduce((sum, file, i) => (next.has(i) ? sum : sum + file.size), 0));
    onChange(
      next.size ? { filesUnwanted: [...next].sort((a, b) => a - b), fileCount: list.length } : null
    );
  };

  const fetchFiles = async () => {
    const id = ++run.current;
    setState('loading');
    setError('');
    try {
      for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY));
        if (id !== run.current) return;
        const preview = await load(source);
        if (id !== run.current) return;
        if (preview.files) {
          setFiles(preview.files);
          choose(
            preview.files,
            new Set(preview.files.flatMap((file, i) => (file.excluded ? [i] : [])))
          );
          setState('idle');
          return;
        }
      }
      throw new Error(getMessage('previewNoPeers'));
    } catch (err) {
      if (id !== run.current) return;
      setError((err as Error).message || getMessage('unexpectedError'));
      setState('failed');
    }
  };

  if (!files) {
    return (
      <div className="file-picker">
        <button type="button" onClick={fetchFiles} disabled={!source || state === 'loading'}>
          {getMessage(state === 'loading' ? 'previewLoading' : 'previewFiles')}
        </button>
        {error && (
          <p role="alert" className="problem">
            {error}
          </p>
        )}
      </div>
    );
  }

  const size = files.reduce((sum, file, i) => (unwanted.has(i) ? sum : sum + file.size), 0);
  const chosen = files.length - unwanted.size;
  // The torrent's own folder says nothing here and hides the end of the names
  const first = files[0]?.name ?? '';
  const root = first.slice(0, first.indexOf('/') + 1);
  const shared = files.every((file) => file.name.startsWith(root)) ? root.length : 0;

  return (
    <div className="file-picker">
      <label className="file-picker-all">
        <input
          type="checkbox"
          checked={unwanted.size === 0}
          ref={(input) => {
            if (input) input.indeterminate = chosen > 0 && unwanted.size > 0;
          }}
          onChange={(e) =>
            choose(files, e.target.checked ? new Set() : new Set(files.map((_, i) => i)))
          }
        />
        <span>{getMessage('previewChosen', [String(chosen), String(files.length)])}</span>
        <span className="size">{formatBytes(size)}</span>
      </label>
      <ul>
        {files.map((file, i) => (
          <li key={i}>
            <label>
              <input
                type="checkbox"
                checked={!unwanted.has(i)}
                onChange={(e) => {
                  const next = new Set(unwanted);
                  if (e.target.checked) next.delete(i);
                  else next.add(i);
                  choose(files, next);
                }}
              />
              <span title={stripBidiControls(file.name)}>
                {stripBidiControls(file.name.slice(shared))}
              </span>
              <span className="size">{formatBytes(file.size)}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default FilePicker;
