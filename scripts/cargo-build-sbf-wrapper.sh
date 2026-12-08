#!/usr/bin/env bash
# Drop-in replacement for cargo-build-sbf inside the lean-svm-builder Docker image.
# solana-verify calls `cargo build-sbf` -- this intercepts that and does a Lean build.
set -euo pipefail

# Find the project root (where lean-svm-verify.toml lives)
DIR="$(pwd)"
CONFIG="$DIR/lean-svm-verify.toml"

if [ ! -f "$CONFIG" ]; then
  # Not a lean-svm project, fall back to real cargo-build-sbf
  exec /usr/local/bin/real-cargo-build-sbf "$@"
fi

get() { grep "^$1" "$CONFIG" 2>/dev/null | sed 's/.*=\s*"\?\([^"]*\)"\?.*/\1/' | tr -d ' '; }

MODULE=$(get "module")
ENTRYPOINT=$(get "entrypoint")
OUTPUT_NAME=$(get "output_name")
CERTIFY=$(get "certify")
[ -z "$CERTIFY" ] && CERTIFY="true"

echo "[lean-svm-verify] Building $MODULE via lean-svm"

lake update
lake build "$MODULE"

mkdir -p target/deploy
SO="target/deploy/${OUTPUT_NAME}.so"

ARGS="exe lean-svm build $MODULE $ENTRYPOINT -o $SO"
if [ "$CERTIFY" = "true" ]; then
  ARGS="$ARGS --certify"
fi

lake $ARGS

echo "[lean-svm-verify] Output: $SO ($(wc -c < "$SO") bytes)"
