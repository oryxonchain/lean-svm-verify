#!/usr/bin/env bash
set -euo pipefail

# lean-svm-build: build a lean-svm program inside the Docker container
# Usage: lean-svm-build /path/to/repo [--verify PROGRAM_ID --rpc RPC_URL]
#
# The repo needs ONE file: lean-svm-verify.toml
# Everything else (Rust harness, cargo, solana-verify) is handled here.

REPO_DIR="${1:-.}"
shift || true

PROGRAM_ID=""
RPC_URL=""
while [[ $# -gt 0 ]]; do
  case $1 in
    --verify) PROGRAM_ID="$2"; shift 2 ;;
    --rpc) RPC_URL="$2"; shift 2 ;;
    *) echo "Unknown arg: $1"; exit 1 ;;
  esac
done

cd "$REPO_DIR"

# --- Parse config ---
CONFIG="lean-svm-verify.toml"
if [ ! -f "$CONFIG" ]; then
  echo "Error: $CONFIG not found in $(pwd)"
  echo ""
  echo "Create lean-svm-verify.toml with:"
  echo '  module = "YourModule"'
  echo '  entrypoint = "YourModule.entrypoint"'
  echo '  output_name = "your_program"'
  exit 1
fi

get_config() {
  grep "^$1" "$CONFIG" 2>/dev/null | sed 's/.*=\s*"\?\([^"]*\)"\?.*/\1/' | tr -d ' '
}

MODULE=$(get_config "module")
ENTRYPOINT=$(get_config "entrypoint")
OUTPUT_NAME=$(get_config "output_name")
CERTIFY=$(get_config "certify")
[ -z "$CERTIFY" ] && CERTIFY="true"

if [ -z "$MODULE" ] || [ -z "$ENTRYPOINT" ] || [ -z "$OUTPUT_NAME" ]; then
  echo "Error: lean-svm-verify.toml must have module, entrypoint, and output_name"
  exit 1
fi

echo "=== lean-svm-build ==="
echo "  module:     $MODULE"
echo "  entrypoint: $ENTRYPOINT"
echo "  output:     $OUTPUT_NAME"
echo ""

# --- Step 1: Build with Lake ---
echo "=== Step 1: lake update + build ==="
lake update
lake build "$MODULE"

# --- Step 2: Compile to sBPF ---
echo ""
echo "=== Step 2: lean-svm compile to sBPF ==="
mkdir -p target/deploy
SO_PATH="target/deploy/${OUTPUT_NAME}.so"

CERTIFY_FLAG=""
if [ "$CERTIFY" = "true" ]; then
  CERTIFY_FLAG="--certify"
fi

lake exe lean-svm build "$MODULE" "$ENTRYPOINT" -o "$SO_PATH" $CERTIFY_FLAG

SIZE=$(wc -c < "$SO_PATH")
echo ""
echo "=== Build complete ==="
echo "  binary: $SO_PATH"
echo "  size:   $SIZE bytes"

# --- Step 3: Hash ---
BUILD_HASH=$(solana-verify get-executable-hash "$SO_PATH")
echo "  hash:   $BUILD_HASH"

# --- Step 4: Verify against on-chain if requested ---
if [ -n "$PROGRAM_ID" ] && [ -n "$RPC_URL" ]; then
  echo ""
  echo "=== Step 3: Verify against on-chain ==="
  ONCHAIN_HASH=$(solana-verify get-program-hash -u "$RPC_URL" "$PROGRAM_ID")
  echo "  build hash:    $BUILD_HASH"
  echo "  on-chain hash: $ONCHAIN_HASH"

  if [ "$BUILD_HASH" = "$ONCHAIN_HASH" ]; then
    echo ""
    echo "VERIFIED: hashes match"
  else
    echo ""
    echo "MISMATCH"
    exit 1
  fi
fi

echo ""
echo "Done."
