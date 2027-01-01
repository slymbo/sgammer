#!/usr/bin/env bash
# Deploys one SGAMMER environment on this server (docs/deployment.md#automatic-deploys).
# GitHub Actions copies the files and runs this as the deploy user:
#
#   deploy.sh <staging|production> <image> <tag> [registry user] < input
#
# Standard input (never the command line, so nothing shows up in "ps"):
#   line 1: registry token (empty: no login, for a public image or a test)
#   line 2: the domain (GitHub secret SGAMMER_DOMAIN); empty keeps the one in proxy/.env
#   line 3: "user:password" to protect this site (STAGING_BASIC_AUTH / PRODUCTION_BASIC_AUTH), or
#           empty for none. Only a bcrypt hash is stored.
#   then:   game settings, one KEY=VALUE per line (GitHub variables, filtered by settings.list). If
#           there are any, they replace settings.env; if none, settings.env is left as it is.
#
# Layout (SGAMMER_ROOT, default /opt/apps/sgammer):
#   proxy/        compose.yml, Caddyfile, .env (DOMAIN), auth/   HTTPS for both sites
#   staging/      compose.yml, .env, settings.env                https://DOMAIN/staging/
#   production/   compose.yml, .env, settings.env                https://DOMAIN/
set -euo pipefail

env_name=${1:-}
image=${2:-}
tag=${3:-}
registry_user=${4:-}
root=${SGAMMER_ROOT:-/opt/apps/sgammer}

fail() { echo "deploy: $*" >&2; exit 1; }
step() { echo "==> $*"; }

[[ $env_name == staging || $env_name == production ]] || fail "first argument must be staging or production"
[[ $image =~ ^[a-z0-9._/:-]+$ ]] || fail "image name missing or invalid: '$image'"
[[ $tag =~ ^[A-Za-z0-9._-]+$ ]] || fail "image tag missing or invalid: '$tag'"
dir="$root/$env_name"
[[ -f $dir/compose.yml ]] || fail "$dir/compose.yml is missing (copied by the workflow)"
[[ -f $root/settings.list ]] || fail "$root/settings.list is missing (copied by the workflow)"

set_value() {
  local key=$1 value=$2 file=$3
  touch "$file"; chmod 600 "$file"
  if grep -q "^$key=" "$file"; then sed -i "s|^$key=.*|$key=$value|" "$file"; else printf '%s=%s\n' "$key" "$value" >> "$file"; fi
}
get_value() { grep -s "^$1=" "$2" | cut -d= -f2- || true; }

token="" domain="" basic_auth=""
settings=()
if [[ ! -t 0 ]]; then
  IFS= read -r token || true
  IFS= read -r domain || true
  IFS= read -r basic_auth || true
  while IFS= read -r line; do [[ -n $line ]] && settings+=("$line"); done
fi

# ── environment .env: made once, secrets never change afterwards ──
env_file="$dir/.env"
set_value COMPOSE_PROJECT_NAME "sgammer-$env_name" "$env_file"
if [[ $env_name == staging ]]; then set_value BASE_PATH /staging "$env_file"; else set_value BASE_PATH "" "$env_file"; fi
if [[ -z $(get_value DB_PASSWORD "$env_file") ]]; then
  set_value DB_PASSWORD "$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')" "$env_file"
  echo "deploy: made the database password (DB_PASSWORD in $env_file)"
fi
if [[ -z $(get_value JWT_SECRET "$env_file") ]]; then
  set_value JWT_SECRET "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" "$env_file"
  echo "deploy: made the session secret (JWT_SECRET in $env_file)"
fi

