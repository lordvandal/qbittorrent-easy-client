<p align="center">
  <img src="src/assets/icons/icon_128.png" width="96" alt="">
</p>

<h1 align="center">qBittorrent Easy Client</h1>

<p align="center">
  Manage the torrents of your <a href="https://www.qbittorrent.org">qBittorrent</a> server from Firefox.
</p>

<p align="center">
  <a href="CHANGELOG.md">Changes</a>
  &nbsp;|&nbsp; <a href="https://github.com/lordvandal/qbittorrent-easy-client/issues">Report a problem</a>
</p>

A port of [Transmission Easy Client](https://github.com/mthcore/Transmission-Easy-Client) by mthcore to
qBittorrent's [WebUI API](https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)). The whole
interface is that project's; what changed is the part that talks to the server.

## What it does

- **The torrent list**: progress, speeds, ratio, time left, state, size, seeds and peers, category,
  availability, sorted, and filtered by qBittorrent's states (stalled, checking, moving,
  errored, tracker problem, not on its tracker, ...), by category, by tag and by tracker, together, with counts. It follows qBittorrent's incremental sync, so only what changed travels.
- **Categories and tags**, set from the right-click menu or when adding; categories are created, edited and
  removed in the settings
- **Start, stop, force start, recheck, reannounce, move and rename** one torrent or a selection; first and
  last pieces first, sequential download, automatic torrent management and super seeding
- **Remove** with or without the data, with a warning when other torrents use the same files. Nothing is ever
  removed on its own.
- **Details of a torrent**: general information, files in their folders (include, exclude, priority),
  peers, trackers (edit the list), its own speed limits and its three share limits (ratio, seeding time,
  inactive seeding time)
- **Add torrents**: click a magnet link, right-click a link or a download button, paste links, or drop `.torrent`
  files on the popup; or list every torrent a page links to and tick the ones you want. Choose which files to download. With options: folder, speed limits, category, tags, start stopped, content layout, skip hash check, sequential
  download, first and last pieces first, add to top of queue.
- **Rules by site or tracker**: the category, tags, folder and start mode a torrent from there is added with
- **Overview**: torrents, size, upload and ratio by tracker, with a tracker's address replaced in all of them at once;
  torrents that share files, with the space they really take; and a cleanup that finds what is not on its tracker
  any more or past a ratio or an age
- **Saved views**: filters, search and order under a name
- **Marks on the sites you choose** next to the torrents you already have
- **Search** with qBittorrent's search plugins, also from text selected on a page
- **RSS**: qBittorrent's feeds and download rules
- **Several servers**, with a switch in the toolbar
- **In the popup, in a tab, or in Firefox's sidebar**, with [keyboard shortcuts](#keyboard-shortcuts)
- **Save** a torrent's `.torrent` file, edit its comment, add peers and ban one
- **Speed limits** in one click, the alternative limits and a switch between them
- **Notifications** when a download completes, when free disk space runs low, and when an added torrent may not fit
- **Server settings**: folders, adding defaults, queue, connections, ports, IP filter, share limits and what
  happens at them, scheduler, programs to run
