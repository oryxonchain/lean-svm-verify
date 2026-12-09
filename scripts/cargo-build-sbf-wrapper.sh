#!/usr/bin/env bash
# Drop-in replacement for cargo-build-sbf inside the lean-svm-builder Docker image.
# solana-verify calls `cargo build-sbf` -- this intercepts that and runs a Lean build.
set -euo pipefail

DIR="$(pwd)"
CONFIG="$DIR/lean-svm-verify.toml"

if [ ! -f "$CONFIG" ]; then
  exec /usr/local/bin/real-cargo-build-sbf "$@"
fi

get() {
  grep -E "^[[:space:]]*$1[[:space:]]*=" "$CONFIG" 2>/dev/null \
    | head -n 1 \
    | sed -E 's/^[^=]*=[[:space:]]*"?([^"#]*)"?.*/\1/' \
    | tr -d '[:space:]'
}

MODULE=$(get "module")
ENTRYPOINT=$(get "entrypoint")
OUTPUT_NAME=$(get "output_name")
CERTIFY=$(get "certify")
[ -z "$CERTIFY" ] && CERTIFY="true"

if [ -z "$MODULE" ] || [ -z "$ENTRYPOINT" ] || [ -z "$OUTPUT_NAME" ]; then
  echo "[lean-svm-verify] Error: module, entrypoint, and output_name are required in lean-svm-verify.toml" >&2
  exit 1
fi

echo "[lean-svm-verify] Building $MODULE via lean-svm"

if [ ! -f "$DIR/lake-manifest.json" ]; then
  lake update
fi
lake build "$MODULE"

mkdir -p target/deploy
SO="target/deploy/${OUTPUT_NAME}.so"

CMD=(exe lean-svm build "$MODULE" "$ENTRYPOINT" -o "$SO")
if [ "$CERTIFY" = "true" ]; then
  CMD+=(--certify)
fi

lake "${CMD[@]}"

echo "[lean-svm-verify] Output: $SO ($(wc -c < "$SO") bytes)"
