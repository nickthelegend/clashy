#!/bin/bash
# Plays a signed build on an emulator with real fingers, at the Seeker's screen size (1200 x 2670), and fails if the app closes.
#   bash app/scripts/qa-android.sh <app.apk> <out dir>        AVD=<name> (needs a Google APIs image: adb root), PORT=5580, GAMES="id id…"
# A browser can't stand in for this: UI-thread faults, extra fingers and drawing speed only show on Android.
# Look at every picture it saves. About four minutes after the emulator has started, and 13 seconds for every game.
set -u
APK="${1:?the .apk}"; OUT="${2:?a folder for the pictures}"; AVD="${AVD:?the emulator to use}"; PORT="${PORT:-5580}"; P=fun.clashy.app
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"; ADB="$SDK/platform-tools/adb"; export ANDROID_SERIAL="emulator-$PORT"; mkdir -p "$OUT"; bad=0
on() { "$ADB" shell "$1" 2>/dev/null | tr -d '\r'; }
shot() { "$ADB" exec-out screencap -p > "$OUT/$1.png"; }
link() { "$ADB" shell am start -a android.intent.action.VIEW -d "'clashy://$1'" $P >/dev/null 2>&1; }
frames() { echo "$1: $(on "dumpsys gfxinfo $P" | grep -E "Total frames|50th perc|95th perc" | sed 's/percentile//' | tr '\n' ' ')"; }
fresh() { on "dumpsys gfxinfo $P reset" >/dev/null; }
# a round that started looks nothing like its setup screen (34 % of the picture or more changes; a game stuck on "Finding a live
# price" changes 0.1 %). On Dec 23 half the games were stuck and nothing had crashed, so this script called it a pass.
started() {
  local n; n=$(python3 -I - "$OUT/g-$1-1.png" "$OUT/g-$1-2.png" <<'PY'
import sys
from PIL import Image, ImageChops
a, b = (Image.open(f).convert('L').resize((120, 267)).crop((0, 12, 120, 267)) for f in sys.argv[1:])
h = ImageChops.difference(a, b).histogram(); print(round(100 * sum(h[24:]) / sum(h)))
PY
) || { echo "FAIL: can't compare the pictures (python3 with Pillow is needed)"; bad=1; return; }
  [ "$n" -ge 15 ] || { echo "FAIL: $1 never started (${n} % of the picture changed)"; bad=1; }
}
PID=""
# the app is still the one that was started: a crash that Android papers over with a restart counts too. The log is kept at once.
alive() {
  local now; now=$(on "pidof $P"); [ -n "$PID" ] || PID=$now
  [ -n "$now" ] && [ "$now" = "$PID" ] && return
  echo "FAIL: the app closed during: $1"; bad=1; PID=$now
  on "logcat -d" > "$OUT/crash-${1// /-}.txt"; grep -E -A6 "FATAL EXCEPTION|Fatal signal|has died" "$OUT/crash-${1// /-}.txt" | cut -c1-200 | tail -14
}

"$SDK/emulator/emulator" -avd "$AVD" -port "$PORT" -read-only -no-window -no-audio -no-boot-anim -no-snapshot -memory 2048 -cores 3 -gpu host > "$OUT/emulator.log" 2>&1 & EMU=$!
trap '"$ADB" emu kill >/dev/null 2>&1; sleep 3; kill $EMU 2>/dev/null' EXIT
for _ in $(seq 90); do [ "$(on 'getprop sys.boot_completed')" = 1 ] && break; sleep 2; done
[ "$(on 'getprop sys.boot_completed')" = 1 ] || { echo "the emulator never started"; exit 1; }
"$ADB" root >/dev/null; sleep 2; "$ADB" wait-for-device; [ "$(on whoami)" = root ] || { echo "this image has no adb root, so no real fingers"; exit 1; }
on "wm size 1200x2670; wm density 480"; "$ADB" install -r "$APK" | tail -1; sleep 6; "$ADB" logcat -c

echo "opens from its icon: $(on "am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n $P/.MainActivity" | grep TotalTime) ms"; sleep 4; shot 1-first
# the clay art has to be there in every picture, not now and then: a screen without it packs far smaller
art() { local k n big=0; for k in 1 2 3 4 5 6; do shot "$1-$k"; sleep 0.7; n=$(wc -c < "$OUT/$1-$k.png"); [ "$n" -gt $big ] && big=$n; done
  for k in 1 2 3 4 5 6; do n=$(wc -c < "$OUT/$1-$k.png"); [ $((n * 100)) -ge $((big * 70)) ] || { echo "FAIL: the art is missing in $1-$k ($n of $big bytes)"; bad=1; }; done; }
art 1-first; link chats; sleep 6; art 1-chats
link arena; sleep 5; shot 2-play
link "practice/clash?coin=BTC&call=up"; sleep 12; fresh; sleep 10; frames "a clash"; shot 3-clash; sleep 42; shot 4-clash-end; alive "a practice clash"

