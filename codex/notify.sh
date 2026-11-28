#!/usr/bin/env bash
# Desktop and custom audio alerts for Codex. The optional JSON argument is unused.
case "${1:-}" in
  complete)
    title="Codex — Task finished"
    message="Your response is ready."
    ;;
  approval)
    title="Codex — Approval needed"
    message="Open Codex to review the pending request."
    ;;
  *) exit 0 ;;
esac

# Use the bundled Codex app icon, independent of the current working directory.
icon="$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")/icon.png"

# Keep notification failures from affecting the task or approval decision.
/run/current-system/sw/bin/timeout 5 \
  /etc/profiles/per-user/campbells/bin/notify-send \
  --app-name=Codex --icon="$icon" --expire-time=10000 \
  --hint=boolean:suppress-sound:true "$title" "$message" &
popup_pid=$!
/run/current-system/sw/bin/timeout 15 \
  /run/current-system/sw/bin/pw-play --media-role=Notification \
  "$HOME/nix-dotfiles/sounds/oh-my-god-anime.mp3" &
audio_pid=$!
wait "$popup_pid" || printf 'Codex: desktop notification failed\n' >&2
wait "$audio_pid" || printf 'Codex: audio playback failed\n' >&2
exit 0
