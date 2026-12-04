#!/bin/sh
# cgroup v2 and PID 1 (Node). Emit one TSV row about every 200 ms.
while [ -r /proc/1/status ]; do
  t=$(date +%s%3N)
  set -- $(awk '$1=="usage_usec"||$1=="nr_throttled"||$1=="throttled_usec"{print $2}' /sys/fs/cgroup/cpu.stat)
  usage=$1; periods=$2; throttled=$3
  set -- $(awk '$1=="VmHWM:"||$1=="VmRSS:"{print $2}' /proc/1/status)
  hwm=${1:-0}; rss=${2:-0}
  set -- $(awk '$1=="oom"||$1=="oom_kill"{print $2}' /sys/fs/cgroup/memory.events)
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$t" "$usage" "$periods" "$throttled" "$rss" "$hwm" "$1" "$2"
  sleep .2
done
