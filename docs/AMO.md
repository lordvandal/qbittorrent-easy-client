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
3. Tag and push: `git tag v0.2.0 && git push origin v0.2.0`. The release workflow checks, builds, lints the
   package, and uploads it with its source.

---

## Listing texts

**Name:** qBittorrent Easy Client

**Summary** (250 characters at most):

> Manage your qBittorrent server from Firefox: the torrent list, its details, files, peers and trackers, speed
> and seeding limits, and torrents added from any page with a right-click.

**Description:**

> A full client for the qBittorrent Web UI in a popup or a tab, ported from Transmission Easy Client.
>
> **Follow your downloads**: progress, speeds, ratio, time left, state; search, sort on any column, filter by
> state and by tag. A notification when a download completes, and when disk space runs low.
>
> **Add torrents**: right-click a link, a magnet or a download button; paste several links at once; drop
> .torrent files on the popup. Choose the folder, tags, start stopped, sequential download. Sites that need an
> account work, with your session.
>
> **Manage a torrent**: start, stop, force start, recheck, reannounce, move, rename, remove with or without the
> data. Its files in their folders, with include, exclude and priority. Its peers and trackers, and edit the
> tracker list. Its own speed and seeding limits.
>
> **Control the server**: speed limits in one click, alternative limits, and the main settings: folders, queue,
> connections, ports, seeding limits, scheduler.
>
> Works with plain http:// servers on your network and with servers behind a reverse proxy. Signs in with the Web
> UI username and password, or with an API key (qBittorrent 5.2+).
>
> Nothing is collected. Not made or endorsed by the qBittorrent project.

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
> - declarativeNetRequestWithHostAccess: inherited from the original. Session rules give the Referer a site
>   expects when the add-on downloads a .torrent the user chose to add from it (src/tools/browserRequest.ts).
> - scripting: inherited from the original. Catches the torrent behind a download button the user
>   right-clicked, in that tab only (src/tools/captureTorrentFromTab.ts).
>
> To test without a qBittorrent of your own, qbittorrent-nox runs locally with its Web UI on port 8080.
