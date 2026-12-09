# Changelog

## v0.3.1 / `v4.36.0-5` (2026-12-09)
- Fix `cargo-build-sbf-wrapper.sh` for multi-program Cargo workspaces: walk up parent directories from workspace member crates (`programs/<name>`) to locate the workspace root `lean-svm-verify.toml`, infer `--library-name` from the member crate's `Cargo.toml`, and honor `--sbf-out-dir`
- Fix `lean-svm-verify init` multi-program stubs so workspace member `programs/<name>/Cargo.toml` files omit nested `[workspace.metadata.cli]`
- Resolve `program_id` from `lean-svm-verify.toml` (`--library-name`) automatically in `status` and `metadata`, and auto-compare local `target/deploy/<name>.so` in `status` when present
- Add multi-program Cargo workspace member build smoke test to `docker-build.yml` and publish `ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-5`

## v0.3.0 (2026-12-09)

- Upgraded CLI UI/UX (`cli/src/ui.ts`): TTY-aware ANSI color rails, live braille spinners, elapsed timers, chunk upload progress bars, structured key-value cards, and actionable fix hints in `doctor`.
- Added interactive guided `lean-svm-verify init` wizard in TTY mode (auto-detects `.lean` modules, `lean-toolchain`, and git remote URL).
- Added `--json` machine-readable output across all commands (`init`, `doctor`, `build`, `hash`, `deploy`, `verify`, `metadata`, `status`) and `-v`/`--version`.
- Added ELF64 / sBPF header inspection (`ELF64 LE`, machine type, `sBPF v3` flags) to `hash` and `build`.
- Lazy-loaded `@solana/web3.js` for fast startup on offline commands and suppressed upstream Node 22 `DEP0040` punycode warnings.
- Expanded CLI test suite to 9 unit + subprocess E2E tests covering `examples/counter/`.

## v0.2.0 / `v4.36.0-4` (2026-12-09)

- Added cross-platform TypeScript CLI (`lean-svm-verify`: `init`, `doctor`, `build`, `hash`, `deploy`, `verify`, `metadata`, `status`) with zero Solana CLI dependency for RPC deploy/upgrade/verification.
- Replaced fragile regex TOML parsing in `cargo-build-sbf-wrapper.sh` with `scripts/parse-config.py` (Python 3.10+ stdlib compatible).
- Fixed silently ignored `lean_project` and `lean_version` fields in `lean-svm-verify.toml`.
- Added multi-program `[[program]]` config and `--library-name` selection support in both the Docker wrapper and CLI stub generator (Cargo workspace mode).
- Hardened `docker/Dockerfile` with minimal Rust profile, cache cleanup, OCI labels, and SLSA build provenance attestation (`actions/attest-build-provenance`).
- Added deterministic 2-build smoke test (`examples/counter/`) in Docker CI before pushing images to GHCR.
- Added reusable GitHub Action (`action.yml`) with `--certify` build and `Lean.collectAxioms` census.
- Added `LICENSE` (Apache-2.0), `SECURITY.md`, and `examples/counter/` starter project.

## v0.1.0 / `v4.36.0-3` (2026-12-08)

- Initial Docker builder (`Lean v4.36.0`, `Solana v4.4.2`, `Rust 1.100.1`, `solana-verify 0.6.1`, `@solana-program/program-metadata 0.11.0`).
- Verified `oryxonchain/lean-pqc` (`7LfaVMstjiTGPePBSQqN2v4jnmXV9TqanigQkhmYeYsp`) on Solana mainnet and OtterSec.
