#!/bin/bash
# Isolated deployment regression test; never touches production directories.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
source "$ROOT/scripts/lib/blue-green.sh"
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
mkdir -p "$fixture/app/src/config" "$fixture/app/config" "$fixture/app/node_modules" "$fixture/data/uploads"
cp "$ROOT/backend-ts/src/config/"{app-config,release-paths}.ts "$fixture/app/src/config/"
cp -aL "$ROOT/backend-ts/node_modules/yaml" "$fixture/app/node_modules/yaml"
cp "$ROOT/backend-ts/config/application.yml" "$fixture/app/config/"
app="$fixture/app"
printf 'FILE_UPLOAD_DIR=%q\n' "$fixture/data/uploads" > "$app/.env"
export MAO_BACKEND_RUN_USER="$(id -un)"
unset MAO_CONFIG_FILE

bg_prepare_release_staging "$app"
staging="$fixture/data/releases-staging"
[ -d "$staging" ] && [ "$(stat -c %a "$staging")" = 700 ]
touch "$staging/existing"
bg_prepare_release_staging "$app"
[ -f "$staging/existing" ]

# A symlink into the public tree must not be adopted.
mv "$staging" "$fixture/saved"
ln -s "$fixture/data/uploads" "$staging"
if bg_prepare_release_staging "$app"; then
  echo 'FAIL: accepted public staging symlink' >&2; exit 1
fi
[ -L "$staging" ]
rm -- "$staging"

# Config-file override and relative paths use the same cwd as the actual backend.
printf 'app:\n  file:\n    upload-dir: ./custom/uploads\n' > "$app/config/custom.yml"
printf 'MAO_CONFIG_FILE=./config/custom.yml\n' > "$app/.env"
mkdir -p "$app/custom/uploads"
bg_prepare_release_staging "$app"
[ -d "$app/custom/releases-staging" ]

# Real non-root runtime user with a root-owned, non-writable data parent.
# CI has sudo; isolated root environments may use runuser instead.
if [ "$(id -u)" -eq 0 ] && ! command -v sudo >/dev/null 2>&1; then
  sudo() {
    [ "$1" = -n ] || return 1; shift
    if [ "$1" = -H ]; then
      shift; [ "$1" = -u ] || return 1; shift
      local user="$1"; shift; runuser -u "$user" -- "$@"
    else
      "$@"
    fi
  }
fi
if command -v sudo >/dev/null 2>&1 && sudo -n -H -u nobody true; then
  chmod 755 "$fixture" "$app" "$fixture/data"
  # setup-node 的 Node 22 可能不在 sudo 的 secure_path 内；与生产 .env 一样显式传入运行 PATH。
  printf 'FILE_UPLOAD_DIR=%q\nPATH=%q:$PATH\n' "$fixture/data/uploads" "$(dirname "$(command -v node)")" > "$app/.env"
  chmod 644 "$app/.env"
  export MAO_BACKEND_RUN_USER=nobody
  sudo -n -H -u nobody test ! -w "$fixture/data"
  bg_prepare_release_staging "$app"
  [ "$(stat -c %u:%a "$staging")" = "$(id -u nobody):700" ]
  sudo -n -H -u nobody touch "$staging/probe"
  bg_prepare_release_staging "$app"
  sudo -n -H -u nobody test -f "$staging/probe"
  # Existing misowned data must be diagnosed rather than recursively chowned.
  sudo -n chown root:root "$staging"
  if bg_prepare_release_staging "$app"; then
    echo 'FAIL: accepted inaccessible staging directory' >&2; exit 1
  fi
  [ "$(stat -c %u "$staging")" = 0 ]
  sudo -n chown "$(id -u):$(id -g)" "$staging"
else
  echo 'SKIP: non-root permission regression requires sudo or root'
fi
echo 'release staging preflight regression passed'
