# lean-svm-verify

Build, verify, and deploy Lean 4 programs on Solana.

lean-svm-verify handles the gap between writing Lean 4 code on [lean-svm](https://github.com/aeyakovenko/lean-svm) and getting a verified, production-ready Solana program. You write Lean. This takes care of reproducible builds, on-chain verification, and security metadata.

## What it does

- Reproducible builds of lean-svm programs inside Docker
- On-chain hash verification through solana-verify and OtterSec
- Security.txt metadata upload for Solscan
- Works with any lean-svm project

## Setup

### 1. Write your program

Build your Lean 4 program on lean-svm. Pin the dependency to an exact commit in `lakefile.toml`:

```toml
[[require]]
name = "lean-svm"
git = "https://github.com/aeyakovenko/lean-svm.git"
rev = "0bf03527d7fb8c0872b9dfb488f173766e93a1d6"
```

### 2. Add build config

Create `lean-svm-verify.toml` in your repo root:

```toml
module = "YourModule"
entrypoint = "YourModule.entrypoint"
output_name = "your_program"
certify = true
```

### 3. Initialize

```bash
curl -sSL https://raw.githubusercontent.com/oryxonchain/lean-svm-verify/main/scripts/init.sh | bash
```

Generates a few small stub files that the Solana verification tooling requires. No Rust or Cargo needed. Commit the generated files.

### 4. Build and deploy

```bash
lake update
lake build YourModule
lake exe lean-svm build YourModule YourModule.entrypoint -o target/deploy/your_program.so --certify
solana program deploy target/deploy/your_program.so --program-id YOUR_PROGRAM_ID
```

### 5. Verify

Install solana-verify, then upload verification data and submit to OtterSec:

```bash
cargo install solana-verify --locked

solana-verify verify-from-repo \
  -u $RPC --program-id $PROGRAM_ID \
  -k /path/to/keypair.json \
  --skip-build --skip-prompt \
  --commit-hash $COMMIT \
  --base-image ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2 \
  --library-name your_program \
  https://github.com/you/your-repo

solana-verify remote submit-job \
  -u $RPC --program-id $PROGRAM_ID \
  --uploader $YOUR_PUBKEY
```

The build runs inside the Docker container through lean-svm, not through the Rust toolchain.

### 6. Security metadata

Upload project info so Solscan shows your security details:

```bash
npx @solana-program/program-metadata write security $PROGRAM_ID security.json \
  -k /path/to/keypair.json --rpc $RPC
```

Where `security.json` is:

```json
{
  "name": "your-project",
  "project_url": "https://github.com/you/repo",
  "contacts": "https://x.com/you",
  "policy": "https://github.com/you/repo/blob/main/SECURITY.md"
}
```

## How it works

The Solana ecosystem uses solana-verify for reproducible builds. That tool runs `cargo build-sbf` inside a Docker container. lean-svm programs are not Rust.

This project provides a Docker image that replaces `cargo-build-sbf` with a wrapper. When solana-verify runs the build, the wrapper reads your `lean-svm-verify.toml` and runs `lake exe lean-svm build` instead. The init script generates stub files that solana-verify checks for before it starts Docker.

The result: your program gets the same verified build badge as any Anchor or native Rust program, but the code is Lean 4 compiled through lean-svm.

## Docker image

`ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2`

Contains Lean 4.36.0, Solana CLI v4.4.2, and the build wrapper.
