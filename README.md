# lean-svm-verify

Reproducible build and on-chain verification pipeline for [lean-svm](https://github.com/aeyakovenko/lean-svm) Solana programs.

lean-svm compiles Lean 4 to Solana sBPF bytecode. Solana's verification infrastructure ([solana-verify](https://github.com/solana-foundation/solana-verifiable-build)) assumes Rust. This project bridges that gap, letting lean-svm programs go through the standard `solana-verify` pipeline and get verified on [OtterSec](https://verify.osec.io) and Solscan.

## Prerequisites

- [Lean 4](https://leanprover.github.io/) (via elan)
- [Solana CLI v4.4.2+](https://docs.solanalabs.com/cli/install)
- [solana-verify](https://github.com/solana-foundation/solana-verifiable-build) (`cargo install solana-verify --locked`)
- [Node.js](https://nodejs.org/) (for `@solana-program/program-metadata`, security.txt upload)
- A lean-svm project with a pinned dependency rev in `lakefile.toml`

## Architecture

```
Developer repo                    lean-svm-verify Docker image
+--------------------------+      +----------------------------------+
| lakefile.toml            |      | Lean 4.36.0                      |
| lean-svm-verify.toml     |      | Solana CLI v4.4.2                |
| Cargo.toml (stub)        |  ->  | cargo-build-sbf (wrapper)        |
| Cargo.lock (stub)        |      |   reads lean-svm-verify.toml     |
| src/lib.rs (stub)        |      |   runs lake exe lean-svm build   |
| YourModule.lean          |      |   outputs target/deploy/*.so     |
+--------------------------+      +----------------------------------+
```

`solana-verify` mounts the repo inside the Docker container and runs `cargo build-sbf`. The image replaces `cargo-build-sbf` with a wrapper that detects `lean-svm-verify.toml`, runs the Lean build through lean-svm, and writes the .so to `target/deploy/` where `solana-verify` expects it.

The stub files (`Cargo.toml`, `Cargo.lock`, `src/lib.rs`) exist only to pass `solana-verify`'s pre-flight validation. They contain no Rust logic.

## Usage

### 1. Configure

Create `lean-svm-verify.toml` in your project root:

```toml
module = "YourModule"
entrypoint = "YourModule.entrypoint"
output_name = "your_program"
certify = true
```

Pin your lean-svm dependency to an exact commit in `lakefile.toml`:

```toml
[[require]]
name = "lean-svm"
git = "https://github.com/aeyakovenko/lean-svm.git"
rev = "0bf03527d7fb8c0872b9dfb488f173766e93a1d6"
```

### 2. Generate verification stubs

```bash
curl -sSL https://raw.githubusercontent.com/oryxonchain/lean-svm-verify/main/scripts/init.sh | bash
```

Generates `Cargo.toml`, `Cargo.lock`, and `src/lib.rs` from your `lean-svm-verify.toml`. No Rust toolchain required. Commit the generated files.

### 3. Build and deploy

```bash
lake update
lake build YourModule
lake exe lean-svm build YourModule YourModule.entrypoint \
  -o target/deploy/your_program.so --certify

solana program deploy target/deploy/your_program.so \
  --program-id YOUR_PROGRAM_ID \
  -k /path/to/keypair.json \
  -u $RPC
```

### 4. Verify

Upload verification data on-chain and submit to OtterSec:

```bash
# Write the verification PDA (references your repo, commit, and Docker image)
solana-verify verify-from-repo \
  -u $RPC \
  --program-id $PROGRAM_ID \
  -k /path/to/keypair.json \
  --skip-build --skip-prompt \
  --commit-hash $COMMIT \
  --base-image ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2 \
  --library-name $OUTPUT_NAME \
  https://github.com/you/your-repo

# Queue OtterSec's verification worker
solana-verify remote submit-job \
  -u $RPC \
  --program-id $PROGRAM_ID \
  --uploader $(solana-keygen pubkey /path/to/keypair.json)
```

OtterSec pulls the Docker image, clones your repo at the specified commit, runs the build inside the container, and compares the hash against the deployed program. If they match, the program is marked as verified.

### 5. Security metadata

Upload project information for Solscan's security panel:

```bash
cat > security.json << EOF
{
  "name": "your-project",
  "project_url": "https://github.com/you/repo",
  "contacts": "https://x.com/you",
  "policy": "https://github.com/you/repo/blob/main/SECURITY.md"
}
EOF

npx @solana-program/program-metadata write security \
  $PROGRAM_ID security.json \
  -k /path/to/keypair.json \
  --rpc $RPC
```

## Docker image

`ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2`

| Component | Version |
|-----------|---------|
| Lean 4 | v4.36.0 |
| Solana CLI | v4.4.2 |
| solana-verify | 0.6.1 |
| cargo-build-sbf | replaced by lean-svm wrapper |

The image is built via GitHub Actions on every change to `docker/Dockerfile` or `scripts/`. Source: [`docker/Dockerfile`](docker/Dockerfile).

## Reference

- [lean-svm](https://github.com/aeyakovenko/lean-svm) - Lean 4 to Solana sBPF compiler
- [solana-verify](https://github.com/solana-foundation/solana-verifiable-build) - Solana verified build CLI
- [OtterSec verify](https://verify.osec.io) - Remote verification service
- [lean-pqc](https://github.com/oryxonchain/lean-pqc) - First lean-svm program verified through this pipeline
