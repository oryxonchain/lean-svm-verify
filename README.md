# lean-svm-verify

Verified builds for lean-svm Solana programs.

Write Lean 4. Deploy to Solana. Get the verified badge on Solscan.

## Setup

### 1. Create build config

Add `lean-svm-verify.toml` to your repo root:

```toml
module = "YourModule"
entrypoint = "YourModule.entrypoint"
output_name = "your_program"
certify = true
```

### 2. Generate stub files

```bash
curl -sSL https://raw.githubusercontent.com/oryxonchain/lean-svm-verify/main/scripts/init.sh | bash
```

This creates `Cargo.toml`, `Cargo.lock`, and `src/lib.rs`. These are empty stubs required by solana-verify. No Rust toolchain needed.

### 3. Pin your lean-svm rev

In `lakefile.toml`, use an exact commit hash:

```toml
[[require]]
name = "lean-svm"
git = "https://github.com/aeyakovenko/lean-svm.git"
rev = "0bf03527d7fb8c0872b9dfb488f173766e93a1d6"
```

### 4. Commit and deploy

Commit all files, build your .so with `lake exe lean-svm build`, deploy to Solana.

## Verify

```bash
cargo install solana-verify --locked

# Upload verification PDA
solana-verify verify-from-repo \
  -u $RPC \
  --program-id $PROGRAM_ID \
  -k /path/to/keypair.json \
  --skip-build --skip-prompt \
  --commit-hash $COMMIT \
  --base-image ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2 \
  --library-name $OUTPUT_NAME \
  https://github.com/you/your-repo

# Submit to OtterSec
solana-verify remote submit-job \
  -u $RPC \
  --program-id $PROGRAM_ID \
  --uploader $YOUR_PUBKEY
```

### Security.txt

After verification, upload security metadata so Solscan shows your project info:

```bash
echo '{"name":"your-project","project_url":"https://github.com/you/repo","contacts":"https://x.com/you","policy":"https://github.com/you/repo/blob/main/SECURITY.md"}' > security.json

npx @solana-program/program-metadata write security $PROGRAM_ID security.json \
  -k /path/to/keypair.json \
  --rpc $RPC
```

## How it works

solana-verify runs `cargo build-sbf` inside the Docker container. This image replaces `cargo-build-sbf` with a wrapper that reads `lean-svm-verify.toml` and runs `lake exe lean-svm build` instead. The .so goes to `target/deploy/` where solana-verify expects it.

The Cargo files in your repo are empty stubs that pass solana-verify's pre-flight checks. The real build is pure Lean.

## GitHub Actions

This repo includes a verify-and-submit workflow you can trigger manually. It builds from source, compares hashes, uploads the PDA, submits to OtterSec, and optionally uploads security.txt.

## Repo structure

After running init:

```
your-project/
  lakefile.toml          # imports lean-svm (pinned rev)
  lean-svm-verify.toml   # build config
  Cargo.toml             # stub (from init)
  Cargo.lock             # stub (from init)
  src/lib.rs             # stub (from init)
  YourModule.lean        # your code
```

## Docker image

`ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2`

Lean 4.36.0, Solana CLI v4.4.2, Rust, solana-verify, cargo-build-sbf wrapper.
