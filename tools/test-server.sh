#!/bin/sh
# Run each Frame Home test module in its own process. They share process-wide
# environment and data if loaded together, so a single discover run is not used.
set -eu
cd "$(dirname "$0")/../server/hooks"
fail=0
for t in test_*.py; do
  name=${t%.py}
  if python3 -m unittest "$name" -q; then
    echo "ok $name"
  else
    echo "FAIL $name" >&2
    fail=1
  fi
done
exit $fail
