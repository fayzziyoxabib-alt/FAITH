#!/usr/bin/env bash
# Puts one commit of FAITH live on this server without downtime. Run as root by
# .github/workflows/deploy.yml, which has already cloned the commit into /opt/faith/repo and left
# ENV_FILE and the nginx settings in /opt/faith/incoming.
#
#   deploy.sh <domain> <commit>
#
# 1. Build the image while the old release keeps serving.
# 2. Start the new release next to the old one (blue / green) and wait until it is healthy.
# 3. Point nginx at it and check the site from outside the containers.
# 4. Only then stop the old release. A failure at any step leaves the old release serving.
set -Eeuo pipefail

DOMAIN=${1:?domain}
SHA=${2:?commit}
ROOT=${FAITH_ROOT:-/opt/faith}
HERE="$ROOT/repo/infrastructure/deploy"
SUBNET=172.30.77.0/24
APP_UID=10001
export DOMAIN TAG=${SHA:0:12}

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

mkdir -p "$ROOT"/{env,nginx/conf.d,letsencrypt,acme}
chmod 700 "$ROOT/env"
exec 9>"$ROOT/deploy.lock"
flock -n 9 || die 'another deploy is running on this server'

CURRENT=$(cat "$ROOT/current" 2>/dev/null || true)
if [ "$CURRENT" = blue ]; then COLOR=green; else COLOR=blue; fi

address() { # address <api|web> <color>
  case "$1-$2" in
    api-blue) echo 172.30.77.11 ;; web-blue) echo 172.30.77.12 ;;
    api-green) echo 172.30.77.21 ;; web-green) echo 172.30.77.22 ;;
  esac
}

app() { # app <color> <compose arguments>
  local color=$1; shift
  COLOR=$color API_IP=$(address api "$color") WEB_IP=$(address web "$color") ENV_PATH="$ROOT/env/$color.env" \
    docker compose -p "faith-$color" -f "$HERE/compose.app.yml" "$@"
}
edge() { docker compose -p faith-edge --project-directory "$ROOT" -f "$HERE/compose.edge.yml" "$@"; }
running() { [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ]; }
has_cert() { [ -s "$ROOT/letsencrypt/live/faith/fullchain.pem" ]; }

STARTED=false SWITCHED=false DONE=false
on_exit() {
  local code=$?
  set +e
  if ! $DONE && $STARTED; then
    if $SWITCHED && [ -d "$ROOT/nginx/previous" ]; then
      say "going back to $CURRENT"
      install_nginx "$ROOT/nginx/previous"
      sleep 3
    fi
    say "removing the failed release ($COLOR)"
    app "$COLOR" down --timeout 10
    [ -n "$CURRENT" ] && say "$CURRENT is still serving"
  fi
  rm -f "$ROOT/incoming/env"
  exit "$code"
}
trap on_exit EXIT

# --- nginx ---------------------------------------------------------------------------------------

# Writes the settings for one color into nginx/staged and has nginx itself check them.
stage_nginx() { # stage_nginx <color>
  local dir="$ROOT/nginx/staged"
  rm -rf "$dir" && mkdir -p "$dir"
  cp "$ROOT/incoming/http.conf" "$dir/"
  if has_cert; then
    cp "$ROOT/incoming/https.conf" "$dir/"
    cat > "$dir/upstream.conf" <<EOF
upstream faith_api { server $(address api "$1"):4000; keepalive 32; }
upstream faith_web { server $(address web "$1"):3000; keepalive 32; }
EOF
  fi
  docker run --rm -v "$dir:/etc/nginx/conf.d:ro" -v "$ROOT/letsencrypt:/etc/letsencrypt:ro" nginx:1.28-alpine nginx -t \
    || die 'nginx refuses its settings (the nginx part of deploy.yml); nothing was changed'
}
# Copies a folder of settings over the live one. nginx reloads without dropping a connection.
install_nginx() { # install_nginx <folder>
  local f
  cp "$1"/*.conf "$ROOT/nginx/conf.d/"
  for f in "$ROOT"/nginx/conf.d/*.conf; do [ -e "$1/${f##*/}" ] || rm -f "$f"; done
  if running faith-nginx; then docker exec faith-nginx nginx -s reload; fi
  edge up -d nginx
}

# --- 0. the server -------------------------------------------------------------------------------

if ! command -v docker >/dev/null; then
  say 'installing Docker'
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die 'Docker Compose v2 is missing: install the docker-compose-plugin package'
docker info >/dev/null 2>&1 || die 'Docker is installed but not running'

if ! running faith-nginx; then
  busy=$(ss -ltnpH '( sport = :80 or sport = :443 )' || true)
  if [ -n "$busy" ]; then
    printf '%s\n' "$busy" | grep -oE '"[^"]+"' | sort -u >&2 || true
    die 'port 80 or 443 is taken by the program above; stop it first (for example: systemctl disable --now nginx)'
  fi
fi
if ! has_cert && ! getent ahostsv4 "$DOMAIN" >/dev/null; then
  die "$DOMAIN has no address in DNS yet: add an A record with this server's IP, then run the deploy again"
fi
free=$(df --output=avail -BG "$ROOT" | tail -1 | tr -dc 0-9)
[ "$free" -ge 8 ] || die "only $free GB of disk left; a build needs 8 GB"

# --- 1. settings and image -----------------------------------------------------------------------

