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
  availability, sorted and filtered by qBittorrent's states (stalled, checking, moving, errored, ...), by
  category and by tag. It follows qBittorrent's incremental sync, so only what changed travels.
- **Categories and tags**, set from the right-click menu or when adding
- **Start, stop, force start, recheck, reannounce, move and rename** one torrent or a selection; first and
  last pieces first, sequential download, automatic torrent management and super seeding
- **Remove** with or without the data. Nothing is ever removed on its own.
- **Details of a torrent**: general information, files in their folders (include, exclude, priority),
  peers, trackers (edit the list), its own speed limits and its three share limits (ratio, seeding time,
  inactive seeding time)
- **Add torrents**: right-click a link, a magnet or a download button; paste links; drop `.torrent` files on the
  popup. With options: folder, category, tags, start stopped, content layout, skip hash check, sequential
  download, first and last pieces first, add to top of queue.
- **Speed limits** in one click, the alternative limits and a switch between them
- **Notifications** when a download completes, and when free disk space runs low
- **Server settings**: folders, adding defaults, queue, connections, ports, IP filter, share limits and what
  happens at them, scheduler, programs to run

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

### Good to know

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

## Privacy

Nothing is collected. The add-on talks to your server, and to a site only when you add a torrent from it. The
details are in the [privacy policy](privacy.md).

## Credits and license

MIT, as the original. The interface, its translations and most of the code are
[Transmission Easy Client](https://github.com/mthcore/Transmission-Easy-Client) by mthcore; the qBittorrent
transport (`src/bg/qbittorrent/`) is this fork's. qBittorrent is a trademark of its owners; this add-on is not
made or endorsed by the qBittorrent project.
