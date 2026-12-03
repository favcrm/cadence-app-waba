#!/usr/bin/env bash
set -euo pipefail

version=v0.6.0
archive="cadence-${version}-x86_64-linux.tar.gz"
sha256=3ebba75b5e473defd37a6494b2e5ea98135aed0698172a5b822d6fa2aebfcc6b
bin=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/waba-checker.XXXXXX")
curl --fail --location --silent --show-error --retry 3 \
  "https://github.com/favcrm/cadence/releases/download/${version}/${archive}" \
  --output "$bin/$archive"
printf '%s  %s\n' "$sha256" "$bin/$archive" | sha256sum --check >&2
tar -xzf "$bin/$archive" -C "$bin" cadence
chmod +x "$bin/cadence"
printf '%s\n' "$bin"
