#!/bin/sh
# Homedroid build command:  sh .homedroid/build.sh
#
# Homedroid has already put requirements.txt into .venv when this runs. This
# adds the Temporal server to .venv/bin (the official CLI, checked against its
# published checksum; .venv is kept between deploys, so it is fetched once)
# and builds the web app into web/dist, which the API serves.
set -eu

TEMPORAL_VERSION=1.10.1

case "$(uname -m)" in
  aarch64 | arm64) arch=arm64 ;;
  x86_64 | amd64) arch=amd64 ;;
  *) echo "There is no Temporal server build for $(uname -m)" >&2; exit 1 ;;
esac

if ! .venv/bin/temporal --version 2>/dev/null | grep -q " $TEMPORAL_VERSION"; then
  command -v curl >/dev/null || apk add --no-cache curl
  tmp=$(mktemp -d)
  file="temporal_cli_${TEMPORAL_VERSION}_linux_${arch}.tar.gz"
  url="https://github.com/temporalio/cli/releases/download/v$TEMPORAL_VERSION"
  curl -fsSL -o "$tmp/$file" "$url/$file"
  curl -fsSL -o "$tmp/checksums.txt" "$url/checksums.txt"
  (cd "$tmp" && grep " $file\$" checksums.txt | sha256sum -c -)
  tar -xzf "$tmp/$file" -C "$tmp" temporal
  install -m 755 "$tmp/temporal" .venv/bin/temporal
  rm -rf "$tmp"
fi
.venv/bin/temporal --version

command -v npm >/dev/null || apk add --no-cache nodejs npm
cd web
npm ci --no-audit --no-fund
# Build beside the live app and swap it in only once the build worked. A build
# that stops halfway (the phone runs out of memory, or the deploy is cut short)
# would otherwise leave the server with no pages, every one an error.
rm -rf dist.new
npm run build -- --outDir dist.new
rm -rf dist
mv dist.new dist
