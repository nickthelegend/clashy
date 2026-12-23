#!/bin/bash
# Makes Android's animated pictures (assets/clay-anim) from the clay videos (assets/video): 20 frames a second, quality 82.
#   bash scripts/clay-anim.sh            all sixteen, about eight minutes, three at a time. Needs ffmpeg and img2webp (brew install webp).
set -euo pipefail; cd "$(dirname "$0")/.."; mkdir -p assets/clay-anim; TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
one() { # clip, filter
  local d="$TMP/$1" f n i=0 a=(); mkdir -p "$d"; ffmpeg -v error -i "assets/video/$1.mp4" -vf "fps=20,$2" "$d/%04d.png"
  n=$(ls "$d" | wc -l) # the last frame is the first again: left out, or the loop stutters
  for f in "$d"/*.png; do i=$((i + 1)); [ "$i" -lt "$n" ] && a+=(-d 50 -lossy -q 82 -m 6 "$f"); done
  img2webp -loop 0 "${a[@]}" -o "assets/clay-anim/$1.webp" >/dev/null 2>&1; echo "$1 $(($(wc -c < "assets/clay-anim/$1.webp") / 1024)) KB"
}
SQ="scale=840:-2:flags=lanczos"; TALL="scale=600:-2:flags=lanczos"
( one hero-duo-loop null; one clan-banner-loop null; one journey-hero-loop null; one clan-war-loop crop=800:720 ) &
( for c in ko-moment tile-duel-loop tile-royale-loop win-loop stash-jar-loop limit-shield-loop; do one "$c" "$SQ"; done ) &
( for c in chat-bubbles-loop spend-card-loop cup-big-loop inbox-bell-loop; do one "$c" "$SQ"; done; for c in onboard-invest-loop onboard-squad-loop; do one "$c" "$TALL"; done ) &
wait
