FROM oven/bun:1.5.0-slim AS base
WORKDIR /app

FROM base AS dependencies
COPY package.json bun.lock ./
COPY patches ./patches
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

FROM dependencies AS frontend
COPY web ./web
COPY themes/default ./themes/default
COPY shared ./shared
RUN bun run build:web

FROM dependencies AS backend
COPY shared ./shared
COPY src ./src
COPY docker/healthcheck.ts docker/build-backend.ts ./docker/
# Keep JIT for runtime plugin Workers while trimming build/CLI subsystems. Sharp links libvips beside the executable.
RUN mkdir -p /out \
    && bun docker/build-backend.ts /out/picloom \
    && cp node_modules/@img/sharp-libvips-linux-*/lib/libvips-cpp.so* /out/

FROM base AS notices
COPY package.json bun.lock ./
COPY patches ./patches
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --production \
    && mkdir -p /notices \
    && cd node_modules \
    && find . -type f \( -iname 'license*' -o -iname 'notice*' -o -iname 'copying*' \) \
        -exec cp --parents -t /notices {} +

FROM debian:trixie-slim AS runtime
WORKDIR /app
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends \
      -o Dpkg::Options::="--force-confdef" \
      -o Dpkg::Options::="--force-confold" \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      libstdc++6 ca-certificates fontconfig-config fonts-dejavu-core libjemalloc2 \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/log/apt/* /var/log/dpkg.log \
    && mkdir -p /var/lib/picloom/app /var/cache/fontconfig
# One Simplified Chinese weight, pinned with its redistribution license.
ADD --checksum=sha256:faa6c9df652116dde789d351359f3d7e5d2285a2b2a1f04a2d7244df706d5ea9 --chmod=644 https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf /usr/local/share/fonts/NotoSansSC-Regular.otf
ADD --checksum=sha256:6a73f9541c2de74158c0e7cf6b0a58ef774f5a780bf191f2d7ec9cc53efe2bf2 --chmod=644 https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/LICENSE /usr/share/doc/noto-sans-sc/LICENSE

# Populate the cache using Sharp's bundled Fontconfig. Mount Bun only during the build.
RUN --mount=from=backend,source=/usr/local/bin/bun,target=/tmp/bun \
    --mount=from=backend,source=/app/node_modules,target=/app/node_modules \
    /tmp/bun -e 'import sharp from "sharp"; await sharp({ text: { text: "Picloom 中文", font: "sans 16" } }).raw().toBuffer();'
COPY --from=notices /notices/ /usr/share/doc/picloom/
COPY --from=backend /out/ /app/
COPY --from=frontend /app/dist/web ./dist/web
COPY LICENSE .
ENV LD_LIBRARY_PATH=/app \
    LD_PRELOAD=libjemalloc.so.2 \
    VIPS_CONCURRENCY=1 \
    NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=7425 \
    DATA_DIR=/var/lib/picloom/app
USER root
EXPOSE 7425
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["/app/picloom", "healthcheck"]
CMD ["/app/picloom"]
