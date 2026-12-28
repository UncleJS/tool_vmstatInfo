#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/stop.sh [-h|--help]
Stops the recorder. What it has recorded is kept.
U
}
only_help "$@"

systemctl --user show-environment >/dev/null || die "cannot reach the systemd user session"
if systemctl --user cat "$SERVICE" >/dev/null 2>&1; then
  systemctl --user stop "$SERVICE"
  log "stopped"
else
  log "not installed, nothing to stop"
fi
