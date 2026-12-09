# Changelog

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
