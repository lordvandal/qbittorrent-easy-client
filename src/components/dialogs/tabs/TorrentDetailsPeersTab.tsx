import type { FormEvent, MouseEvent } from 'react';
import React, { useState } from 'react';
import { speedToStr } from '../../../tools/format';
import { getMessage } from '../../../tools/i18n';
import type { PeerData, PeersFromData } from '../../../bg/TorrentService';

interface ResizeHandleProps {
  onMouseDown: (e: MouseEvent<HTMLDivElement>) => void;
  onClick: (e: MouseEvent<HTMLDivElement>) => void;
}

interface TorrentDetailsPeersTabProps {
  peers: PeerData[];
  loading: boolean;
  /** Null until the details have loaded */
  peersFrom: PeersFromData | null;
  widths: Record<string, number>;
  getResizeProps: (key: string) => ResizeHandleProps;
  /** Left out where the server cannot. Resolves to how many it took */
  onAddPeers?: (peers: string[]) => Promise<number>;
  onBanPeer?: (peer: PeerData) => Promise<void>;
}

const addressOf = ({ address, port }: PeerData): string =>
  address.includes(':') ? `[${address}]:${port}` : `${address}:${port}`;

const SOURCES: [keyof PeersFromData, string][] = [
  ['fromTracker', 'DT_PEERS_FROM_TRACKER'],
  ['fromDht', 'DT_PEERS_FROM_DHT'],
  ['fromPex', 'DT_PEERS_FROM_PEX'],
  ['fromLpd', 'DT_PEERS_FROM_LPD'],
  ['fromLtep', 'DT_PEERS_FROM_LTEP'],
  ['fromIncoming', 'DT_PEERS_FROM_INCOMING'],
  ['fromCache', 'DT_PEERS_FROM_CACHE'],
];

const TorrentDetailsPeersTab = ({
  peers,
  loading,
  peersFrom,
  widths,
  getResizeProps,
  onAddPeers,
  onBanPeer,
}: TorrentDetailsPeersTabProps) => {
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  /** The peer a second press bans */
  const [banning, setBanning] = useState('');

  const tell = (request: Promise<string>) =>
    request.then(setNote, (err: Error) => setNote(err.message));

  const add = (e: FormEvent) => {
    e.preventDefault();
    const list = typed.split(/[\s,]+/).filter(Boolean);
    if (!onAddPeers || !list.length) return;
    void tell(
      onAddPeers(list).then((count) => {
        setTyped('');
        setAdding(false);
        return getMessage('peersAdded', String(count));
      })
    );
  };

  const columns: { key: string; label: string; numeric?: boolean }[] = [
    { key: 'ip', label: getMessage('PRS_COL_IP') },
    { key: 'client', label: getMessage('PRS_COL_CLIENT') },
    { key: 'pct', label: '%', numeric: true },
    { key: 'dl', label: getMessage('OV_COL_DOWNSPD'), numeric: true },
    { key: 'ul', label: getMessage('OV_COL_UPSPD'), numeric: true },
    { key: 'flags', label: getMessage('peerFlags') },
  ];
  const sources = SOURCES.filter(([key]) => (peersFrom?.[key] ?? 0) > 0)
    .map(([key, label]) => `${getMessage(label)} ${peersFrom?.[key]}`)
    .join(', ');

  return (
    <>
      {peers.length > 0 ? (
        <table className="peer-list-table">
          <colgroup>
            {columns.map(({ key }) => (
              <col key={key} style={{ width: widths[key] }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map(({ key, label, numeric }) => (
                <th key={key} scope="col" className={numeric ? 'numeric' : undefined}>
                  <div title={label}>{label}</div>
                  <div className="resize-el" {...getResizeProps(key)} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {/* address alone collides for two peers behind one NAT (the
                RPC's address field is the bare IP), mixing their rows up */}
            {peers.map((peer, index) => (
              <tr key={`${peer.address}-${index}`}>
                <td title={addressOf(peer)}>
                  {onBanPeer && (
                    <button
                      type="button"
                      className={banning === addressOf(peer) ? 'peer-ban asking' : 'peer-ban'}
                      title={getMessage('banPeer')}
                      aria-label={`${getMessage('banPeer')}: ${peer.address}`}
                      onClick={() => {
                        if (banning !== addressOf(peer)) {
                          setBanning(addressOf(peer));
                          return;
                        }
                        setBanning('');
                        void tell(
                          onBanPeer(peer).then(() => getMessage('peerBanned', peer.address))
                        );
                      }}
                    >
                      {banning === addressOf(peer) ? getMessage('banPeer') : '⊘'}
                    </button>
                  )}
                  {peer.address}
                </td>
                <td title={peer.client}>{peer.client}</td>
                <td className="numeric">{(peer.progress * 100).toFixed(0)}%</td>
                <td className="numeric">
                  {peer.downloadSpeed ? speedToStr(peer.downloadSpeed) : '-'}
                </td>
                <td className="numeric">{peer.uploadSpeed ? speedToStr(peer.uploadSpeed) : '-'}</td>
                <td title={peer.flags}>{peer.flags}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="props-note">{loading ? getMessage('loading') : '-'}</p>
      )}
      {note && (
        <p role="status" className="props-note">
          {note}
        </p>
      )}
      {onAddPeers &&
        (adding ? (
          <form className="peer-add" onSubmit={add}>
            <label className="dialog-field">
              <span>{getMessage('addPeersHint')}</span>
              <textarea
                rows={3}
                autoFocus
                placeholder="192.0.2.10:6881&#10;[2001:db8::1]:6881"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </label>
            <button type="submit" className="dialog-button">
              {getMessage('add')}
            </button>
          </form>
        ) : (
          <p className="props-note">
            <button type="button" className="dialog-button" onClick={() => setAdding(true)}>
              {getMessage('addPeers')}
            </button>
          </p>
        ))}
      {sources && (
        <p className="props-note">
          {getMessage('DT_PEERS_FROM')}: {sources}
        </p>
      )}
    </>
  );
};

export default TorrentDetailsPeersTab;
