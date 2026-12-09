# lean-svm-verify

Cross-platform CLI for building, deploying, and verifying Lean 4 ([lean-svm](https://github.com/aeyakovenko/lean-svm)) Solana programs on OtterSec and Solscan.

Works on macOS, Linux, and Windows without writing Rust or installing the native Solana CLI for RPC deploys.

## Install

```bash
npm install -g lean-svm-verify
# or run transiently:
npx lean-svm-verify --help
```

## Quickstart

```bash
# 1. Generate lean-svm-verify.toml + Cargo verification stubs
lean-svm-verify init \
  --module Counter \
  --entrypoint Counter.entrypoint \
  --output-name lean_counter \
  --with-security

# 2. Check toolchain pin, lockfile, stubs, git state, and Docker
lean-svm-verify doctor

# 3. Build certified sBPF v3 ELF inside the pinned Docker builder (or pass --local)
lean-svm-verify build

# 4. First deploy or upgrade directly over Solana RPC (BPFLoaderUpgradeable)
lean-svm-verify deploy -k ~/wallet.json -u https://api.mainnet-beta.solana.com

# 5. Update OtterSec PDA and submit remote verification job
lean-svm-verify verify -k ~/wallet.json -u https://api.mainnet-beta.solana.com --program-id <PROGRAM_ID>

# 6. Upload Anchor IDL and security.json so Solscan decodes instructions
lean-svm-verify metadata -k ~/wallet.json -u https://api.mainnet-beta.solana.com \
  --program-id <PROGRAM_ID> --idl idl.json --security security.json
```

Full documentation, Docker builder details, GitHub Action usage, and starter template: https://github.com/oryxonchain/lean-svm-verify