# ── game settings from GitHub variables ──
if (( ${#settings[@]} )); then
  tmp="$dir/settings.env.new"
  : > "$tmp"; chmod 600 "$tmp"
  for line in "${settings[@]}"; do
    key=${line%%=*} value=${line#*=}
    grep -qx "$key" <(grep -v '^#' "$root/settings.list") || fail "setting $key is not allowed (deploy/settings.list)"
    [[ $value =~ ^[A-Za-z0-9._-]{1,32}$ ]] || fail "setting $key has an invalid value"
    printf '%s=%s\n' "$key" "$value" >> "$tmp"
  done
  mv "$tmp" "$dir/settings.env"
  echo "deploy: $env_name settings from GitHub: $(cut -d= -f1 "$dir/settings.env" | paste -sd' ')"
else
  touch "$dir/settings.env"
fi

# ── proxy ──
step "Network sgammer-edge"
docker network inspect sgammer-edge >/dev/null 2>&1 || docker network create sgammer-edge >/dev/null

proxy_env="$root/proxy/.env"
if [[ -n $domain ]]; then
  [[ $domain =~ ^[A-Za-z0-9.-]+$ ]] || fail "the SGAMMER_DOMAIN secret is not a domain name"
  set_value DOMAIN "$domain" "$proxy_env"
fi
domain=$(get_value DOMAIN "$proxy_env")
[[ -n $domain ]] || fail "no domain: set the GitHub secret SGAMMER_DOMAIN (or DOMAIN in $proxy_env)"

if [[ -n $token ]]; then
  step "Sign in to ${image%%/*}"
  printf '%s' "$token" | docker login "${image%%/*}" -u "${registry_user:-deploy}" --password-stdin >/dev/null
  trap 'docker logout "${image%%/*}" >/dev/null 2>&1 || true' EXIT
fi

step "Proxy (HTTPS)"
(
  cd "$root/proxy"
  mkdir -p auth
  if ! docker compose ps --status running --format '{{.Service}}' 2>/dev/null | grep -qx proxy; then
    # Another web server already on 80/443 (for example another project's proxy): say so clearly.
    ports="$(get_value HTTP_PORT .env | grep . || echo 80)|$(get_value HTTPS_PORT .env | grep . || echo 443)"
    if ss -ltnH 2>/dev/null | awk '{print $4}' | grep -qE "[:.]($ports)\$"; then
      fail "ports ${ports/|//} are already used by another program on this server (docs/deployment.md#sharing-a-server)"
    fi
  fi
  docker compose up -d --quiet-pull

  # Site password (HTTP basic auth, like .htaccess). /api/health stays open for the deploy check.
  auth_file="auth/$env_name.caddy"
  if [[ -n $basic_auth ]]; then
    user=${basic_auth%%:*} password=${basic_auth#*:}
    [[ $basic_auth == *:* && $user =~ ^[A-Za-z0-9._@-]+$ && -n $password ]] || fail "the password secret must look like user:password"
    hash=$(printf '%s\n' "$password" | docker compose exec -T proxy caddy hash-password)
    [[ $hash == \$2* ]] || fail "could not hash the password"
    {
      printf '# Written by deploy.sh from a GitHub secret; replaced on every deploy.\n'
      printf '@%s_locked not path /api/health\n' "$env_name"
      printf 'basic_auth @%s_locked {\n\t%s %s\n}\n' "$env_name" "$user" "$hash"
    } > "$auth_file.new"
    mv "$auth_file.new" "$auth_file"
    echo "deploy: $env_name is password protected (user $user)"
  else
    rm -f "$auth_file"
    echo "deploy: $env_name has no password"
  fi
  docker compose exec -T proxy caddy reload --config /etc/caddy/Caddyfile >/dev/null
)

# ── the app ──
step "$env_name: $image:$tag"
cd "$dir"
previous_image=$(get_value SGAMMER_IMAGE .env)
previous=$(get_value SGAMMER_VERSION .env)
set_value SGAMMER_IMAGE "$image" .env
set_value SGAMMER_VERSION "$tag" .env
restore() { set_value SGAMMER_IMAGE "${previous_image:-$image}" .env; set_value SGAMMER_VERSION "${previous:-$env_name}" .env; }
if ! docker compose pull --quiet app; then restore; fail "could not download $image:$tag; nothing was changed"; fi
# One game loop per environment: the old container stops (the live round is void, balances are only
# saved at the bell), the new one starts and launches a new coin.
if ! docker compose up -d --no-build --remove-orphans --wait --wait-timeout 180; then
  docker compose logs --tail 40 app >&2 || true
  if [[ -n $previous ]]; then
    restore
    docker compose up -d --no-build --wait --wait-timeout 180 || true
    fail "$tag did not become healthy; went back to $previous"
  fi
  fail "$tag did not become healthy"
fi
echo "$tag $(date -u +%Y-%m-%dT%H:%M:%SZ)" >> deployed.log

path=$([[ $env_name == staging ]] && echo /staging || true)
# Tests on a computer whose proxy uses other ports: SGAMMER_CHECK_PORT=8443 SGAMMER_CHECK_INSECURE=1
url="https://$domain${SGAMMER_CHECK_PORT:+:$SGAMMER_CHECK_PORT}$path"
step "Check $url/api/health"
for _ in $(seq 1 30); do
  if curl -fsS --max-time 5 ${SGAMMER_CHECK_INSECURE:+-k} "$url/api/health" >/dev/null 2>&1; then
    echo "deploy: $env_name is running $tag"
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 2
done
echo "deploy: $env_name runs $tag, but $url does not answer yet (DNS, firewall or certificate?)" >&2
exit 1
