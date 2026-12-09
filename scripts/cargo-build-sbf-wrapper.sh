#!/usr/bin/env bash
# Drop-in replacement for cargo-build-sbf inside the lean-svm-builder Docker image.
# Intercepts `cargo build-sbf` when lean-svm-verify.toml is present in the crate
# directory or any parent Cargo workspace root, and compiles the configured Lean 4
# program(s) via `lake exe lean-svm build`.
set -euo pipefail

CRATE_DIR="$(pwd)"
LIBRARY_NAME="${SOLANA_VERIFY_LIBRARY_NAME:-}"
SBF_OUT_DIR=""
PREV=""

for arg in "$@"; do
  if [ "$PREV" = "--manifest-path" ]; then
    CRATE_DIR="$(cd "$(dirname "$arg")" && pwd)"
    PREV=""
    continue
  elif [ "$PREV" = "--sbf-out-dir" ]; then
    SBF_OUT_DIR="$arg"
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
      CRATE_DIR="$(cd "$(dirname "$MP")" && pwd)"
      ;;
    --sbf-out-dir=*) SBF_OUT_DIR="${arg#--sbf-out-dir=}" ;;
    --library-name=*) LIBRARY_NAME="${arg#--library-name=}" ;;
    --package=*) LIBRARY_NAME="${arg#--package=}" ;;
    --manifest-path|--sbf-out-dir|--library-name|-p|--package) PREV="$arg" ;;
  esac
done

# Walk up from CRATE_DIR to find the workspace root containing lean-svm-verify.toml
SEARCH_DIR="$CRATE_DIR"
CONFIG=""
DIR=""
while true; do
  if [ -f "$SEARCH_DIR/lean-svm-verify.toml" ]; then
    DIR="$SEARCH_DIR"
    CONFIG="$SEARCH_DIR/lean-svm-verify.toml"
    break
  fi
  PARENT="$(dirname "$SEARCH_DIR")"
  if [ "$PARENT" = "$SEARCH_DIR" ]; then
    break
  fi
  SEARCH_DIR="$PARENT"
done

if [ -z "$CONFIG" ]; then
  exec /usr/local/bin/real-cargo-build-sbf "$@"
fi

PARSER="/usr/local/bin/lean-svm-parse-config"
if [ ! -x "$PARSER" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  PARSER="$SCRIPT_DIR/parse-config.py"
fi

# When solana-verify invokes `cargo build-sbf` from a workspace member directory
# (e.g. /build/programs/<name>) without forwarding --library-name, infer the target
# library name from that member's Cargo.toml if it matches a configured program.
if [ -z "$LIBRARY_NAME" ] && [ -f "$CRATE_DIR/Cargo.toml" ]; then
  INFERRED="$(python3 - "$CRATE_DIR/Cargo.toml" "$CONFIG" "$PARSER" <<'PY'
import re, subprocess, sys, json
cargo_path, cfg_path, parser_path = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(cargo_path, "r", encoding="utf-8").read()
section = ""
lib_name = ""
pkg_name = ""
for raw in text.splitlines():
    line = raw.split("#", 1)[0].strip()
    if line.startswith("[") and line.endswith("]"):
        section = line[1:-1].strip()
        continue
    m = re.match(r'^name\s*=\s*"([^"]+)"', line)
    if m:
        if section == "lib":
            lib_name = m.group(1)
        elif section == "package" and not pkg_name:
            pkg_name = m.group(1)
cand = lib_name or pkg_name
if not cand:
    sys.exit(0)
out = subprocess.check_output([sys.executable, parser_path, "--config", cfg_path, "--json"], text=True)
data = json.loads(out)
names = [p["output_name"] for p in data.get("programs", [])]
if cand in names:
    print(cand)
PY
)"
  if [ -n "$INFERRED" ]; then
    LIBRARY_NAME="$INFERRED"
  fi
fi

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
OUT_DIR="${SBF_OUT_DIR:-$DIR/target/deploy}"
mkdir -p "$OUT_DIR"

while IFS=$'\t' read -r OUTPUT_NAME MODULE ENTRYPOINT LEAN_PROJECT LEAN_VERSION CERTIFY; do
  [ -z "$OUTPUT_NAME" ] && continue

  PROJECT_DIR="$(cd "$DIR/$LEAN_PROJECT" && pwd)"
  echo "[lean-svm-verify] Target: $OUTPUT_NAME (module=$MODULE, entrypoint=$ENTRYPOINT, dir=$LEAN_PROJECT, certify=$CERTIFY, out=$OUT_DIR)"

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

    SO="$OUT_DIR/${OUTPUT_NAME}.so"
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
