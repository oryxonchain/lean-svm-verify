FROM ubuntu:22.04
ARG LEAN_VERSION=v4.36.0
ARG SOLANA_VERSION=v4.4.2
ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y \
    curl git ca-certificates build-essential cmake bzip2 python3 nodejs npm \
    && rm -rf /var/lib/apt/lists/*

# Rust
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
ENV PATH="/root/.cargo/bin:${PATH}"

# solana-verify CLI
RUN cargo install solana-verify --locked

# Lean 4 + elan
RUN curl -sSf https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh | \
    bash -s -- --default-toolchain ${LEAN_VERSION} -y
ENV PATH="/root/.elan/bin:${PATH}"

# Solana CLI
RUN curl -fSL "https://github.com/anza-xyz/agave/releases/download/${SOLANA_VERSION}/solana-release-x86_64-unknown-linux-gnu.tar.bz2" \
    -o /tmp/solana.tar.bz2 && \
    tar xjf /tmp/solana.tar.bz2 -C /opt && \
    rm /tmp/solana.tar.bz2
ENV PATH="/opt/solana-release/bin:${PATH}"

# program-metadata for IDL uploads
RUN npm install -g @solana-program/program-metadata

# Replace cargo-build-sbf with our wrapper that does Lean builds.
# solana-verify calls `cargo build-sbf` inside the container --
# our wrapper intercepts that and runs lean-svm instead.
COPY scripts/cargo-build-sbf-wrapper.sh /usr/local/bin/cargo-build-sbf-wrapper
RUN chmod +x /usr/local/bin/cargo-build-sbf-wrapper && \
    mv $(which cargo-build-sbf) /usr/local/bin/real-cargo-build-sbf && \
    ln -s /usr/local/bin/cargo-build-sbf-wrapper $(dirname $(which real-cargo-build-sbf))/cargo-build-sbf

COPY scripts/build-and-verify.sh /usr/local/bin/lean-svm-build
RUN chmod +x /usr/local/bin/lean-svm-build

RUN cargo --version && lean --version && lake --version && solana --version && solana-verify --version

WORKDIR /build
