#!/usr/bin/env bash
set -uo pipefail

SYSTEM="${1:-crm}"
ITERATIONS="${2:-10}"
TS="$(date '+%Y%m%d-%H%M%S')"
OUTDIR="generated/.duo-soak/${TS}"
mkdir -p "$OUTDIR"

FLAKE_MARK="factor not found at the prompt"
DIAG_MARK="Duo WebAuthn factor-detection diagnostic"

echo "ISS-005 first-attempt Duo soak — system=${SYSTEM} iterations=${ITERATIONS}"
echo "logs: ${OUTDIR}"
echo

flakes=0
fails=0
for i in $(seq 1 "$ITERATIONS"); do
  LOG="${OUTDIR}/iter-$(printf '%02d' "$i").log"
  printf 'iter %2d/%s ... ' "$i" "$ITERATIONS"
  HR_AUTOMATION_DUO_WEBAUTHN=1 npm run test-login -- --systems "$SYSTEM" >"$LOG" 2>&1
  rc=$?
  if grep -q "$FLAKE_MARK" "$LOG"; then
    flakes=$((flakes + 1))
    echo "FIRST-ATTEMPT FLAKE (rc=${rc}) — see ${LOG}"
    grep -n "$DIAG_MARK" "$LOG" | head -2 | sed 's/^/      /'
  elif [ "$rc" != 0 ]; then
    fails=$((fails + 1))
    echo "FAIL rc=${rc} (no factor-not-found marker) — see ${LOG}"
  else
    echo "ok (clean first attempt)"
  fi
done

echo
echo "── summary ──"
echo "  iterations:            ${ITERATIONS}"
echo "  first-attempt flakes:  ${flakes}"
echo "  other failures:        ${fails}"
echo "  logs:                  ${OUTDIR}"
if [ "$flakes" -gt 0 ]; then
  echo
  echo "Flake reproduced — inspect the prompt-state diagnostic at each failure:"
  echo "  grep '${DIAG_MARK}' ${OUTDIR}/iter-*.log"
fi
