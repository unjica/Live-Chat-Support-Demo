#!/bin/bash
set -u
e=$(cd "$(dirname "$0")" && pwd)
for step in 'compose.sh' 'recovery-6002.sh' 'replay.sh' 'controlled.sh measure' 'controlled.sh profile'; do
  read -r script arg <<< "$step"
  printf '%s\tSTART\t%s\n' "$(date -u +%FT%TZ)" "$step" >> "$e/pipeline-status.tsv"
  if bash "$e/$script" ${arg:+"$arg"} > "$e/$script${arg:+-$arg}.pipeline.log" 2>&1; then code=0; else code=$?; fi
  printf '%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$code" "$step" >> "$e/pipeline-status.tsv"
done
