#!/bin/sh
# Types and clicks in the prototype on a headless weston and checks the note
# on disk and the rows after each step (src/drive.rs). Needs weston. With
# NIB_SLINT_SNAPSHOT=<file.ppm>, a failed step leaves the window there.
set -eu
cd "$(dirname "$0")"
cargo build --release
target=$(cargo metadata --format-version 1 --no-deps | sed 's/.*"target_directory":"\([^"]*\)".*/\1/')
work=$(mktemp -d)
socket="nib-slint-drive-$$"
weston --backend=headless --width=900 --height=1000 --socket="$socket" \
  >"$work/weston.log" 2>&1 &
weston=$!
trap 'kill $weston 2>/dev/null; rm -rf "$work"' EXIT
while [ ! -S "${XDG_RUNTIME_DIR:?}/$socket" ]; do
  kill -0 $weston 2>/dev/null || { cat "$work/weston.log"; exit 1; }
  sleep 0.1
done
mkdir "$work/vault"
status=0
WAYLAND_DISPLAY=$socket NIB_SLINT_DRIVE=1 \
  "$target/release/nib-slint" "$work/vault" >"$work/out" 2>&1 || status=$?
grep -v 'EGL\|MESA\|^$' "$work/out" || true
exit $status
