#!/bin/sh
# Types, composes and selects in the prototype with Android's own keyboard, in
# Waydroid, and compares the note on disk after each step. It taps the keys of
# the keyboard on the screen, so the text goes through the keyboard and its
# composing, as a thumb's would. With --observe it prints the note after each
# step instead of comparing.
#
# Needs Waydroid initialised, weston and adb (see the repository's CLAUDE.md).
# It starts a headless weston and a Waydroid session if none runs, and stops
# what it started. The key positions are those of Waydroid's keyboard (AOSP)
# on a 1080x2000 screen at 180 dpi. A failed step leaves a screenshot in the work
# directory it names.
set -eu
cd "$(dirname "$0")"
observe=false
[ "${1:-}" = --observe ] && observe=true
export PATH="${ANDROID_HOME:-$HOME/Android/Sdk}/platform-tools:$PATH"
device=${WAYDROID_ADB:-192.168.240.112:5555}
app=org.dlon.nib.slint
vault=/sdcard/Android/data/$app/files/vault
socket=wayland-nib-slint
apk=$(./build-android.sh x86_64 | tail -n 1)
work=$(mktemp -d)
weston=
session=false
density=
stop() {
  if [ -n "$density" ]; then a shell wm density "$density" >/dev/null 2>&1 || true; fi
  if $session; then waydroid session stop >/dev/null 2>&1 || true; fi
  [ -n "$weston" ] && kill "$weston" 2>/dev/null
  echo "work directory: $work"
}
trap stop EXIT
a() { adb -s "$device" "$@"; }
if ! waydroid status | grep -q 'Session:.*RUNNING'; then
  weston --backend=headless --width=1080 --height=2000 --socket=$socket \
    >"$work/weston.log" 2>&1 &
  weston=$!
  while [ ! -S "${XDG_RUNTIME_DIR:?}/$socket" ]; do sleep 0.2; done
  WAYLAND_DISPLAY=$socket waydroid session start >"$work/session.log" 2>&1 &
  session=true
  sleep 10
  WAYLAND_DISPLAY=$socket waydroid show-full-ui >"$work/ui.log" 2>&1 &
fi
tries=0
until a shell getprop sys.boot_completed 2>/dev/null | grep -q 1; do
  adb connect "$device" >/dev/null 2>&1 || true
  tries=$((tries + 1))
  [ $tries -lt 60 ] || { echo "Waydroid did not boot"; exit 1; }
  sleep 3
done

# Waydroid picks the display density when its session starts, and not always
# the same one. The rows and keys below are where they are at 180 dpi, so pin
# it, and put back what was there when done.
density=$(a shell wm density | sed -n 's/^Override density: //p')
[ -n "$density" ] || density=reset
a shell wm density 180
load=$(cut -d ' ' -f 1 /proc/loadavg)
if [ "${load%.*}" -ge "$(nproc)" ]; then
  echo "load average $load on $(nproc) cores: taps may be lost and fail a step" >&2
fi

a install -r "$apk" >/dev/null
a shell am force-stop $app
a shell rm -rf "$vault"
a shell mkdir -p "$vault"
# The keyboard takes up the word before a cursor it is given, but when, and
# whether, depends on timing. Here the lines end in a comma, after which it
# takes nothing up, so the steps that compare do not depend on it.
printf '\nalpha beta,\n\ngamma delta,\n- [ ] task\nend,' >"$work/start.md"
a push "$work/start.md" "$vault/demo.md" >/dev/null
# The shell owns what it pushes; the app has to be able to write it.
a shell chmod 666 "$vault/demo.md"
a shell am start -W -n $app/android.app.NativeActivity >/dev/null
# Under load the app takes a while to draw, and a tap before it is lost.
tries=0
until a shell dumpsys window | grep -q "mCurrentFocus=.*$app"; do
  tries=$((tries + 1))
  [ $tries -lt 60 ] || { echo "the app did not get the focus"; exit 1; }
  sleep 0.5
done
sleep 3

