#!/usr/bin/env bash
# Keeps: one-command install on a Linux server (VPS), with Docker.
#
#   sudo ./deploy/install.sh            set up or change settings, then start
#   sudo ./deploy/install.sh update     pull the latest code and rebuild
#   sudo ./deploy/install.sh status     what is running, and the address
#   sudo ./deploy/install.sh logs       follow the logs (Ctrl+C to stop)
#   sudo ./deploy/install.sh password   set a new web login
#   sudo ./deploy/install.sh restart | stop | uninstall
#
# Ways to reach Keeps:
#   1  DuckDNS        free yourname.duckdns.org, HTTPS by Caddy (no domain needed; opens ports 80 and 443)
#   2  Cloudflare     your own domain through a Cloudflare Tunnel (no open ports)
#   3  Own domain     your domain's DNS points straight at this server, HTTPS by Caddy (opens 80 and 443)
#   4  Private        nothing public; reach it through an SSH tunnel
#
# Runs without questions when these are set (for scripts): KEEPS_MODE=duckdns|cloudflare|domain|private,
# DUCKDNS_SUBDOMAIN, DUCKDNS_TOKEN, KEEPS_DOMAIN, TUNNEL_TOKEN, KEEPS_USER, KEEPS_PASSWORD, KEEPS_YES=1.
set -Eeuo pipefail

REPO_URL="${KEEPS_REPO:-https://github.com/zxcvresque/Keeps.git}"
CLONE_DIR="${KEEPS_DIR:-/opt/keeps}"

# ---------------------------------------------------------------- output
if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; D=$'\e[2m'; N=$'\e[0m'; else B= G= Y= R= D= N=; fi
say()  { printf '%s\n' "$*"; }
step() { printf '\n%s==>%s %s%s%s\n' "$G" "$N" "$B" "$*" "$N"; }
ok()   { printf '  %s✓%s %s\n' "$G" "$N" "$*"; }
warn() { printf '  %s!%s %s\n' "$Y" "$N" "$*" >&2; }
die()  { printf '\n%sError:%s %s\n' "$R" "$N" "$*" >&2; exit 1; }
trap 'c=$?; [ $c -ne 0 ] && printf "\n%sStopped%s (line %s, exit %s). Nothing was half-applied that a re-run will not fix: run the same command again.\n" "$R" "$N" "$LINENO" "$c" >&2' ERR

