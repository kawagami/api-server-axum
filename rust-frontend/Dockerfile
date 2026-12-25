# context 是 repo 根目錄（要用到 frontend/ 的原始碼）：docker build -f rust-frontend/Dockerfile .
# 哪些檔案會送進來見同目錄的 Dockerfile.dockerignore

# 前台、後台的 React 打包，並預先產生前台 HTML
FROM node:24-trixie-slim AS web
RUN corepack enable
WORKDIR /app/frontend
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ ./
COPY rust-frontend/build-web.sh /app/rust-frontend/
COPY rust-frontend/web/ /app/rust-frontend/web/
# Tailwind 要掃 Rust 產生的 HTML 用了哪些 class（web/style.css 的 @source），少了不會報錯，只會缺樣式
COPY rust-frontend/src/ /app/rust-frontend/src/
RUN /app/rust-frontend/build-web.sh

# 版本與 rust-toolchain.toml、.github/workflows/rust-frontend.yml 三處同步
FROM rust:1.100-trixie AS builder
WORKDIR /app/rust-frontend
# 先只編依賴，讓這一層能被快取（做法與限制見 backend/Dockerfile）
COPY rust-frontend/Cargo.toml rust-frontend/Cargo.lock ./
RUN mkdir src \
    && echo "fn main() {}" > src/main.rs \
    && cargo build --release --locked \
    && rm -rf src
COPY rust-frontend/build.rs ./
COPY rust-frontend/src/ src/
COPY rust-frontend/static/ static/
# 編譯時直接嵌進執行檔的檔案
COPY frontend/app/icon.svg /app/frontend/app/
COPY frontend/public/beep.mp3 /app/frontend/public/
COPY frontend/messages/ /app/frontend/messages/
COPY --from=web /app/rust-frontend/static/web/ static/web/
# COPY 保留來源 mtime，可能比上面假 crate 的產物還舊；touch 強制重編
RUN touch src/main.rs && cargo build --release --locked && strip -s target/release/rust-frontend

# 所有內容都在執行檔裡，不寫磁碟。builder 與這裡同為 Debian 13，glibc 對齊
FROM gcr.io/distroless/cc-debian13:nonroot
COPY --from=builder /app/rust-frontend/target/release/rust-frontend /rust-frontend
# 設定值由 compose 的 env_file 在執行時注入；埠是跟 nginx 的約定（deploy/nginx/conf.d/02-proxy.conf）
ENV LISTEN=0.0.0.0:3000
EXPOSE 3000
ENTRYPOINT ["/rust-frontend"]
