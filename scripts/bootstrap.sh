#!/usr/bin/env bash
# Countersign infrastructure bootstrap. Safe to re-run.
# Checks prerequisites, writes .env, creates the database, installs deps,
# runs migrations, and seeds demo data.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

say() { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

say "Checking prerequisites"
command -v node >/dev/null || die "Node 20+ required (brew install node)"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || die "Node 20+ required, found $(node -v)"
command -v pnpm >/dev/null || { say "Installing pnpm via corepack"; corepack enable && corepack prepare pnpm@10.28.0 --activate; }
for tool in tesseract pdftoppm minio; do
  command -v "$tool" >/dev/null || echo "note: $tool not found. OCR needs tesseract and poppler; tests need minio (brew install tesseract poppler minio)"
done
command -v psql >/dev/null || die "Postgres client required (brew install postgresql@16 && brew services start postgresql@16)"

say "Writing .env"
if [ ! -f .env ]; then
  cp .env.example .env
  SECRET="$(openssl rand -hex 32)"
  # portable in-place edit (macOS + Linux)
  sed -i.bak "s|^SESSION_SECRET=.*|SESSION_SECRET=${SECRET}|" .env && rm -f .env.bak
  echo "created .env with a fresh SESSION_SECRET"
else
  echo ".env exists, leaving it alone"
fi
if ! grep -q "^FILE_ENCRYPTION_KEY=." .env; then
  KEY="$(openssl rand -base64 32)"
  if grep -q "^FILE_ENCRYPTION_KEY=" .env; then
    sed -i.bak "s|^FILE_ENCRYPTION_KEY=.*|FILE_ENCRYPTION_KEY=${KEY}|" .env && rm -f .env.bak
  else
    printf '\nFILE_ENCRYPTION_KEY=%s\n' "$KEY" >> .env
  fi
  echo "added a FILE_ENCRYPTION_KEY to .env"
fi
ln -sf ../../.env apps/api/.env

set -a; . ./.env; set +a

say "Creating database (skips if present)"
DB_NAME="$(echo "$DATABASE_URL" | sed -E 's|.*/([^/?]+).*|\1|')"
DB_USER="$(echo "$DATABASE_URL" | sed -E 's|postgresql://([^:]+):.*|\1|')"
DB_PASS="$(echo "$DATABASE_URL" | sed -E 's|postgresql://[^:]+:([^@]+)@.*|\1|')"
ADMIN_PSQL="psql -d postgres -v ON_ERROR_STOP=1 -tA"
if ! $ADMIN_PSQL -c "select 1" >/dev/null 2>&1; then ADMIN_PSQL="sudo -u postgres psql -v ON_ERROR_STOP=1 -tA"; fi
$ADMIN_PSQL -c "select 1 from pg_roles where rolname='${DB_USER}'" | grep -q 1 \
  || $ADMIN_PSQL -c "create user ${DB_USER} with password '${DB_PASS}' createdb"
$ADMIN_PSQL -c "select 1 from pg_database where datname='${DB_NAME}'" | grep -q 1 \
  || $ADMIN_PSQL -c "create database ${DB_NAME} owner ${DB_USER}"

say "Installing dependencies"
pnpm install

say "Building core package"
pnpm --filter @countersign/core build

say "Running migrations"
pnpm --filter @countersign/api exec prisma migrate deploy
pnpm --filter @countersign/api exec prisma generate

say "Seeding demo data"
pnpm db:seed

say "Done. Start everything with: pnpm dev"
echo "  Web: ${WEB_ORIGIN}"
echo "  API: http://localhost:${API_PORT}"
