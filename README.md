# lean-svm-verify

Verified builds for lean-svm Solana programs.

Write Lean 4. Deploy to Solana. Get the verified badge on Solscan.

## Quick start

### 1. Add config to your lean-svm repo

Create `lean-svm-verify.toml` in your repo root:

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

This creates `Cargo.toml`, `Cargo.lock`, and `src/lib.rs`. These are empty stubs required by solana-verify's pre-flight checks. Your actual build runs through Lean + lean-svm inside the Docker image.

Commit these files.

### 3. Pin your lean-svm dependency

In `lakefile.toml`, use an exact rev (not `"main"`):

```toml
[[require]]
name = "lean-svm"
git = "https://github.com/aeyakovenko/lean-svm.git"
rev = "0bf03527d7fb8c0872b9dfb488f173766e93a1d6"
```

### 4. Deploy and verify

```bash
cargo install solana-verify --locked

# Upload verification PDA
solana-verify verify-from-repo \
  -u YOUR_RPC \
  --program-id YOUR_PROGRAM_ID \
  -k /path/to/keypair.json \
  --skip-build --skip-prompt \
  --commit-hash YOUR_COMMIT \
  --base-image ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2 \
  --library-name your_program \
  https://github.com/you/your-repo

# Submit to OtterSec
solana-verify remote submit-job \
  -u YOUR_RPC \
  --program-id YOUR_PROGRAM_ID \
  --uploader YOUR_PUBKEY
```

## How it works

solana-verify runs `cargo build-sbf` inside the Docker container. This image replaces `cargo-build-sbf` with a wrapper that reads `lean-svm-verify.toml` and runs `lake exe lean-svm build` instead. The .so goes to `target/deploy/` where solana-verify expects it.

The Cargo files in your repo are empty stubs. They exist only to pass solana-verify's pre-flight validation. The real build is pure Lean.

## Docker image

`ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2`

Contains: Lean 4.36.0, Solana CLI v4.4.2, Rust, solana-verify, cargo-build-sbf wrapper.

## Repo structure

```
your-project/
  lakefile.toml          # imports lean-svm (pinned rev)
  lean-svm-verify.toml   # module, entrypoint, output_name
  Cargo.toml             # stub (from init)
  Cargo.lock             # stub (from init)
  src/lib.rs             # stub (from init)
  YourModule.lean        # your code
```
