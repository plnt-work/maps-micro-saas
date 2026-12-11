# Single image for both `api` (uvicorn) and `worker` (Temporal worker).
# Build context MUST be the umbrella `den-agent/` directory so this can
# COPY both ../plnt and ./plnt-cloud — see docker-compose.yml.
#
# Source is also bind-mounted at runtime (../plnt → /src/plnt,
# ./plnt-cloud → /src/plnt-cloud), so editing Python files on the host
# is picked up by uvicorn --reload / a worker restart without rebuilding.
# The COPY here only exists so `pip install -e` has something to install
# against at image-build time; the bind mounts override it at run time.

# The web app, built once. The runtime image carries the result so the API
# can serve it (PLNT_CLOUD_WEB_DIST, set in docker-compose.prod.yml); the dev
# compose file leaves that unset and Vite serves the web app instead.
FROM node:22-slim AS web
WORKDIR /web
COPY plnt-cloud/web/package.json plnt-cloud/web/package-lock.json ./
RUN npm ci
COPY plnt-cloud/web/ ./
# The Maps key is read by the browser and is restricted to the site's own
# address in Google Cloud; it is not a secret.
ARG VITE_GOOGLE_MAPS_KEY=""
ARG VITE_DEFAULT_TENANT="demo"
RUN VITE_GOOGLE_MAPS_KEY="$VITE_GOOGLE_MAPS_KEY" VITE_DEFAULT_TENANT="$VITE_DEFAULT_TENANT" npm run build

FROM python:3.11-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# curl is only used by the worker-entrypoint sanity check ("did /env/.env
# actually mount?"). git is required because pip's editable install of
# plnt picks up a setuptools_scm-style version from git metadata.
# tzdata: booking times are kept in each business's own zone (tenancy/clock.py).
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /src

# plnt (the runtime) and plnt-cloud (this repo) are both installed
# editable. Order matters: plnt-cloud's pyproject pulls plnt by name, so
# plnt must already be importable.
COPY plnt/ /src/plnt/
RUN pip install --no-cache-dir -e /src/plnt

COPY plnt-cloud/pyproject.toml /src/plnt-cloud/pyproject.toml
COPY plnt-cloud/ /src/plnt-cloud/
RUN pip install --no-cache-dir -e /src/plnt-cloud

# Worker entrypoint enforces the .env sourcing discipline from CLAUDE.md.
COPY plnt-cloud/scripts/worker-entrypoint.sh /usr/local/bin/worker-entrypoint.sh
RUN chmod +x /usr/local/bin/worker-entrypoint.sh

COPY --from=web /web/dist /srv/web

WORKDIR /src/plnt-cloud

# Default to the api command; the worker service overrides with
# entrypoint: ["/usr/local/bin/worker-entrypoint.sh"].
EXPOSE 8080
CMD ["uvicorn", "surface.app:app", "--host", "0.0.0.0", "--port", "8080"]
