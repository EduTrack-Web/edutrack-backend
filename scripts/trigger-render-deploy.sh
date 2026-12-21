#!/usr/bin/env bash
# Triggers a Render deploy through the service's deploy hook.
# Usage: RENDER_DEPLOY_HOOK_URL=<hook url> bash scripts/trigger-render-deploy.sh
# The hook URL is a secret: never echo it. Exits non-zero when it is missing or Render answers with an HTTP error.
set -euo pipefail

if [ -z "${RENDER_DEPLOY_HOOK_URL:-}" ]; then
  echo "Missing RENDER_DEPLOY_HOOK_URL repository secret." >&2
  exit 1
fi

curl -fsS -X POST "$RENDER_DEPLOY_HOOK_URL"
echo
echo "Render deploy triggered."
