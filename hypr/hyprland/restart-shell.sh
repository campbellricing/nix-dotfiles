#!/usr/bin/env bash
# Restart only Caelestia, even when its UI/IPC event loop is stuck.
set -euo pipefail

exec 9>"${XDG_RUNTIME_DIR:?}/caelestia-restart.lock"
flock -n 9 || exit 0

shell_pattern='^([^ ]*/)?(quickshell|qs|\.quickshell-wrapped) (.* )?-p [^ ]*/caelestia-shell( |$)'
shell_uid=$(id -u)

pkill -TERM -u "$shell_uid" -f "$shell_pattern" || true
for ((attempt = 0; attempt < 20; attempt++)); do
    if ! pgrep -u "$shell_uid" -f "$shell_pattern" >/dev/null; then
        break
    fi
    sleep 0.1
done
if pgrep -u "$shell_uid" -f "$shell_pattern" >/dev/null; then
    pkill -KILL -u "$shell_uid" -f "$shell_pattern" || true
    sleep 0.1
fi

# Do not leave the restart lock open in the detached shell.
caelestia shell -d 9>&-
