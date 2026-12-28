#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/install.sh [-h|--help]
Checks the prerequisites, builds the image and installs the Quadlet units for this user.
U
}
only_help "$@"

check_prereqs
scripts/build.sh
mkdir -p "$QUADLET_DIR"
for f in "${QUADLET_FILES[@]}"; do
  # an unchanged file keeps its date, so that a newer date means a change
  cmp -s "quadlet/$f" "$QUADLET_DIR/$f" || install -m 644 "quadlet/$f" "$QUADLET_DIR/$f"
done
systemctl --user daemon-reload
systemctl --user cat "$SERVICE" >/dev/null 2>&1 || die "systemd did not make $SERVICE from the unit files in $QUADLET_DIR"
log "installed ${QUADLET_FILES[*]} in $QUADLET_DIR"
if is_running; then warn_if_old; else log "next: scripts/start.sh"; fi
