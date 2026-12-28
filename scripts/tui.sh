#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/tui.sh [-h|--help]
Opens the terminal screen; starts the recorder first when it is not running.
U
}
only_help "$@"

[[ -t 0 && -t 1 ]] || die "the screen needs a terminal: run scripts/tui.sh directly in one, without pipes or redirects"
is_installed || die "not installed yet, run scripts/install.sh"
podman image exists "$IMAGE" || die "the image is missing, run scripts/install.sh"
is_running || scripts/start.sh

# --pid=host: the list of processes shows those of this computer. Podman then runs the container without SELinux
# confinement (spc_t); confined, it could not read them. The PID in the name allows several screens.
exec podman run --rm -it --name "$TUI_CONTAINER-$$" --label "project=$PROJECT" \
  --network none --pid=host --cap-drop all --security-opt no-new-privileges --read-only \
  --tz local -e TERM -e COLORTERM -v "$VOLUME:/data" "$IMAGE" tui
