#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/build.sh [-h|--help]
Builds the image of the recorder and the terminal screen.
U
}
only_help "$@"

check_prereqs
limit_cpu
podman build --cgroup-parent "$BUILD_SLICE" --target runtime -t "$IMAGE" -f Containerfile .
prune_old_images
log "built $IMAGE"
warn_if_old
