import React from 'react';
import NumberField from './NumberField';
import { kilobytesPerSecond } from '../../../tools/format';
import { getMessage } from '../../../tools/i18n';

/**
 * Every limit a torrent can have of its own: speed and peers, then when it
 * stops seeding.
 *
 * The daemon keeps a limit's value separately from whether it applies, so the
 * value stays in its field while the limit is off, greyed — turning it back on
 * restores the number the user set rather than zero.
 */
export interface TorrentLimits {
  honorsSessionLimits: boolean;
  downloadLimited: boolean;
  downloadLimit: number;
  uploadLimited: boolean;
  uploadLimit: number;
  peerLimit: number;
  seedRatioMode: number;
  seedRatioLimit: number;
  seedIdleMode: number;
  seedIdleLimit: number;
  /** qBittorrent only: how long it seeds at most, in minutes */
  seedTimeMode?: number;
  seedTimeLimit?: number;
}

/** Follow the settings of the server, a value of its own, or never stop */
const MODES: [number, string][] = [
  [0, 'DT_USE_GLOBAL'],
  [1, 'DT_CUSTOM'],
  [2, 'DT_UNLIMITED'],
];
const CUSTOM_MODE = 1;

interface TorrentDetailsLimitsTabProps {
  values: TorrentLimits;
  onChange: (patch: Partial<TorrentLimits>) => void;
  /**
   * Whether the server has a per-torrent peer limit and a way to leave a
   * torrent out of the global limits. qBittorrent has neither: the dialog
   * passes false, so the tab shows no setting that would do nothing.
   */
  sessionAndPeerLimits?: boolean;
}

const TorrentDetailsLimitsTab = ({
  values,
  onChange,
  sessionAndPeerLimits = true,
}: TorrentDetailsLimitsTabProps) => {
  const speedRow = (
    label: string,
    flag: 'downloadLimited' | 'uploadLimited',
    limit: 'downloadLimit' | 'uploadLimit'
  ) => (
    <div className="limit-row">
      <label>
        <input
          type="checkbox"
          checked={values[flag]}
          onChange={(e) => onChange({ [flag]: e.target.checked })}
        />
        {label}
      </label>
      <NumberField
        min="0"
        step="1"
        label={label}
        disabled={!values[flag]}
        value={values[limit]}
        onChange={(value) => onChange({ [limit]: value })}
      />
      <span className="unit">{kilobytesPerSecond()}</span>
    </div>
  );

  const seedRow = (
    label: string,
    mode: 'seedRatioMode' | 'seedIdleMode' | 'seedTimeMode',
    limit: 'seedRatioLimit' | 'seedIdleLimit' | 'seedTimeLimit',
    step: string,
    unit: string
  ) => (
    <div className="limit-row">
      <span className="name">{label}</span>
      <select
        aria-label={label}
        value={values[mode] ?? 0}
        onChange={(e) => onChange({ [mode]: Number(e.target.value) })}
      >
        {MODES.map(([value, key]) => (
          <option key={value} value={value}>
            {getMessage(key)}
          </option>
        ))}
      </select>
      <NumberField
        min="0"
        step={step}
        label={label}
        disabled={values[mode] !== CUSTOM_MODE}
        value={values[limit] ?? 0}
        onChange={(value) => onChange({ [limit]: value })}
      />
      <span className="unit">{unit}</span>
    </div>
  );

  return (
    <>
      <section>
        <h3>{getMessage('groupSpeed')}</h3>
        {speedRow(getMessage('DT_DOWNLOAD_LIMIT'), 'downloadLimited', 'downloadLimit')}
        {speedRow(getMessage('DT_UPLOAD_LIMIT'), 'uploadLimited', 'uploadLimit')}
        {sessionAndPeerLimits && (
          <>
            <div className="limit-row">
              <label>
                <input
                  type="checkbox"
                  checked={values.honorsSessionLimits}
                  onChange={(e) => onChange({ honorsSessionLimits: e.target.checked })}
                />
                {getMessage('honorsSessionLimits')}
              </label>
            </div>
            <div className="limit-row">
              <span className="name">{getMessage('DT_PEER_LIMIT')}</span>
              <NumberField
                min="1"
                step="1"
                label={getMessage('DT_PEER_LIMIT')}
                value={values.peerLimit}
                onChange={(peerLimit) => onChange({ peerLimit })}
              />
              <span className="unit" />
            </div>
          </>
        )}
      </section>
      <section>
        <h3>{getMessage('optSeeding')}</h3>
        {seedRow(getMessage('seedRatioLimited'), 'seedRatioMode', 'seedRatioLimit', '0.1', '')}
        {values.seedTimeMode !== undefined &&
          seedRow(
            getMessage('seedingTimeLimitEnabled'),
            'seedTimeMode',
            'seedTimeLimit',
            '1',
            getMessage('minutes')
          )}
        {seedRow(
          getMessage('idleSeedingLimitEnabled'),
          'seedIdleMode',
          'seedIdleLimit',
          '1',
          getMessage('minutes')
        )}
      </section>
    </>
  );
};

export default TorrentDetailsLimitsTab;
