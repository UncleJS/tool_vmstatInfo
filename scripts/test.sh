#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/test.sh [-h|--help] [NODE_TEST_OPTION...]
Builds the test image and runs the tests in a throwaway container without network.
Options are passed to "node --test", for example: --test-name-pattern=parser
U
}
[[ "${1:-}" =~ ^(-h|--help)$ ]] && { usage; exit 0; }

check_prereqs
limit_cpu
podman build --cgroup-parent "$TEST_SLICE" --target test -t "$TEST_IMAGE" -f Containerfile .
prune_old_images
cmd=()
(( $# == 0 )) || cmd=(node --test --test-timeout=60000 "$@" "dist/test/**/*.test.js")
podman run --rm --init --name "$TEST_CONTAINER-$$" --label "project=$PROJECT" \
  --network none --cgroup-parent "$TEST_SLICE" "$TEST_IMAGE" "${cmd[@]}"
