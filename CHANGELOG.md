# Changes

## 0.2.0

- Fixed: the details window failed on every tab (Info, Peers, Trackers, Limits) with an unexplained "Error".
  It asked for the torrent by its hash and only recognised the answer by number.
- Errors now say what failed: the details window shows the reason next to Retry, and the messages from
  qBittorrent name the call that failed.
- Download folders come from qBittorrent: its categories are offered in the add and move windows and in the
  right-click menu, next to any set by hand, and the default folder is named with its path.
- Settings, Speed: the global limits and the alternative limits, and a switch between them. Bandwidth groups
  are gone: qBittorrent has none.
- Per-torrent limits: the two rows qBittorrent has no equivalent for (session limits, peer limit) are gone.
- Sizes and speeds in KiB/MiB/GiB by default, or kB/MB/GB (Settings, Display). The speed presets are in
  KiB/s: 256 KiB/s, 1 MiB/s, 50 MiB/s.
- The number on the toolbar icon counts downloading, seeding or all torrents (Settings, Notifications), on a
  solid red with white digits.
- A Settings button in the toolbar.
- The list refreshes every 6 seconds by default.

## 0.1.0

First version, ported from [Transmission Easy Client](https://github.com/mthcore/Transmission-Easy-Client) 4.0.0
(the history before the port is in [RELEASE_NOTES.md](RELEASE_NOTES.md)).

- Talks to qBittorrent's WebUI API (v2) instead of Transmission's RPC: qBittorrent 4.x and 5.x. The 5.0 names
  of start and stop are used when the server has them, pause and resume before.
- Signs in with the Web UI username and password, or with an API key (qBittorrent 5.2+) given as the password
  with an empty username.
- Firefox: removes the add-on's own Origin from its requests to the server's API, so qBittorrent's CSRF
  protection can stay on.
- Labels are qBittorrent's tags. Removing a torrent never removes it on its own.
- Speed limits are in KiB/s, as in qBittorrent.
- First connection: finds qBittorrent on port 8080, or behind a reverse proxy, with a subfolder.
- Its own name, icon and add-on ID.