say 'checking ENV_FILE'
docker run --rm -v "$ROOT/incoming/env:/in/env:ro" -v "$HERE/check-env.mjs:/in/check-env.mjs:ro" -v "$ROOT/env:/out" \
  node:24-bookworm-slim node /in/check-env.mjs /in/env /out || die 'fix the ENV_FILE secret and run the deploy again'
setting() { sed -n "s/^$1=//p" "$ROOT/env/settings"; }
export POSTGRES_USER POSTGRES_DB
POSTGRES_USER=$(setting POSTGRES_USER) POSTGRES_DB=$(setting POSTGRES_DB)
# PostgreSQL reads its password as its own user; the folder itself is closed to everyone but root.
chmod 444 "$ROOT/env/db-password"

say "building faith:$TAG"
docker build -f "$ROOT/repo/infrastructure/docker/Dockerfile" -t "faith:$TAG" --label "faith.commit=$SHA" \
  --build-arg "NEXT_PUBLIC_SITE_URL=https://$DOMAIN" \
  --build-arg "MEDIA_ORIGIN=wss://$DOMAIN $(setting MEDIA_ORIGIN)" \
  "$ROOT/repo" || die 'the build failed; the running release was not touched'

# --- 2. the new release, next to the old one -----------------------------------------------------

docker network inspect faith >/dev/null 2>&1 || docker network create --subnet "$SUBNET" faith >/dev/null
docker volume create faith_storage >/dev/null
docker volume create faith_pgdata >/dev/null
if [ "$(setting DB_LOCAL)" = true ]; then
  say 'database'
  edge --profile db up -d --wait db || die 'PostgreSQL did not start'
fi

say "starting $COLOR"
app "$COLOR" down --timeout 10 >/dev/null 2>&1 || true
install -m 0400 -o "$APP_UID" "$ROOT/incoming/env" "$ROOT/env/$COLOR.env"
STARTED=true
app "$COLOR" up -d

logs() { app "$COLOR" logs --no-color --tail 60 "$1" 2>&1 | sed -E 's#(://[^:/@ ]*:)[^@ ]+@#\1***@#g' >&2; }
wait_healthy() { # wait_healthy <service> <seconds>
  local id state end=$((SECONDS + $2))
  id=$(app "$COLOR" ps -aq "$1")
  while [ $SECONDS -lt $end ]; do
    state=$(docker inspect -f '{{.State.Status}} {{.RestartCount}} {{.State.Health.Status}}' "$id")
    case "$state" in
      'running 0 healthy') echo "$1 is healthy"; return 0 ;;
      'running 0 starting') sleep 2 ;;
      *) logs "$1"; die "$1 did not start ($state)" ;;
    esac
  done
  logs "$1"; die "$1 was not healthy within $2 seconds"
}
wait_healthy api 900
wait_healthy web 180
# A real page, drawn from the new API and the database.
app "$COLOR" exec -T web node -e "fetch('http://127.0.0.1:3000/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
  || { logs web; die 'the new home page does not open'; }

# --- 3. certificate and switch -------------------------------------------------------------------

names=(-d "$DOMAIN")
if getent ahostsv4 "www.$DOMAIN" >/dev/null; then names+=(-d "www.$DOMAIN"); fi
if ! has_cert || { [ ${#names[@]} -gt 2 ] && ! openssl x509 -in "$ROOT/letsencrypt/live/faith/fullchain.pem" -noout -ext subjectAltName | grep -q "DNS:www.$DOMAIN"; }; then
  say 'certificate'
  if ! has_cert; then stage_nginx "$COLOR"; install_nginx "$ROOT/nginx/staged"; sleep 2; fi
  if ! docker run --rm -v "$ROOT/letsencrypt:/etc/letsencrypt" -v "$ROOT/acme:/var/www/certbot" certbot/certbot certonly \
    --webroot -w /var/www/certbot --cert-name faith "${names[@]}" --expand --non-interactive --agree-tos --register-unsafely-without-email; then
    has_cert || die "Let's Encrypt could not reach http://$DOMAIN on this server: check the A record and that ports 80 and 443 are open"
    echo 'the certificate was not extended to www; keeping the current one'
  fi
fi

say "switching nginx to $COLOR"
rm -rf "$ROOT/nginx/previous"
if [ -n "$CURRENT" ]; then cp -r "$ROOT/nginx/conf.d" "$ROOT/nginx/previous"; fi
stage_nginx "$COLOR"
SWITCHED=true
install_nginx "$ROOT/nginx/staged"
edge up -d certbot

check() { curl -fsS -o /dev/null --max-time 20 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN$1"; }
sleep 2
ok=false
for _ in 1 2 3 4 5 6; do
  if check /api/v1/health && check /; then ok=true; break; fi
  sleep 3
done
$ok || { logs web; die "https://$DOMAIN does not answer through nginx"; }
echo "$COLOR" > "$ROOT/current"
DONE=true

# --- 4. clean up ---------------------------------------------------------------------------------

if [ -n "$CURRENT" ]; then
  say "stopping $CURRENT"
  sleep 10 # requests already under way finish on the old release
  app "$CURRENT" down --timeout 30 || true
fi
# Keep this image and the one before it.
docker image ls faith --format '{{.Tag}}' | awk 'NR > 2' | while read -r old; do docker image rm "faith:$old" >/dev/null 2>&1 || true; done
docker builder prune -f --filter until=336h >/dev/null 2>&1 || true

say "https://$DOMAIN now runs $TAG ($COLOR)"
