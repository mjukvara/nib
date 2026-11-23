#!/bin/sh
# Types, selects, copies, pastes, undoes and composes in the prototype through
# a compositor's input, and checks the note on disk and the clipboards after
# each step (examples/seat.rs). It runs a headless sway, which has a virtual
# keyboard and pointer and an input method; needs sway and wl-clipboard.
# Extra arguments, such as --observe, go to examples/seat.rs.
set -eu
cd "$(dirname "$0")"
if [ "${1:-}" = --inside ]; then
  # Under sway, which started this from its config.
  work=$2
  shift 2
  status=0
  "$work/seat" "$@" "$work/nib-slint" "$work/vault" seat.md >"$work/out" 2>&1 || status=$?
  echo $status >"$work/status"
  swaymsg exit >/dev/null
  exit
fi
cargo build --release --bin nib-slint --example seat
target=$(cargo metadata --format-version 1 --no-deps | sed 's/.*"target_directory":"\([^"]*\)".*/\1/')
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/vault"
printf 'alpha beta\ngamma\n- [ ] task\nlast' >"$work/vault/seat.md"
cp "$target/release/nib-slint" "$target/release/examples/seat" "$work/"
# Sway runs its config's exec line with sh -c, so quote everything that
# goes into it in a script of its own.
quote() { printf "'%s' " "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }
{
  printf 'exec '
  quote "$PWD/check-seat.sh"
  quote --inside
  quote "$work"
  for arg; do quote "$arg"; done
  echo
} >"$work/inside"
cat >"$work/config" <<EOF
output HEADLESS-1 resolution 900x1000 position 0 0
default_border none
focus_follows_mouse no
exec sh "$work/inside"
EOF
# Sway's own sockets keep the check apart from any running session and its
# clipboard. Its renderer is pixman, so it needs no GPU.
env -u WAYLAND_DISPLAY -u DISPLAY -u SWAYSOCK \
  WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1 \
  sway --config "$work/config" >"$work/sway.log" 2>&1 || true
if [ ! -f "$work/status" ]; then
  echo "check-seat: sway did not run the check"
  tail -20 "$work/sway.log"
  exit 1
fi
grep -v "EGL\|MESA\|^$" "$work/out" 2>/dev/null || true
exit "$(cat "$work/status")"
