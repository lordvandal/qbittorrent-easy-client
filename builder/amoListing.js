/* global Buffer, FormData, fetch, Blob */
/**
 * Brings the AMO listing in line with docs/amo: summary, description, icon,
 * screenshots with their captions, and the release notes of the version just
 * uploaded (its section of CHANGELOG.md).
 *
 *   AMO_JWT_ISSUER=… AMO_JWT_SECRET=… node builder/amoListing.js --version 0.3.0 [--dry-run]
 *
 * The release workflow runs it after the upload. New screenshots go up before
 * the old ones are deleted: a failure halfway leaves the listing with more
 * pictures, never with none.
 *
 * API: https://mozilla.github.io/addons-server/topics/api/addons.html
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const getArgvValue = require('./getArgvValue');

const API = 'https://addons.mozilla.org/api/v5';
const ADDON = encodeURIComponent(
  process.env.FIREFOX_ADDON_ID || 'qbittorrent-easy-client@lordvandal.github.io'
);
const DIR = path.join(__dirname, '../docs/amo');
const LOCALE = 'en-US';
const dryRun = process.argv.includes('--dry-run');
const version = getArgvValue('--version');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const b64url = (data) => Buffer.from(data).toString('base64url');

/** AMO's JWT: HS256, a unique jti, valid for a minute */
function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(
    JSON.stringify({
      iss: process.env.AMO_JWT_ISSUER,
      jti: crypto.randomUUID(),
      iat: now,
      exp: now + 60,
    })
  );
  const signature = crypto
    .createHmac('sha256', process.env.AMO_JWT_SECRET)
    .update(`${head}.${body}`)
    .digest('base64url');
  return `${head}.${body}.${signature}`;
}