# ---------------------------------------------------------------- input (works under curl | bash too)
TTY=/dev/tty
has_tty() { [ -r "$TTY" ] && { : <"$TTY"; } 2>/dev/null; }
ask() { # ask VAR "Question" [default]
  local __v="$1" q="$2" def="${3:-}" a=""
  if [ -n "${!__v:-}" ]; then return; fi
  has_tty || die "$q: no terminal to ask on. Set $__v and run again."
  if [ -n "$def" ]; then printf '  %s %s[%s]%s: ' "$q" "$D" "$def" "$N" >"$TTY"; else printf '  %s: ' "$q" >"$TTY"; fi
  IFS= read -r a <"$TTY" || true
  a="${a#"${a%%[![:space:]]*}"}"; a="${a%"${a##*[![:space:]]}"}"
  printf -v "$__v" '%s' "${a:-$def}"
}
ask_secret() { # ask_secret VAR "Question"   (not echoed)
  local __v="$1" q="$2" a=""
  if [ -n "${!__v:-}" ]; then return; fi
  has_tty || die "$q: no terminal to ask on. Set $__v and run again."
  printf '  %s: ' "$q" >"$TTY"; IFS= read -rs a <"$TTY" || true; printf '\n' >"$TTY"
  printf -v "$__v" '%s' "$a"
}
confirm() { # confirm "Question" [Y|N]
  [ "${KEEPS_YES:-}" = 1 ] && return 0
  local a="" def="${2:-Y}"
  has_tty || { [ "$def" = Y ]; return; }
  printf '  %s %s: ' "$1" "$([ "$def" = Y ] && echo '[Y/n]' || echo '[y/N]')" >"$TTY"; IFS= read -r a <"$TTY" || true
  a="${a:-$def}"; [[ "$a" =~ ^[Yy] ]]
}

# ---------------------------------------------------------------- checks
need_root() {
  [ "$(id -u)" -eq 0 ] && return
  command -v sudo >/dev/null || die "Run this as root (sudo is not installed)."
  exec sudo -E bash "$0" "$@"
}
check_os() {
  [ "$(uname -s)" = Linux ] || die "This script sets up a Linux server. On your own computer, use: bun run start"
  case "$(uname -m)" in x86_64|amd64|aarch64|arm64) ;; *) die "Unsupported CPU: $(uname -m). Keeps needs x86_64 or arm64.";; esac
  local kb; kb=$(awk '/MemTotal/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)
  [ "${kb:-0}" -ge 900000 ] || warn "Less than 1 GB of memory. Building may fail; add swap if it does."
  local free; free=$(df -Pk / | awk 'NR==2 {print $4}')
  [ "${free:-0}" -ge 2000000 ] || warn "Less than 2 GB free disk space. Docker images need about 1 GB."
}
pkg_install() { # best effort: pkg_install curl git
  if command -v apt-get >/dev/null; then DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null
  elif command -v dnf >/dev/null; then dnf install -y -q "$@" >/dev/null
  elif command -v yum >/dev/null; then yum install -y -q "$@" >/dev/null
  elif command -v apk >/dev/null; then apk add --no-cache "$@" >/dev/null
  elif command -v pacman >/dev/null; then pacman -Sy --noconfirm "$@" >/dev/null
  else die "Install $* yourself, then run this again."; fi
}
need_tools() {
  local miss=()
  for t in curl git openssl; do command -v "$t" >/dev/null || miss+=("$t"); done
  [ ${#miss[@]} -eq 0 ] || { step "Installing ${miss[*]}"; pkg_install "${miss[@]}"; }
}
COMPOSE=()
need_docker() {
  if ! command -v docker >/dev/null; then
    step "Installing Docker"
    confirm "Docker is not installed. Install it now with Docker's official script (get.docker.com)?" Y || die "Docker is needed. Install it, then run this again."
    curl -fsSL https://get.docker.com | sh || die "Docker did not install. See https://docs.docker.com/engine/install/"
  fi
  if command -v systemctl >/dev/null && ! docker info >/dev/null 2>&1; then systemctl enable --now docker >/dev/null 2>&1 || true; fi
  local i; for i in 1 2 3 4 5 6 7 8 9 10; do docker info >/dev/null 2>&1 && break; sleep 2; done
  docker info >/dev/null 2>&1 || die "Docker is installed but not running. Try: systemctl start docker"
  if docker compose version >/dev/null 2>&1; then COMPOSE=(docker compose)
  elif command -v docker-compose >/dev/null; then COMPOSE=(docker-compose)
  else
    step "Installing the Docker Compose plugin"
    pkg_install docker-compose-plugin 2>/dev/null || true
    docker compose version >/dev/null 2>&1 && COMPOSE=(docker compose) || die "Docker Compose is missing. See https://docs.docker.com/compose/install/linux/"
  fi
  ok "Docker $(docker version --format '{{.Server.Version}}' 2>/dev/null || echo ready)"
}

# ---------------------------------------------------------------- where the code is
find_repo() {
  local here; here="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
  if [ -n "$here" ] && [ -f "$here/../docker-compose.yml" ] && [ -f "$here/../Dockerfile" ]; then ROOT="$(cd "$here/.." && pwd)"; return; fi
  if [ -f "$CLONE_DIR/docker-compose.yml" ]; then ROOT="$CLONE_DIR"; return; fi
  step "Downloading Keeps to $CLONE_DIR"
  git clone --depth 1 "$REPO_URL" "$CLONE_DIR" || die "Could not clone $REPO_URL"
  ROOT="$CLONE_DIR"
}
dc() { (cd "$ROOT" && "${COMPOSE[@]}" --env-file .deploy/compose.env "$@"); }

# ---------------------------------------------------------------- network helpers
public_ip() {
  local ip=""
  for u in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com; do
    ip=$(curl -4 -fsS --max-time 8 "$u" 2>/dev/null | tr -d '[:space:]') || true
    [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] && { echo "$ip"; return; }
  done
  echo ""
}
resolve_a() { # first IPv4 address of a name, using public DNS so local caches do not lie
  local ip
  ip=$(curl -fsS --max-time 8 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=$1&type=A" 2>/dev/null \
    | grep -oE '"data":"[0-9.]+"' | head -n1 | cut -d'"' -f4) || true
  [ -n "$ip" ] || ip=$(getent ahostsv4 "$1" 2>/dev/null | awk 'NR==1 {print $1}') || true
  echo "${ip:-}"
}
port_busy() { # port_busy 80 -> prints what holds it, unless it is our own Caddy
  local who
  who=$(ss -Hltnp "sport = :$1" 2>/dev/null | head -n1) || true
  [ -z "$who" ] && return 1
  docker ps --format '{{.Names}} {{.Ports}}' 2>/dev/null | grep -E "caddy.*:$1->" >/dev/null && return 1
  echo "$who"; return 0
}
open_firewall() {
  if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q 'Status: active'; then
    ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && ok "Firewall (ufw): opened 80 and 443"
  elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
    firewall-cmd -q --permanent --add-service=http --add-service=https && firewall-cmd -q --reload && ok "Firewall (firewalld): opened 80 and 443"
  fi
  say "  ${D}If your provider has its own firewall (security group), allow TCP 80 and 443 there too.${N}"
}
valid_host() { [[ "$1" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; }

# ---------------------------------------------------------------- choosing how to reach it
MODE="${KEEPS_MODE:-}"; HOSTNAME_=""; PROFILES=""
choose_mode() {
  if [ -z "$MODE" ]; then
    step "How do you want to open Keeps?"
    say "  1) Free address from DuckDNS (yourname.duckdns.org)   ${D}no domain needed${N}"
    say "  2) My own domain, through a Cloudflare Tunnel         ${D}no open ports; domain must be on Cloudflare${N}"
    say "  3) My own domain, pointing straight at this server    ${D}opens ports 80 and 443${N}"
    say "  4) Private: only through an SSH tunnel                 ${D}nothing public${N}"
    local c=""; ask c "Choose 1-4" 1
    case "$c" in 1) MODE=duckdns;; 2) MODE=cloudflare;; 3) MODE=domain;; 4) MODE=private;; *) die "Please choose 1, 2, 3 or 4.";; esac
  fi
  case "$MODE" in duckdns|cloudflare|domain|private) ;; *) die "KEEPS_MODE must be duckdns, cloudflare, domain or private.";; esac
}

