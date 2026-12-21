# Changes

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
