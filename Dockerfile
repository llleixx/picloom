FROM oven/bun:1.4.5-slim AS base
WORKDIR /app

FROM base AS dependencies
COPY package.json bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

FROM dependencies AS frontend
COPY web ./web
COPY themes/default ./themes/default
COPY shared ./shared
RUN bun run build:web

FROM base AS production-dependencies
COPY package.json bun.lock ./
# The glibc runtime needs only production code, prebuilt binaries, and license texts.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --production \
    && rm -rf node_modules/@img/*linuxmusl* node_modules/@types node_modules/bun-types node_modules/undici-types \
    && find node_modules -type d \( -name "dist-types" -o -name "__tests__" -o -name "test" -o -name "tests" -o -name ".github" -o -name ".vscode" \) -prune -exec rm -rf {} + \
    && find node_modules -type f \( -name "*.d.ts" -o -name "*.d.mts" -o -name "*.d.cts" -o -name "*.map" -o -name "*.c" -o -name "*.cc" -o -name "*.cpp" -o -name "*.h" -o -name "*.gyp" -o -name "*.gypi" -o -iname "readme*" -o -iname "changelog*" -o -iname "history*" \) -delete

FROM base AS app-files
COPY package.json LICENSE ./
COPY docker/healthcheck.ts ./docker/healthcheck.ts
COPY shared ./shared
COPY src ./src
COPY --from=frontend /app/dist/web ./dist/web

FROM base AS runtime
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends \
      -o Dpkg::Options::="--force-confdef" \
      -o Dpkg::Options::="--force-confold" \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates fontconfig-config fonts-dejavu-core libjemalloc2 \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/log/apt/* /var/log/dpkg.log \
    && mkdir -p /var/lib/picloom/app /var/cache/fontconfig
# One Simplified Chinese weight, pinned with its redistribution license.
ADD --checksum=sha256:faa6c9df652116dde789d351359f3d7e5d2285a2b2a1f04a2d7244df706d5ea9 --chmod=644 https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf /usr/local/share/fonts/NotoSansSC-Regular.otf
ADD --checksum=sha256:6a73f9541c2de74158c0e7cf6b0a58ef774f5a780bf191f2d7ec9cc53efe2bf2 --chmod=644 https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/LICENSE /usr/share/doc/noto-sans-sc/LICENSE
COPY --from=production-dependencies /app/node_modules ./node_modules
# Warm the font cache using Sharp's own bundled Fontconfig (cache-12 format).
RUN bun -e 'import sharp from "sharp"; await sharp({ text: { text: "Picloom 中文", font: "sans 16" } }).raw().toBuffer();'
COPY --from=app-files /app ./
ENV LD_PRELOAD=libjemalloc.so.2 \
    VIPS_CONCURRENCY=1 \
    NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=7425 \
    DATA_DIR=/var/lib/picloom/app
USER root
EXPOSE 7425
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["bun", "docker/healthcheck.ts"]
CMD ["bun", "src/main.ts"]
