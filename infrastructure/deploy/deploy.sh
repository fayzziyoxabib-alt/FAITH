#!/usr/bin/env bash
# Puts one commit of FAITH live on this server without downtime. Run as root by
# .github/workflows/deploy.yml, which has already cloned the commit into /opt/faith/repo and left
# ENV_FILE and the nginx settings in /opt/faith/incoming.
#
#   deploy.sh <domain> <commit> [go-live]
#
# Until the site has gone live here, a deploy is a trial: the containers run and are checked, on a
# database of their own, reachable from this server only. nginx and the domain are left alone.
# `go-live` (a tick box under Actions > Deploy > Run workflow) gets the certificate, starts on the
# real database and opens the domain; every later deploy then goes live by itself.
#
# 1. Build the image while the old release keeps serving.
# 2. Start the new release next to the old one (blue / green) and wait until it is healthy.
# 3. Point nginx at it and check the site from outside the containers.
# 4. Only then stop the old release. A failure at any step leaves the old release serving.
#
# nginx is the server's own and may serve other sites. FAITH adds one file to its settings,
# zz-faith.conf, has nginx check the whole before every reload, and takes the file back if it objects.
set -Eeuo pipefail

DOMAIN=${1:?domain}
SHA=${2:?commit}
GO=${3:-}
ROOT=${FAITH_ROOT:-/opt/faith}
HERE="$ROOT/repo/infrastructure/deploy"
ACME=/var/www/faith-acme
APP_UID=10001
export DOMAIN TAG=${SHA:0:12} PATH=/usr/local/sbin:/usr/sbin:/sbin:$PATH

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

mkdir -p "$ROOT"/{env,nginx,letsencrypt}
chmod 700 "$ROOT/env"
exec 9>"$ROOT/deploy.lock"
flock -n 9 || die 'another deploy is running on this server'

CURRENT=$(cat "$ROOT/current" 2>/dev/null || true)
if [ "$CURRENT" = blue ]; then COLOR=green; else COLOR=blue; fi
if [ -e "$ROOT/live" ] || [ "$GO" = go-live ]; then LIVE=true; else LIVE=false; fi

port() { # port <api|web> <color>
  case "$1-$2" in
    api-blue) echo 18401 ;; web-blue) echo 18301 ;;
    api-green) echo 18402 ;; web-green) echo 18302 ;;
  esac
}

app() { # app <color> <compose arguments>
  local color=$1 files=(-f "$HERE/compose.app.yml"); shift
  $LIVE || files+=(-f "$HERE/compose.trial.yml")
  COLOR=$color API_LOCAL_PORT=$(port api "$color") WEB_LOCAL_PORT=$(port web "$color") ENV_PATH="$ROOT/env/$color.env" \
    docker compose -p "faith-$color" "${files[@]}" "$@"
}
has_cert() { [ -s "$ROOT/letsencrypt/live/faith/fullchain.pem" ]; }

STARTED=false SWITCHED=false DONE=false
on_exit() {
  local code=$?
  set +e
  if ! $DONE && $SWITCHED; then
    say 'putting the nginx settings back as they were'
    restore_nginx
    sleep 3
  fi
  if ! $DONE && $STARTED; then
    say "removing the failed release ($COLOR)"
    app "$COLOR" down --timeout 10
    [ -n "$CURRENT" ] && say "$CURRENT is still serving"
  fi
  rm -f "$ROOT/incoming/env"
  exit "$code"
}
trap on_exit EXIT

# --- nginx ---------------------------------------------------------------------------------------