setup_duckdns() {
  step "DuckDNS"
  say "  1. Open ${B}https://www.duckdns.org${N} and sign in (GitHub, Google, Reddit...). It is free."
  say "  2. In ${B}sub domain${N}, type a name like ${B}my-keeps${N} and press ${B}add domain${N}."
  say "  3. Copy the ${B}token${N} shown at the top of the page (36 characters)."
  say "  4. Type the name and paste the token below. This script points the name at this server."
  local tries=0
  while :; do
    ask DUCKDNS_SUBDOMAIN "Subdomain (the part before .duckdns.org)"
    DUCKDNS_SUBDOMAIN=$(printf '%s' "$DUCKDNS_SUBDOMAIN" | tr 'A-Z' 'a-z'); DUCKDNS_SUBDOMAIN="${DUCKDNS_SUBDOMAIN%.duckdns.org}"
    DUCKDNS_SUBDOMAIN="${DUCKDNS_SUBDOMAIN#https://}"; DUCKDNS_SUBDOMAIN="${DUCKDNS_SUBDOMAIN#http://}"
    if [[ "$DUCKDNS_SUBDOMAIN" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then break; fi
    warn "Use letters, numbers and dashes only, like my-keeps."; DUCKDNS_SUBDOMAIN=""; tries=$((tries+1)); [ $tries -lt 3 ] || die "No valid subdomain."
  done
  tries=0
  while :; do
    ask_secret DUCKDNS_TOKEN "DuckDNS token (hidden)"
    DUCKDNS_TOKEN=$(printf '%s' "$DUCKDNS_TOKEN" | tr -d '[:space:]')
    if [[ ! "$DUCKDNS_TOKEN" =~ ^[0-9a-fA-F-]{36}$ ]]; then warn "That does not look like a DuckDNS token (36 characters, like 1a2b3c4d-...)."
    else
      local r; r=$(curl -fsS --max-time 15 "https://www.duckdns.org/update?domains=$DUCKDNS_SUBDOMAIN&token=$DUCKDNS_TOKEN&ip=" 2>/dev/null || echo NET)
      case "$r" in
        OK) ok "DuckDNS now points $DUCKDNS_SUBDOMAIN.duckdns.org at this server"; break;;
        KO) warn "DuckDNS said no: the token is wrong, or that subdomain is not on your DuckDNS account.";;
        *)  warn "Could not reach duckdns.org. Check this server's internet connection.";;
      esac
    fi
    DUCKDNS_TOKEN=""; tries=$((tries+1)); [ $tries -lt 3 ] || die "DuckDNS was not set up. Check the subdomain and token on duckdns.org."
  done
  HOSTNAME_="$DUCKDNS_SUBDOMAIN.duckdns.org"; PROFILES="https,duckdns"
}

