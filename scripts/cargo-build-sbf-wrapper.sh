#!/usr/bin/env bash
# Drop-in replacement for cargo-build-sbf inside the lean-svm-builder Docker image.
# Intercepts `cargo build-sbf` when lean-svm-verify.toml is present and compiles
# the configured Lean 4 program(s) via `lake exe lean-svm build`.
set -euo pipefail

DIR="$(pwd)"
CONFIG="$DIR/lean-svm-verify.toml"

if [ ! -f "$CONFIG" ]; then
  exec /usr/local/bin/real-cargo-build-sbf "$@"
fi

PARSER="/usr/local/bin/lean-svm-parse-config"
if [ ! -x "$PARSER" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  PARSER="$SCRIPT_DIR/parse-config.py"
fi

# Extract optional target library/manifest hints passed by solana-verify
LIBRARY_NAME="${SOLANA_VERIFY_LIBRARY_NAME:-}"
PREV=""
for arg in "$@"; do
  if [ "$PREV" = "--manifest-path" ]; then
    MANIFEST_DIR="$(cd "$(dirname "$arg")" && pwd)"
    if [ -f "$MANIFEST_DIR/lean-svm-verify.toml" ]; then
      DIR="$MANIFEST_DIR"
      CONFIG="$DIR/lean-svm-verify.toml"
    fi
    PREV=""
    continue
  elif [ "$PREV" = "--library-name" ] || [ "$PREV" = "-p" ] || [ "$PREV" = "--package" ]; then
    LIBRARY_NAME="$arg"
    PREV=""
    continue
  fi
  case "$arg" in
    --manifest-path=*)
      MP="${arg#--manifest-path=}"
      MANIFEST_DIR="$(cd "$(dirname "$MP")" && pwd)"
      if [ -f "$MANIFEST_DIR/lean-svm-verify.toml" ]; then
        DIR="$MANIFEST_DIR"
        CONFIG="$DIR/lean-svm-verify.toml"
      fi
      ;;
    --library-name=*) LIBRARY_NAME="${arg#--library-name=}" ;;
    --package=*) LIBRARY_NAME="${arg#--package=}" ;;
    --manifest-path|--library-name|-p|--package) PREV="$arg" ;;
  esac
done

PARSER_ARGS=(--config "$CONFIG")
if [ -n "$LIBRARY_NAME" ]; then
  PARSER_ARGS+=(--library-name "$LIBRARY_NAME")
fi

ROWS="$(python3 "$PARSER" "${PARSER_ARGS[@]}")"
if [ -z "$ROWS" ]; then
  echo "[lean-svm-verify] Error: no build targets found in $CONFIG" >&2
  exit 1
fi

INSTALLED_LEAN="$(lean --version 2>/dev/null | head -n 1 || true)"
mkdir -p "$DIR/target/deploy"

while IFS=$'\t' read -r OUTPUT_NAME MODULE ENTRYPOINT LEAN_PROJECT LEAN_VERSION CERTIFY; do
  [ -z "$OUTPUT_NAME" ] && continue

  PROJECT_DIR="$(cd "$DIR/$LEAN_PROJECT" && pwd)"
  echo "[lean-svm-verify] Target: $OUTPUT_NAME (module=$MODULE, entrypoint=$ENTRYPOINT, dir=$LEAN_PROJECT, certify=$CERTIFY)"

  if [ -n "$LEAN_VERSION" ]; then
    CLEAN_VER="${LEAN_VERSION#v}"
    if [ -n "$INSTALLED_LEAN" ] && [[ "$INSTALLED_LEAN" != *"$CLEAN_VER"* ]]; then
      echo "[lean-svm-verify] Warning: config lean_version=$LEAN_VERSION differs from container ($INSTALLED_LEAN)" >&2
    fi
  fi

  if [ -f "$PROJECT_DIR/lean-toolchain" ]; then
    TC="$(tr -d '\r\n' < "$PROJECT_DIR/lean-toolchain")"
    echo "[lean-svm-verify] lean-toolchain: $TC"
  fi

  (
    cd "$PROJECT_DIR"
    if [ ! -f "lake-manifest.json" ]; then
      echo "[lean-svm-verify] Warning: lake-manifest.json missing; running lake update (commit lake-manifest.json for strict reproducibility)" >&2
      lake update
    fi

    lake build "$MODULE"

    SO="$DIR/target/deploy/${OUTPUT_NAME}.so"
    CMD=(exe lean-svm build "$MODULE" "$ENTRYPOINT" -o "$SO")
    if [ "$CERTIFY" = "true" ]; then
      CMD+=(--certify)
    fi
    lake "${CMD[@]}"

    SIZE="$(wc -c < "$SO" | tr -d '[:space:]')"
    SHA="$(sha256sum "$SO" | awk '{print $1}')"
    TRIM_SHA="$(python3 -c 'import hashlib,sys; b=open(sys.argv[1],"rb").read().rstrip(b"\x00"); print(hashlib.sha256(b).hexdigest())' "$SO")"
    echo "[lean-svm-verify] Output: $SO ($SIZE bytes)"
    echo "[lean-svm-verify] Exact SHA-256:   $SHA"
    echo "[lean-svm-verify] Trimmed SHA-256: $TRIM_SHA"
  )
done <<< "$ROWS"
