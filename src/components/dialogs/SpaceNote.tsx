import React, { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import useRootStore from '../../hooks/useRootStore';
import { formatBytes } from '../../tools/format';
import { getMessage } from '../../tools/i18n';

interface SpaceClient {
  settings?: { downloadDir?: string };
  getFreeSpace: (path: string) => Promise<{ sizeBytes: number }>;
}

/** The bytes left on the disk of the default folder; null when nobody can tell */
const freeSpace = (client: SpaceClient | undefined): Promise<number | null> =>
  client
    ? client.getFreeSpace(client.settings?.downloadDir ?? '').then(
        ({ sizeBytes }) => sizeBytes,
        () => null
      )
    : Promise.resolve(null);

export async function isTooBig(client: SpaceClient | undefined, size: number): Promise<boolean> {
  if (!size) return false;
  const free = await freeSpace(client);
  return free !== null && size > free;
}

interface SpaceNoteProps {
  /** In bytes; 0 while it is not known */
  size: number;
  onKnown?: (tooBig: boolean) => void;
}

/** A warning, and only that: files can be on the disk already, or go to another one */
const SpaceNote = observer(({ size, onKnown }: SpaceNoteProps) => {
  const client = useRootStore()?.client as SpaceClient | undefined;
  const [free, setFree] = useState<number | null>(null);
  const known = useRef(onKnown);
  known.current = onKnown;

  const wanted = size > 0;
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    void freeSpace(client).then((bytes) => {
      if (!gone) setFree(bytes);
    });
    return () => {
      gone = true;
    };
  }, [client, wanted]);

  const tooBig = wanted && free !== null && size > free;
  useEffect(() => known.current?.(tooBig), [tooBig]);

  if (!tooBig) return null;
  return (
    <p role="alert" className="space-note">
      {getMessage('noSpaceLeft', [formatBytes(size), formatBytes(free)])}
    </p>
  );
});

export default SpaceNote;