- **61 languages**, see [Languages](#languages)

## Connect to your server

1. In qBittorrent, turn on the Web UI (**Tools → Options → Web UI**).
2. Open the popup. The first time, it asks for the address: paste the one you open in your browser to see the
   Web UI, for example `http://192.168.1.10:8080`. Behind a reverse proxy, `https://qbt.example.com` works too,
   with a subfolder if there is one.
3. If qBittorrent asks for an account, either:
   - enter the **username and password** of the Web UI, or
   - leave the username **empty** and paste an **API key** as the password (qBittorrent 5.2 and later,
     **Options → Web UI → API key**). The key is sent as a Bearer token and needs no session.

The connection can be changed later in the settings, under **Connection**.

### Magnet links

The first time you click a magnet link, Firefox asks which application should open it: choose **qBittorrent Easy
Client**. What happens then is set under **Context menu → Magnet links**: open the add window with the defaults
filled in (the default), or add at once. Firefox keeps the choice of application in its own settings, under
**General → Applications**.

### Keyboard shortcuts

| Keys | What they do |
| --- | --- |
| Alt+Shift+1 | Open the torrent list |
| Alt+Shift+2 | Open or close the sidebar |
| Alt+Shift+3 | Open the add window for a link from the clipboard |
| Alt+Shift+4 | Switch the alternative speed limits |

They work on any page and can be changed: **Settings → Keyboard shortcuts → Change shortcuts**. For the
clipboard, turn on **Read the clipboard** there, or paste the link yourself into the window that opens.

### Good to know

- **Search needs Python on the server**, and at least one search plugin. The add-on installs a plugin from its
  address; a list is at <https://plugins.qbittorrent.org>.
- **With several servers, only the one in use is watched**: the number on the icon and the notifications are its.

- **Plain `http://` servers work.** Firefox upgrades the requests of Manifest V3 add-ons to `https://` unless the
  add-on opts out; this one does.
- **qBittorrent's cross-site request protection** turns away requests that carry an add-on's origin. In
  Firefox, the add-on removes its own `Origin` from the requests it sends to your server's API, and from nothing
  else, so the protection can stay on.
- **Download folders** come from qBittorrent's categories, next to any you add in the settings.
- **What qBittorrent does not have**: a "low" file priority (low counts as normal), per-path free space (the
  free space shown is that of the default save path), and a bandwidth priority per torrent. Its IP filter is a
  file on the server, which it reloads itself.
- **Speed limits are in KiB/s**, as in qBittorrent: a limit set here shows the same number there. Sizes and
  speeds show in KiB/MiB/GiB, or in kB/MB/GB if you choose so in the settings.

## Build from source

You need Node.js 22.22+, 24.15+ or 26+.

```bash
git clone https://github.com/lordvandal/qbittorrent-easy-client.git
cd qbittorrent-easy-client
npm ci
npm run build:firefox
```

The add-on is then in `dist/firefox/src`. To try it: `about:debugging#/runtime/this-firefox`,
**Load Temporary Add-on**, and pick `dist/firefox/src/manifest.json`.

| Command | Result |
| --- | --- |
| `npm run build:firefox` | Firefox build, in `dist/firefox/src` |
| `npm run _releaseFf` | Type check, Firefox build, package and source archive, in `dist/firefox` |
| `npm test` | Unit tests |
| `npm run lint` | Lint |

### Against a live qBittorrent

`src/bg/qbittorrent/__tests__/live.integration.test.ts` drives a real server through the add-on's transport:
adds torrents, works them, and removes them again (never their data). It runs only when told where:

```bash
QBT_URL=http://localhost:8080 QBT_KEY=qbt_yourkey QBT_TORRENTS=/path/a.torrent,/path/b.torrent QBT_SAVE=/path/with/their/data npx vitest run live.integration
```

The **End to end** workflow does this against two servers in Docker, then works the packaged add-on in a real
Firefox: first setup, a clicked magnet, the choice of files, limits, languages (`e2e/`). Run it by hand from the
Actions tab before a release.

## Languages

Every language qBittorrent is translated into. The add-on follows the browser's language; another one can be chosen
in the settings.

- **Complete:** Chinese (simplified, traditional, Hong Kong), Czech, Danish, Dutch, English, French, German, Greek,
  Hebrew, Hungarian, Indonesian, Italian, Norwegian, Polish, Portuguese (Brazil, Portugal), Romanian, Russian,
  Spanish, Swedish, Thai, Turkish, Ukrainian, Vietnamese
- **Partial** (the everyday screens; much of the settings help is in English): Albanian, Arabic, Armenian,
  Azerbaijani, Basque, Belarusian, Bosnian, Bulgarian, Catalan, Croatian, Esperanto, Estonian, Finnish, Galician,
  Georgian, Hindi, Icelandic, Japanese, Kazakh, Korean, Latgalian, Latvian, Lithuanian, Malay, Mongolian, Nepali,
  Occitan, Persian, Serbian (Cyrillic, Latin), Slovak, Slovenian, Uzbek

Terms follow qBittorrent, Transmission, Deluge and BiglyBT. Most languages have not been read by a native speaker:
corrections are welcome, in `src/_locales/<language>/messages.json` or as an
[issue](https://github.com/lordvandal/qbittorrent-easy-client/issues).

## Privacy

Nothing is collected. The add-on talks to your server, and to a site only when you add a torrent from it. The
details are in the [privacy policy](privacy.md).

## Credits and license

MIT, as the original. The interface, its translations and most of the code are
[Transmission Easy Client](https://github.com/mthcore/Transmission-Easy-Client) by mthcore; the qBittorrent
transport (`src/bg/qbittorrent/`) is this fork's. qBittorrent is a trademark of its owners; this add-on is not
made or endorsed by the qBittorrent project.
