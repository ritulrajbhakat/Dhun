# syntax=docker/dockerfile:1
# DHUN Global Shared Song Metadata Catalogue Service (`dhun-server`)
# Stores ONLY reusable song metadata (zero parties, zero audio files).
# NOTE: not built in CI; the crate links Tauri, so GTK/WebKit libraries are required.

# 1. Build stage
FROM rust:1-slim-bookworm AS builder
WORKDIR /usr/src/dhun
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config libasound2-dev libssl-dev ca-certificates \
    libgtk-3-dev libwebkit2gtk-4.1-dev libsoup-3.0-dev libayatana-appindicator3-dev librsvg2-dev \
    && rm -rf /var/lib/apt/lists/*
COPY Cargo.toml Cargo.lock ./
COPY src-tauri ./src-tauri
RUN cargo build --locked --release --manifest-path src-tauri/Cargo.toml --bin dhun-server

# 2. Runtime stage
FROM debian:bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libasound2 libgtk-3-0 libwebkit2gtk-4.1-0 libsoup-3.0-0 sqlite3 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --home /app dhun \
    && mkdir -p /app/data && chown dhun:dhun /app/data
WORKDIR /app
COPY --from=builder /usr/src/dhun/target/release/dhun-server /usr/local/bin/dhun-server
USER dhun
ENV PORT=8080 DATABASE_URL=/app/data/dhun_global_catalogue.db
EXPOSE 8080
CMD ["dhun-server"]
