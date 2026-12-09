FROM ubuntu:22.04

ARG LEAN_VERSION=v4.36.0
ARG SOLANA_VERSION=v4.4.2
ARG RUST_VERSION=1.100.1
ARG SOLANA_VERIFY_VERSION=0.6.1
ARG PROGRAM_METADATA_VERSION=0.11.0
ARG DEBIAN_FRONTEND=noninteractive

LABEL org.opencontainers.image.title="lean-svm-builder" \
      org.opencontainers.image.description="Reproducible build and solana-verify Docker image for Lean 4 lean-svm Solana programs" \
      org.opencontainers.image.source="https://github.com/oryxonchain/lean-svm-verify" \
      org.opencontainers.image.licenses="Apache-2.0"

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl git ca-certificates build-essential cmake bzip2 python3 nodejs npm \
    && rm -rf /var/lib/apt/lists/*

# Rust (minimal profile, pinned) + solana-verify CLI (pinned)
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | \
    sh -s -- -y --profile minimal --default-toolchain ${RUST_VERSION} && \
    /root/.cargo/bin/cargo install solana-verify --version ${SOLANA_VERIFY_VERSION} --locked && \
    rm -rf /root/.cargo/registry /root/.cargo/git /tmp/*
ENV PATH="/root/.cargo/bin:${PATH}"

# Lean 4 + elan (pinned)
RUN curl -sSf https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh | \
    bash -s -- --default-toolchain ${LEAN_VERSION} -y
ENV PATH="/root/.elan/bin:${PATH}"

# Solana CLI (pinned)
RUN curl -fSL "https://github.com/anza-xyz/agave/releases/download/${SOLANA_VERSION}/solana-release-x86_64-unknown-linux-gnu.tar.bz2" \
    -o /tmp/solana.tar.bz2 && \
    tar xjf /tmp/solana.tar.bz2 -C /opt && \
    rm -f /tmp/solana.tar.bz2
ENV PATH="/opt/solana-release/bin:${PATH}"

# program-metadata CLI for Anchor IDL / security.txt uploads (pinned)
RUN npm install -g @solana-program/program-metadata@${PROGRAM_METADATA_VERSION} && \
    npm cache clean --force

# Install Python TOML config parser and replace cargo-build-sbf with lean-svm wrapper
COPY scripts/parse-config.py /usr/local/bin/lean-svm-parse-config
COPY scripts/cargo-build-sbf-wrapper.sh /usr/local/bin/cargo-build-sbf-wrapper
RUN sed -i 's/\r$//' /usr/local/bin/lean-svm-parse-config /usr/local/bin/cargo-build-sbf-wrapper && \
    chmod +x /usr/local/bin/lean-svm-parse-config /usr/local/bin/cargo-build-sbf-wrapper && \
    REAL_BIN=$(which cargo-build-sbf) && \
    mv "$REAL_BIN" /usr/local/bin/real-cargo-build-sbf && \
    ln -s /usr/local/bin/cargo-build-sbf-wrapper "$REAL_BIN"

RUN cargo --version && lean --version && lake --version && solana --version && solana-verify --version && python3 --version

WORKDIR /build
