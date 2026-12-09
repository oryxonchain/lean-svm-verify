# lean-svm-verify

> Reproducible build and on-chain verification pipeline for [lean-svm](https://github.com/aeyakovenko/lean-svm) Solana programs.

lean-svm compiles Lean 4 to Solana sBPF bytecode. Solana's verification infrastructure ([solana-verify](https://github.com/solana-foundation/solana-verifiable-build)) assumes Rust. This project bridges that gap, letting lean-svm programs go through the standard `solana-verify` pipeline and get verified on [OtterSec](https://verify.osec.io) and Solscan.

---

## Prerequisites

**[Lean 4](https://leanprover.github.io/)** -- compile your program
```bash
curl -sSf https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh | bash -s -- -y
```

**[Solana CLI v4.4.2+](https://docs.solanalabs.com/cli/install)** -- deploy and manage programs
```bash
sh -c "$(curl -sSfL https://release.anza.xyz/v4.4.2/install)"
```

**[Rust/Cargo](https://rustup.rs/)** -- only used to install solana-verify, not for writing Rust
```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
cargo install solana-verify --locked
```

**[Docker](https://docs.docker.com/get-docker/)** -- runs the reproducible build inside the container

**[Node.js](https://nodejs.org/)** -- security metadata upload (optional)

> **Don't have a Solana keypair?** Generate one:
> ```bash
> solana-keygen new -o ~/my-keypair.json
> ```
> This is the upgrade authority for your program. **Back it up. If you lose it, you lose control of your program.**

---

## Architecture

```
Developer repo                     lean-svm-verify Docker image
+---------------------------+      +-----------------------------------+
| lakefile.toml             |      | Lean 4.36.0                       |
| lean-svm-verify.toml      |      | Solana CLI v4.4.2                 |
| Cargo.toml  (stub)        | ---> | cargo-build-sbf (wrapper)         |
| Cargo.lock  (stub)        |      |   reads lean-svm-verify.toml      |
| src/lib.rs  (stub)        |      |   runs lake exe lean-svm build    |
| YourModule.lean           |      |   outputs target/deploy/*.so      |
+---------------------------+      +-----------------------------------+
```

`solana-verify` mounts the repo inside the Docker container and runs `cargo build-sbf`. The image replaces `cargo-build-sbf` with a wrapper that detects `lean-svm-verify.toml`, runs the Lean build through lean-svm, and writes the `.so` to `target/deploy/` where `solana-verify` expects it.

The stub files (`Cargo.toml`, `Cargo.lock`, `src/lib.rs`) exist only to pass `solana-verify`'s pre-flight validation. They contain no Rust logic.

---

## Usage

### Step 1 -- Configure

Create **`lean-svm-verify.toml`** in your project root:

```toml
[build]
lean_version = "v4.36.0"
lean_project = "."
module = "YourModule"
entrypoint = "YourModule.entrypoint"
output_name = "your_program"
certify = true
```

**Pin your lean-svm dependency** to an exact commit in `lakefile.toml`:

```toml
[[require]]
name = "lean-svm"
git = "https://github.com/aeyakovenko/lean-svm.git"
rev = "0bf03527d7fb8c0872b9dfb488f173766e93a1d6"
```

> **Why pin?** If you use `rev = "main"`, builds at different times will pull different lean-svm versions and produce different binaries. Verification will fail.

---

### Step 2 -- Generate verification stubs

```bash
curl -sSL https://raw.githubusercontent.com/oryxonchain/lean-svm-verify/main/scripts/init.sh | bash
```

This creates three files from your `lean-svm-verify.toml`:
- `Cargo.toml` -- empty Rust project stub
- `Cargo.lock` -- lockfile stub
- `src/lib.rs` -- placeholder

**No Rust toolchain required** for this step. Commit the generated files:

```bash
git add Cargo.toml Cargo.lock src/lib.rs
git commit -m "add solana-verify stubs"
```

---

### Step 3 -- Build and deploy

```bash
lake update
lake build YourModule

lake exe lean-svm build YourModule YourModule.entrypoint \
  -o target/deploy/your_program.so --certify
```

Deploy to mainnet:

```bash
solana program deploy target/deploy/your_program.so \
  --program-id YOUR_PROGRAM_ID \
  -k /path/to/keypair.json \
  -u YOUR_RPC_URL
```

> **First deploy?** Omit `--program-id` and Solana will generate one. Save the program ID it outputs.

---

### Step 4 -- Verify

Upload verification data on-chain:

```bash
solana-verify verify-from-repo \
  -u YOUR_RPC_URL \
  --program-id YOUR_PROGRAM_ID \
  -k /path/to/keypair.json \
  --skip-build --skip-prompt \
  --commit-hash YOUR_COMMIT_HASH \
  --base-image ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2 \
  --library-name YOUR_OUTPUT_NAME \
  https://github.com/you/your-repo
```

Submit to OtterSec:

```bash
solana-verify remote submit-job \
  -u YOUR_RPC_URL \
  --program-id YOUR_PROGRAM_ID \
  --uploader YOUR_PUBKEY
```

> **What's `YOUR_PUBKEY`?** The public key of your keypair. Get it with:
> ```bash
> solana-keygen pubkey /path/to/keypair.json
> ```

> **What's `YOUR_COMMIT_HASH`?** The git commit your deployed binary was built from:
> ```bash
> git rev-parse --short HEAD
> ```

OtterSec pulls the Docker image, clones your repo at the specified commit, builds inside the container, and compares the hash against the deployed program. If they match, your program is marked **verified** on Solscan.

---

### Step 5 -- Security metadata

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
  YOUR_PROGRAM_ID security.json \
  -k /path/to/keypair.json \
  --rpc YOUR_RPC_URL
```

---

## Docker image

`ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-2`

| Component | Version |
|-----------|---------|
| Lean 4 | v4.36.0 |
| Solana CLI | v4.4.2 |
| solana-verify | 0.6.1 |
| cargo-build-sbf | replaced by lean-svm wrapper |

Built via GitHub Actions on every change to `docker/Dockerfile` or `scripts/`.

---

## Reference

- **[lean-svm](https://github.com/aeyakovenko/lean-svm)** -- Lean 4 to Solana sBPF compiler
- **[solana-verify](https://github.com/solana-foundation/solana-verifiable-build)** -- Solana verified build CLI
- **[OtterSec](https://verify.osec.io)** -- Remote verification service
- **[lean-pqc](https://github.com/oryxonchain/lean-pqc)** -- First lean-svm program verified through this pipeline
