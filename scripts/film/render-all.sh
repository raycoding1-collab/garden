#!/usr/bin/env bash
# Render every shot of the film with N parallel headless browsers (SwiftShader is
# single-threaded, so one browser per core scales linearly). Resumable: re-run to continue.
#   scripts/film/render-all.sh <frames-dir> [workers] [extra render.cjs args...]
set -u
OUT=${1:?frames dir}; N=${2:-4}; shift 2 || true
cd "$(dirname "$0")/../.."
for k in $(seq 0 $((N - 1))); do
	NODE_PATH=$(npm root -g) node scripts/film/render.cjs --out "$OUT" --worker "$k" --workers "$N" "$@" > /dev/null 2>&1 &
done
wait
