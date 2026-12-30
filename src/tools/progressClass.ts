interface TorrentState {
  hasError: boolean;
  isSeeding: boolean;
  isCompleted: boolean;
  isChecking: boolean;
  isStopped?: boolean;
  isStalled?: boolean;
  isQueuedToCheckFiles?: boolean;
  isQueuedToDownload?: boolean;
  isQueuedToSeed?: boolean;
  qbState?: string;
}

/**
 * What a torrent is doing, as a class for the colour of its state and bar.
 * Each state that needs telling apart at a glance has its own: seeding (bright
 * green) is not finished (muted green), downloading (blue) is not stopped,
 * queued or stalled (grey, or a paler blue), and checking or moving (amber)
 * is work in progress of another kind.
 */
export type ProgressClass =
  | 'error'
  | 'checking'
  | 'moving'
  | 'seeding'
  | 'queued'
  | 'complete'
  | 'stopped'
  | 'stalled'
  | 'downloading';

const progressClass = (torrent: TorrentState): ProgressClass => {
  if (torrent.hasError) return 'error';
  // A check runs its own progress over a torrent that may well be complete
  if (
    torrent.isChecking ||
    torrent.isQueuedToCheckFiles ||
    torrent.qbState === 'checkingResumeData'
  ) {
    return 'checking';
  }
  if (torrent.qbState === 'moving') return 'moving';
  if (torrent.isSeeding) return 'seeding';
  if (torrent.isQueuedToSeed || torrent.isQueuedToDownload) return 'queued';
  // Done and not seeding: stopped, or stopped by a share limit
  if (torrent.isCompleted) return 'complete';
  if (torrent.isStopped) return 'stopped';
  if (torrent.isStalled) return 'stalled';
  return 'downloading';
};

export default progressClass;