setup_domain() {
  step "Your domain"
  local ip; ip=$(public_ip)
  say "  1. Open the DNS settings wherever your domain is registered (Namecheap, Porkbun, Cloudflare, ...)."
  say "  2. Add a record: Type ${B}A${N}, Name ${B}keeps${N} (or any subdomain), Value ${B}${ip:-your server IP}${N}."
  say "     On Cloudflare, set it to ${B}DNS only${N} (grey cloud), or Caddy cannot get a certificate."
  say "  3. Wait a minute, then type the full name below, e.g. keeps.example.com."
  [ -n "$ip" ] || warn "Could not find this server's public IP; look it up in your provider's panel."
  ask KEEPS_DOMAIN "Name to use (e.g. keeps.example.com)"
  KEEPS_DOMAIN=$(printf '%s' "$KEEPS_DOMAIN" | tr 'A-Z' 'a-z'); KEEPS_DOMAIN="${KEEPS_DOMAIN#https://}"; KEEPS_DOMAIN="${KEEPS_DOMAIN#http://}"; KEEPS_DOMAIN="${KEEPS_DOMAIN%%/*}"
  valid_host "$KEEPS_DOMAIN" || die "\"$KEEPS_DOMAIN\" is not a valid host name."
  local got; got=$(resolve_a "$KEEPS_DOMAIN")
  if [ -z "$got" ]; then warn "$KEEPS_DOMAIN has no A record yet. HTTPS will start working once it points here."
  elif [ -n "$ip" ] && [ "$got" != "$ip" ]; then
    warn "$KEEPS_DOMAIN points at $got, not this server ($ip)."
    warn "If it is proxied by Cloudflare (orange cloud), use option 2 instead, or switch the record to DNS only."
    confirm "Continue anyway?" N || die "Fix the DNS record, then run this again."
  else ok "$KEEPS_DOMAIN points at this server"; fi
  HOSTNAME_="$KEEPS_DOMAIN"; PROFILES="https"
}

setup_cloudflare() {
  step "Cloudflare Tunnel"
  say "  Your domain must use Cloudflare's nameservers (add it at dash.cloudflare.com first if not)."
  say "  1. Open ${B}https://one.dash.cloudflare.com${N} > ${B}Networks > Tunnels > Create a tunnel${N} > ${B}Cloudflared${N}."
  say "  2. Name it (e.g. keeps) and save. On ${B}Install and run a connector${N}, pick any OS and copy the"
  say "     command shown (it contains your token). You do not need to run it; this script does that."
  say "  3. Next, ${B}Public Hostname${N} (or ${B}Route traffic${N}): Subdomain ${B}keeps${N}, Domain ${B}yours${N},"
  say "     Service Type ${B}HTTP${N}, URL ${B}caddy:80${N}. Save the tunnel."
  say "  ${D}Paste the whole command or just the token; both work.${N}"
  local tries=0
  while :; do
    ask_secret TUNNEL_TOKEN "Tunnel token or install command (hidden)"
    TUNNEL_TOKEN=$(printf '%s' "$TUNNEL_TOKEN" | tr -s '[:space:]' ' ' | grep -oE 'eyJ[A-Za-z0-9_=+/-]{40,}' | head -n1 || true)
    if [ -n "$TUNNEL_TOKEN" ] && printf '%s' "$TUNNEL_TOKEN" | tr '_-' '/+' | base64 -d 2>/dev/null | grep -q '"t"'; then ok "Token looks right"; break; fi
    warn "That is not a tunnel token. It starts with eyJ and is about 180 characters long."
    TUNNEL_TOKEN=""; tries=$((tries+1)); [ $tries -lt 3 ] || die "No valid tunnel token."
  done
  ask KEEPS_DOMAIN "Public hostname you set in step 3 (e.g. keeps.example.com)"
  KEEPS_DOMAIN=$(printf '%s' "$KEEPS_DOMAIN" | tr 'A-Z' 'a-z'); KEEPS_DOMAIN="${KEEPS_DOMAIN#https://}"; KEEPS_DOMAIN="${KEEPS_DOMAIN#http://}"; KEEPS_DOMAIN="${KEEPS_DOMAIN%%/*}"
  valid_host "$KEEPS_DOMAIN" || die "\"$KEEPS_DOMAIN\" is not a valid host name."
  HOSTNAME_="$KEEPS_DOMAIN"; PROFILES="tunnel"
}

