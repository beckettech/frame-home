#!/bin/sh
# Pack a Vite build plus the on-device bridge into a gzip tarball (at most 16 MB).
# Writes $1/frame-<7-char sha>.tgz and a sidecar .sha256. Default out dir: dist-pack.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
OUT=${1:-$ROOT/dist-pack}
if git rev-parse HEAD >/dev/null 2>&1; then
  SHA=$(git rev-parse HEAD | cut -c1-7)
else
  SHA=dev
fi
MAX=$((16 * 1024 * 1024))
if [ "${NO_BUILD:-}" != 1 ]; then npm run build; fi
[ -s dist/index.html ] || { echo "dist/index.html missing"; exit 1; }
[ -d dist/assets ] || { echo "dist/assets missing"; exit 1; }

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/dist/assets" "$STAGE/device/frame-bridge"
cp dist/index.html "$STAGE/dist/index.html"
cp -a dist/assets/. "$STAGE/dist/assets/"
if [ -d dist/img ] && [ -n "$(find dist/img -type f -print -quit)" ]; then
  mkdir -p "$STAGE/dist/img"
  cp -a dist/img/. "$STAGE/dist/img/"
fi
cp -a device/frame-bridge/. "$STAGE/device/frame-bridge/"
# Don't ship a calendars.conf if someone created one locally (it may hold secret links).
rm -f "$STAGE/device/frame-bridge/calendars.conf"

(
  cd "$STAGE"
  find . -type f ! -name FILES.sha256 | LC_ALL=C sort | while IFS= read -r p; do
    sha256sum "$p"
  done
) > "$STAGE/FILES.sha256"

mkdir -p "$OUT"
NAME="frame-$SHA.tgz"
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2020-01-01 00:00:00' -C "$STAGE" -cf - dist device FILES.sha256 | gzip -n > "$OUT/$NAME"
SZ=$(wc -c < "$OUT/$NAME" | tr -d ' ')
[ "$SZ" -le "$MAX" ] || { echo "bundle is $SZ bytes, over 16 MB"; exit 1; }
sha256sum "$OUT/$NAME" | tee "$OUT/$NAME.sha256"
echo "wrote $OUT/$NAME ($SZ bytes)"
