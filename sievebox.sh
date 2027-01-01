#!/bin/sh
# Starts the sievebox server for an agent that speaks MCP: Codex, OpenCode, or Claude Code without the plugin.
# The server gets one folder and no network. Each door then gets its own process, with one host and one key.
ROOT=$(cd "$(dirname "$0")" && pwd) || exit 1
DATA=${SIEVEBOX_DATA:-$HOME/.sievebox}
command -v deno >/dev/null 2>&1 || { echo "sievebox needs Deno 2: https://deno.com" >&2; exit 1; }
# The server runs inside its folder and gets "." as its only folder: so a comma or a quote in the path changes nothing.
mkdir -p "$DATA" && cd "$DATA" || exit 1
SIEVEBOX_DATA=$(pwd -P) exec deno run --quiet --no-prompt --no-remote --no-npm --no-config --no-lock --allow-read=. --allow-write=. --allow-env=CLAUDE_PLUGIN_DATA,SIEVEBOX_DATA,SIEVEBOX_ALLOW --allow-run=deno "$ROOT/src/server.mjs"
