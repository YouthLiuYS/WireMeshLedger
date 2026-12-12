#!/bin/bash
set -euo pipefail

parent_pid=$1
destination=$2
work=$3
result_file=$4
staged="$work/丝网账本.app"
previous="$work/previous.app"
installed=false

finish() {
  if [ "$installed" = false ]; then
    printf 'failed\n' > "$result_file" || true
    if [ -d "$previous" ]; then
      if [ -e "$destination" ] || ! /bin/mv "$previous" "$destination"; then
        return
      fi
    fi
    if [ -d "$destination" ]; then
      /usr/bin/open "$destination" || true
    fi
  fi
  /bin/rm -rf "$work"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

if [ -n "$parent_pid" ]; then
  for ((attempt = 0; attempt < 45; attempt++)); do
    if ! kill -0 "$parent_pid" 2>/dev/null; then break; fi
    /bin/sleep 1
  done
  if kill -0 "$parent_pid" 2>/dev/null; then exit 1; fi
fi

/bin/mv "$destination" "$previous"
/bin/mv -n "$staged" "${destination%/*}/"
if [ -e "$staged" ]; then exit 1; fi

printf 'updated\n' > "$result_file" || true
if ! /usr/bin/open "$destination"; then
  /bin/mv "$destination" "$staged"
  exit 1
fi
installed=true