# Rows of the note on the screen, and the keys of the keyboard.
row() { echo $((46 + 29 * $1)); }
tap() { a shell input tap "$1" "$2"; sleep 0.5; }
# Taps line $1 of the note. Leaving a line hides the keyboard and the next
# one shows it again; keys tapped meanwhile are lost, so wait for it.
line() {
  tap 300 "$(row "$1")"
  sleep 1
  tries=0
  until a shell dumpsys input_method | grep -q 'mInputShown=true'; do
    tries=$((tries + 1))
    [ $tries -lt 60 ] || { echo "the keyboard did not come back"; exit 1; }
    sleep 0.5
  done
  sleep 1
}
key() {
  case $1 in
    q) tap 48 1575 ;; w) tap 145 1575 ;; e) tap 242 1575 ;; r) tap 340 1575 ;;
    t) tap 436 1575 ;; y) tap 534 1575 ;; u) tap 631 1575 ;; i) tap 728 1575 ;;
    o) tap 825 1575 ;; p) tap 922 1575 ;; a) tap 97 1670 ;; s) tap 194 1670 ;;
    d) tap 291 1670 ;; f) tap 388 1670 ;; g) tap 485 1670 ;; h) tap 582 1670 ;;
    j) tap 679 1670 ;; k) tap 778 1670 ;; l) tap 875 1670 ;; z) tap 155 1767 ;;
    x) tap 254 1767 ;; c) tap 350 1767 ;; v) tap 448 1767 ;; b) tap 545 1767 ;;
    n) tap 642 1767 ;; m) tap 740 1767 ;; ' ') tap 545 1862 ;;
    '<') tap 1026 1575 ;; '>') tap 1000 1670 ;;
    *) echo "no key for $1" >&2; exit 2 ;;
  esac
}
# Types each character of $1 on the keyboard: '<' is Backspace, '>' Enter.
type() {
  text=$1
  while [ -n "$text" ]; do
    rest=${text#?}
    key "${text%"$rest"}"
    text=$rest
  done
}

n=0
# check <what> <note expected, with \n>: compares the note on disk.
check() {
  n=$((n + 1))
  sleep 2.5
  a shell cat "$vault/demo.md" >"$work/note"
  if $observe; then
    a exec-out screencap -p >"$work/step-$n.png"
    printf '%s. %s\n' $n "$1"
    sed 's/^/    |/' "$work/note"
    echo
    return
  fi
  printf '%b' "$2" >"$work/want"
  if cmp -s "$work/note" "$work/want"; then
    echo "ok $n: $1"
  else
    echo "FAIL $n: $1"
    diff "$work/want" "$work/note" || true
    a exec-out screencap -p >"$work/step-$n.png"
    exit 1
  fi
}

# Each step's note is what the prototype does today, losses included.
line 5
type ' go'
check "tap 'end,' and type ' go': 'go' is composed, not yet in the note" \
  '\nalpha beta,\n\ngamma delta,\n- [ ] task\nend, '
line 1
check "tap 'alpha beta,': 'go' is committed as the line is left" \
  '\nalpha beta,\n\ngamma delta,\n- [ ] task\nend, go'
type ' ab'
type '>'
check "Enter while composing 'ab' splits the line and drops 'ab'" \
  '\nalpha beta, \n\n\ngamma delta,\n- [ ] task\nend, go'
type '<'
check "Backspace on the empty line does not join it" \
  '\nalpha beta, \n\n\ngamma delta,\n- [ ] task\nend, go'
type cd
tap 45 "$(row 5)"
check "the checkbox while composing 'cd' (capitalised at a line's start): ticked, and 'Cd' committed" \
  '\nalpha beta, \nCd\n\ngamma delta,\n- [x] task\nend, go'
$observe || exit 0

# What the keyboard does to a word it takes up, which it does most times but
# not every time, so these steps only show what happened.
line 1
tap 60 "$(row 1)"
type s
check "tap 'alpha' and type s: the keyboard takes up 'alpha' to make 'alphas', and the note loses 'alpha'"
line 4
check "tap the empty line: Slint commits 'alphas', in place or at the end of the line"
