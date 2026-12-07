#!/usr/bin/env bash
# Release: writes version into `nsh.json` (`version = <arg>`, `build` += 1),
# commits "Release v<ver>", creates tag `v<ver>`, and pushes (pushes current
# branch and tag by default; `--no-push` keeps changes local).
#
#   sh scripts/release.sh 0.3.0            # bump + commit + tag + push
#   sh scripts/release.sh 0.3.0 --no-push  # same, without pushing
#
# Pushing the tag triggers `release.yml`: builds both platforms, generates
# `latest.json`, and publishes the GitHub Release.
#
# `Cargo.toml` stays at `0.0.0` (not maintained pre-alpha): app version comes
# from `nsh.json` — artifact filenames, update manifest, and About page
# (`nsh/updater` and `appInfo()` `version` / `app_build`) all read it.

set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=""
PUSH=1
for arg in "$@"; do
    case "$arg" in
        --no-push) PUSH=0 ;;
        -h | --help)
            sed -n '2,15p' "$0"
            exit 0
            ;;
        *) VERSION="$arg" ;;
    esac
done
VERSION="${VERSION#v}"

if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    echo "Usage: sh scripts/release.sh <semver> [--no-push] (e.g. 0.3.0)" >&2
    exit 1
fi

# Release commit must contain only `nsh.json`: a dirty working tree cannot guarantee the tag sits on the intended commit.
if [ -n "$(git status --porcelain)" ]; then
    echo "Working tree is dirty: commit or stash changes before releasing" >&2
    exit 1
fi
if git rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null; then
    echo "tag v$VERSION already exists" >&2
    exit 1
fi

build="$(sed -nE 's/.*"build":[[:space:]]*([0-9]+).*/\1/p' nsh.json)"
build=$(( ${build:-0} + 1 ))

echo "==> nsh.json: version $VERSION, build $build"
sed -i.bak -E \
    -e "s/(\"version\":[[:space:]]*\")[^\"]+/\1$VERSION/" \
    -e "s/(\"build\":[[:space:]]*)[0-9]+/\1$build/" \
    nsh.json
rm -f nsh.json.bak

echo "==> git commit + tag v$VERSION"
git add nsh.json
git commit -m "Release v$VERSION"
git tag "v$VERSION"

if [ "$PUSH" -eq 1 ]; then
    echo "==> git push current branch and v${VERSION} (triggers release.yml)"
    git push origin HEAD "v$VERSION"
else
    echo "Done (not pushed). To release: git push origin HEAD v$VERSION"
fi
