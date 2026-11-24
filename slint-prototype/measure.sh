#!/bin/sh
# Measures today's desktop app and the prototype the same way: memory idle
# and working, and what each needs on disk, counting WebKitGTK.
#
#   ./measure.sh [runs]
#
# Today's app is `../src-tauri/target/release/nib`, built with
# `bun run tauri build --no-bundle`, or the binary NIB_APP names. Both run
# on a headless sway with fresh config, data and cache directories, in a
# vault holding one note:
#
# - idle: nib's demo note, five seconds after the window opens;
# - working: a generated note of 3,200 lines, once 132 characters typed at
#   its start are saved, and a second more. It says how many seconds after
#   the last key that took, at most two minutes, to the second.
#
# Memory is summed over the app's process and its children (WebKitGTK's web
# and network processes), as PSS, which shares a library's pages out between
# the processes that map it, as RSS, and as anonymous memory (the heap and
# stacks, without any file's pages), which depends least on what the system's
# libraries are. The renderers are software ones on
# both sides, since sway here runs without a GPU, which leaves GPU memory out.
#
# On disk: each binary as built and stripped, then every shared library the
# running processes map (so libraries loaded with dlopen count), and the
# installed size of the rpm packages those come from. The packages one app
# needs and the other does not are what it adds to a system that has the
# other. Needs sway, and rpm for the package sizes.
set -eu
cd "$(dirname "$0")"
here=$PWD

# The process tree of pid $1, one pid a line.
tree() {
  echo "$1"
  for child in $(cat /proc/[0-9]*/stat 2>/dev/null | awk -v p="$1" '{ pid = $1; sub(/.*\) /, ""); if ($2 == p) print pid }'); do
    tree "$child"
  done
}

# "<processes> <pss kB> <rss kB> <anonymous kB>" for the tree of pid $1.
memory() {
  for pid in $(tree "$1"); do
    cat "/proc/$pid/smaps_rollup" 2>/dev/null | awk '/^Pss:/ { p = $2 } /^Rss:/ { r = $2 } /^Anonymous:/ { a = $2 } END { print p + 0, r + 0, a + 0 }'
  done | awk '{ n++; p += $1; r += $2; a += $3 } END { print n, p, r, a }'
}

# Every file the tree of pid $1 maps that is a shared library or the binary.
mapped() {
  for pid in $(tree "$1"); do
    awk '$6 ~ /^\// { print $6 }' "/proc/$pid/maps" 2>/dev/null
    readlink "/proc/$pid/exe" 2>/dev/null
  done | grep -E '\.so(\.|$)|/libexec/|/bin/' | xargs -r realpath -q | sort -u
}

# Starts app $1 on vault $2, with the directories under $3, and prints its
# pid once sway shows its window.
launch() {
  app=$1 vault=$2 home=$3
  mkdir -p "$home/config" "$home/data" "$home/cache"
  if [ "$app" = nib ]; then
    set -- env NIB_VAULT="$vault" "$work/nib"
  else
    set -- "$work/nib-slint" "$vault" note.md
  fi
  XDG_CONFIG_HOME="$home/config" XDG_DATA_HOME="$home/data" XDG_CACHE_HOME="$home/cache" \
    WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 \
    "$@" >>"$work/apps.log" 2>&1 &
  pid=$!
  tries=0
  until swaymsg -t get_tree | grep -q "\"pid\": $pid,"; do
    tries=$((tries + 1))
    [ $tries -lt 300 ] || { echo "the window of $app never opened" >&2; return 1; }
    sleep 0.1
  done
  echo "$pid"
}

stop() {
  kill "$1" 2>/dev/null || true
  while kill -0 "$1" 2>/dev/null; do sleep 0.1; done
}

kib() { awk -v k="$1" 'BEGIN { printf "%.1f MiB", k / 1024 }'; }
mib() { awk -v b="$1" 'BEGIN { printf "%.1f MiB", b / 1048576 }'; }

# Under sway, which started this from its config.
if [ "${1:-}" = --inside ]; then
  work=$2 runs=$3
  typed="the quick brown fox jumps over the lazy dog the quick brown fox jumps over the lazy dog the quick brown fox jumps over the lazy dog "
  for run in $(seq "$runs"); do
    for app in nib nib-slint; do
      v="$work/$app-$run-idle"
      mkdir -p "$v/vault"
      cp ../src-tauri/demo.md "$v/vault/note.md"
      pid=$(launch "$app" "$v/vault" "$v")
      sleep 5
      echo "$app idle $run $(memory "$pid")" >>"$work/memory"
      [ "$run" = 1 ] && mapped "$pid" >"$work/$app.mapped"
      stop "$pid"

      v="$work/$app-$run-working"
      mkdir -p "$v/vault"
      cp "$work/large.md" "$v/vault/note.md"
      pid=$(launch "$app" "$v/vault" "$v")
      sleep 5
      "$work/seat" --type "$typed"
      # A slow app is still taking the keys; wait for all of them to be saved.
      waited=0
      until grep -q "^$typed" "$v/vault/note.md" || [ $waited -ge 120 ]; do
        sleep 1
        waited=$((waited + 1))
      done
      sleep 1
      saved=$(grep -c "^$typed" "$v/vault/note.md" || true)
      echo "$app working $run $(memory "$pid") $saved $waited" >>"$work/memory"
      stop "$pid"
    done
  done
  echo done >"$work/status"
  swaymsg exit >/dev/null
  exit
