"""A window whose files can be dragged out of it, as from a file manager. Its arguments are the files."""
import pathlib, sys
import gi
gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
from gi.repository import Gdk, Gtk

window = Gtk.Window(title='E2E files')
window.set_default_size(200, 150)
box = Gtk.EventBox()
box.add(Gtk.Label(label='files'))
box.drag_source_set(Gdk.ModifierType.BUTTON1_MASK, [], Gdk.DragAction.COPY)
box.drag_source_add_uri_targets()
box.connect('drag-data-get', lambda _w, _c, data, _i, _t: data.set_uris([pathlib.Path(p).as_uri() for p in sys.argv[1:]]))
window.add(box)
window.connect('destroy', Gtk.main_quit)
window.show_all()
Gtk.main()
