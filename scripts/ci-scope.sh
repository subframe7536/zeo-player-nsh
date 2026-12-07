#!/bin/sh
# Compute which crates the current diff needs to test/check so CI only builds those.
#
#   sh scripts/ci-scope.sh <base-ref> [head-ref]
#
# Outputs three lines (suitable for `source` or `$GITHUB_OUTPUT`):
#   TEST_PKGS="zeo-metadata zeo-db"      — changed crates, run `cargo test -p`
#   CHECK_PKGS="zeo-engine zeo-native …" — transitive dependents, run `cargo check`
#                                          to catch API breaks (no codegen, cheap)
#   UI=1                                 — run `nsh check .` + `nsh test`: TSX UI
#                                          (App.tsx / src / tests) or imported
#                                          `zeo-native` (and its deps) changed
# TEST / CHECK = "FULL" means run everything (manifest/CI changes, missing base, etc.).

set -eu
cd "$(dirname "$0")/.."

base="${1:?usage: ci-scope.sh <base-ref> [head-ref]}"
head="${2:-HEAD}"

if ! git rev-parse --verify "$base" >/dev/null 2>&1; then
    echo "TEST_PKGS=FULL"
    echo "CHECK_PKGS=FULL"
    echo "UI=1"
    exit 0
fi

changed="$(git diff --name-only "$base" "$head")"
[ -z "$changed" ] && {
    echo "TEST_PKGS="
    echo "CHECK_PKGS="
    echo "UI="
    exit 0
}

pkgs=""
full=""
ui=""
for f in $changed; do
    case "$f" in
        crates/*/src/* | crates/*/Cargo.toml)
            d="${f#crates/}"
            d="${d%%/*}"
            pkgs="$pkgs zeo-$d"
            ;;
        ext/zeo-native/*)
            pkgs="$pkgs zeo-native"
            ;;
        App.tsx | src/* | tests/* | nsh.json | theme.json | tsconfig.json | resources/*)
            ui=1
            ;;
        # Workspace-level files affect all crates: full run (rare, no shortcuts).
        Cargo.toml | Cargo.lock | .github/* | scripts/* | .cargo/*)
            full=1
            ;;
        *) ;;
    esac
done

if [ -n "$full" ]; then
    echo "TEST_PKGS=FULL"
    echo "CHECK_PKGS=FULL"
    echo "UI=1"
    exit 0
fi

pkgs="$(echo "$pkgs" | tr ' ' '\n' | sort -u | tr '\n' ' ' | sed 's/ *$//')"
[ -z "$pkgs" ] && {
    echo "TEST_PKGS="
    echo "CHECK_PKGS="
    echo "UI=$ui"
    exit 0
}

# Reverse-dependency closure: changing A requires checking all transitive
# dependents of A (where API breaks surface). `cargo metadata` provides
# workspace dependency edges; python3 computes the transitive closure.
deps="$(cargo metadata --format-version 1 --no-deps | python3 -c '
import json, sys
meta = json.load(sys.stdin)
names = {p["name"] for p in meta["packages"]}
edges = {}  # dep -> [dependents]
for p in meta["packages"]:
    for d in p["dependencies"]:
        if d["name"] in names and not d.get("kind") == "dev":
            edges.setdefault(d["name"], set()).add(p["name"])
for k in sorted(edges):
    print(k + ":" + " ".join(sorted(edges[k])))
')"

all="$pkgs"
frontier="$pkgs"
while [ -n "$frontier" ]; do
    next=""
    for p in $frontier; do
        revs="$(echo "$deps" | sed -n "s/^$p://p")"
        for r in $revs; do
            case " $all " in
                *" $r "*) ;;
                *)
                    all="$all $r"
                    next="$next $r"
                    ;;
            esac
        done
    done
    frontier="$next"
done

check=""
for p in $all; do
    case " $pkgs " in
        *" $p "*) ;;
        *) check="$check $p" ;;
    esac
done

# UI imports `zeo-native`: if it (or its dependencies) changed, run UI tests too.
case " $all " in
    *" zeo-native "*) ui=1 ;;
esac

echo "TEST_PKGS=$pkgs"
echo "CHECK_PKGS=$(echo "$check" | sed 's/^ *//')"
echo "UI=$ui"