async function api(method, url, body, attempt = 1) {
  const describe = body instanceof FormData ? `(form: ${[...body.keys()].join(', ')})` : body;
  if (dryRun && method !== 'GET') {
    console.log(`[dry run] ${method} ${url}`, describe ?? '');
    return {};
  }
  const headers = { Authorization: `JWT ${token()}` };
  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${API}${url}`, { method, headers, body: payload });
  const text = await response.text();
  // AMO throttles bursts and says how long to wait: wait, then try again
  if (response.status === 429 && attempt <= 5) {
    const seconds = Number(/(\d+) seconds?/.exec(text)?.[1] ?? 60);
    console.log(`${method} ${url}: throttled, waiting ${seconds + 2} s`);
    await wait((seconds + 2) * 1000);
    return api(method, url, body, attempt + 1);
  }
  if (!response.ok) {
    const error = new Error(`${method} ${url}: ${response.status} ${text.slice(0, 500)}`);
    error.status = response.status;
    throw error;
  }
  console.log(`${method} ${url}: ${response.status}`);
  return text ? JSON.parse(text) : {};
}

const file = (name) => new Blob([fs.readFileSync(path.join(DIR, name))], { type: 'image/png' });

/** The section of CHANGELOG.md under "## <version>", as plain text */
function releaseNotes(wanted) {
  const changelog = fs.readFileSync(path.join(__dirname, '../CHANGELOG.md'), 'utf8');
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${wanted}`);
  if (start === -1) throw new Error(`CHANGELOG.md has no section for ${wanted}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return (
    (end === -1 ? rest : rest.slice(0, end))
      .join('\n')
      // Lines wrapped in the file are one line on the page; nested items stay
      .replace(/\n +(?=[^ -])/g, ' ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim()
  );
}

async function main() {
  if (!dryRun && !(process.env.AMO_JWT_ISSUER && process.env.AMO_JWT_SECRET)) {
    throw new Error('AMO_JWT_ISSUER and AMO_JWT_SECRET are needed');
  }
  const listing = JSON.parse(fs.readFileSync(path.join(DIR, 'listing.json'), 'utf8'));
  if (listing.summary.length > 250) throw new Error('the summary is over 250 characters');

  // Texts
  // Texts: English, then the other languages (a summary in every language
  // AMO shows; a description where there is one, English elsewhere)
  const summaries = listing.summaryTranslations ?? {};
  const descriptions = listing.descriptionTranslations ?? {};
  for (const [locale, text] of Object.entries(summaries)) {
    if (text.length > 250) throw new Error(`the ${locale} summary is over 250 characters`);
  }
  await api('PATCH', `/addons/addon/${ADDON}/`, {
    summary: { [LOCALE]: listing.summary, ...summaries },
    description: { [LOCALE]: listing.description, ...descriptions },
  });

  // Icon: multipart, on its own
  const iconForm = new FormData();
  iconForm.append('icon', file(listing.icon), listing.icon);
  await api('PATCH', `/addons/addon/${ADDON}/`, iconForm);

  // Screenshots: the new ones first, then the old ones go. When the listing
  // already starts with these screenshots (a run cut short after uploading
  // them), only the ones after them are removed
  const before = dryRun ? { previews: [] } : await api('GET', `/addons/addon/${ADDON}/`);
  const previews = [...(before.previews ?? [])].sort((a, b) => a.position - b.position);
  const captionOf = (preview) =>
    typeof preview.caption === 'string' ? preview.caption : preview.caption?.[LOCALE];
  const wanted = listing.screenshots.map((shot) => shot.caption);
  // The newest uploads with the wanted captions, in order, if they are all there
  const current = wanted.map((caption) =>
    previews.filter((preview) => captionOf(preview) === caption).pop()
  );
  const upToDate = process.argv.includes('--keep-screenshots') || current.every(Boolean);
  const old = previews
    .filter((preview) => !upToDate || (current.every(Boolean) && !current.includes(preview)))
    .map((preview) => preview.id);
  let position = 0;
  for (const shot of upToDate ? [] : listing.screenshots) {
    const form = new FormData();
    form.append('image', file(shot.file), shot.file);
    form.append('position', String(position));
    await api('POST', `/addons/addon/${ADDON}/previews/`, form);
    position += 1;
    await wait(1500);
  }
  if (upToDate) console.log('the screenshots are already up');
  for (const id of old) {
    await api('DELETE', `/addons/addon/${ADDON}/previews/${id}/`);
    await wait(1500);
  }

  // Captions last: AMO resizes a new screenshot after answering, and a
  // caption set before that is lost. Set, then check, a few times
  if (!dryRun) {
    for (let round = 1; round <= 4; round++) {
      await wait(20000);
      const now = await api('GET', `/addons/addon/${ADDON}/`);
      const shown = [...(now.previews ?? [])].sort((a, b) => a.position - b.position);
      const missing = shown
        .map((preview, index) => ({ preview, caption: wanted[index] }))
        .filter(({ preview, caption }) => caption && captionOf(preview) !== caption);
      if (!missing.length) {
        console.log('captions in place');
        break;
      }
      if (round === 4) throw new Error(`${missing.length} captions did not stay`);
      for (const { preview, caption } of missing) {
        await api('PATCH', `/addons/addon/${ADDON}/previews/${preview.id}/`, {
          caption: { [LOCALE]: caption },
        });
        await wait(1500);
      }
    }
  }

  // Release notes of the version just uploaded: it may take a moment to appear
  if (version) {
    const notes = releaseNotes(version);
    for (let attempt = 1; ; attempt++) {
      try {
        await api('PATCH', `/addons/addon/${ADDON}/versions/v${version}/`, {
          release_notes: { [LOCALE]: notes },
        });
        break;
      } catch (err) {
        if (err.status !== 404 || attempt >= 20) throw err;
        console.log(`version ${version} not there yet, waiting (${attempt})`);
        await wait(30000);
      }
    }
  }
  console.log('AMO listing updated');
}

main().catch((err) => {
  console.error(`::error::${err.message}`);
  process.exit(1);
});
