#!/usr/bin/env bash
# Update NSH and align `nsh-*` dependencies in `Cargo.toml` to the CLI channel.
#
#   sh scripts/update-nsh.sh
#
# Tracks stable only: `nsh update stable` installs the latest stable CLI, and
# dependencies use crates.io version numbers. Installs stable via the official
# script if `nsh` is not yet installed.
#
# Syncs `Cargo.toml` dependency versions, the `nsh-pin` section in `AGENTS.md`,
# `Cargo.lock`, and runs `nsh check`.

set -euo pipefail
cd "$(dirname "$0")/.."

cli_build() {
  # Commit hash inside parentheses: `nsh 0.7.0 (3f8ecd8)` -> 3f8ecd8
  nsh --version | sed -nE 's/.*\(([0-9a-f]+)[^)]*\).*/\1/p'
}

cli_version() {
  # `nsh 0.7.0 (3f8ecd8)` / `nsh 0.7.0` → 0.7.0
  nsh --version | sed -E 's/^nsh ([0-9]+[^ ]*).*/\1/'
}

if ! command -v nsh >/dev/null 2>&1; then
  echo "==> nsh not installed; installing via official script"
  curl -fsSL https://nsh.dev/install.sh | sh
  # Installs into `~/.local/bin`, which may not be in the current shell's PATH.
  export PATH="$HOME/.local/bin:$PATH"
fi

echo "==> nsh update stable"
nsh update stable
echo "==> CLI: $(nsh --version)"

version="$(cli_version)"

spec="version = \"$version\""
pin_note="currently \`$version ($(cli_build) stable)\`, version \`$version\`"

if grep -E "^nsh-" Cargo.toml | grep -qvF "$spec"; then
  echo "==> Updating dependency spec to: $spec"
  sed -i '' -E "/^nsh-/s@version = \"[^\"]*\"@$spec@" Cargo.toml
else
  echo "==> Dependencies already at $spec, skipping rewrite"
fi

# Sync the `nsh-pin` section in `AGENTS.md` with the version.
if grep -q '<!-- nsh-pin -->' AGENTS.md; then
  sed -i '' -E "s@<!-- nsh-pin -->[^<]*<!-- /nsh-pin -->@<!-- nsh-pin -->$pin_note<!-- /nsh-pin -->@" AGENTS.md
else
  echo "nsh: AGENTS.md missing <!-- nsh-pin --> marker, skipping rule sync" >&2
fi

echo "==> cargo update (version change rewrites lock; cascades when other pins are too old)"
if ! cargo update -p nsh-core -p nsh-base -p nsh-macros; then
  cargo update
fi

echo "==> nsh check ."
nsh check .
