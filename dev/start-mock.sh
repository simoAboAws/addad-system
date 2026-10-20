#!/usr/bin/env bash
# يشغّل نسخة Supabase المقلّدة + الموقع. راجع dev/README.md
set -e
cd "$(dirname "$0")"
: "${POSTGREST_BIN:=postgrest}"
export POSTGREST_BIN
export DENO_BIN="${DENO_BIN:-$(pwd)/node_modules/.bin/deno}"
[ -f /root/.ccr/ca-bundle.crt ] && export DENO_CERT=/root/.ccr/ca-bundle.crt
exec node mock/server.mjs
