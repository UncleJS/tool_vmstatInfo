#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# Installs vmstatinfo for the current user. The program itself follows after the last line of this script.
set -eu

DEST="${XDG_DATA_HOME:-$HOME/.local/share}/vmstatinfo"
BIN="$HOME/.local/bin"
LINK="$BIN/vmstatinfo"
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/vmstatinfo"
MARK='# added by the vmstatinfo installer'

say() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
usage() {
  say "Usage: sh vmstatinfo-installer.sh [--uninstall [--purge]]"
  say "Installs vmstatinfo in your home folder, without root. Run it again to update."
  say "  --uninstall   remove the program; the recordings stay"
  say "  --purge       with --uninstall: also remove the recordings in $STATE"
}

uninstall=0 purge=0
for arg in "$@"; do
  case "$arg" in
    --uninstall) uninstall=1 ;;
    --purge) purge=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[ "$purge" = 0 ] || [ "$uninstall" = 1 ] || die "--purge only works together with --uninstall"

# Never replace or remove something that is not ours.
if [ -e "$DEST" ] && ! { [ -f "$DEST/vmstatinfo" ] && [ -d "$DEST/lib" ]; }; then die "$DEST exists, but is not vmstatinfo"; fi
if [ -e "$LINK" ] || [ -L "$LINK" ]; then
  { [ -L "$LINK" ] && [ "$(readlink "$LINK")" = "$DEST/vmstatinfo" ]; } || die "$LINK exists, but was not made by this installer. Remove it first."
fi

if [ "$uninstall" = 1 ]; then
  rm -f "$LINK"
  rm -rf "$DEST"
  for file in "$HOME/.bashrc" "$HOME/.zshrc" "$HOME/.profile"; do
    if [ -f "$file" ] && grep -qF "$MARK" "$file"; then
      grep -vF "$MARK" "$file" > "$file.vmstatinfo" || true
      cat "$file.vmstatinfo" > "$file"      # keeps the owner, the mode and a link
      rm -f "$file.vmstatinfo"
    fi
  done
  say "vmstatinfo is removed."
  if [ "$purge" = 1 ]; then rm -rf "$STATE"; say "The recordings are removed."
  elif [ -d "$STATE" ]; then say "The recordings are still in $STATE"; fi
  exit 0
fi

case "$(uname -s) $(uname -m)" in
  "Linux x86_64"|"Linux amd64") arch=x86_64 ;;
  "Linux aarch64"|"Linux arm64") arch=aarch64 ;;
  *) die "this needs 64-bit Linux on an Intel, AMD or ARM processor; this is $(uname -s) $(uname -m)" ;;
esac

new="$DEST.new"
trap 'rm -rf "$new"' EXIT
rm -rf "$new"
mkdir -p "$new" "$BIN"
say "Installing in $DEST ..."
start=$(($(grep -an '^__PROGRAM__$' "$0" | head -n 1 | cut -d: -f1) + 1))
damaged="this file is damaged or the disk is full: copy it again, or free 400 MB. Nothing was changed."
tail -n +"$start" "$0" | tar -xOf - "$arch.tar.gz" > "$new/program.tar.gz" || die "$damaged"
tar -xzf "$new/program.tar.gz" -C "$new" || die "$damaged"
rm -f "$new/program.tar.gz"
"$new/vmstatinfo" --help > /dev/null || die "the program does not run on this machine. Nothing was changed."
rm -rf "$DEST"
mv "$new" "$DEST"
ln -sf "$DEST/vmstatinfo" "$LINK"

case ":$PATH:" in
  *":$BIN:"*)
    say "Done. Start it with: vmstatinfo" ;;
  *)
    case "${SHELL:-}" in
      */bash) file="$HOME/.bashrc" ;;
      */zsh) file="$HOME/.zshrc" ;;
      *) file="$HOME/.profile" ;;
    esac
    if ! grep -qsF "$MARK" "$file"; then
      # an unfinished last line must not swallow this one
      if [ -s "$file" ] && [ -n "$(tail -c 1 "$file")" ]; then say "" >> "$file"; fi
      say "PATH=\"\$HOME/.local/bin:\$PATH\" $MARK" >> "$file"
    fi
    say "Done. Added ~/.local/bin to your PATH in $file."
    say "Open a NEW terminal and start it with: vmstatinfo"
    say "Or start it right now with: $LINK" ;;
esac
exit 0
# shellcheck disable=SC2317
__PROGRAM__
