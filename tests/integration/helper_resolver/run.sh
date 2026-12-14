#!/usr/bin/env bash
# Runs the helper<->resolver integration test and prints exact commands + exit codes.
# Prereqs: built helper binary, `lame`, python deps: pytest httpx fastapi uvicorn
set -u
cd "$(dirname "$0")"
REPO="$(cd ../../.. && pwd)"
EVID="${DHUN_E2E_ARTIFACTS:-$PWD/_artifacts}/evidence-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$EVID"; export DHUN_E2E_ARTIFACTS="$EVID"
echo "### env: python=$(python3 --version 2>&1) lame=$(lame --version 2>&1 | head -1) helper=$REPO/target/debug/dhun-local-helper"
echo "### helper sha256: $(sha256sum "$REPO/target/debug/dhun-local-helper" | cut -d' ' -f1)"
echo "### resolver app.py sha256: $(sha256sum "$REPO/resolver-service/app.py" | cut -d' ' -f1)"

CMD1='python3 -m pytest test_helper_resolver_contract.py -v --junitxml='"$EVID"'/junit.xml'
echo; echo "### RUN 1 (expected: exit 0)"; echo "\$ $CMD1"
eval "$CMD1" 2>&1 | tee "$EVID/run1_pytest.txt"; RC1=${PIPESTATUS[0]}
echo "### RUN 1 exit code: $RC1"

CMD2='DHUN_E2E_MUTATE_PROVIDER_ID=1 python3 -m pytest test_helper_resolver_contract.py -v -k "provider_identity"'
echo; echo "### RUN 2 - deliberately changed provider id (expected: NON-ZERO exit, failing test_provider_identity...)"; echo "\$ $CMD2"
eval "$CMD2" 2>&1 | tee "$EVID/run2_mutation_pytest.txt"; RC2=${PIPESTATUS[0]}
echo "### RUN 2 exit code: $RC2"

echo; echo "### SUMMARY: run1_exit=$RC1 (want 0)  mutation_exit=$RC2 (want non-zero)  evidence=$EVID"
[ "$RC1" -eq 0 ] && [ "$RC2" -ne 0 ]
