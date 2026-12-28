#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/build.sh [--update] [-h|--help]
Builds the image.
  --update   also fetch the newest base image and system packages (without it, those of the last build are used again)
U
}
options=()
for arg in "$@"; do
  case "$arg" in
    --update) options=(--pull=newer --no-cache) ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

check_prereqs
limit_cpu
podman build "${options[@]}" --cgroup-parent "$BUILD_SLICE" --target runtime -t "$IMAGE" -f Containerfile .
prune_old_images
log "built $IMAGE"
warn_if_old
