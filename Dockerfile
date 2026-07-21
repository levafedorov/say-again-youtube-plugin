# syntax=docker/dockerfile:1
# Backend container for Cloud Run (docs/temp/cicd-delivery-plan.md §5.1).
# Build stage compiles shared + backend with dev deps; the runtime stage gets a
# pruned self-contained bundle from `pnpm deploy` — no dev deps, no workspace
# symlinks, and no .env or key files (enforced by .dockerignore).

FROM node:24-slim AS build
# corepack reads the root packageManager field, so the pnpm version always
# matches local dev and CI (prereq P6) instead of being pinned a second time.
RUN corepack enable
WORKDIR /repo
# Manifests + lockfile first, so the dependency layer caches across code edits.
# The extension manifest is copied too (never built here): the lockfile lists
# every workspace project, and a missing one breaks --frozen-lockfile.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/backend/package.json packages/backend/
COPY packages/extension/package.json packages/extension/
RUN pnpm install --frozen-lockfile --filter shared --filter backend
COPY packages/shared packages/shared
COPY packages/backend packages/backend
# shared FIRST: its exports point at dist/ (same ordering contract as CI).
RUN pnpm --filter shared build && pnpm --filter backend build
# --legacy: this workspace doesn't use injected workspace packages (a pnpm 10
# requirement for the default deploy mode); legacy mode copies
# @say-again/shared with its built dist/ into the bundle.
RUN pnpm --filter backend --prod deploy --legacy /app

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app .
# Runtime config comes exclusively from env vars (src/config/env.ts fail-fast).
# Google credentials on Cloud Run come from the attached service account (ADC,
# prereq P3) — no GOOGLE_APPLICATION_CREDENTIALS, no key file in the image.
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
