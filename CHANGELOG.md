# Changes

## 0.6.0

New:

- Overview, a button in the toolbar, with three tabs:
  - Trackers: the torrents of each, their size, what they uploaded and their ratio. A tracker's address, or a part
    of it such as a new key, can be replaced in all its torrents at once.
  - Shared files: torrents that seed the same files (cross-seeding) shown together, with the space those files
    really take.
  - Cleanup: finds torrents that are not on their tracker any more, or past a ratio or an age you give. You tick
    what goes; nothing is removed on its own.
- A warning when a torrent may not fit on the disk: in the add window, or as a notification when it was added
  without one.
- Saved views: the filters, the search and the order of the list kept under a name.
- On the sites you list (Context menu in the settings), links to torrents you already have get a mark. The window
  with the torrents of a page shows it on every site.

## 0.5.1

Fixed:

- The low disk space notification, and the orange and red of the free space at the bottom of the window, never
  came: they waited for the size of the disk, which qBittorrent does not tell. The two limits are now amounts of
  free space, 10 and 2 GiB unless changed (Notifications in the settings).
- A rule that stops seeding after a time only looked at the tracker in use. It now covers every tracker of a
  torrent, and works while the tracker does not answer (qBittorrent 5.0 and earlier).
- With such a rule on, a torrent removed or changed just as the rule was checked could stay in the list as it was.

## 0.5.0

New:

- Rules by site or tracker (Context menu): what a torrent from there is added with. A category, tags, a folder,
  started or stopped. The add window starts with them, and torrents added without it follow them too.
- All torrents on a page: a button in the popup and the sidebar, and an entry in the page's right-click menu,
  list every magnet and .torrent link of the page. Filter the list, tick the ones you want, add them together.
- Before a torrent is removed with its data, the window says whether other torrents use the same files
  (cross-seeding), names them, and offers to keep the files.
- Filters by tracker, and a filter for torrents their tracker does not know any more (qBittorrent 5.2 and later).
- Keyboard shortcuts: open the list (Alt+Shift+1), open the sidebar (Alt+Shift+2), add from the clipboard
  (Alt+Shift+3), switch the alternative speed limits (Alt+Shift+4). They can be changed from the settings.
- The list in Firefox's sidebar.
- Search with qBittorrent's search plugins, from the toolbar or from text selected on a page. The plugins can be
  installed, updated, turned off and removed there.
- qBittorrent's RSS reader: feeds, their articles, and the download rules, which can be made from an article.
- Several servers, with a switch in the toolbar. Each has its own connection, folders and rules.
- Save the .torrent file of a torrent; edit its comment (qBittorrent 5.2 and later); add peers by hand and ban
  one.

Fixed:

- An https address pasted into the settings without a port kept the old port, 8080, and did not connect. It now
  means port 443.
- Settings of the server: "Trash original .torrent files" always showed as off, "Random port at startup" could not
  be switched off again, and a speed limit switched on without a number stayed off. "Sequential download" is gone
  from there: qBittorrent has no such default, and the switch did nothing.
- A setting put back while the save before it was still running was lost without a word.
- qBittorrent 4.x: the setting "Start added torrents" was not saved.
- The add-on's tab was titled "Transmission Easy Client".
- A tracker problem could disappear from the list until the tracker answered again, once the details of the
  torrent had been opened.

## 0.4.0

New:

- Magnet links: click one on any page and Firefox can hand it to the add-on. A setting (Context menu, Magnet
  links) chooses between opening the add window, with the defaults filled in and ready to change, and adding at
  once without asking. Firefox asks which application to use on the first click.
- Choose the files of a torrent before adding it, for magnets (qBittorrent 5.2 and later) and .torrent files.
- The add window shows the server's defaults, and has a download and an upload limit for the new torrent.
- Filters combine: a state, a category and a tag at once, each with its count.
- Trackers: a tracker error or warning shows in the list and in the details window, whose Trackers tab gives the
  reason, with a filter for torrents that have a tracker problem.
- Categories: created, given a folder and removed from the settings (Downloads).
- 61 languages instead of 24: every language qBittorrent has. The new ones use the wording of qBittorrent,
  Transmission, Deluge and BiglyBT; what those lack is translated for the everyday screens and still in English
  in parts of the settings. The 24 there before were reviewed against the same programs.

Fixed, for qBittorrent 5.2 and later:

- A wrong password at the first setup was reported as a refused host name.
- A torrent's own ratio and seeding time limits were refused.
- Switching on a global share limit had no effect.
- Skip hash check had no effect.
- The next announce of a tracker showed a wrong time, and unreachable trackers had no state.

Also:

- States in their own colours, in the list (both layouts) and in the details window: seeding is bright green
  and finished a muted grey-green, downloading is blue, stalled a paler blue, checking and moving amber, stopped
  and queued grey, errors red. Seeding and finished, and downloading and stopped, looked the same before.

## 0.3.0

Closer to qBittorrent itself:

- The list comes from qBittorrent's incremental sync (`sync/maindata`): after the first poll only what changed
  travels, instead of the whole list every few seconds.
- qBittorrent's states: Moving, Allocating, Checking resume data, Missing files, and "forced" when a torrent
  was force-started.
- qBittorrent's filters: Stalled, Checking, Moving and Errored beside the others, and every category, with
  Uncategorized. "Paused" is called Stopped, as in qBittorrent 5.
- Categories: set from the right-click menu (Extra, Category), chosen when adding, shown in the details window
  and as a list column.
- Labels are called Tags, as qBittorrent calls them.
- Right-click menu: Force start is a switch, and qBittorrent's own switches are there: download first and last
  pieces first, automatic torrent management, and super seeding for a complete torrent. The bandwidth
  priority, which qBittorrent does not have, is gone from the menu, the add window and the columns.
- Adding: category, content layout, skip hash check, first and last pieces first, add to top of queue, for
  links and for .torrent files.
- Details window: availability, popularity, time active and the content path; on the Limits tab, the seeding
  time limit beside the ratio and the inactive seeding time.
- New list columns: Category, Availability, Time active.
- Settings:
  - Seeding: the seeding time limit, and what happens at a limit (stop, remove, remove with the files, super
    seeding).
  - Downloads: add to top of queue, automatic torrent management by default, the content layout, and one queue
    switch with the maximum of active downloads, seeds and torrents.
  - Network: the IP filter is a file on the server (.dat, .p2p, .p2b); there is nothing to download.
  - Scripts: the programs run when a torrent is added and when it finishes.
  - The port check reports qBittorrent's connection status: connectable or firewalled.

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