# fingers: the emulator's touch device takes several at once; x and y run from 0 to 32767
W=1200; H=2670; DEV=$(on "getevent -pl" | awk '/add device/{d=$4} /ABS_MT_SLOT/{print d; exit}'); [ -n "$DEV" ] || { echo "no touch device"; exit 1; }
xy() { echo "sendevent $DEV 3 47 $1; sendevent $DEV 3 53 $(($2 * 32767 / W)); sendevent $DEV 3 54 $(($3 * 32767 / H));"; }
down() { echo "sendevent $DEV 3 47 $1; sendevent $DEV 3 57 $((100 + $1)); $(xy "$1" "$2" "$3") sendevent $DEV 3 58 600; sendevent $DEV 1 330 1; sendevent $DEV 0 0 0;"; }
move() { echo "$(xy "$1" "$2" "$3") sendevent $DEV 0 0 0;"; }
up() { echo "sendevent $DEV 3 47 $1; sendevent $DEV 3 57 -1; sendevent $DEV 0 0 0;"; }
HI="300 2420"; LO="900 2420"
link fight; sleep 8; shot 5-ready; on "input tap 600 2500"; sleep 4.6; fresh
on "$(down 0 $HI)"; sleep 0.5; shot 6a-higher
on "$(down 1 $LO)"; sleep 0.5; shot 6b-second-thumb-is-lower
on "$(up 1)"; sleep 0.5; shot 6c-back-to-higher
on "$(down 1 $LO) $(up 0)"; sleep 0.5; shot 6d-rolled-to-lower
on "$(move 1 600 2420) $(move 1 $HI)"; sleep 0.5; shot 6e-slid-to-higher
on "$(up 1)"; sleep 0.5; shot 6f-none
on "input keyevent 4"; sleep 0.4; shot 7-back-asks-once # still the fight, with a question; the long part comes after it, or the fight is over
L=""; for _ in 1 2 3 4 5 6 7 8; do L="$L $(down 0 $HI) sleep 0.9; $(down 1 $LO) $(up 0) sleep 0.9; $(down 0 $HI) $(up 1) sleep 0.2; $(up 0) sleep 0.6;"; done
on "$L"; frames "the fight, two thumbs"; alive "the fight"; sleep 30; shot 8-fight-end; alive "the end of the fight"
sleep 65; alive "95 seconds on the fight's result" # an angle left to shrink for ever used to close the app here

# a round of each game in GAMES: a pick or two, the button in the bar, then taps on the board, like a hurried player
for g in ${GAMES:-pump-or-dump rocket meme-sprint}; do
  start="input tap 320 1180; input tap 880 1180; input tap 320 1500; sleep 0.5; input tap 320 2480; sleep 0.3; input tap 600 2480"; next="input tap 320 1500; sleep 0.8; input tap 880 1500; sleep 0.8; input tap 600 2480"
  case "$g" in # the games whose round doesn't open with two picks and a button
    red-mines) start="input tap 180 1108; sleep 1; input tap 460 1108"; next="input tap 460 1400; sleep 0.9; input tap 740 1700";;
    meme-podium) start="input tap 228 1180; sleep 0.3; input tap 624 1180; sleep 0.3; input tap 1000 1180; sleep 0.5; input tap 600 2480"; next="sleep 1.6";;
    meme-madness) start="$(printf 'input tap 320 1860; sleep 0.45; %.0s' 1 2 3 4 5 6 7) input tap 600 2480"; next="sleep 1.6";;
    draw-line) start="input swipe 380 1440 1160 1240 900; sleep 0.5; input tap 600 2480"; next="sleep 1.6";;
    more-or-less) start="input tap 752 1252; sleep 0.3; input tap 1024 1432; sleep 0.3; input tap 752 1612; sleep 0.5; input tap 600 2480"; next="sleep 1.6";;
    price-tower) start="input tap 228 2290; sleep 0.3; input tap 972 2290; sleep 0.4; input tap 600 2480"; next="sleep 1.6";;
  esac
  link "games/$g"; sleep 5; shot "g-$g-1"; on "$start"; sleep 2; fresh
  on "sleep 1; $next"; sleep 1.5; shot "g-$g-2"; frames "$g"; alive "$g"; started "$g"
done

on "logcat -d" > "$OUT/logcat.txt"; n=$(grep -c "FATAL EXCEPTION" "$OUT/logcat.txt"); echo "crashes: $n · Reanimated failures: $(grep -c 'synchronouslyUpdateUIProps failed' "$OUT/logcat.txt")"
[ "$n" = 0 ] || { bad=1; grep -A3 "FATAL EXCEPTION" "$OUT/logcat.txt" | cut -c1-200 | head -8; }
# Android allows an app 100 media sessions, one per sound player; the app keeps one set of 24 and gives it back
m=$(on "dumpsys media_session" | grep -c "package=$P"); echo "sound players held: $m"; [ "$m" -le 30 ] || { echo "FAIL: sound players are leaking"; bad=1; }
[ $bad = 0 ] && echo "the app stayed open and every game started; now look at the pictures in $OUT"; exit $bad