fi

runs=${1:-3}
app=${NIB_APP:-../src-tauri/target/release/nib}
[ -x "$app" ] || { echo "no $app: build it with bun run tauri build --no-bundle" >&2; exit 1; }
cargo build --release --bin nib-slint --example seat
target=$(cargo metadata --format-version 1 --no-deps | sed 's/.*"target_directory":"\([^"]*\)".*/\1/')
work=$(realpath "$(mktemp -d)")
trap 'rm -rf "$work"' EXIT
cp "$app" "$work/nib"
cp "$target/release/nib-slint" "$target/release/examples/seat" "$work/"

# The large note: 400 sections of a heading, a paragraph with inline
# styling and a link, a bullet and two tasks.
{
  echo "# A large note"
  echo
  seq 400 | awk '{
    print "## Section " $1
    print ""
    print "Paragraph " $1 " has **bold**, _emphasis_, `code` and a [link](other.md) in it, and goes on for a while."
    print ""
    print "- a bullet"
    print "- [ ] a task " $1
    print "- [x] a done task"
    print ""
  }'
} >"$work/large.md"

quote() { printf "'%s' " "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }
{
  printf 'exec '
  quote "$here/measure.sh"
  quote --inside
  quote "$work"
  quote "$runs"
  echo
} >"$work/inside"
cat >"$work/config" <<EOF
output HEADLESS-1 resolution 1200x1000 position 0 0
default_border none
focus_follows_mouse no
exec sh "$work/inside"
EOF
env -u WAYLAND_DISPLAY -u DISPLAY -u SWAYSOCK \
  WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1 \
  sway --config "$work/config" >"$work/sway.log" 2>&1 || true
if [ ! -f "$work/status" ]; then
  echo "measure: sway did not finish the measurements"
  tail -20 "$work/sway.log"
  exit 1
fi

echo "Memory, each run:"
while read -r name state run n pss rss anon saved waited; do
  line="  $name $state $run: $n processes, PSS $(kib "$pss"), RSS $(kib "$rss"), anonymous $(kib "$anon")"
  [ "$state" = working ] && line="$line, typing saved after ${waited}s"
  [ "$state" = working ] && [ "$saved" != 1 ] && line="$line (the typing was not saved: not a result)"
  echo "$line"
done <"$work/memory"
median() {
  awk -v n="$1" -v s="$2" -v f="$3" '$1 == n && $2 == s { print $f }' "$work/memory" |
    sort -n | awk '{ v[NR] = $1 } END { print v[int((NR + 1) / 2)] }'
}
echo "Medians:"
for name in nib nib-slint; do
  for state in idle working; do
    echo "  $name $state: PSS $(kib "$(median $name $state 5)"), anonymous $(kib "$(median $name $state 7)")"
  done
done

echo "On disk:"
for name in nib nib-slint; do
  cp "$work/$name" "$work/$name.stripped"
  strip "$work/$name.stripped"
  grep -v -e "^$work/" "$work/$name.mapped" >"$work/$name.files" || true
  files=$(xargs -r stat -c %s <"$work/$name.files" | awk '{ s += $1 } END { print s + 0 }')
  xargs -r rpm -qf --qf '%{NAME}\n' <"$work/$name.files" 2>/dev/null | grep -v 'not owned' | sort -u >"$work/$name.pkgs"
  pkgs=$(xargs -r rpm -q --qf '%{SIZE}\n' <"$work/$name.pkgs" | awk '{ s += $1 } END { print s + 0 }')
  echo "  $name: binary $(mib "$(stat -c %s "$work/$name")"), stripped $(mib "$(stat -c %s "$work/$name.stripped")")"
  echo "    maps $(wc -l <"$work/$name.files") other files, $(mib "$files"), from $(wc -l <"$work/$name.pkgs") packages of $(mib "$pkgs") installed"
done
for pair in "nib nib-slint" "nib-slint nib"; do
  set -- $pair
  comm -23 "$work/$1.pkgs" "$work/$2.pkgs" >"$work/only"
  size=$(xargs -r rpm -q --qf '%{SIZE}\n' <"$work/only" | awk '{ s += $1 } END { print s + 0 }')
  echo "  packages only $1 needs: $(wc -l <"$work/only"), $(mib "$size") installed"
  xargs -r rpm -q --qf '%{NAME} %{VERSION} %{SIZE}\n' <"$work/only" | sort -k3 -n -r | head -8 |
    awk '{ printf "    %-28s %-10s %.1f MiB\n", $1, $2, $3 / 1048576 }'
done
