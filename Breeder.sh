#!/bin/sh
set -eu
cd -P "$(dirname "$0")"
exec bun scripts/manager.ts "$@"
