FROM ubuntu:22.04
ARG LEAN_VERSION=v4.36.0
ARG SOLANA_VERSION=v4.4.2
ARG RUST_VERSION=1.100.1
ARG SOLANA_VERIFY_VERSION=0.6.1
ARG PROGRAM_METADATA_VERSION=0.11.0
ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl git ca-certificates build-essential cmake bzip2 python3 nodejs npm \
    && rm -rf /var/lib/apt/lists/*

# Rust (pinned)
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain ${RUST_VERSION}
ENV PATH="/root/.cargo/bin:${PATH}"

# solana-verify CLI (pinned)
RUN cargo install solana-verify --version ${SOLANA_VERIFY_VERSION} --locked

# Lean 4 + elan (pinned)
RUN curl -sSf https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh | \
    bash -s -- --default-toolchain ${LEAN_VERSION} -y
ENV PATH="/root/.elan/bin:${PATH}"

# Solana CLI (pinned)
RUN curl -fSL "https://github.com/anza-xyz/agave/releases/download/${SOLANA_VERSION}/solana-release-x86_64-unknown-linux-gnu.tar.bz2" \
    -o /tmp/solana.tar.bz2 && \
    tar xjf /tmp/solana.tar.bz2 -C /opt && \
    rm /tmp/solana.tar.bz2
ENV PATH="/opt/solana-release/bin:${PATH}"

# program-metadata for IDL / security.txt uploads (pinned)
RUN npm install -g @solana-program/program-metadata@${PROGRAM_METADATA_VERSION}

# Replace cargo-build-sbf with our wrapper that runs lean-svm builds.
COPY scripts/cargo-build-sbf-wrapper.sh /usr/local/bin/cargo-build-sbf-wrapper
RUN sed -i 's/\r$//' /usr/local/bin/cargo-build-sbf-wrapper && \
    chmod +x /usr/local/bin/cargo-build-sbf-wrapper && \
    REAL_BIN=$(which cargo-build-sbf) && \
    mv "$REAL_BIN" /usr/local/bin/real-cargo-build-sbf && \
    ln -s /usr/local/bin/cargo-build-sbf-wrapper "$REAL_BIN"

RUN cargo --version && lean --version && lake --version && solana --version && solana-verify --version

WORKDIR /build
