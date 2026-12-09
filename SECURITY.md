# Security Policy

## Scope

`lean-svm-verify` builds reproducible Docker images and provides a developer CLI for compiling, deploying, and verifying Lean 4 (`lean-svm`) Solana programs against `solana-verify` and OtterSec.

## Reporting a Vulnerability

If you discover a supply-chain issue, wrapper injection bug, hash-mismatch bypass, or keypair handling bug in `lean-svm-verify`, report it privately via GitHub Security Advisories on `oryxonchain/lean-svm-verify` or contact `@oryxonchain` before public disclosure.

## Image Immutability

Published builder tags (such as `ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-3` and `v4.36.0-4`) are immutable once published so existing on-chain OtterSec verifications remain reproducible. Security or toolchain updates always ship under a new version tag.
