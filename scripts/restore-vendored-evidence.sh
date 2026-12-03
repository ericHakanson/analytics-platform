#!/usr/bin/env bash
#
# Restore the frozen @evidence-dev packages from vendor/evidence-dev/.
#
# For the day npm no longer serves them. Every @evidence-dev package stopped
# publishing on 2026-02-06 and 40.1.8 is the last release there will ever be,
# so this directory is the only way back. See evidence-platform-reassessment.md.
#
# Runs from anywhere: it resolves the repo root from its own location, because
# the two-command form needed the right working directory and that is a bad
# property for a recovery procedure.
#
#   scripts/restore-vendored-evidence.sh              # seed cache, then npm ci
#   scripts/restore-vendored-evidence.sh --seed-only  # seed cache only, no install
#
# --seed-only is the safe rehearsal: npm ci DELETES node_modules before
# rebuilding it, so a failed install leaves you with no working tree.

set -euo pipefail

SEED_ONLY=0
CACHE_ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --seed-only) SEED_ONLY=1; shift ;;
    --cache)     CACHE_ARGS=(--cache "$2"); shift 2 ;;
    -h|--help)   sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
VENDOR_DIR="$REPO_ROOT/vendor/evidence-dev"

cd "$REPO_ROOT"
echo "repo root:  $REPO_ROOT"

if [ ! -d "$VENDOR_DIR" ]; then
  echo "error: $VENDOR_DIR is missing — there is nothing to restore from." >&2
  exit 1
fi

# Collect tarballs without relying on shell glob semantics. zsh treats a
# non-matching glob as a hard error and bash leaves it unexpanded; neither is
# a good failure mode inside a recovery script.
TARBALLS=()
while IFS= read -r f; do TARBALLS+=("$f"); done < <(find "$VENDOR_DIR" -name '*.tgz' -type f | sort)
if [ "${#TARBALLS[@]}" -eq 0 ]; then
  echo "error: no .tgz files in $VENDOR_DIR" >&2
  exit 1
fi
echo "tarballs:   ${#TARBALLS[@]}"

# The build is pinned to the Node major in .nvmrc. A mismatch is the most
# likely cause of a confusing failure, so say so before doing any work rather
# than after npm ci has already removed node_modules.
#
# The check gates `npm ci` ONLY. Seeding the cache just writes tarballs into
# cacache and is Node-independent, so --seed-only stays usable on any version
# — which is what makes it a safe rehearsal.
if [ -f "$REPO_ROOT/.nvmrc" ]; then
  WANT="$(tr -d ' \t\n\r' < "$REPO_ROOT/.nvmrc" | sed 's/^v//' | cut -d. -f1)"
  HAVE="$(node --version | sed 's/^v//' | cut -d. -f1)"
  echo "node:       v$HAVE (.nvmrc wants v$WANT)"
  if [ "$WANT" != "$HAVE" ]; then
    if [ "$SEED_ONLY" -eq 1 ]; then
      echo "            mismatch is fine for --seed-only; no install will run."
    else
      echo
      echo "error: this repo is pinned to Node $WANT and you are on Node $HAVE." >&2
      echo "       'npm ci' would delete node_modules and rebuild it on the wrong" >&2
      echo "       Node, which is how you end up with no working tree." >&2
      echo >&2
      echo "       Run 'nvm use' in $REPO_ROOT first, then re-run." >&2
      echo "       Or rehearse without installing: $0 --seed-only" >&2
      exit 1
    fi
  fi
fi

echo
echo "seeding the npm cache from vendored tarballs..."
if [ "${#CACHE_ARGS[@]}" -gt 0 ]; then
  npm cache add "${TARBALLS[@]}" "${CACHE_ARGS[@]}"
else
  npm cache add "${TARBALLS[@]}"
fi
echo "cache seeded."

if [ "$SEED_ONLY" -eq 1 ]; then
  echo
  echo "--seed-only: stopping before 'npm ci'. node_modules untouched."
  exit 0
fi

echo
echo "running npm ci (this REPLACES node_modules)..."
if [ "${#CACHE_ARGS[@]}" -gt 0 ]; then
  npm ci "${CACHE_ARGS[@]}"
else
  npm ci
fi
echo "done."
