#!/bin/bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Runs on the VPS: keeper-war-entry.sh deploy <sha> | rollback. Only the crank container is touched.
# Puts the war-entry fix (branch keeper-war-entry: 8fac588 plus one change in chain/scripts/war-bells.ts) on the running
# keeper while devnet is still on v2.4.0. The keeper on main calls instructions that program doesn't have, so it can't go
# first. Once v2.5.0 is deployed the normal backend deploy replaces this: delete deploy/compose.keeper.yml on the server.
set -euo pipefail
cd /opt/hk/clashy; H=hotfix/keeper-war-entry; BASE=clashy-chain-services:before-war-entry; mkdir -p "$H"
# every file the keeper loads (tests/common.ts holds its shared helpers), and the program interface
FILES="scripts/crank.ts scripts/war-bells.ts scripts/apply-due.ts scripts/price-history.ts scripts/stuck-duels.ts tests/common.ts target/idl/clashy.json package-lock.json"
override() { printf 'services:\n  crank:\n    image: %s\n' "$1" > deploy/compose.keeper.yml; }
up() { docker compose -f deploy/compose.vps.yml -f deploy/compose.keeper.yml up -d --no-build --no-deps crank; }
if [ "$1" = rollback ]; then override "$BASE"; up; exit 0; fi
SHA="$2"; IMG="clashy-chain-services:keeper-${SHA:0:7}"
# The keeper's own image was pruned from this server while it kept running, so the patch goes on the newest image, and only
# if every file the keeper loads is byte for byte what the running one has. That image is also the way back.
now=$(docker exec clashy-crank-1 sh -c "cd /app/chain && sha1sum $FILES")
if [ -z "$(docker images -q "$BASE")" ]; then docker tag clashy-chain-services:latest "$BASE"; fi
base=$(docker run --rm --entrypoint sh "$BASE" -c "cd /app/chain && sha1sum $FILES")
[ "$now" = "$base" ] || { echo "the running keeper and the newest image differ:"; diff <(echo "$now") <(echo "$base") || true; exit 1; }
printf 'FROM clashy-chain-services:before-war-entry\nCOPY war-bells.ts /app/chain/scripts/war-bells.ts\nLABEL org.opencontainers.image.revision=%s\n' "$SHA" > "$H/Dockerfile"
docker build -q -t "$IMG" "$H"
override "$IMG"; up
for i in $(seq 1 40); do s=$(docker inspect clashy-crank-1 --format '{{.State.Health.Status}}'); [ "$s" = healthy ] && break; sleep 1; done
echo "health $s after ${i}s · image $(docker inspect clashy-crank-1 --format '{{.Config.Image}}')"
docker exec clashy-crank-1 sha1sum scripts/war-bells.ts; docker logs --since 1m clashy-crank-1 2>&1 | tail -6 | cut -c1-190