# ---------------------------------------------------------------- web login (Caddy basic auth)
NEW_PASSWORD=""
make_login() {
  step "Web login"
  say "  Keeps holds your Telegram session, so the public address asks for a login first."
  say "  1. Pick a username (or press Enter for ${B}keeps${N})."
  say "  2. Type a password of 10+ characters, or press Enter and one is made for you."
  say "     Your browser asks for these once; save them in your password manager."
  ask KEEPS_USER "Username" keeps
  [[ "$KEEPS_USER" =~ ^[A-Za-z0-9._-]{1,64}$ ]] || die "Username: letters, numbers, . _ - only."
  local p1="${KEEPS_PASSWORD:-}" p2=""
  if [ -z "$p1" ]; then
    ask_secret p1 "Password (leave empty to generate a strong one)"
    if [ -z "$p1" ]; then p1=$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-20); NEW_PASSWORD="$p1"
    else ask_secret p2 "Password again"; [ "$p1" = "$p2" ] || die "The passwords do not match."; fi
  fi
  [ ${#p1} -ge 10 ] || die "Use a password of at least 10 characters."
  local h
  h=$(printf '%s\n' "$p1" | docker run --rm -i caddy:2 caddy hash-password 2>/dev/null | tail -n1 | tr -d '\r') || true
  [[ "$h" =~ ^\$2[aby]\$ ]] || h=$(docker run --rm caddy:2 caddy hash-password --plaintext "$p1" 2>/dev/null | tail -n1 | tr -d '\r') || true
  [[ "$h" =~ ^\$2[aby]\$ ]] || die "Could not hash the password with Caddy (docker run caddy:2 failed). Check the internet connection."
  LOGIN_HASH="$h"
}

write_caddyfile() {
  local site
  if [ "$MODE" = cloudflare ]; then site="http://$HOSTNAME_"; else site="$HOSTNAME_"; fi
  {
    echo "# Written by deploy/install.sh. Run it again to change; edits here are replaced."
    [ "$MODE" = cloudflare ] && printf '{\n\tauto_https off\n}\n\n'
    echo "$site {"
    printf '\tencode zstd gzip\n'
    printf '\tbasic_auth {\n\t\t%s %s\n\t}\n' "$KEEPS_USER" "$LOGIN_HASH"
    printf '\treverse_proxy keeps:5317 {\n\t\tflush_interval -1\n\t}\n'
    printf '\theader {\n\t\tStrict-Transport-Security "max-age=31536000"\n\t\tX-Content-Type-Options nosniff\n\t\tReferrer-Policy no-referrer\n\t\t-Server\n\t}\n'
    echo "}"
  } >"$ROOT/.deploy/Caddyfile"
  chmod 600 "$ROOT/.deploy/Caddyfile"
}

write_env() {
  local f="$ROOT/.deploy/compose.env"
  umask 077
  {
    echo "# Written by deploy/install.sh. Holds tokens: keep it private."
    echo "KEEPS_MODE=$MODE"
    echo "KEEPS_HOST=$HOSTNAME_"
    echo "KEEPS_USER=${KEEPS_USER:-}"
    echo "COMPOSE_PROJECT_NAME=keeps"
    echo "COMPOSE_PROFILES=$PROFILES"
    echo "ALLOWED_HOSTS=$HOSTNAME_"
    echo "CADDY_BIND=$([ "$MODE" = cloudflare ] && echo 127.0.0.1 || echo 0.0.0.0)"
    echo "DUCKDNS_SUBDOMAIN=${DUCKDNS_SUBDOMAIN:-}"
    echo "DUCKDNS_TOKEN=${DUCKDNS_TOKEN:-}"
    echo "TUNNEL_TOKEN=${TUNNEL_TOKEN:-}"
    echo "TZ=$(cat /etc/timezone 2>/dev/null || timedatectl show -p Timezone --value 2>/dev/null || echo UTC)"
  } >"$f"
  chmod 600 "$f"
}
load_env() { set -a; . "$ROOT/.deploy/compose.env"; set +a; MODE="$KEEPS_MODE"; HOSTNAME_="$KEEPS_HOST"; }

# ---------------------------------------------------------------- start and check
wait_healthy() {
  step "Starting"
  local i st=""
  for i in $(seq 1 60); do
    st=$(docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q keeps 2>/dev/null | head -n1)" 2>/dev/null || echo starting)
    [ "$st" = healthy ] && { ok "Keeps is running"; return 0; }
    [ "$st" = unhealthy ] && break
    sleep 3
  done
  warn "Keeps did not report healthy. Last log lines:"; dc logs --tail 40 keeps >&2 || true
  die "Keeps did not start. Fix what the log says, then run: sudo ./deploy/install.sh"
}
check_public() {
  [ "$MODE" = private ] && return 0
  local url="https://$HOSTNAME_/" code="" i
  say "  Checking $url (the first HTTPS certificate can take a minute)…"
  for i in $(seq 1 24); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "$url" || true)
    [ "$code" = 401 ] && { ok "$url answers and asks for the login"; return 0; }
    sleep 5
  done
  warn "$url is not answering yet (last status: ${code:-none})."
  case "$MODE" in
    cloudflare) warn "Check the tunnel's Public Hostname: Type HTTP, URL caddy:80. Logs: sudo ./deploy/install.sh logs";;
    *) warn "Check DNS points here and ports 80/443 are open (also at your provider). Caddy logs: sudo ./deploy/install.sh logs";;
  esac
}
summary() {
  step "Done"
  if [ "$MODE" = private ]; then
    local ip; ip=$(public_ip)
    say "  Keeps listens only on this server. From your computer, run:"
    say "    ${B}ssh -N -L 5317:127.0.0.1:5317 $(logname 2>/dev/null || echo you)@${ip:-your-server}${N}"
    say "  then open ${B}http://127.0.0.1:5317${N}"
  else
    say "  Open ${B}https://$HOSTNAME_${N}"
    say "  Login: ${B}${KEEPS_USER:-keeps}${N}"
    [ -n "$NEW_PASSWORD" ] && say "  Password: ${B}$NEW_PASSWORD${N}   ${Y}(shown once; save it now)${N}"
  fi
  say ""
  say "  Next, in the browser:"
  say "  1. Get your Telegram API ID and hash: sign in at ${B}https://my.telegram.org${N} > API development tools,"
  say "     create an app (any name, platform Web), and copy ${B}api_id${N} and ${B}api_hash${N}."
  say "  2. Paste them into Keeps, then enter your phone number and the code Telegram sends you."
  say "  3. Keeps makes the forum group for you and starts reading your Saved Messages."
  say "  Your session and index stay on this server, in the Docker volume ${B}keeps_keeps-data${N}."
  say "  Later: ${D}sudo $ROOT/deploy/install.sh update | status | logs | password | stop | uninstall${N}"
}

