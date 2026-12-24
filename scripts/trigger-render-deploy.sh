#!/usr/bin/env bash
# Triggers a Render deploy through the service's deploy hook, and optionally polls HEALTHCHECK_URL
# until the response reports EXPECTED_COMMIT_SHA.
# Usage:
#   RENDER_DEPLOY_HOOK_URL=<hook url> [HEALTHCHECK_URL=<url> EXPECTED_COMMIT_SHA=<sha>] bash scripts/trigger-render-deploy.sh
# The hook URL is a secret: never echo it. Never retries the POST blindly to avoid duplicate deploys.
set -euo pipefail

if [ -z "${RENDER_DEPLOY_HOOK_URL:-}" ]; then
  echo "Missing RENDER_DEPLOY_HOOK_URL repository secret." >&2
  exit 1
fi

curl_exit=0
curl -fs --max-time 30 -o /dev/null -X POST "$RENDER_DEPLOY_HOOK_URL" || curl_exit=$?
if [ "$curl_exit" -ne 0 ]; then
  echo "Render deploy hook request failed (curl exit ${curl_exit})." >&2
  exit "$curl_exit"
fi

echo "Render deploy triggered."

if [ -z "${HEALTHCHECK_URL:-}" ] || [ -z "${EXPECTED_COMMIT_SHA:-}" ]; then
  echo "Skipping post-deploy commit verification (HEALTHCHECK_URL or EXPECTED_COMMIT_SHA not set)."
  exit 0
fi

if ! [[ "$EXPECTED_COMMIT_SHA" =~ ^[0-9a-fA-F]{7,40}$ ]]; then
  echo "Invalid EXPECTED_COMMIT_SHA format." >&2
  exit 1
fi

max_attempts=30
sleep_seconds=15
pattern="\"commitSha\"[[:space:]]*:[[:space:]]*\"${EXPECTED_COMMIT_SHA}\""

for attempt in $(seq 1 "$max_attempts"); do
  body=""
  if body=$(curl -fs --max-time 10 "$HEALTHCHECK_URL"); then
    # Health trả 200 cả khi mất kết nối database nên phải kiểm tra thêm chuỗi "connected".
    if echo "$body" | grep -Eq "$pattern" && echo "$body" | grep -Eq '"database"[[:space:]]*:[[:space:]]*"connected"'; then
      echo "Verified live commit ${EXPECTED_COMMIT_SHA} on attempt ${attempt}/${max_attempts}."
      exit 0
    fi
  fi
  echo "Attempt ${attempt}/${max_attempts}: waiting for commit ${EXPECTED_COMMIT_SHA} to go live..."
  if [ "$attempt" -lt "$max_attempts" ]; then
    sleep "$sleep_seconds"
  fi
done

echo "Timed out waiting for ${HEALTHCHECK_URL} to report commit ${EXPECTED_COMMIT_SHA}." >&2
exit 1
