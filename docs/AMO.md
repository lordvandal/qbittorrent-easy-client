# Publishing on addons.mozilla.org (listed)

The add-on ID is `qbittorrent-easy-client@lordvandal.github.io` (set in `builder/transformManifest.js` and in
`.github/workflows/release.yml`). It must never change once the first version is up: AMO ties the listing to it.

## First version, by hand

AMO's API adds versions to a listing; the listing itself (name, description, categories, license) is created on
the site once.

1. Build the two files:

   ```bash
   npm ci
   npm run _releaseFf
   ```

   This type-checks, builds, and leaves in `dist/firefox`:
   - `qbittorrentEasyClient-firefox-<version>.zip`: the add-on
   - `qbittorrentEasyClient-firefox-<version>-source.zip`: its source, which AMO requires because the bundle is
     built with webpack and minified

2. Check the package as AMO will: `npx web-ext lint --source-dir dist/firefox/src` must report 0 errors.
   The warnings it reports (`innerHTML` in React, `Function("return this")` in a library, a dynamic `import`)
   come from the bundled libraries and are expected.

3. On <https://addons.mozilla.org/developers/addon/submit/distribution>, choose **On this site** (listed).

4. Upload the add-on ZIP. When asked whether the code is generated or minified, answer **Yes** and upload the
   source ZIP. Paste the **Notes to reviewer** below.

5. Fill in the listing with the texts below. License: **MIT**. Privacy policy: the content of `privacy.md`.
   Homepage and support: the GitHub repository and its issues page.

## Later versions, by tag

1. Raise the version in **both** `package.json` and `src/manifest.json` (`npm run check:versions` checks it),
   add it to `CHANGELOG.md`, commit.
2. In the GitHub repository settings, once:
   - secrets `FIREFOX_JWT_ISSUER` and `FIREFOX_JWT_SECRET`, from
     <https://addons.mozilla.org/developers/addon/api/key/>;
   - variable `DEPLOY_FIREFOX` = `true`.
3. Tag and push: `git tag v0.5.0 && git push origin v0.5.0`. The release workflow checks, builds, lints the
   package, and uploads it with its source.
4. Then it updates the listing from `docs/amo` (`builder/amoListing.js`): summary, description, icon,
   screenshots with captions (the new ones go up before the old ones are deleted), and the release notes of the
   version, taken from its section of `CHANGELOG.md`. `node builder/amoListing.js --version 0.5.0 --dry-run`
   shows what it would send.

The screenshots are 1280×800, taken from the Chrome build against a pretend server with sample data.

---

## Listing texts

**Name:** qBittorrent Easy Client

**Summary, description, icon, screenshots:** `docs/amo/listing.json` and the images beside it. The release
workflow sends them; to change the listing, change them there.

**Categories:** Download Management

**Tags:** qbittorrent, torrent, bittorrent, download manager, magnet

## Notes to reviewer

> This is a fork of Transmission Easy Client (MIT, https://github.com/mthcore/Transmission-Easy-Client),
> ported to qBittorrent's WebUI API. The qBittorrent-specific code is in src/bg/qbittorrent/.
>
> To build from the source archive (Node.js 22.22+ or 24.15+):
>
>     npm ci
>     npm run build:firefox
>
> The add-on is then in dist/firefox/src.
>
> Permissions:
> - host permissions for all http/https sites: the user's qBittorrent server can be at any address, and torrents
>   are added from any site the user right-clicks on.
> - webRequest + webRequestBlocking: used only in src/bg/qbittorrent/originFix.ts, on requests the add-on itself
>   sends to the configured server's /api/v2/* (filter on that URL, and the listener checks originUrl is the
>   add-on). It removes the add-on's Origin header, which qBittorrent's CSRF protection would otherwise reject.
>   No other request is read or changed.
> - content_security_policy without upgrade-insecure-requests: qBittorrent servers on a home network are usually
>   plain http://; Firefox's MV3 default would rewrite those requests to https:// and they would never connect.
> - protocol_handlers (magnet): opens the add-on's own page with the clicked magnet link, which is then added to
>   the user's server, after a confirmation unless the user turned it off.
> - sidebar_action, commands: the same list in the sidebar, and four keyboard shortcuts.
> - clipboardRead (optional): asked for only when the user turns on "Read the clipboard" in the settings. It is
>   read in one place, when the user presses the "add from the clipboard" shortcut (src/tools/readClipboard.ts).
> - declarativeNetRequestWithHostAccess: inherited from the original. Session rules give the Referer a site
>   expects when the add-on downloads a .torrent the user chose to add from it (src/tools/browserRequest.ts).
> - scripting: inherited from the original. Catches the torrent behind a download button the user
>   right-clicked, in that tab only (src/tools/captureTorrentFromTab.ts). Reads the links of the page when the
>   user asks for its torrents (src/tools/pageLinks.ts). On the sites the user lists in the settings, and on no
>   others, registers src/markPage.ts, which marks links to torrents the user's server already has. The links are
>   compared inside the add-on and go nowhere else (src/bg/pageMarks.ts).
>
> To test without a qBittorrent of your own, qbittorrent-nox runs locally with its Web UI on port 8080.
