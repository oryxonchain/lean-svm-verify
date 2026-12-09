# lean-svm-verify

[![npm](https://img.shields.io/npm/v/lean-svm-verify)](https://www.npmjs.com/package/lean-svm-verify)
[![License](https://img.shields.io/badge/license-Apache--2.0-lightgrey)](https://github.com/oryxonchain/lean-svm-verify/blob/main/LICENSE)

Cross-platform CLI for building, deploying, and verifying Lean 4 ([lean-svm](https://github.com/aeyakovenko/lean-svm)) Solana programs on OtterSec and Solscan.

Runs on macOS, Linux, and Windows without writing Rust or installing the native Solana CLI for RPC deploys.

## Install

```bash
npm install -g lean-svm-verify
# or run directly:
npx lean-svm-verify --help
```

## Quickstart

```bash
# 1. Generate lean-svm-verify.toml and Cargo verification stubs
lean-svm-verify init \
  --module Counter \
  --entrypoint Counter.entrypoint \
  --output-name lean_counter \
  --with-security

# 2. Check toolchain pin, lockfile, stubs, git state, and Docker
lean-svm-verify doctor

# 3. Build certified sBPF v3 ELF in Docker (or pass --local)
lean-svm-verify build

# 4. First deploy or upgrade directly over Solana RPC (BPFLoaderUpgradeable)
lean-svm-verify deploy -k ~/authority.json -u https://api.mainnet-beta.solana.com

# 5. Update OtterSec PDA and submit remote reproducible verification job
lean-svm-verify verify -k ~/authority.json -u https://api.mainnet-beta.solana.com --program-id <PROGRAM_ID>

# 6. Upload Anchor IDL and security.json so Solscan decodes instructions
lean-svm-verify metadata -k ~/authority.json -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID> --idl idl.json --security security.json
```

## Commands

| Command | Purpose |
|---|---|
| `init` | Interactive or flag-driven setup for `lean-svm-verify.toml`, Cargo stubs (single or multi-program workspace), and `security.json` |
| `doctor` | Pre-flight reproducibility check with inline fix hints (toolchain, 40-char `lean-svm` pin, lockfile, stubs, git, Docker) |
| `build` | Build certified `.so` via Docker or local Lean toolchain and inspect ELF64/sBPF header + hashes |
| `hash <file>` | Inspect ELF64/sBPF v3 header and print exact + `solana-verify` trimmed SHA-256 |
| `deploy` | First-deploy or upgrade via `BPFLoaderUpgradeable` RPC with balance check, chunk progress bar, and post-deploy hash verification |
| `verify` | Update OtterSec PDA (`verifycLy8...`), submit remote build, and poll to `is_verified: true` |
| `metadata` | Upload Anchor v0.30 IDL (`zlib` JSON) and/or `security.json` to canonical `ProgramMetadata` PDAs (auto-resolves `program_id` via `--library-name`) |
| `status` | Inspect live `ProgramData` slot, trimmed SHA-256, local `.so` match, and OtterSec status (auto-resolves `program_id` via `--library-name`) |

All commands support `--json` for CI/script output and respect `NO_COLOR`, `SOLANA_RPC_URL`, and `SOLANA_KEYPAIR`.

Full documentation, Docker builder details, GitHub Action (`oryxonchain/lean-svm-verify@v1`), and starter template: https://github.com/oryxonchain/lean-svm-verify
