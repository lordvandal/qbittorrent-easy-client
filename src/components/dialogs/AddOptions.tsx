import React from 'react';
import { observer } from 'mobx-react';
import useRootStore from '../../hooks/useRootStore';
import parseLabels from '../../tools/parseLabels';
import type { SendFilesOptions } from '../../types/messages';
import { getMessage } from '../../tools/i18n';
import type { AddRule } from '../../types/addRule';
import { kilobytesPerSecond } from '../../tools/format';

/**
 * Read the add options off the form. Only a choice the user actually made is
 * sent: an untouched field leaves the server's own default in charge (its
 * "start added torrents" setting, its content layout, no category, no tags).
 */
export function readAddOptions(form: HTMLFormElement): SendFilesOptions | undefined {
  const options: SendFilesOptions = {};
  const value = (name: string) =>
    (form.elements.namedItem(name) as HTMLSelectElement | HTMLInputElement | null)?.value ?? '';
  const checked = (name: string) =>
    Boolean((form.elements.namedItem(name) as HTMLInputElement | null)?.checked);

  const startMode = value('startMode');
  if (startMode === 'start') options.paused = false;
  else if (startMode === 'paused') options.paused = true;

  const priority = Number(value('bandwidthPriority'));
  if (priority === 1 || priority === -1) options.bandwidthPriority = priority;

  const sequential = value('sequentialDownload');
  if (sequential) options.sequentialDownload = sequential === 'yes';

  const labelsInput = form.elements.namedItem('labels') as HTMLInputElement | null;
  const labels = labelsInput ? parseLabels(labelsInput.value) : [];
  if (labels.length) options.labels = labels;

  const category = value('category');
  if (category) options.category = category;

  const layout = value('contentLayout');
  if (layout === 'Original' || layout === 'Subfolder' || layout === 'NoSubfolder') {
    options.contentLayout = layout;
  }
  if (checked('skipChecking')) options.skipChecking = true;
  if (checked('firstLastPiecePrio')) options.firstLastPiecePrio = true;
  // Shown as the server has it: only a change from that is sent
  const top = form.elements.namedItem('addToTopOfQueue') as HTMLInputElement | null;
  if (top && top.checked !== top.defaultChecked) options.addToTopOfQueue = top.checked;

  const downloadLimit = Math.trunc(Number(value('downloadLimit')));
  if (downloadLimit > 0) options.downloadLimit = downloadLimit;
  const uploadLimit = Math.trunc(Number(value('uploadLimit')));
  if (uploadLimit > 0) options.uploadLimit = uploadLimit;

  return Object.keys(options).length ? options : undefined;
}

/**
 * The folded "Options" part of the add dialogs: qBittorrent's own add options
 * (category, content layout, hash check, piece order, queue position) where
 * the server is qBittorrent, Transmission's otherwise.
 */
interface AddOptionsProps {
  open?: boolean;
  /** The settings' rule for this torrent: what the fields start with */
  rule?: AddRule;
}

const AddOptions = observer(({ open = false, rule }: AddOptionsProps) => {
  const rootStore = useRootStore();
  const client = rootStore?.client;
  const features = client?.settings?.features;
  const isQb = Boolean(features?.categories);
  const settings = client?.settings;
  // What "default" means on this server, so there is something to compare with
  const byDefault = (key: string) => `${getMessage('serverDefault')}: ${getMessage(key)}`;
  const canAddLabels = Boolean(features?.addLabels);
  const canDownloadInOrder = Boolean(features?.sequentialDownload);
  const categories = (client?.settings?.categories ?? []).map((category) => category.name);
  // Not on the server yet: qBittorrent makes it with the torrent
  if (rule?.category && !categories.includes(rule.category)) categories.push(rule.category);

  return (
    <details className="add-options" open={open}>
      <summary>{getMessage('options')}</summary>
      <div className="add-options-grid">
        {isQb && (
          <label className="dialog-field">
            <span>{getMessage('category')}</span>
            <select name="category" defaultValue={rule?.category ?? ''}>
              <option value="">{getMessage('noCategory')}</option>
              {categories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="dialog-field">
          <span>{getMessage('addStartMode')}</span>
          <select name="startMode" defaultValue={rule?.start ?? ''}>
            <option value="">
              {byDefault(settings?.startAddedTorrents === false ? 'OV_FL_PAUSED' : 'startNow')}
            </option>
            <option value="start">{getMessage('startNow')}</option>
            <option value="paused">{getMessage('OV_FL_PAUSED')}</option>
          </select>
        </label>
        {isQb && (
          <label className="dialog-field">
            <span>{getMessage('contentLayout')}</span>
            <select name="contentLayout" defaultValue="">
              <option value="">
                {byDefault(`contentLayout${settings?.contentLayoutDefault ?? 'Original'}`)}
              </option>
              <option value="Original">{getMessage('contentLayoutOriginal')}</option>
              <option value="Subfolder">{getMessage('contentLayoutSubfolder')}</option>
              <option value="NoSubfolder">{getMessage('contentLayoutNoSubfolder')}</option>
            </select>
          </label>
        )}
        {features?.bandwidthPriority !== false && (
          <label className="dialog-field">
            <span>{getMessage('FI_COL_PRIO')}</span>
            <select name="bandwidthPriority" defaultValue="0">
              <option value="1">{getMessage('MF_HIGH')}</option>
              <option value="0">{getMessage('MF_NORMAL')}</option>
              <option value="-1">{getMessage('MF_LOW')}</option>
            </select>
          </label>
        )}
        {canDownloadInOrder && (
          <label className="dialog-field">
            <span>{getMessage('sequentialDownload')}</span>
            <select name="sequentialDownload" defaultValue="">
              <option value="">
                {byDefault(settings?.sequentialDownloadDefault ? 'optionYes' : 'optionNo')}
              </option>
              <option value="yes">{getMessage('optionYes')}</option>
              <option value="no">{getMessage('optionNo')}</option>
            </select>
          </label>
        )}
        {canAddLabels && (
          <label className="dialog-field">
            <span>{getMessage('OV_COL_LABEL')}</span>
            <input type="text" name="labels" defaultValue={rule?.labels ?? ''} />
          </label>
        )}
        {isQb &&
          (
            [
              ['downloadLimit', 'DT_DOWNLOAD_LIMIT'],
              ['uploadLimit', 'DT_UPLOAD_LIMIT'],
            ] as const
          ).map(([name, label]) => (
            <label key={name} className="dialog-field">
              <span>{`${getMessage(label)} (${kilobytesPerSecond()})`}</span>
              <input
                type="number"
                name={name}
                min="0"
                step="1"
                placeholder={getMessage('limitNone')}
              />
            </label>
          ))}
        {isQb && (
          <>
            <label className="dialog-check">
              <input type="checkbox" name="skipChecking" />
              <span>{getMessage('skipChecking')}</span>
            </label>
            <label className="dialog-check">
              <input type="checkbox" name="firstLastPiecePrio" />
              <span>{getMessage('firstLastPiecePrio')}</span>
            </label>
            <label className="dialog-check">
              <input
                type="checkbox"
                name="addToTopOfQueue"
                defaultChecked={settings?.addToTopOfQueue ?? false}
              />
              <span>{getMessage('addToTopOfQueue')}</span>
            </label>
          </>
        )}
      </div>
    </details>
  );
});

export default AddOptions;
