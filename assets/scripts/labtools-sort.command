#!/bin/sh
# LabTools — file flat-named downloads into folders (macOS / Linux).
#
# Browsers that cannot write into folders download LabTools exports with the
# folder path in the name, e.g.
#   LabTools__drug-dosage__logs__drug-dosage-log-mouse-20261213-1405.csv
# This script moves each such file to
#   LabTools/drug-dosage/logs/drug-dosage-log-mouse-20261213-1405.csv
# next to it. It never overwrites: a taken name gets " (2)", " (3)" … and it
# touches no other file.
#
# Usage:
#   sh labtools-sort.command            # sorts the folder this script is in
#   sh labtools-sort.command ~/Downloads
# On macOS you can also double-click it after `chmod +x labtools-sort.command`.

set -eu

if [ "$#" -ge 1 ]; then
  dir=$1
else
  dir=$(cd "$(dirname "$0")" && pwd)
fi
cd "$dir"

moved=0
for f in LabTools__*; do
  [ -f "$f" ] || continue
  rest=${f#LabTools__}
  path="LabTools/$(printf '%s' "$rest" | sed 's#__#/#g')"
  target_dir=$(dirname "$path")
  name=$(basename "$path")
  mkdir -p "$target_dir"
  dest="$target_dir/$name"
  if [ -e "$dest" ]; then
    stem=${name%.*}
    ext=""
    if [ "$stem" != "$name" ]; then ext=".${name##*.}"; fi
    n=2
    while [ -e "$target_dir/$stem ($n)$ext" ]; do n=$((n + 1)); done
    dest="$target_dir/$stem ($n)$ext"
  fi
  mv "$f" "$dest"
  moved=$((moved + 1))
  echo "-> $dest"
done

echo "Filed $moved file(s) under $dir/LabTools"