# The folder of site files this nginx reads, whoever set it up (Debian, nginx.org, a hosting panel).
# The one read last comes first, and the file is named zz-: a name no site claims goes to the site
# nginx reads first, and that must stay the one it was.
site_folder() {
  local all dir pattern
  all=$(nginx -T 2>/dev/null)
  for pattern in 'sites-enabled/\*(\.conf)?' 'conf\.d/\*\.conf' 'vhost/nginx/\*\.conf'; do
    dir=$(grep -oE "^[[:space:]]*include[[:space:]]+[^;#]*$pattern;" <<<"$all" | head -1 | sed -E 's/^[[:space:]]*include[[:space:]]+//; s#/[^/]*;$##') || true
    if [ -n "$dir" ]; then
      case "$dir" in /*) ;; *) dir="/etc/nginx/$dir" ;; esac
      if [ -d "$dir" ]; then echo "$dir"; return 0; fi
    fi
  done
  return 1
}
# Puts FAITH's settings for one color in place. The other sites keep working whatever happens:
# nginx checks everything together first, and is reloaded, never restarted.
install_nginx() { # install_nginx <color>
  local result
  {
    cat "$ROOT/incoming/http.conf"
    if has_cert; then
      printf '\nupstream faith_api { server 127.0.0.1:%s; keepalive 32; }\n' "$(port api "$1")"
      printf 'upstream faith_web { server 127.0.0.1:%s; keepalive 32; }\n' "$(port web "$1")"
      cat "$ROOT/incoming/https.conf"
    fi
  } > "$ROOT/nginx/next.conf"
  # Older versions switch HTTP/2 on per port, for every site at once: there it stays as they have it.
  if ! printf '1.25.1\n%s\n' "$NGINX_VERSION" | sort -CV; then sed -i '/^ *http2 on;$/d' "$ROOT/nginx/next.conf"; fi
  if [ ! -s /proc/net/if_inet6 ]; then sed -i '/listen \[::\]/d' "$ROOT/nginx/next.conf"; fi
  SWITCHED=true
  cp "$ROOT/nginx/next.conf" "$SITE"
  if ! result=$(nginx -t 2>&1); then
    printf '%s\n' "$result" >&2
    die 'nginx refuses the FAITH settings'
  fi
  if grep -q "conflicting server name \"\(www\.\)\?$DOMAIN\"" <<<"$result"; then
    die "another site on this server already uses the name $DOMAIN: remove it from that site's server_name"
  fi
  nginx -s reload
}
restore_nginx() {
  if [ -e "$ROOT/nginx/previous.conf" ]; then cp "$ROOT/nginx/previous.conf" "$SITE"; else rm -f "$SITE"; fi
  if nginx -t 2>/dev/null; then nginx -s reload; fi
}

# --- 0. the server -------------------------------------------------------------------------------

if ! command -v docker >/dev/null; then
  say 'installing Docker'
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die 'Docker Compose v2 is missing: install the docker-compose-plugin package'
docker info >/dev/null 2>&1 || die 'Docker is installed but not running'

if $LIVE; then
  if ! command -v nginx >/dev/null; then
    busy=$(ss -ltnpH '( sport = :80 or sport = :443 )' || true)
    if [ -n "$busy" ]; then
      printf '%s\n' "$busy" | grep -oE '"[^"]+"' | sort -u >&2 || true
      die 'port 80 or 443 is taken by the program above, which is not nginx'
    fi
    say 'installing nginx'
    apt-get update -qq && apt-get install -y -qq nginx
    systemctl enable --now nginx
  fi
  nginx -t 2>/dev/null || die "the server's nginx settings already have a mistake (see: nginx -t). Nothing was changed"
  NGINX_VERSION=$(nginx -v 2>&1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)
  SITE="$(site_folder)/zz-faith.conf" || die 'cannot tell where this nginx keeps its sites (no conf.d or sites-enabled)'
  mkdir -p "$ACME" /var/cache/faith-nginx
  chmod 755 "$ACME"
  rm -f "$ROOT/nginx/previous.conf"
  if [ -e "$SITE" ]; then cp "$SITE" "$ROOT/nginx/previous.conf"; fi
fi

# Whether a name leads to this very server.
points_here() {
  local ip
  for ip in $(getent ahostsv4 "$1" | awk '{ print $1 }' | sort -u); do
    case " $(hostname -I) 127.0.0.1 " in *" $ip "*) return 0 ;; esac
  done
  return 1
}
if $LIVE && [ ! -e "$ROOT/live" ] && ! points_here "$DOMAIN"; then
  die "$DOMAIN does not lead to this server yet: its A record must hold this server's IP. Run the deploy without go-live until it does"
fi
free=$(df --output=avail -BG "$ROOT" | tail -1 | tr -dc 0-9)
[ "$free" -ge 8 ] || die "only $free GB of disk left; a build needs 8 GB"
# A build that runs out of memory could take the server's other sites down with it.
memory=$(awk '/^(MemAvailable|SwapFree):/ { kb += $2 } END { print int(kb / 1024) }' /proc/meminfo)
[ "$memory" -ge 3000 ] || die "only $memory MB of memory and swap are free; a build needs 3000 MB. Add swap or memory first"

# --- 1. settings and image -----------------------------------------------------------------------

say 'checking ENV_FILE'
docker run --rm -v "$ROOT/incoming/env:/in/env:ro" -v "$HERE/check-env.mjs:/in/check-env.mjs:ro" -v "$ROOT/env:/out" \
  node:24-bookworm-slim node /in/check-env.mjs /in/env /out "$($LIVE || echo trial)" || die 'fix the ENV_FILE secret and run the deploy again'
setting() { sed -n "s/^$1=//p" "$ROOT/env/settings"; }
export POSTGRES_USER POSTGRES_DB DB_PASSWORD_PATH="$ROOT/env/db-password"
POSTGRES_USER=$(setting POSTGRES_USER) POSTGRES_DB=$(setting POSTGRES_DB)
# PostgreSQL reads its password as its own user; the folder itself is closed to everyone but root.
chmod 444 "$ROOT/env/db-password"

if $LIVE; then
  names=(-d "$DOMAIN")
  if points_here "www.$DOMAIN"; then names+=(-d "www.$DOMAIN"); fi
  if ! has_cert || { [ ${#names[@]} -gt 2 ] && ! openssl x509 -in "$ROOT/letsencrypt/live/faith/fullchain.pem" -noout -ext subjectAltName | grep -q "DNS:www.$DOMAIN"; }; then
    say 'certificate'
    if ! has_cert; then install_nginx "$COLOR"; sleep 2; fi
    if ! docker run --rm -v "$ROOT/letsencrypt:/etc/letsencrypt" -v "$ACME:/var/www/certbot" certbot/certbot certonly \
      --webroot -w /var/www/certbot --cert-name faith "${names[@]}" --expand --non-interactive --agree-tos --register-unsafely-without-email; then
      has_cert || die "Let's Encrypt could not reach http://$DOMAIN on this server: check the A record and that ports 80 and 443 are open"
      echo 'the certificate was not extended to www; keeping the current one'
    fi
  fi
fi

say "building faith:$TAG"
docker build -f "$ROOT/repo/infrastructure/docker/Dockerfile" -t "faith:$TAG" --label "faith.commit=$SHA" \
  --build-arg "NEXT_PUBLIC_SITE_URL=https://$DOMAIN" \
  --build-arg "MEDIA_ORIGIN=wss://$DOMAIN $(setting MEDIA_ORIGIN)" \
  "$ROOT/repo" || die 'the build failed; the running release was not touched'

# --- 2. the new release, next to the old one -----------------------------------------------------

docker network inspect faith >/dev/null 2>&1 || docker network create faith >/dev/null
docker volume create faith_storage >/dev/null
start_db() { # start_db <container> <host name> <volume>
  say 'database'
  docker volume create "$3" >/dev/null
  DB_NAME=$1 DB_HOST=$2 DB_VOLUME=$3 docker compose -p "$1" -f "$HERE/compose.db.yml" up -d --wait || die 'PostgreSQL did not start'
}
if ! $LIVE; then
  [ -s "$ROOT/env/trial-password" ] || openssl rand -hex 24 > "$ROOT/env/trial-password"
  chmod 444 "$ROOT/env/trial-password"
  export POSTGRES_USER=faith POSTGRES_DB=faith DB_PASSWORD_PATH="$ROOT/env/trial-password"
  export TRIAL_DATABASE_URL="postgresql://faith:$(cat "$ROOT/env/trial-password")@faith-trial-db:5432/faith"
  # Always from the newest backup: a trial then shows whether going live would work with today's data.
  docker rm -f faith-trial-db >/dev/null 2>&1 || true
  docker volume rm faith_trial_pgdata >/dev/null 2>&1 || true
  start_db faith-trial-db faith-trial-db faith_trial_pgdata
else
  if [ ! -e "$ROOT/live" ] && [ -n "$CURRENT" ]; then
    # Nobody could reach the trial, so its copy of the data goes; the real database starts from the
    # newest backup, not from the trial's older one.
    say 'ending the trial'
    app "$CURRENT" down --timeout 10
    docker rm -f faith-trial-db >/dev/null 2>&1 || true
    docker volume rm faith_trial_pgdata >/dev/null 2>&1 || true
    rm -f "$ROOT/current"
    CURRENT=''
  fi
  if [ "$(setting DB_LOCAL)" = true ]; then start_db faith-db postgres faith_pgdata; fi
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
app "$COLOR" logs --no-color api 2>&1 | grep -oE '\[restore\] .*' || true
wait_healthy web 180
# A real page, drawn from the new API and the database.
app "$COLOR" exec -T web node -e "fetch('http://127.0.0.1:3000/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
  || { logs web; die 'the new home page does not open'; }

# --- 3. switch -------------------------------------------------------------------------------------

check() { curl -fsS -o /dev/null --max-time 20 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN$1"; }
if $LIVE; then
  say "switching nginx to $COLOR"
  install_nginx "$COLOR"

  sleep 2
  ok=false
  for _ in 1 2 3 4 5 6; do
    if check /api/v1/health && check /; then ok=true; break; fi
    sleep 3
  done
  $ok || { logs web; die "https://$DOMAIN does not answer through nginx"; }
  touch "$ROOT/live"
else
  curl -fsS -o /dev/null --max-time 20 "http://127.0.0.1:$(port web "$COLOR")/" || die 'the site does not answer on this server'
  curl -fsS -o /dev/null --max-time 20 "http://127.0.0.1:$(port api "$COLOR")/v1/health" || die 'the API does not answer on this server'
fi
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
if ! $LIVE; then
  say "FAITH $TAG runs on this server ($COLOR): site 127.0.0.1:$(port web "$COLOR"), API 127.0.0.1:$(port api "$COLOR")"
  if points_here "$DOMAIN"; then echo "$DOMAIN leads here now: run Deploy with go-live ticked to open the site."
  else echo "$DOMAIN does not lead to this server yet, so the site is not open to visitors."; fi
  exit 0
fi
# Once a week: renew the certificate when it is due, and let nginx read it again.
cat > /etc/cron.d/faith-certificate <<EOF
PATH=$PATH
17 4 * * 1 root docker run --rm -v $ROOT/letsencrypt:/etc/letsencrypt -v $ACME:/var/www/certbot certbot/certbot renew --webroot -w /var/www/certbot --quiet && nginx -t -q && nginx -s reload
EOF

say "https://$DOMAIN now runs $TAG ($COLOR)"
