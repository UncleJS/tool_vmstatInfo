#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
shopt -s inherit_errexit   # a failing listing below must not look like "nothing left"
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/uninstall.sh [--purge] [--remove-quadlets] [-h|--help]
Stops the recorder and open screens and removes the containers and images of this project.
  --purge            also remove its volume with everything that was recorded
  --remove-quadlets  also remove its unit files from $QUADLET_DIR
U
}
purge=0 units=0
for arg in "$@"; do
  case "$arg" in
    --purge) purge=1 ;;
    --remove-quadlets) units=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

mine=(--filter "label=project=$PROJECT")
each() { while read -r id; do [[ -z "$id" ]] || "$@" "$id" >/dev/null 2>&1 || true; done; }
# keeps only the names that belong to this project
named() { grep -xE "[a-z]+ (systemd-)?$PROJECT(-[a-z0-9-]+)?" || true; }

# Is another image built on this one? Then it has the same first layers.
has_children() {
  local own layers all id rest
  own="$(podman image inspect --format '{{.Id}}' "$1")"
  layers="$(podman image inspect --format '{{range .RootFS.Layers}}{{.}} {{end}}' "$1")"
  all="$(podman images -aq --no-trunc | sort -u | xargs podman image inspect --format '{{.Id}} {{range .RootFS.Layers}}{{.}} {{end}}')" || return 0      # not sure: keep it
  while read -r id rest; do
    if [[ "$id" != "$own" && "$rest " == "$layers"* ]]; then return 0; fi
  done <<<"$all"
  return 1
}

# Containers that an interrupted build left behind have no label themselves, but their image has.
abandoned_builds() {
  local id image status
  while read -r id image status; do
    [[ "$status" == Storage* && -n "$image" ]] || continue
    if [[ "$(podman image inspect --format '{{index .Labels "project"}}' "$image" 2>/dev/null)" == "$PROJECT" ]]; then echo "$id"; fi
  done < <(podman ps -a --external --no-trunc --format '{{.ID}} {{.ImageID}} {{.Status}}')
}

check_prereqs
scripts/stop.sh
# also the volume unit: while it counts as active, it would not create a removed volume again
if systemctl --user cat "$VOLUME_SERVICE" >/dev/null 2>&1; then systemctl --user stop "$VOLUME_SERVICE"; fi
systemctl --user reset-failed "$SERVICE" "$VOLUME_SERVICE" 2>/dev/null || true

podman ps -aq --external "${mine[@]}" | each podman rm -f -t 5
abandoned_builds | each podman rm -f
for _ in 1 2 3; do podman images -aq "${mine[@]}" | sort -u | each podman rmi -f; done

for image in "${BASE_IMAGES[@]}"; do
  podman image exists "$image" || continue
  if [[ -n "$(podman ps -aq --external --filter "ancestor=$image")" ]]; then log "kept $image: another container uses it"
  elif has_children "$image"; then log "kept $image: another image is built on it"
  elif podman rmi "$image" >/dev/null 2>&1; then log "removed $image"
  else log "kept $image: podman could not remove it"; fi
done

if (( purge )); then
  podman volume ls -q "${mine[@]}" | each podman volume rm
  if podman volume exists "$VOLUME"; then podman volume rm "$VOLUME" >/dev/null || true; fi      # also one without the label
else log "kept the volume $VOLUME with the recordings, if there is one (--purge removes it)"; fi

if (( units )); then
  for f in "${QUADLET_FILES[@]}"; do rm -f "$QUADLET_DIR/$f"; done
  rmdir "$QUADLET_DIR" "$(dirname "$QUADLET_DIR")" 2>/dev/null || true      # only when nothing else is in them
  systemctl --user daemon-reload
else
  log "kept the unit files in $QUADLET_DIR (--remove-quadlets removes them)"
  log "the service cannot start until scripts/install.sh has built the image again"
fi
# the CPU limit of this project, children first; devwork.slice is shared and stays
for unit in "$BUILD_SLICE" "$TEST_SLICE" "$SLICE"; do
  systemctl --user stop "$unit" 2>/dev/null || true
  systemctl --user revert "$unit" >/dev/null 2>&1 || true
done

left="$(
  podman ps -a --external "${mine[@]}" --format 'container {{.Names}}'
  abandoned_builds | sed 's/^/build container /'
  podman images -a "${mine[@]}" --format 'image {{.ID}} {{.Repository}}'
  podman pod ls --format 'pod {{.Name}}' | named
  podman network ls --format 'network {{.Name}}' | named
  podman secret ls --format 'secret {{.Name}}' | named
  if (( purge )); then podman volume ls --format 'volume {{.Name}}' | named; fi
  if (( units )); then
    for f in "${QUADLET_FILES[@]}"; do if [[ -e "$QUADLET_DIR/$f" ]]; then echo "unit file $QUADLET_DIR/$f"; fi; done
    systemctl --user list-units --all --plain --no-legend "$SERVICE" "$VOLUME_SERVICE"
  fi
)"
if [[ -n "$left" ]]; then
  log "still there:"
  printf '%s\n' "$left"
  exit 1
fi
log "uninstalled, nothing left over"
