#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG_FILE="$ROOT_DIR/deploy.config"

# Preserve env override if caller passed DEPLOY_BRANCH=... ./tools/deploy.sh
ENV_BRANCH="${DEPLOY_BRANCH:-}"

if [[ -f "$CONFIG_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$CONFIG_FILE"
fi

BRANCH="${ENV_BRANCH:-${DEPLOY_BRANCH:-main}}"
HOST="${BLUEHOST_HOST:-bluehost-sparkbench}"
REMOTE_DIR="${BLUEHOST_REMOTE_DIR:-htdocs}"
URL="${SITE_URL:-https://sparkbop.com}"
DRY_RUN=false
LIST_ONLY=false
SKIP_TESTS=false

usage() {
  cat <<EOF
Usage: ./tools/deploy.sh [branch] [--dry-run] [--skip-tests] [--list] [--help]

Deploys index.html, css/, and js/ from the configured Git branch to Bluehost
without switching branches or touching uncommitted files in your workspace.
If the target branch contains tests/test.js, tests run automatically before deploy.
If it contains count.php (the anonymous visit counter), that is uploaded too, and
the script ends by checking it works and printing the private address of the totals page.

Configuration:
  Edit DEPLOY_BRANCH in deploy.config (currently: ${DEPLOY_BRANCH:-main})
  or pass a branch name as the first argument to override for one run.

Examples:
  ./tools/deploy.sh               # Deploy the branch set in deploy.config
  ./tools/deploy.sh main          # Deploy 'main' for this run only
  ./tools/deploy.sh V4 --dry-run  # Preview what deploying 'V4' would change
  ./tools/deploy.sh --list        # List available branches
EOF
}

for arg in "$@"; do
  case "$arg" in
    --dry-run|-n) DRY_RUN=true ;;
    --skip-tests) SKIP_TESTS=true ;;
    --list|-l) LIST_ONLY=true ;;
    --help|-h) usage; exit 0 ;;
    -*)
      echo "Unknown option: $arg" >&2
      usage >&2
      exit 1
      ;;
    *) BRANCH="$arg" ;;
  esac
done

cd "$ROOT_DIR"

echo "Fetching latest refs from origin..."
git fetch origin --prune --quiet

if $LIST_ONLY; then
  echo ""
  echo "Configured default branch (deploy.config): ${DEPLOY_BRANCH:-main}"
  echo ""
  echo "Available branches:"
  git for-each-ref --format='  %(refname:short)  ->  %(objectname:short)  %(subject)' refs/heads refs/remotes/origin | grep -vE '^  origin(  |/HEAD)'
  exit 0
fi

# Resolve target Git ref (prefer local branch if present, else origin/<branch>, else raw ref/tag)
REF=""
if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  REF="$BRANCH"
  if git show-ref --verify --quiet "refs/remotes/origin/$BRANCH"; then
    LOCAL_SHA="$(git rev-parse "$BRANCH")"
    REMOTE_SHA="$(git rev-parse "origin/$BRANCH")"
    if [[ "$LOCAL_SHA" != "$REMOTE_SHA" ]]; then
      echo "Note: local '$BRANCH' (${LOCAL_SHA:0:7}) differs from origin/$BRANCH (${REMOTE_SHA:0:7}). Deploying local '$BRANCH'."
    fi
  fi
elif git show-ref --verify --quiet "refs/remotes/origin/$BRANCH"; then
  REF="origin/$BRANCH"
elif git rev-parse --verify --quiet "$BRANCH^{commit}" >/dev/null; then
  REF="$BRANCH"
else
  echo "Error: branch or ref '$BRANCH' was not found locally or on origin." >&2
  echo "Run './tools/deploy.sh --list' to see available branches." >&2
  exit 1
fi

COMMIT_SHA="$(git rev-parse --short "$REF")"
COMMIT_MSG="$(git log -1 --format='%s' "$REF")"

