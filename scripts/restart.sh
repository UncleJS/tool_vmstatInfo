#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/restart.sh [-h|--help]
Stops and starts the recorder. After changing the code, run scripts/install.sh first.
U
}
only_help "$@"

scripts/stop.sh
scripts/start.sh
