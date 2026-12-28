#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/start.sh [-h|--help]
Starts the recorder and waits until it has stored a sample.
U
}
only_help "$@"

is_installed || die "not installed yet, run scripts/install.sh"
podman image exists "$IMAGE" || die "the image is missing, run scripts/install.sh"
# A volume that was removed by hand: let its unit create it again, with its label.
podman volume exists "$VOLUME" || systemctl --user stop "$VOLUME_SERVICE"
systemctl --user start "$SERVICE"

# succeeds when a sample was stored since the recorder started, and in the last 10 seconds
fresh='const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("/data/vmstat.db", { timeout: 2000 });
db.exec("PRAGMA query_only = ON");
const { t } = db.prepare("SELECT max(sampled_UTC) AS t FROM samples WHERE sampled_UTC <= ?").get(Date.now());
process.exit(t >= Math.max(Number(process.argv[1]) * 1000, Date.now() - 10000) ? 0 : 1);'
for _ in {1..40}; do
  started="$(podman container inspect --format '{{.State.StartedAt.Unix}}' "$CONTAINER" 2>/dev/null)" || started=""
  if [[ -n "$started" ]] && podman exec "$CONTAINER" node -e "$fresh" "$started" >/dev/null 2>&1; then
    log "recording runs; scripts/tui.sh opens the screen"
    warn_if_old
    exit 0
  fi
  sleep 0.5
done
die "started, but no sample was stored. See: journalctl --user-unit $SERVICE -o cat"
