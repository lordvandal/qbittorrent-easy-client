#!/bin/bash
# The steps of browser.py that need a desktop: a screen, a window manager and a
# notification service. Usage: desktop.sh <python> <the add-on>
set -e
here=$(cd "$(dirname "$0")" && pwd)
if [ -z "$E2E_DESKTOP" ]; then
  export E2E_DESKTOP=1
  exec xvfb-run -a -s "-screen 0 1600x1000x24" dbus-run-session -- bash "$0" "$@"
fi
root=${E2E_DIR:-/tmp/e2e}
# dunst runs this for each notification: application, title, text, icon, urgency
cat > "$root/toast.py" <<EOF
#!/usr/bin/python3
import json, sys
with open("$root/toasts.log", "a") as log:
    log.write(json.dumps({"app": sys.argv[1], "title": sys.argv[2], "text": sys.argv[3]}) + "\\n")
EOF
chmod +x "$root/toast.py"
cat > "$root/dunstrc" <<EOF
[global]
    width = 320
    origin = bottom-right
    offset = 10x10
    font = Sans 10
    mouse_left_click = do_action, close_current
[urgency_normal]
    timeout = 300
[every]
    summary = "*"
    script = "$root/toast.py"
EOF
export XDG_SESSION_TYPE=x11
openbox &
dunst -config "$root/dunstrc" &
sleep 2
"$1" "$here/browser.py" "$2"
