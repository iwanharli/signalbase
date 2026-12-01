#!/usr/bin/env bash
# Deploy the pushed `main` branch to production.
#
#   ./deploy.sh                    host from .env.deploy (DEPLOY_HOST=user@host), not committed
#   DEPLOY_HOST=user@host ./deploy.sh
#
# On the server: /var/www/signalbase (git checkout), PM2 process `signalbase-3720`,
# nginx site signalbase.kecup.in. The server's .env is never touched.
set -euo pipefail

[ -f .env.deploy ] && . ./.env.deploy
HOST="${DEPLOY_HOST:?Set DEPLOY_HOST=user@host in .env.deploy or the environment}"
APP_DIR="/var/www/signalbase"
PROCESS="signalbase-3720"

if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree has uncommitted changes. Commit and push first." >&2
  exit 1
fi
git push -q origin main

# Zero-downtime build: the running app serves from one build folder ("slot") while the next build goes into the
# other, so pages never lose their CSS/JS mid-deploy. The app is only switched (restart with NEXT_DIST_DIR) once the
# new build is complete, and switched back if it does not answer. The previous slot stays for a quick rollback.
echo "▸ deploy ke $HOST"
ssh "$HOST" "APP_DIR='$APP_DIR' PROCESS='$PROCESS' bash -s" <<'REMOTE'
set -euo pipefail
# Guard against deploying to the wrong machine (the old server was retired on 18 Nov 2026 and its app folder renamed):
# only a host that already runs Signalbase from APP_DIR is deployed to.
if [ ! -d "$APP_DIR/.git" ]; then
  echo "✘ $APP_DIR tidak ada di $(hostname) ($(hostname -I | awk '{print $1}')). Server Signalbase sekarang 161.97.179.203: periksa DEPLOY_HOST di .env.deploy." >&2
  exit 1
fi
cd "$APP_DIR"
git fetch -q origin main
git reset -q --hard origin/main
echo "▸ $(git log --oneline -1)"
npm ci --no-audit --no-fund --loglevel=error
npx prisma generate >/dev/null
# yt-dlp for the server copy of TikTok videos (src/lib/server/videoFile.ts), in its own venv outside the app folder.
# Updated on every deploy: TikTok changes often and an old yt-dlp stops working. A failure here never stops the deploy.
{ [ -d /opt/yt-dlp ] || python3 -m venv /opt/yt-dlp; } \
  && /opt/yt-dlp/bin/pip -q install -U "yt-dlp[default,curl-cffi]" >/dev/null 2>&1 \
  && ln -sf /opt/yt-dlp/bin/yt-dlp /usr/local/bin/yt-dlp \
  && echo "▸ yt-dlp $(yt-dlp --version)" || echo "⚠ yt-dlp tidak terpasang: video TikTok tanpa salinan server"

active=$(cat .next-active 2>/dev/null || echo .next)
next=$([ "$active" = .next-a ] && echo .next-b || echo .next-a)
echo "▸ build → $next (live stays on $active)"
# Type files from earlier builds (both slots are in tsconfig) still name pages that were moved or removed and would fail
# the type check; they are only for checking, never served, and the build writes them again.
rm -rf .next*/types
NODE_ENV=production NEXT_DIST_DIR="$next" npm run build

# Database changes come after the build, so the live app is on the old schema for as short a time as possible.
# prisma/sql/*.sql: renames that `db push` cannot do without dropping data; each file is safe to run again.
for f in prisma/sql/*.sql; do
  [ -e "$f" ] || continue
  echo "▸ sql $f"
  npx prisma db execute --file "$f" --schema prisma/schema.prisma >/dev/null
done
npx prisma db push --skip-generate

# Node runs directly under PM2 (not through npm or the tsx CLI, which start it as a child process), so PM2 watches the
# process that holds the memory and --max-memory-restart actually applies.
start_worker() { # name, script, memory limit
  pm2 start "$(command -v node)" --name "$1" --cwd "$APP_DIR" --max-memory-restart "$3" \
    -- --env-file=.env --import tsx "$2" >/dev/null
}
switch_to() {
  pm2 describe "$PROCESS" >/dev/null 2>&1 \
    && NEXT_DIST_DIR="$1" pm2 restart "$PROCESS" --update-env >/dev/null \
    || NEXT_DIST_DIR="$1" MALLOC_ARENA_MAX=2 pm2 start "$(command -v node)" --name "$PROCESS" --cwd "$APP_DIR" \
      --max-memory-restart 2G -- node_modules/next/dist/bin/next start -p 3720 -H 127.0.0.1 >/dev/null
  # AI categorisation worker: start it the first time, restart it afterwards.
  pm2 describe signalbase-classifier >/dev/null 2>&1 \
    && pm2 restart signalbase-classifier --update-env >/dev/null \
    || MALLOC_ARENA_MAX=2 start_worker signalbase-classifier scripts/classifier.ts 1G
  # AI labelling worker, its own process. Exactly one instance: two would pay for the same posts twice.
  pm2 describe signalbase-label-ai >/dev/null 2>&1 \
    && pm2 restart signalbase-label-ai --update-env >/dev/null \
    || MALLOC_ARENA_MAX=2 start_worker signalbase-label-ai scripts/label-ai.ts 1G
  # Media visual worker and the local analysis services (set up once on the server, see docs teknis Deployment).
  # The issue clustering service (signalbase-klaster) is left running: a restart drops its embedding cache and cuts a run
  # in progress. Restart it by hand only after scripts/clustering/cluster_service.py changes.
  # Restarted without --update-env so the service keeps its model folder and port.
  for p in signalbase-media signalbase-media-ai signalbase-media-asr; do pm2 describe "$p" >/dev/null 2>&1 && pm2 restart "$p" >/dev/null; done
  true
}
healthy() {
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    [ "$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3720/login)" = 200 ] && return 0
    sleep 3
  done
  return 1
}

switch_to "$next"
if healthy; then
  echo "$next" > .next-active
  pm2 save >/dev/null
  # The very first switch leaves the old in-place build behind; it is no longer served.
  [ "$active" = .next ] && rm -rf .next
  echo "✔ Running on $next (login page 200)"
else
  echo "✘ New build did not answer; switching back to $active"
  pm2 logs "$PROCESS" --lines 30 --nostream || true
  switch_to "$active"
  healthy && echo "↺ Back on $active" || echo "✘ Previous build does not answer either"
  exit 1
fi
REMOTE