echo ""
echo "Target branch : $BRANCH (ref: $REF @ $COMMIT_SHA)"
echo "Commit        : $COMMIT_MSG"
echo "Destination   : $HOST:$REMOTE_DIR/"
if $DRY_RUN; then
  echo "Mode          : DRY RUN (no files uploaded, no cache purged)"
fi
echo ""

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# Files beside index.html that the site uses, when the branch being deployed has them.
# count.php is the anonymous counter. Its totals live on the host in count-data/, which this script never touches.
EXTRAS=()
for f in count.php; do
  if git cat-file -e "$REF:$f" 2>/dev/null; then EXTRAS+=("$f"); fi
done

# Export only production files from the target Git ref
git archive "$REF" index.html css js ${EXTRAS[@]+"${EXTRAS[@]}"} | tar -x -C "$TMP_DIR"

# Run automated tests from the target branch before deploying (when present)
if ! $SKIP_TESTS; then
  if git cat-file -e "$REF:tests/test.js" 2>/dev/null; then
    echo "Running automated tests for '$BRANCH' ($COMMIT_SHA)..."
    git archive "$REF" tests/test.js | tar -x -C "$TMP_DIR"
    node "$TMP_DIR/tests/test.js"
    echo ""
  else
    echo "Note: '$BRANCH' ($COMMIT_SHA) has no tests/test.js — skipping pre-deploy tests."
    echo ""
  fi
fi

RSYNC_FLAGS=(-avz --delete)
if $DRY_RUN; then
  RSYNC_FLAGS+=(--dry-run --itemize-changes)
fi

SOURCES=("$TMP_DIR/index.html" "$TMP_DIR/css" "$TMP_DIR/js")
for f in ${EXTRAS[@]+"${EXTRAS[@]}"}; do SOURCES+=("$TMP_DIR/$f"); done

rsync "${RSYNC_FLAGS[@]}" "${SOURCES[@]}" "$HOST:$REMOTE_DIR/"

if $DRY_RUN; then
  echo ""
  echo "Dry run complete. Re-run without --dry-run to deploy '$BRANCH' ($COMMIT_SHA) to Bluehost."
  exit 0
fi

echo ""
echo "Flushing Bluehost caches (Batcache + edge cache)..."
ssh "$HOST" "cd $REMOTE_DIR && wp cache flush && yes | wp edge-cache purge --domain"

echo ""
echo "Verifying live site ($URL)..."
HTTP_STATUS="$(curl -s -o /dev/null -w '%{http_code}' "$URL/")"
LIVE_TITLE="$(curl -s "$URL/" | sed -n 's/.*<title>\(.*\)<\/title>.*/\1/p' | head -n 1)"
echo "Live status   : HTTP $HTTP_STATUS"
echo "Live title    : ${LIVE_TITLE:-unknown}"

# The anonymous counter: ask it whether it can keep totals ("ping" adds nothing), then show where to read them.
# Nothing here can fail the deploy: the site works the same whether or not visits are being counted.
if [[ ${#EXTRAS[@]} -gt 0 ]]; then
  PING="$(curl -s -m 20 -X POST --data-binary 'ping' "$URL/count.php" || true)"
  if [[ "$PING" == "ok" ]]; then
    echo "Counter       : working"
    STATS_KEY="$(ssh "$HOST" "cd $REMOTE_DIR && php count.php key" 2>/dev/null || true)"
    if [[ "$STATS_KEY" =~ ^[0-9a-f]{32}$ ]]; then
      echo "Totals page   : $URL/count.php?key=$STATS_KEY"
      echo "                Keep this address to yourself: it is the only way to see the totals."
    else
      echo "Totals page   : could not read its key. On the host, run:  cd $REMOTE_DIR && php count.php key"
      echo "                then open $URL/count.php?key=<the key it prints>"
    fi
  else
    echo "Counter       : NOT working. count.php answered: ${PING:0:80}"
    echo "                The site itself is fine; visits are simply not being counted yet."
  fi
fi
echo ""
echo "Deployed '$BRANCH' ($COMMIT_SHA) to $URL successfully."
