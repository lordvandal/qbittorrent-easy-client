import React, { useState, type FormEvent } from 'react';
import type { RssFeed, RssRule } from '../../types/qbRequest';
import parseLabels from '../../tools/parseLabels';
import { getMessage } from '../../tools/i18n';

interface RssRuleFormProps {
  name: string;
  rule: RssRule;
  feeds: RssFeed[];
  categories: string[];
  busy: boolean;
  onSave: (name: string, rule: RssRule) => void;
  onCancel: () => void;
}

/** One download rule: what a title must have, where from, and where it goes */
const RssRuleForm = ({
  name,
  rule,
  feeds,
  categories,
  busy,
  onSave,
  onCancel,
}: RssRuleFormProps) => {
  const [title, setTitle] = useState(name);
  const [edited, setEdited] = useState(rule);
  const [tags, setTags] = useState(rule.tags.join(', '));
  const edit = (part: Partial<RssRule>) => setEdited((current) => ({ ...current, ...part }));

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onSave(title.trim(), { ...edited, tags: parseLabels(tags) });
  };

  const field = (label: string, key: 'mustContain' | 'mustNotContain' | 'episodeFilter') => (
    <label className="dialog-field">
      <span>{getMessage(label)}</span>
      <input
        type="text"
        value={edited[key]}
        placeholder={key === 'episodeFilter' ? '1x2-;' : undefined}
        onChange={(e) => edit({ [key]: e.target.value })}
      />
    </label>
  );
  const check = (label: string, key: 'useRegex' | 'smartFilter' | 'enabled') => (
    <label className="dialog-check">
      <input
        type="checkbox"
        checked={edited[key]}
        onChange={(e) => edit({ [key]: e.target.checked })}
      />
      <span>{getMessage(label)}</span>
    </label>
  );

  const all = [...new Set([...categories, ...(edited.category ? [edited.category] : [])])];

  return (
    <form className="rss-rule" onSubmit={save}>
      <label className="dialog-field">
        <span>{getMessage('OV_COL_NAME')}</span>
        <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      {check('ruleEnabled', 'enabled')}
      {field('rssMustContain', 'mustContain')}
      {field('rssMustNotContain', 'mustNotContain')}
      {check('rssRegex', 'useRegex')}
      {field('rssEpisodeFilter', 'episodeFilter')}
      {check('rssSmartFilter', 'smartFilter')}
      <div className="rss-rule-pair">
        <label className="dialog-field">
          <span>{getMessage('category')}</span>
          <select value={edited.category} onChange={(e) => edit({ category: e.target.value })}>
            <option value="">{getMessage('noCategory')}</option>
            {all.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </label>
        <label className="dialog-field">
          <span>{getMessage('OV_COL_LABEL')}</span>
          <input type="text" value={tags} onChange={(e) => setTags(e.target.value)} />
        </label>
      </div>
      <fieldset>
        <legend>{getMessage('rssApplyTo')}</legend>
        {feeds.map(({ url, title: feed }) => (
          <label key={url} className="dialog-check">
            <input
              type="checkbox"
              checked={edited.affectedFeeds.includes(url)}
              onChange={(e) =>
                edit({
                  affectedFeeds: e.target.checked
                    ? [...edited.affectedFeeds, url]
                    : edited.affectedFeeds.filter((other) => other !== url),
                })
              }
            />
            <span>{feed}</span>
          </label>
        ))}
      </fieldset>
      <div className="rss-rule-foot">
        <button type="button" onClick={onCancel}>
          {getMessage('DLG_BTN_CANCEL')}
        </button>
        <button type="submit" className="primary" disabled={busy}>
          {getMessage('save')}
        </button>
      </div>
    </form>
  );
};

export default RssRuleForm;
