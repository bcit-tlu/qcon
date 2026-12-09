<!-- SPDX-License-Identifier: MPL-2.0 -->

# qcon

qcon is a browser-based tool for converting, editing, and exporting question libraries between Word (.docx) and QTI/SCORM packages used by D2L Brightspace. Processing happens entirely in the browser — no server, database, Java, or Pandoc required.

It is a full rebuild of the [qcon-api](https://github.com/bcit-ltc/qcon-api) pipeline around a single typed model with bidirectional codecs and an online editor. See the [Qcon User Guide](https://qcon-guide.ltc.bcit.ca) for the authoring format.

## Quick Start

### Requirements

- Docker

### Developing

The default `docker-compose.yml` runs the builder stage with Vite preview against your local source, bind-mounted into `/app`. Use this for day-to-day work.

```bash
docker compose up --build

# open http://localhost:9000
```

For local development outside Docker:

```bash
npm install
npm run dev
```

Useful local commands:

```bash
npm test            # vitest suite
npm run typecheck   # strict TypeScript check
npm run build       # static build to dist/
npm run compact     # single-file build with assets inlined
```

### Production preview

`docker-compose.prod.yml` builds the final multi-stage image — nginx serving the compiled `dist/` — and runs it locally. Use this to validate the artifact that ships to the cluster: no source bind mount, no dev server, `NODE_ENV=production`.

```bash
docker compose -f docker-compose.prod.yml up --build

# open http://localhost:8080
```

If your Docker installation does not provide the `docker compose` plugin — some Rancher Desktop/Podman setups only expose the hyphenated binary — use `docker-compose` instead:

```bash
docker-compose up --build
docker-compose -f docker-compose.prod.yml up --build
```

### Updating dependencies

After changing `dependencies` in `package.json`, regenerate `package-lock.json` inside the same Node image used by the Dockerfile builder stage. This keeps resolved versions consistent regardless of the host OS or local npm version.

```bash
# image tag must match the builder stage in Dockerfile (node X.Y.Z-alpineA.B)
docker run --rm -v "${PWD}:/app" -w /app node:26.14.0-alpine3.25 npm install --package-lock-only

# on Windows (Git Bash / MSYS2 / UCRT64) — MSYS rewrites /app to a Windows path;
# suppress conversion and pass the mount source as a Windows path
MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' docker run --rm -v "$(pwd -W):/app" -w /app node:26.14.0-alpine3.25 npm install --package-lock-only
```

`--package-lock-only` updates only `package-lock.json`; `node_modules` is left untouched. The production preview runs `npm ci` in the builder stage, so it doubles as the lockfile reproducibility check.

If you do not install devDependencies locally, run the tests in the builder image instead. The anonymous volume keeps the container's `node_modules` off your working tree:

```bash
docker run --rm -v "${PWD}:/app" -v /app/node_modules -w /app node:26.14.0-alpine3.25 sh -c "npm ci && npm test"

# on Windows (Git Bash / MSYS2 / UCRT64)
MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' docker run --rm -v "$(pwd -W):/app" -v /app/node_modules -w /app node:26.14.0-alpine3.25 sh -c "npm ci && npm test"
```

## Production (local)

To build and run the production image locally:

```bash
docker compose -f docker-compose.prod.yml up --build

# open http://localhost:8080
```

## Deploying

The site is deployed to Kubernetes via Flux CD (see `bcit-tlu/flux-fleet`). CI builds and publishes the OCI image and Helm chart to GHCR, then uploads `dist/` to the latest CDN channel on every push to `main`. Production builds use relative asset URLs so identical bytes can be promoted between CDN channels; deployment-time rewriting injects the channel-specific CDN host. Releases promote the same artifact to the stable channel; `dist/` is never committed.

Before merging deployment-related changes, validate the chart and CDN rewrite behavior:

```bash
helm lint charts/
helm template test charts/ | kubeconform -strict -summary -schema-location default -ignore-missing-schemas
bash charts/verify-cdn-rewrite.sh
```

## Project layout

```text
src/model/        canonical question-library schema, factories, validation
src/codecs/qti/   model <-> QTI (questestinterop, D2L d2l_2p0) + SCORM zip
src/codecs/docx/  model <-> Word .docx (direct OOXML, numbering-aware)
src/editor/       structured editor UI (HugeRTE rich-text fields)
src/app/          shell: import -> edit -> export
charts/           Helm chart for Kubernetes deployment
conf.d/           nginx server configuration
tests/            chart/pipeline verification scripts
```

## Support

Please submit bugs, issues, and feature requests to the [bcit-tlu/qcon](https://github.com/bcit-tlu/qcon) source code repository.

## License

This Source Code Form is subject to the terms of the Mozilla Public License, v2.0. If a copy of the MPL was not distributed with this file, You can obtain one at <https://mozilla.org/MPL/2.0/>.

## About

Developed in Canada by the [Learning and Teaching Centre](https://www.bcit.ca/learning-teaching-centre/) at [BCIT](https://www.bcit.ca/).