# ---------------------------------------------------------------- commands
cmd_install() {
  check_os; need_tools; need_docker; find_repo
  mkdir -p "$ROOT/.deploy"; chmod 700 "$ROOT/.deploy"
  if [ -f "$ROOT/.deploy/compose.env" ] && [ -z "${KEEPS_MODE:-}" ]; then
    load_env
    step "Already set up ($MODE${HOSTNAME_:+, $HOSTNAME_})"
    if confirm "Keep these settings and just rebuild and restart?" Y; then
      dc up -d --build --remove-orphans; wait_healthy; check_public; summary; return
    fi
    MODE=""; HOSTNAME_=""; DUCKDNS_SUBDOMAIN=""; DUCKDNS_TOKEN=""; TUNNEL_TOKEN=""; KEEPS_DOMAIN=""
  fi
  choose_mode
  case "$MODE" in
    duckdns) setup_duckdns;;
    domain) setup_domain;;
    cloudflare) setup_cloudflare;;
    private) PROFILES=""; HOSTNAME_="";;
  esac
  if [ "$MODE" = duckdns ] || [ "$MODE" = domain ]; then
    local p who; for p in 80 443; do
      if who=$(port_busy $p); then warn "Port $p is already in use: $who"; die "Stop whatever uses port $p (often nginx or apache: systemctl disable --now nginx), then run this again."; fi
    done
    open_firewall
  fi
  if [ "$MODE" != private ]; then make_login; write_caddyfile; else KEEPS_USER=""; rm -f "$ROOT/.deploy/Caddyfile"; fi
  write_env
  step "Building Keeps (a few minutes the first time)"
  dc down --remove-orphans >/dev/null 2>&1 || true
  dc up -d --build --remove-orphans
  wait_healthy; check_public; summary
}
cmd_update() {
  check_os; need_docker; find_repo
  [ -f "$ROOT/.deploy/compose.env" ] || die "Not set up yet. Run: sudo ./deploy/install.sh"
  if [ -d "$ROOT/.git" ]; then
    step "Getting the latest code"
    if [ -n "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]; then warn "You changed files in $ROOT; keeping them and skipping git pull."
    else git -C "$ROOT" pull --ff-only || warn "git pull failed; rebuilding the current code."; fi
  fi
  load_env; dc pull --ignore-buildable --quiet 2>/dev/null || dc pull --quiet 2>/dev/null || true
  dc up -d --build --remove-orphans; wait_healthy; check_public
  docker image prune -f >/dev/null 2>&1 || true
}
cmd_password() {
  need_docker; find_repo; [ -f "$ROOT/.deploy/compose.env" ] || die "Not set up yet."
  load_env; [ "$MODE" = private ] && die "Private mode has no web login; it is reached through SSH."
  KEEPS_USER="${KEEPS_USER:-keeps}"; local keep="$KEEPS_USER"; KEEPS_USER=""; ask KEEPS_USER "Username" "$keep"
  make_login; write_caddyfile; write_env_keep_user
  dc restart caddy; ok "Login changed"; [ -n "$NEW_PASSWORD" ] && say "  Password: ${B}$NEW_PASSWORD${N}   ${Y}(shown once)${N}"
}
write_env_keep_user() { sed -i "s/^KEEPS_USER=.*/KEEPS_USER=$KEEPS_USER/" "$ROOT/.deploy/compose.env"; }
cmd_status() {
  need_docker; find_repo; [ -f "$ROOT/.deploy/compose.env" ] || die "Not set up yet."
  load_env; dc ps
  [ "$MODE" = private ] && say "Private mode: ssh -N -L 5317:127.0.0.1:5317 you@this-server" || say "Address: https://$HOSTNAME_"
}
cmd_uninstall() {
  need_docker; find_repo; [ -f "$ROOT/.deploy/compose.env" ] || die "Not set up."
  confirm "Stop and remove the Keeps containers?" N || exit 0
  load_env; dc down --remove-orphans
  ok "Stopped. Your data is still in the Docker volume keeps_keeps-data."
  if has_tty; then
    local a=""; printf '  Type %sdelete%s to also erase the Telegram session and index (cannot be undone), or press Enter to keep them: ' "$B" "$N" >"$TTY"
    IFS= read -r a <"$TTY" || true
    if [ "$a" = delete ]; then dc down -v; rm -rf "$ROOT/.deploy"; ok "Data and settings erased."; fi
  fi
}

need_root "$@"
case "${1:-install}" in
  install|setup|"") cmd_install;;
  update|upgrade) cmd_update;;
  status) cmd_status;;
  logs) need_docker; find_repo; dc logs -f --tail 100;;
  restart) need_docker; find_repo; dc restart; ok "Restarted";;
  stop) need_docker; find_repo; dc stop; ok "Stopped (start again with: sudo ./deploy/install.sh)";;
  password) cmd_password;;
  uninstall|remove) cmd_uninstall;;
  -h|--help|help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//';;
  *) die "Unknown command \"$1\". Try: install, update, status, logs, password, restart, stop, uninstall";;
esac
