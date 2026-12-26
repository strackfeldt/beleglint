# The server as a container image. Build it from the repository root:
#   docker build -t beleglint-server -f apps/server/Dockerfile .
# What goes into the build: Dockerfile.dockerignore
#
# Both base images are pinned, so that a commit always gives the same runtime. To update one, for example
# for a security fix in Node.js, replace the digest with what this prints:
#   docker buildx imagetools inspect node:26-slim --format '{{.Manifest.Digest}}'
#   docker buildx imagetools inspect gcr.io/distroless/nodejs26-debian13:nonroot --format '{{.Manifest.Digest}}'
# An updated image reaches users with the next version, so add a changeset for @beleglint/server.

# Everything built here is JavaScript and WebAssembly, the same for every processor.
FROM --platform=$BUILDPLATFORM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /repo
COPY . .
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" \
  && pnpm install --frozen-lockfile --filter @beleglint/server... \
  && pnpm --filter beleglint build \
  && pnpm --filter @beleglint/server deploy --prod --legacy /app \
  && rm -r /app/node_modules/.pnpm/effect@* # 30 MB, only for beleglint/effect

# Node.js without a shell or package manager. The user is "nonroot" (65532).
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661
LABEL org.opencontainers.image.title="beleglint" \
  org.opencontainers.image.description="Check and create e-invoices (XRechnung, ZUGFeRD, Factur-X, EN 16931) over HTTP" \
  org.opencontainers.image.source="https://github.com/strackfeldt/beleglint" \
  org.opencontainers.image.documentation="https://beleglint.tstr.app/docs/server" \
  org.opencontainers.image.licenses="MIT AND EUPL-1.2 AND Apache-2.0"
WORKDIR /app
COPY --from=build /app .
# Inside the container it must listen on every address; which of them are reachable is decided by
# `docker run -p`. MALLOC_ARENA_MAX: each process has several threads, and fewer
# arenas for them save about 10 MB for each process.
ENV NODE_ENV=production BELEGLINT_HOST=0.0.0.0 BELEGLINT_PORT=8080 MALLOC_ARENA_MAX=2
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s CMD ["/nodejs/bin/node", "src/health.ts"]
CMD ["src/main.ts"]
