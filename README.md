# lean-svm-verify

[![CI](https://github.com/oryxonchain/lean-svm-verify/actions/workflows/ci.yml/badge.svg)](https://github.com/oryxonchain/lean-svm-verify/actions/workflows/ci.yml)
[![Docker Builder](https://github.com/oryxonchain/lean-svm-verify/actions/workflows/docker-build.yml/badge.svg)](https://github.com/oryxonchain/lean-svm-verify/actions/workflows/docker-build.yml)
[![npm](https://img.shields.io/npm/v/lean-svm-verify?label=npm%20cli)](https://www.npmjs.com/package/lean-svm-verify)
[![Lean 4](https://img.shields.io/badge/Lean-v4.36.0-blue)](https://lean-lang.org/)
[![Solana](https://img.shields.io/badge/Solana-sBPF%20v3-14F195)](https://solana.com/)
[![License](https://img.shields.io/badge/license-Apache--2.0-lightgrey)](LICENSE)

Reproducible build, mainnet deployment, and on-chain verification toolchain for [lean-svm](https://github.com/aeyakovenko/lean-svm) Solana programs.

`lean-svm` compiles pure Lean 4 directly to certified Solana sBPF v3 bytecode (zero Rust, zero C, zero LLVM, zero heap). Solana's verification ecosystem ([solana-verify](https://github.com/solana-foundation/solana-verifiable-build), [OtterSec](https://verify.osec.io), and Solscan) assumes Rust and `cargo build-sbf`. `lean-svm-verify` bridges that gap with four integrated components:

- **Cross-platform CLI (`lean-svm-verify`)**: single Node.js CLI (`init`, `doctor`, `build`, `hash`, `deploy`, `verify`, `metadata`, `status`) with interactive `init`, `--json` output, live spinners/progress bars, and ELF64/sBPF header inspection. Runs identically on macOS, Linux, and Windows without requiring Rust or the native Solana CLI for RPC deploys.
- **Reproducible Docker builder (`ghcr.io/oryxonchain/lean-svm-builder`)**: wraps `cargo-build-sbf` with a Python TOML config parser supporting single-program `[build]` and multi-program `[[program]]` repos, subdirectory `lean_project` paths, and `--certify` enforcement.
- **Reusable GitHub Action (`oryxonchain/lean-svm-verify@v1`)**: runs certified builds and a Lean 4 `Lean.collectAxioms` census (`0 sorry`, `0 native_decide`, strictly `[propext, Classical.choice, Quot.sound]`) in CI.
- **Starter template ([`examples/counter/`](examples/counter/))**: minimal pure-Lean 4 Solana counter program (`1,192 B` certified sBPF v3 ELF, `0 B` stack, `0 B` heap) with a kernel proof, Anchor v0.30 IDL, and `security.json`.

> [!NOTE]
> Verified mainnet deployments using this pipeline in [`oryxonchain/lean-pqc`](https://github.com/oryxonchain/lean-pqc) (multi-program pure Lean 4 workspace):
> - **Falcon-512 verifier**: [`7LfaVMstjiTGPePBSQqN2v4jnmXV9TqanigQkhmYeYsp`](https://solscan.io/account/7LfaVMstjiTGPePBSQqN2v4jnmXV9TqanigQkhmYeYsp) ([`is_verified: true`](https://verify.osec.io/status/7LfaVMstjiTGPePBSQqN2v4jnmXV9TqanigQkhmYeYsp))
> - **Two-tier SPHINCS+/XMSS verifier**: [`GoraGqyuFAqDQaYbFrXALSK3Drw9M9ZdSrejau13VzNV`](https://solscan.io/account/GoraGqyuFAqDQaYbFrXALSK3Drw9M9ZdSrejau13VzNV) ([`is_verified: true`](https://verify.osec.io/status/GoraGqyuFAqDQaYbFrXALSK3Drw9M9ZdSrejau13VzNV))

---

## Architecture

```mermaid
flowchart LR
  A["Lean 4 Repo<br/>lakefile.toml (pinned rev)<br/>lean-svm-verify.toml<br/>Cargo stub files"] --> B["lean-svm-builder Docker<br/>cargo-build-sbf wrapper<br/>parse-config.py"]
  B --> C["lake build +<br/>lean-svm --certify"]
  C --> D["target/deploy/*.so<br/>Certified sBPF v3 ELF"]
  D --> E["lean-svm-verify deploy<br/>BPFLoaderUpgradeable RPC"]
  E --> F["Solana Mainnet<br/>Program + ProgramData PDA"]
  F --> G["lean-svm-verify verify<br/>OtterSec PDA + verify.osec.io"]
  G --> H["Solscan Verified +<br/>Decoded Anchor IDL"]
```

When `solana-verify` (locally or on OtterSec workers) mounts a repository and runs `cargo build-sbf`, the container's wrapper walks up from the crate directory (`--manifest-path` or `pwd`) to locate `lean-svm-verify.toml`:
- **Present**: resolves the target via `parse-config.py` (inferring `--library-name` from a Cargo workspace member's `Cargo.toml` when invoked from `programs/<name>`), enters `lean_project`, runs `lake build <module>` and `lake exe lean-svm build <module> <entrypoint> -o target/deploy/<output_name>.so --certify`, and prints exact and trimmed SHA-256 hashes.
- **Absent**: delegates transparently to `/usr/local/bin/real-cargo-build-sbf "$@"`.

The generated stub files (`Cargo.toml`, `Cargo.lock`, `src/lib.rs`) exist solely to satisfy `solana-verify` pre-flight validation. They are never compiled and contain zero Rust logic.

---

## Prerequisites

| Tool | Required For | Notes |
|---|---|---|
| [Node.js >= 18.18](https://nodejs.org/) | CLI (`init`, `doctor`, `deploy`, `verify`, `metadata`, `status`) | Works on macOS, Linux, and Windows |
| [Docker](https://docs.docker.com/get-docker/) | Local container builds (`lean-svm-verify build`) | Optional if using `--local` + remote OtterSec |
| [Lean 4 / elan](https://leanprover.github.io/) | Local development & `--local` builds | Must match `lean-toolchain` (`v4.36.0`) |
| Solana keypair JSON | `deploy`, `verify`, `metadata` | Upgrade authority wallet (64-byte JSON array) |

Install the CLI globally or run transiently via `npx`:

```bash
npm install -g lean-svm-verify
# or without global install:
npx lean-svm-verify --help
```

---

## Step-by-Step Guide (Zero to Verified on Mainnet)

### 1. Pin `lean-svm` and commit `lake-manifest.json`

In `lakefile.toml`, pin `lean-svm` to an exact 40-character commit SHA:

```toml
[[require]]
name = "lean-svm"
git = "https://github.com/aeyakovenko/lean-svm.git"
rev = "de0effd7627df27fd6d87f55d1af6ae1d15dac5f"
```

> [!IMPORTANT]
> Never use `rev = "main"` in `lakefile.toml`, and always commit `lake-manifest.json`. If OtterSec pulls a newer `lean-svm` revision than your local build, the resulting sBPF ELF hash will not match on-chain bytecode.

### 2. Initialize `lean-svm-verify.toml` and verification stubs

Run interactively in a TTY (auto-detects `.lean` modules, `lean-toolchain`, and git remote):

```bash
lean-svm-verify init
```

Or pass flags directly for non-interactive / CI usage:

```bash
lean-svm-verify init \
  --module Counter \
  --entrypoint Counter.entrypoint \
  --output-name lean_counter \
  --with-security \
  --project-url https://github.com/your-org/your-repo \
  --contacts https://x.com/yourhandle
```

This creates:
- `lean-svm-verify.toml` (build configuration)
- `Cargo.toml`, `Cargo.lock`, `src/lib.rs` (empty `solana-verify` stubs; generates a Cargo workspace automatically for multi-program `[[program]]` configs)
- `security.json` (starter Solscan security metadata)
- Updates `.gitignore` with `target/` and `build/`

<details>
<summary>Bash-only fallback (Linux/macOS, no Node.js required for stub generation)</summary>

After creating `lean-svm-verify.toml` manually:

```bash
curl -sSL https://raw.githubusercontent.com/oryxonchain/lean-svm-verify/main/scripts/init.sh | bash
```

</details>

### 3. Run pre-flight diagnostics (`doctor`)

```bash
lean-svm-verify doctor
```

Example output:

```text
◆ lean-svm-verify v0.3.1  Reproducibility Diagnostics
│
├ Pre-Flight Checks
│  ✓ lean-svm-verify.toml  1 target(s): lean_counter
│  ✓ lean-toolchain (lean_counter)  leanprover/lean4:v4.36.0 matches lean_version=v4.36.0
│  ✓ lean-svm commit pin (lean_counter)  Pinned to de0effd7627d
│  ✓ lake-manifest.json (lean_counter)  Present (lockfile committed)
│  ✓ compiler certification (lean_counter)  certify = true (--certify enabled)
│  ✓ solana-verify stubs  Cargo.toml and Cargo.lock match configured target(s)
│  ✓ git working tree  Clean working tree at HEAD=5726035
│  ✓ docker daemon  Running (Docker 27.x)
└ [READY]  8 passed · 0 warnings · 0 failed
```

### 4. Build the certified sBPF v3 binary

```bash
# Reproducible Docker build (identical container used by OtterSec)
lean-svm-verify build

# Or build with your host Lean 4 toolchain
lean-svm-verify build --local
```

This writes `target/deploy/<output_name>.so` and prints:
- **Exact SHA-256**: hash of all ELF bytes.
- **Trimmed SHA-256**: hash with trailing `0x00` bytes stripped (exact algorithm used by `solana-verify` and OtterSec).

### 5. Deploy or upgrade on Solana mainnet

```bash
# First deploy (generates a new program keypair, or pass --program-keypair <file>)
lean-svm-verify deploy \
  -k ~/authority.json \
  -u https://api.mainnet-beta.solana.com

# Upgrade an existing program
lean-svm-verify deploy \
  -k ~/authority.json \
  -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID>
```

`deploy` talks directly to `BPFLoaderUpgradeable` over JSON-RPC:
- Checks wallet balance against temporary buffer rent + fees **before** creating any buffer account.
- Automatically invokes `ExtendProgram` (tag `6`) if an upgrade `.so` exceeds existing `ProgramData` capacity.
- Waits for RPC settlement and verifies that on-chain exact and trimmed SHA-256 hashes match the local `.so`.

> [!WARNING]
> Save the Program ID printed on first deploy and back up your upgrade authority keypair. Losing the authority keypair permanently locks upgrades, OtterSec PDA updates, and ProgramMetadata writes.

### 6. Commit, push, and verify on OtterSec

Commit and push all source files, `lean-svm-verify.toml`, `lake-manifest.json`, and stubs to a public GitHub repository first:

```bash
git add -A
git commit -m "build: add solana-verify stubs and config"
git push origin main

lean-svm-verify verify \
  -k ~/authority.json \
  -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID>
```

`verify` automatically detects your `origin` GitHub URL and `HEAD` commit, writes/updates the on-chain OtterSec PDA (`verifycLy8mB96wd9wqq3WDXQwM4oU6r42Th37Db9fC`), submits the build job to `https://verify.osec.io/verify-with-signer`, and polls until `is_verified: true`.

### 7. Upload Anchor IDL and security metadata

Upload an Anchor v0.30 IDL (`idl.json`) and `security.json` to Solana's canonical `ProgramMetadata` PDAs (`ProgM6JCCvbYkfKqJYHePx4xxSUSqJp7rh8Lyv7nk7S`):

```bash
lean-svm-verify metadata \
  -k ~/authority.json \
  -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID> \
  --idl idl.json \
  --security security.json
```

> [!IMPORTANT]
> Upload your Anchor IDL **before** sending showcase transactions so Solscan decodes instruction names and arguments when indexing. If your Lean program reads raw instruction bytes without a 4-byte Borsh length prefix, declare fixed-size arrays (e.g. `{"array": ["u8", 40]}`) rather than `"bytes"` in your IDL.

### 8. Inspect on-chain status anytime

```bash
lean-svm-verify status \
  -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID> \
  --so target/deploy/lean_counter.so
```

---

## CLI Reference

| Command | Description | Key Flags |
|---|---|---|
| `init` | Generate `lean-svm-verify.toml`, Cargo stubs, and optional `security.json` (interactive in TTY) | `--module`, `--entrypoint`, `--output-name`, `--lean-project`, `--with-security`, `--yes`, `--force` |
| `doctor` | Pre-flight reproducibility check on config, toolchain, pin, stubs, git, Docker | `--library-name`, `--json` |
| `build` | Compile certified `.so` and output ELF header + exact/trimmed SHA-256 | `--docker` (default), `--local`, `--library-name`, `--base-image`, `--json` |
| `hash <file>` | Inspect ELF64/sBPF v3 header and compute exact + `solana-verify` trimmed SHA-256 | `--so`, `--json` |
| `deploy` | First-deploy or upgrade via `BPFLoaderUpgradeable` RPC with live chunk progress bar | `-k/--keypair`, `-u/--rpc`, `--program-id`, `--program-keypair`, `--so`, `--max-data-len`, `--buffer`, `--json` |
| `verify` | Update OtterSec PDA, submit remote build, poll to `is_verified: true` | `-k/--keypair`, `-u/--rpc`, `--program-id`, `--repo`, `--commit`, `--library-name`, `--base-image`, `--no-poll`, `--json` |
| `metadata` | Upload Anchor IDL (`zlib` JSON) and/or `security.json` to `ProgM6JCC...` PDAs | `-k/--keypair`, `-u/--rpc`, `--program-id`, `--library-name`, `--idl`, `--security`, `--json` |
| `status` | Query on-chain `ProgramData` slot, trimmed SHA-256, local `.so` match, and OtterSec status | `-u/--rpc`, `--program-id`, `--library-name`, `--so`, `--json` |

Global flags & environment variables: `--json` (machine-readable output on all commands), `-v`/`--version`, `-h`/`--help`, `SOLANA_RPC_URL` (for `-u/--rpc`), `SOLANA_KEYPAIR` (for `-k/--keypair`), and `NO_COLOR=1`.

---

## Configuration (`lean-svm-verify.toml`)

### Single-program config

```toml
[build]
lean_version = "v4.36.0"
lean_project = "."
module = "Counter"
entrypoint = "Counter.entrypoint"
output_name = "lean_counter"
certify = true
base_image = "ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-5"
```

| Field | Required | Default | Description |
|---|---|---|---|
| `module` | Yes | - | Lean module containing your entrypoint (built via `lake build <module>`) |
| `entrypoint` | Yes | - | Fully qualified Lean entrypoint symbol passed to `lake exe lean-svm build` |
| `output_name` | Yes | - | Binary basename (`target/deploy/<output_name>.so`, `[A-Za-z0-9_]+`) |
| `lean_project` | No | `"."` | Subdirectory containing `lakefile.toml` and `lean-toolchain` |
| `lean_version` | No | `"v4.36.0"` | Expected Lean 4 version (checked by `doctor` and container wrapper) |
| `certify` | No | `true` | Pass `--certify` to `lean-svm` (validates lowering, SSA opts, and codegen refinement; skips unverified peephole) |
| `base_image` | No | `ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-5` | Pinned Docker image tag used by `build` and `verify` |
| `program_id` | No | - | Optional default Solana Program ID for `deploy`, `verify`, `metadata`, and `status` |

<details>
<summary>Multi-program config (<code>[[program]]</code> + Cargo workspace)</summary>

Repos containing multiple Lean 4 Solana programs can define `[[program]]` entries. `lean-svm-verify init` generates a Cargo workspace (`programs/<output_name>/Cargo.toml`), and the Docker wrapper dispatches on `--library-name`:

```toml
[build]
lean_version = "v4.36.0"
certify = true
base_image = "ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-5"

[[program]]
module = "App.Vault"
entrypoint = "App.Vault.entrypoint"
output_name = "app_vault"

[[program]]
lean_project = "contracts/registry"
module = "Registry"
entrypoint = "Registry.entrypoint"
output_name = "app_registry"
```

Select a target when invoking CLI commands:

```bash
lean-svm-verify build --library-name app_registry
lean-svm-verify verify --library-name app_registry --program-id <PROGRAM_ID> -k ~/authority.json -u <RPC>
```

</details>

---

## GitHub Action (`oryxonchain/lean-svm-verify@v1`)

Add certified builds and pure-kernel axiom enforcement to any Lean 4 Solana repository:

```yaml
name: Verify Lean SVM Program
on: [push, pull_request]

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - id: build
        uses: oryxonchain/lean-svm-verify@v1
        with:
          config: lean-svm-verify.toml
          axiom-namespace: "Counter."
      - run: |
          echo "Binary:      ${{ steps.build.outputs.so-path }}"
          echo "Exact SHA:   ${{ steps.build.outputs.exact-sha256 }}"
          echo "Trimmed SHA: ${{ steps.build.outputs.trimmed-sha256 }}"
```

### Action Inputs & Outputs

| Input | Default | Description |
|---|---|---|
| `config` | `lean-svm-verify.toml` | Path to config file |
| `library-name` | `""` | Target `output_name` for multi-program repos |
| `axiom-namespace` | `""` | Space-separated Lean namespace prefix(es) checked by `Lean.collectAxioms` (fails on `sorry`, `native_decide`, or custom axioms outside `[propext, Classical.choice, Quot.sound]`) |
| `base-image` | `ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-5` | Docker builder image (or `local` to use host Lean toolchain) |

| Output | Description |
|---|---|
| `so-path` | Path to built `.so` binary (`target/deploy/<output_name>.so`) |
| `exact-sha256` | Full ELF SHA-256 |
| `trimmed-sha256` | `solana-verify` / OtterSec trimmed SHA-256 |

---

## Docker Builder Images & Provenance

Published builder tags are immutable once pushed so existing on-chain OtterSec verifications remain permanently reproducible. Every release runs an automated 2-build deterministic + multi-program workspace smoke test on [`examples/counter/`](examples/counter/) before pushing and attaches SLSA build provenance (`actions/attest-build-provenance`).

| Image Tag | Lean 4 | Solana CLI | Rust | `solana-verify` | `program-metadata` | Status |
|---|---|---|---|---|---|---|
| `ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-5` | `v4.36.0` | `v4.4.2` | `1.100.1` | `0.6.1` | `0.11.0` | Current (workspace member walk-up, multi-program, SLSA) |
| `ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-4` | `v4.36.0` | `v4.4.2` | `1.100.1` | `0.6.1` | `0.11.0` | Previous (multi-program, `lean_project`, SLSA) |
| `ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-3` | `v4.36.0` | `v4.4.2` | `1.100.1` | `0.6.1` | `0.11.0` | Immutable archive (`lean-pqc` verified) |

Verify container build provenance locally with GitHub CLI:

```bash
gh attestation verify oci://ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-5 \
  --owner oryxonchain
```

---

## Troubleshooting & Manual Reference

<details>
<summary>Common issues (hash mismatch, RPC read lag, Solscan Unknown instructions)</summary>

- **OtterSec `executable_hash != on_chain_hash`**:
  - Confirm `certify = true` in `lean-svm-verify.toml` matches how you built the deployed `.so` (`--certify` skips the peephole pass and produces a different ELF size/hash than an uncertified build).
  - Confirm `lean-svm` is pinned to a 40-char SHA in `lakefile.toml` and `lake-manifest.json` is committed.
  - Confirm you pushed the exact commit SHA passed to `verify` (`git rev-parse --short HEAD`).
- **Deploy fails with insufficient SOL**:
  - `BPFLoaderUpgradeable` upgrades temporarily allocate a buffer account (`37 + elf_bytes`) whose rent is refunded immediately when `Upgrade` completes. `lean-svm-verify deploy` checks balance vs rent upfront before sending transactions.
- **On-chain hash check immediately after deploy shows old hash**:
  - Solana RPCs can lag by 1 slot after `confirmTransaction`. `lean-svm-verify deploy` waits 3 seconds before reading `ProgramData`; run `lean-svm-verify status` to re-check settled bytes.
- **Solscan displays `#1 Unknown` for instructions**:
  - Upload your Anchor v0.30 IDL via `lean-svm-verify metadata --idl idl.json ...` before sending transactions, and use fixed-size arrays instead of Borsh-prefixed `"bytes"` when matching raw Lean instruction payloads.

</details>

<details>
<summary>Manual <code>solana-verify</code> CLI equivalent (without the Node CLI)</summary>

```bash
solana-verify verify-from-repo \
  -u YOUR_RPC_URL \
  --program-id YOUR_PROGRAM_ID \
  -k /path/to/authority.json \
  --skip-build --skip-prompt \
  --commit-hash YOUR_COMMIT_HASH \
  --base-image ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-5 \
  --library-name YOUR_OUTPUT_NAME \
  https://github.com/you/your-repo

solana-verify remote submit-job \
  -u YOUR_RPC_URL \
  --program-id YOUR_PROGRAM_ID \
  --uploader YOUR_PUBKEY
```

</details>

---

## Starter Project

See [`examples/counter/`](examples/counter/) for a self-contained Lean 4 Solana program ready to build, deploy, and verify:
- [`Counter.lean`](examples/counter/Counter.lean): 8-byte checked counter (`initialize`, `increment`, `add`) + pure Lean kernel theorem `counter_increment_adds_one` (`1,192 B` certified sBPF v3 ELF, `0 B` stack, `0 B` heap).
- [`lakefile.toml`](examples/counter/lakefile.toml) + [`lake-manifest.json`](examples/counter/lake-manifest.json): pinned `lean-svm`.
- [`lean-svm-verify.toml`](examples/counter/lean-svm-verify.toml), [`idl.json`](examples/counter/idl.json), and [`security.json`](examples/counter/security.json).

## Reference

- [lean-svm](https://github.com/aeyakovenko/lean-svm): Native Lean 4 to Solana sBPF v3 optimizing and certifying compiler
- [solana-verify](https://github.com/solana-foundation/solana-verifiable-build): Solana verifiable build CLI
- [OtterSec Verify](https://verify.osec.io): Remote reproducible verification service
- [lean-pqc](https://github.com/oryxonchain/lean-pqc): Mainnet formally verified Falcon-512 and SPHINCS+/XMSS Solana verifiers

## License

Apache-2.0. See [LICENSE](LICENSE) and [SECURITY.md](SECURITY.md).
