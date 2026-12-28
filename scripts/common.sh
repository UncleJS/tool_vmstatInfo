#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# Shared names and helpers. Sourced by the other scripts.
# shellcheck disable=SC2034   # the names are used by the scripts that source this file
set -euo pipefail

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  echo "Usage: source scripts/common.sh   (shared names and helpers for the other scripts; does nothing on its own)"
  exit 0
fi

REPO_ROOT="$(dirname "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")")"
cd "$REPO_ROOT"

PROJECT="vmstatinfo"
IMAGE="localhost/${PROJECT}:latest"
TEST_IMAGE="localhost/${PROJECT}-test:latest"
PACKAGE_IMAGE="localhost/${PROJECT}-package:latest"
CONTAINER="${PROJECT}-recorder"
SERVICE="${CONTAINER}.service"
TUI_CONTAINER="${PROJECT}-tui"
TEST_CONTAINER="${PROJECT}-test"
VOLUME="${PROJECT}-data"
VOLUME_SERVICE="${VOLUME}-volume.service"
QUADLET_FILES=("${CONTAINER}.container" "${VOLUME}.volume")
QUADLET_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/containers/systemd"
# builds and tests run in their own children of this slice, so that both can run at once
SLICE="devwork-${PROJECT}.slice"
BUILD_SLICE="devwork-${PROJECT}-build.slice"
TEST_SLICE="devwork-${PROJECT}-test.slice"
BASE_IMAGES=("docker.io/library/node:26-trixie-slim" "docker.io/rockylinux/rockylinux:8")

log() { printf '%s  %s\n' "$(date -u '+%Y-%m-%d %H:%M:%S UTC')" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }

# For scripts without options of their own: only -h or --help is accepted.
only_help() {
  if (( $# == 1 )) && [[ "$1" =~ ^(-h|--help)$ ]]; then usage; exit 0; fi
  (( $# == 0 )) || { usage >&2; exit 2; }
}

is_running() { [[ "$(podman container inspect --format '{{.State.Running}}' "$CONTAINER" 2>/dev/null)" == true ]]; }

is_installed() {
  local f
  for f in "${QUADLET_FILES[@]}"; do [[ -f "$QUADLET_DIR/$f" ]] || return 1; done
}

# Warns when the running recorder was started from an older image or an older unit file.
warn_if_old() {
  local unit="$QUADLET_DIR/${QUADLET_FILES[0]}" used started
  is_running || return 0
  read -r used started < <(podman container inspect --format '{{.Image}} {{.State.StartedAt.Unix}}' "$CONTAINER")
  if [[ "$used" != "$(podman image inspect --format '{{.Id}}' "$IMAGE")" ]] || { [[ -f "$unit" ]] && (( $(stat -c %Y "$unit") > started )); }; then
    log "NOTE: the recorder still runs the OLD version. Run scripts/restart.sh to use the new one."
  fi
}

# All development work of all projects shares one CPU cap (80 % by default).
limit_cpu() {
  local pct="${CPU_PERCENT:-80}"
  if ! [[ "$pct" =~ ^[1-9][0-9]?$ ]] || (( pct > 80 )); then die "CPU_PERCENT must be 1-80"; fi
  systemctl --user set-property --runtime devwork.slice "CPUQuota=$((80 * $(nproc)))%"
  # always set, so that a lower share from an earlier run does not stay behind
  systemctl --user set-property --runtime "$SLICE" "CPUQuota=$((pct * $(nproc)))%"
}

# Remove replaced images of this project that are more than a day old; the newer ones speed up the next build.
prune_old_images() {
  podman image prune -f --filter "label=project=$PROJECT" --filter until=24h >/dev/null || log "could not remove old images"
}

check_prereqs() {
  command -v podman >/dev/null || die "podman is not installed"
  [[ "$(podman info --format '{{.Host.Security.Rootless}}')" == "true" ]] || die "podman must run rootless"
  systemctl --user show-environment >/dev/null 2>&1 || die "no systemd user session"
}
