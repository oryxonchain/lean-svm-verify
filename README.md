# lean-svm-verify

Reproducible build, mainnet deploy, and on-chain verification toolchain for [lean-svm](https://github.com/aeyakovenko/lean-svm) Solana programs.

`lean-svm` compiles Lean 4 directly to certified sBPF v3 bytecode. Solana's verification stack ([solana-verify](https://github.com/solana-foundation/solana-verifiable-build), [OtterSec](https://verify.osec.io), Solscan) assumes Rust. `lean-svm-verify` bridges that gap with:

1. **Cross-platform CLI (`lean-svm-verify`)**: works on macOS, Linux, and Windows (`init`, `doctor`, `build`, `hash`, `deploy`, `verify`, `metadata`, `status`). No Rust code and no native Solana CLI required for RPC deploys or upgrades.
2. **Reproducible Docker builder (`ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-4`)**: intercepts `cargo build-sbf` when `lean-svm-verify.toml` is present, supports single-program `[build]` and multi-program `[[program]]` configs, honors `lean_project`, and verifies `lean-toolchain`.
3. **Reusable GitHub Action (`oryxonchain/lean-svm-verify@v1`)**: builds with `--certify`, runs a `Lean.collectAxioms` census (`0 sorry`, `0 native_decide`), and outputs exact + trimmed SHA-256 hashes.
4. **Starter project (`examples/counter/`)**: minimal pure-Lean 4 Solana counter program with kernel proof, Anchor v0.30 IDL, and `security.json`.

## Architecture

```
Developer repo                     lean-svm-builder Docker image
+---------------------------+      +------------------------------------+
| lakefile.toml (pinned rev)|      | Lean v4.36.0 + Lake                |
| lake-manifest.json        |      | Solana CLI v4.4.2 + solana-verify  |
| lean-svm-verify.toml      | ---> | cargo-build-sbf (wrapper)          |
| Cargo.toml / Cargo.lock   |      |   parse-config.py ([build]/[[prog]])|
| src/lib.rs (stub)         |      |   lake build + lean-svm --certify  |
| YourModule.lean           |      |   target/deploy/<output_name>.so   |
+---------------------------+      +------------------------------------+
```

The generated Rust stub files (`Cargo.toml`, `Cargo.lock`, `src/lib.rs`) exist only to satisfy `solana-verify` pre-flight validation. They contain zero Rust logic. If `lean-svm-verify.toml` is absent, the wrapper transparently delegates to the real `cargo-build-sbf`.

## Quickstart (CLI)

Requires Node.js >= 18.18 and Docker (for local container builds; `--local` uses your host Lean 4 toolchain).

```bash
npm install -g lean-svm-verify
# or use npx lean-svm-verify <command>
```

### 1. Pin `lean-svm` in `lakefile.toml`

Always pin `lean-svm` to an exact 40-character commit SHA and commit `lake-manifest.json`:

```toml
[[require]]
name = "lean-svm"
git = "https://github.com/aeyakovenko/lean-svm.git"
rev = "de0effd7627df27fd6d87f55d1af6ae1d15dac5f"
```

### 2. Initialize config and verification stubs

```bash
lean-svm-verify init \
  --module Counter \
  --entrypoint Counter.entrypoint \
  --output-name lean_counter \
  --with-security
```

This creates `lean-svm-verify.toml`, `Cargo.toml`, `Cargo.lock`, `src/lib.rs`, and `security.json`, and updates `.gitignore`.

For a bash-only fallback (Linux/macOS, after creating `lean-svm-verify.toml`):

```bash
curl -sSL https://raw.githubusercontent.com/oryxonchain/lean-svm-verify/main/scripts/init.sh | bash
```

### 3. Run pre-flight checks (`doctor`)

```bash
lean-svm-verify doctor
```

Verifies `lean-svm-verify.toml`, `lean-toolchain`, 40-char `lean-svm` commit pin, `lake-manifest.json`, `certify = true`, matching `Cargo.toml` stubs, git cleanliness, and Docker status.

### 4. Build certified sBPF v3 `.so`

```bash
# Reproducible Docker build (exact environment used by OtterSec)
lean-svm-verify build

# Or build with local Lean 4 toolchain
lean-svm-verify build --local
```

Outputs `target/deploy/<output_name>.so`, exact SHA-256, and `solana-verify` trimmed SHA-256 (trailing zero bytes stripped).

### 5. Deploy or upgrade on Solana mainnet

```bash
# First deploy (generates a new program keypair or pass --program-keypair <file>)
lean-svm-verify deploy \
  -k ~/authority.json \
  -u https://api.mainnet-beta.solana.com

# Upgrade existing program (checks balance vs buffer rent upfront, auto-extends ProgramData if needed)
lean-svm-verify deploy \
  -k ~/authority.json \
  -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID>
```

### 6. Verify on OtterSec and Solscan

Commit and push your source + stub files first, then run:

```bash
lean-svm-verify verify \
  -k ~/authority.json \
  -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID>
```

This updates the on-chain OtterSec PDA (`verifycLy8mB96wd9wqq3WDXQwM4oU6r42Th37Db9fC`), submits the build job to `https://verify.osec.io/verify-with-signer`, and polls until `is_verified: true`.

### 7. Upload Anchor IDL and security metadata

Upload your Anchor v0.30 IDL so Solscan decodes instruction names/arguments instead of displaying `Unknown`, plus `security.json` for Solscan's security tab:

```bash
lean-svm-verify metadata \
  -k ~/authority.json \
  -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID> \
  --idl idl.json \
  --security security.json
```

### 8. Inspect live status anytime

```bash
lean-svm-verify status \
  -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID> \
  --so target/deploy/lean_counter.so
```

## Configuration (`lean-svm-verify.toml`)

Single-program format:

```toml
[build]
lean_version = "v4.36.0"
lean_project = "."
module = "Counter"
entrypoint = "Counter.entrypoint"
output_name = "lean_counter"
certify = true
base_image = "ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-4"
```

Multi-program format (generates a Cargo workspace and dispatches by `--library-name`):

```toml
[build]
lean_version = "v4.36.0"
certify = true
base_image = "ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-4"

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

## GitHub Action

Drop into `.github/workflows/verify.yml` in any `lean-svm` repo:

```yaml
- uses: actions/checkout@v4
- uses: oryxonchain/lean-svm-verify@main
  with:
    config: lean-svm-verify.toml
    axiom-namespace: "Counter."
```

Outputs `so-path`, `exact-sha256`, and `trimmed-sha256`, and fails CI if any theorem under `axiom-namespace` uses `sorry`, `native_decide`, or non-standard axioms outside `[propext, Classical.choice, Quot.sound]`.

## Docker Images

Published images are immutable once tagged so historical OtterSec verifications stay reproducible:

| Image Tag | Lean 4 | Solana CLI | Rust | solana-verify | program-metadata |
|---|---|---|---|---|---|
| `ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-4` | `v4.36.0` | `v4.4.2` | `1.100.1` | `0.6.1` | `0.11.0` |
| `ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-3` | `v4.36.0` | `v4.4.2` | `1.100.1` | `0.6.1` | `0.11.0` |

Every image push runs a 2-build deterministic hash smoke test on `examples/counter/` and publishes GitHub build provenance attestations (`actions/attest-build-provenance`).

## Starter Example

See [examples/counter/](examples/counter/) for a complete pure-Lean 4 Solana counter program with a kernel-checked theorem (`counter_increment_adds_one`), `lean-svm-verify.toml`, Anchor v0.30 IDL, and `security.json`.

## Reference

- [lean-svm](https://github.com/aeyakovenko/lean-svm): Lean 4 to Solana sBPF v3 compiler
- [solana-verify](https://github.com/solana-foundation/solana-verifiable-build): Solana verifiable build CLI
- [OtterSec](https://verify.osec.io): Remote verification service
- [lean-pqc](https://github.com/oryxonchain/lean-pqc): Mainnet Falcon-512 verifier verified through this pipeline (`7LfaVMstjiTGPePBSQqN2v4jnmXV9TqanigQkhmYeYsp`)

## License

Apache-2.0
