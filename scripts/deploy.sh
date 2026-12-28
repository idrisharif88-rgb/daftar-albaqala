#!/usr/bin/env bash
# Daftar — release console (used by the desktop console's «Daftar» section).
#   scripts/deploy.sh <command> [args]   run one command, no menu
# Settings live in .deploy.env (git-ignored); copy .deploy.env.example to start.
#
# The droplet keeps a git clone (/opt/daftar-albaqala) and runs the API with tsx straight from
# server/src, so a server deploy is: git pull there → npm ci only if the lock file changed → pm2
# restart. Database migrations are NEVER run from here: the owner runs them as root by hand.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# Started from the desktop icon, PATH has no nvm — load it so node, npm and npx are found
if ! command -v npm >/dev/null && [ -s "$HOME/.nvm/nvm.sh" ]; then set +u; . "$HOME/.nvm/nvm.sh" >/dev/null; set -u; fi
[ -f .deploy.env ] || { echo "✖ .deploy.env not found — copy .deploy.env.example to .deploy.env and fill it in"; exit 1; }
# shellcheck disable=SC1091
source .deploy.env
: "${SERVER:?SERVER is not set in .deploy.env}" "${SERVER_DIR:=/opt/daftar-albaqala}" "${WEB_DIR:=/var/www/falyaktub}"
: "${API_URL:=https://shopbook.shahed.uk}" "${SITE_URL:=https://falyaktub.shahed.uk}" "${PHONE:=}"
ADB="${ADB:-$HOME/Android/Sdk/platform-tools/adb}"
# Gradle refuses the snap Studio's JDK 25 — build with 21
JAVA21="${JAVA21:-/usr/lib/jvm/java-21-openjdk-amd64}"
BRANCH=master
PM2_NAME="daftar-api"
GRADLE=android/app/build.gradle

# ── Output ──────────────────────────────────────────────────────────────────
if [ -t 1 ]; then B=$'\e[1m'; D=$'\e[2m'; G=$'\e[32m'; R=$'\e[31m'; Y=$'\e[33m'; C=$'\e[36m'; N=$'\e[0m'
else B= D= G= R= Y= C= N=; fi
ok()   { printf '  %s✔%s %s\n' "$G" "$N" "$*"; }
bad()  { printf '  %s✖%s %s\n' "$R" "$N" "$*"; }
warn() { printf '  %s!%s %s\n' "$Y" "$N" "$*"; }
info() { printf '  %s%s%s\n' "$D" "$*" "$N"; }
kv()   { printf '  %-14s %s\n' "$1" "$2"; }
step() { printf '\n%s▸ %s%s\n' "$B$C" "$*" "$N"; }
die()  { bad "$*"; exit 1; }

remote() { ssh -o BatchMode=yes -o ConnectTimeout=10 "$SERVER" "$@"; }
build_hash() { grep -o 'assets/index-[^"]*\.js' "$1" 2>/dev/null | head -1 || true; }
live_hash()  { curl -fsS -m 10 "$SITE_URL/" 2>/dev/null | grep -o 'assets/index-[^"]*\.js' | head -1 || true; }
api_ok()     { curl -fsS -m 10 "$API_URL/health" 2>/dev/null | grep -q '"status":"ok"'; }

# versionCode / versionName of one flavor: grocery uses defaultConfig, contractor its own block
flavor_version() {
  python3 - "$GRADLE" "$1" <<'PY'
import re, sys
text, flavor = open(sys.argv[1]).read(), sys.argv[2]
if flavor == "grocery":
    block = re.search(r"defaultConfig \{(.*?)\n    \}", text, re.S).group(1)
else:
    block = re.search(r"\n        contractor \{(.*?)\n        \}", text, re.S).group(1)
code = re.search(r"versionCode (\d+)", block).group(1)
name = re.search(r'versionName "([^"]+)"', block).group(1)
print(f"{name} ({code})")
PY
}
app_version() { echo "grocery $(flavor_version grocery) · contractor $(flavor_version contractor)"; }

require_flavor() { [[ "${1:-}" =~ ^(grocery|contractor)$ ]] || die "Choose the app: grocery or contractor"; }

# The website ships from this laptop: it must contain the current master
require_current_master() {
  git fetch -q origin
  git merge-base --is-ancestor "origin/$BRANCH" HEAD \
    || die "Branch '$(git branch --show-current)' is behind origin/$BRANCH — merge or pull first."
}

# The website must not go live before the server it talks to (owner, 2026-12-28).
# cmd_server records the commit it started, inside the droplet clone's .git; the clone's HEAD alone
# would also count a pull whose restart failed. Exit 4: the console offers «Deploy server».
DEPLOYED_FILE="$SERVER_DIR/.git/deployed-commit"
require_server_deployed() {
  step "Check the server is up to date"
  local live waiting
  live=$(remote "cat $DEPLOYED_FILE 2>/dev/null || true") || die "SSH to $SERVER failed"
  if [[ "$live" =~ ^[0-9a-f]{40}$ ]] && git cat-file -e "$live^{commit}" 2>/dev/null; then
    waiting=$(git log --oneline --no-merges "$live..HEAD" -- server ':(exclude)server/src/test' ':(exclude)server/*.md')
    if [ -z "$waiting" ]; then ok "Server is up to date"; return; fi
    warn "Server updates not live yet:"
    sed 's/^/      /' <<<"$waiting"
  else
    warn "No record of the last server deploy"
  fi
  bad "Server first: deploy the server, then the website."
  exit 4
}

# ── Commands ────────────────────────────────────────────────────────────────
cmd_health() {
  step "Server"
  if api_ok; then ok "API healthy  ${D}$API_URL${N}"; else bad "API not responding  $API_URL"; fi
  git fetch -q origin 2>/dev/null || true
  local latest; latest=$(git rev-parse --short "origin/$BRANCH")
  remote "pm2 jlist 2>/dev/null | node -e 'let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>{for(const p of JSON.parse(s))if(p.name===\"$PM2_NAME\")console.log(\"  \"+(p.pm2_env.status===\"online\"?\"✔\":\"✖\")+\" pm2 \"+p.name.padEnd(12)+p.pm2_env.status+\"  restarts \"+p.pm2_env.restart_time)})'; \
    cd $SERVER_DIR && c=\$(git rev-parse --short HEAD) && \
    if [ \"\$c\" = \"$latest\" ]; then echo \"  ✔ Server code is the latest $BRANCH (\$c)\"; else echo \"  ! Server code \$c — GitHub $BRANCH is $latest\"; fi; \
    echo \"    last migration file: \$(ls server/db/migrations | tail -1)\"; \
    free -h | awk 'NR==2{print \"    memory: \"\$7\" free of \"\$2}'; df -h $SERVER_DIR | awk 'NR==2{print \"    disk: \"\$4\" free of \"\$2}'" \
    || bad "SSH to $SERVER failed"

  step "Website"
  local live built; live=$(live_hash); built=$(build_hash dist/index.html)
  kv "Live" "${live:-unreachable}"
  kv "Local build" "${built:-none}"
  if [ -n "$live" ] && [ "$live" = "$built" ]; then ok "Live site matches local build"; else warn "Live site differs from local build"; fi

  step "Repository"
  kv "Branch" "$(git branch --show-current)"
  kv "Commit" "$(git log --oneline -1)"
  kv "App version" "$(app_version)"
  local changes; changes=$(git status --short | wc -l)
  [ "$changes" -eq 0 ] && ok "Working tree clean" || warn "$changes uncommitted change(s)"
}

cmd_pull() {
  step "Sync local copy with GitHub"
  git checkout -q "$BRANCH" && git pull -q --ff-only
  git log --oneline -3 | sed 's/^/  /'
  step "Install dependencies"
  info "app:    $(npm install --no-audit --no-fund 2>&1 | tail -1)"
  info "server: $(cd server && npm install --no-audit --no-fund 2>&1 | tail -1)"
  ok "Local copy matches GitHub $BRANCH"
}

cmd_test() {
  step "App tests";    npx vitest run 2>&1 | grep -E "Tests |FAIL" | sed 's/^ */  /' || true
  step "Server tests"; (cd server && npm test 2>&1 | grep -E "^ℹ (pass|fail)" | sed 's/^/  /') || warn "Server tests need the local test database (server/.env.test)"
  step "Build";        npm run build 2>&1 | grep -E "built in|error" | sed 's/^/  /' || die "Build failed."
}

# Server = what is on GitHub master (the droplet pulls; nothing is uploaded from here).
# New migration files stop the deploy (exit 3) until the owner has run them: `server migrated` goes on.
cmd_server() {
  local migrated="${1:-}"
  step "Check what the server will pull"
  remote "cd $SERVER_DIR && git fetch -q origin" || die "SSH to $SERVER failed"
  local incoming; incoming=$(remote "cd $SERVER_DIR && git log --oneline HEAD..origin/$BRANCH")
  if [ -z "$incoming" ]; then ok "Server already has the latest $BRANCH — restarting only"; else echo "$incoming" | sed 's/^/  /'; fi
  local migrations; migrations=$(remote "cd $SERVER_DIR && git diff --name-only --diff-filter=A HEAD origin/$BRANCH -- server/db/migrations")
  if [ -n "$migrations" ] && [ "$migrated" != migrated ]; then
    warn "New database migration(s) — run them as root first:"
    echo "$migrations" | sed 's/^/      /'
    info "then choose «Migrations done — deploy»"
    exit 3
  fi
  step "Pull, install and restart"
  remote "cd $SERVER_DIR && lock=\$(git diff --name-only HEAD origin/$BRANCH -- server/package-lock.json) && git pull -q --ff-only && \
    if [ -n \"\$lock\" ]; then echo '    dependencies changed — npm ci' && cd server && npm ci --no-audit --no-fund 2>&1 | tail -1 | sed 's/^/    /' && cd ..; fi && \
    echo \"    now at \$(git log --oneline -1)\" && pm2 restart $PM2_NAME >/dev/null && sleep 4"
  if api_ok; then
    ok "Server is up"
    remote "cd $SERVER_DIR && git rev-parse HEAD > $DEPLOYED_FILE" || warn "Could not record this deploy — the website stays locked; deploy the server again"
  else
    bad "Server not responding — last log lines:"; remote "pm2 logs $PM2_NAME --lines 30 --nostream"; exit 1
  fi
}

# Website = built here (the droplet has 1 GB of memory), then copied with rsync
cmd_web() {
  require_current_master
  require_server_deployed
  step "Build website"
  npm run build:web 2>&1 | grep -E "built in|error" | sed 's/^/  /' || die "Build failed."
  step "Upload to $SERVER:$WEB_DIR"
  rsync -a --delete -e "ssh -o BatchMode=yes" dist/ "$SERVER:$WEB_DIR/"
  local built live; built=$(build_hash dist/index.html); live=$(live_hash)
  if [ "$live" = "$built" ]; then ok "Live site updated ($built)"; info "iPhones: tap the update bar to load it"
  else die "Live site ($live) does not match build ($built)"; fi
}

cmd_release() { cmd_server "$@"; cmd_web; }

open_studio() {
  local studio="${STUDIO:-}"
  [ -n "$studio" ] || studio=$(command -v android-studio || command -v studio.sh || true)
  [ -n "$studio" ] || for p in /snap/bin/android-studio /opt/android-studio/bin/studio.sh /usr/local/android-studio/bin/studio.sh; do [ -x "$p" ] && studio=$p && break; done
  [ -n "$studio" ] || die "Android Studio not found — set STUDIO=/path/to/studio in .deploy.env"
  setsid "$studio" "$ROOT/android" >/dev/null 2>&1 < /dev/null &
}

# Play build of one app:  apk grocery|contractor
cmd_apk() {
  local flavor="${1:-}"; require_flavor "$flavor"
  step "Prepare $flavor for Google Play"
  kv "Version" "$(flavor_version "$flavor")"
  VITE_POS=1 npm run "android:$flavor" 2>&1 | grep -E "built in|Sync finished|error" | sed 's/^/  /'
  open_studio
  ok "Android Studio is opening"
  info "Sign: Build → Generate Signed App Bundle → flavor $flavor, release"
}

# The postest copy installs BESIDE the real app (own id and data) — the Play app is never touched
cmd_phone() {
  # Installs OVER the real app (debug build, same package): data kept. A phone with the Play
  # (release-signed) app refuses it — Android won't swap signatures without uninstalling.
  local serial="${PHONE:-}"
  [ -n "$serial" ] || serial=$("$ADB" devices | awk 'NR>1 && $2=="device" && $1 !~ /^emulator/ {print $1; exit}')
  [ -n "$serial" ] || die "No phone connected — plug in USB and allow debugging."
  step "Install over the real app on $serial"
  npm run android:grocery 2>&1 | grep -E "built in|Sync finished|error" | sed 's/^/  /'
  local out
  if ! out=$(cd android && JAVA_HOME="$JAVA21" ANDROID_SERIAL="$serial" ./gradlew -q installGroceryDebug 2>&1); then
    echo "$out" | tail -5 | sed 's/^/  /'
    if echo "$out" | grep -qiE "INSTALL_FAILED_UPDATE_INCOMPATIBLE|signatures do not match"; then
      die "The phone has the Play version (other signature). Uninstall it first — its local data goes with it."
    fi
    die "Install failed"
  fi
  "$ADB" -s "$serial" shell monkey -p com.shopbookidris.app -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  kv "Installed" "$("$ADB" -s "$serial" shell dumpsys package com.shopbookidris.app | grep -m1 -o 'versionName=[^ ]*' | cut -d= -f2)"
  ok "Installed over the real app (data kept) and launched"
}

# New version of one app on a release branch + pull request:  version grocery|contractor <code> <name>
cmd_version() {
  local flavor="${1:-}" code="${2:-}" name="${3:-}" cur
  require_flavor "$flavor"
  [[ "$code" =~ ^[0-9]+$ ]] || die "versionCode must be a whole number"
  [[ "$name" =~ ^[0-9]+(\.[0-9]+)+$ ]] || die "versionName must look like 2.8"
  step "Prepare $BRANCH"
  [ -z "$(git status --porcelain -- "$GRADLE")" ] || die "$GRADLE has uncommitted changes"
  git fetch -q origin
  # compare with master's version before switching anything
  local tmp; tmp=$(mktemp); git show "origin/$BRANCH:$GRADLE" > "$tmp"
  cur=$(GRADLE=$tmp flavor_version "$flavor" | sed 's/.*(\(.*\))/\1/'); rm -f "$tmp"
  [ "$code" -gt "$cur" ] || die "versionCode $code must be higher than the current $cur"
  git checkout -q "$BRANCH" && git pull -q --ff-only
  git checkout -q -b "release/$flavor-$name" || die "Branch release/$flavor-$name already exists"
  python3 - "$GRADLE" "$flavor" "$code" "$name" <<'PY'
import re, sys
path, flavor, code, name = sys.argv[1:]
text = open(path).read()
pat = r"(defaultConfig \{.*?\n    \})" if flavor == "grocery" else r"(\n        contractor \{.*?\n        \})"
m = re.search(pat, text, re.S)
block = re.sub(r"versionCode \d+", f"versionCode {code}", m.group(1), count=1)
block = re.sub(r'versionName "[^"]+"', f'versionName "{name}"', block, count=1)
open(path, "w").write(text[:m.start(1)] + block + text[m.end(1):])
PY
  local label; [ "$flavor" = grocery ] && label="دفتر البقالة" || label="دفتر المقاول"
  git commit -q -m "$label: الإصدار $name ($code)" -- "$GRADLE"
  ok "$flavor $(flavor_version "$flavor") on branch release/$flavor-$name"
  step "Open pull request"
  git push -q -u origin "release/$flavor-$name" 2>&1 | grep -v "^remote:" || true
  gh pr create --base "$BRANCH" --title "$label: الإصدار $name ($code)" --body "$flavor · versionCode $code · versionName $name" | sed 's/^/  /'
  ok "Pull request opened — merge it from the console when ready"
}

# Oldest first; a draft is on hold and does not block newer ones (console: merge_order.py)
check_merge_order() {
  local n="$1" open first
  open="$(gh pr list --state open --limit 100 --json number,isDraft -q '.[] | "\(.number) \(.isDraft)"')" \
    || die "Could not read the open pull requests from GitHub"
  grep -qx "$n true" <<<"$open" && die "#$n is on hold (draft) — mark it ready on GitHub first"
  first="$(awk '$2 == "false" { print $1 }' <<<"$open" | sort -n | head -1)"
  if [ -n "$first" ] && [ "$first" -lt "$n" ]; then die "Not yet: #$first is still open. Please merge it first."; fi
}

cmd_merge() {
  local n="${1:-}"
  [[ "$n" =~ ^[0-9]+$ ]] || die "Give the pull request number"
  step "Merge pull request #$n"
  kv "Title" "$(gh pr view "$n" --json title -q .title)"
  check_merge_order "$n"
  gh pr merge "$n" --merge >/dev/null
  [ "$(gh pr view "$n" --json state -q .state)" = "MERGED" ] || die "#$n was not merged"
  ok "#$n merged"
  step "Update local $BRANCH"
  git checkout -q "$BRANCH" && git pull -q --ff-only
  kv "Now at" "$(git log --oneline -1)"
  ok "Local $BRANCH is up to date"
}

cmd_backup() {
  # Read-only: looks for scheduled jobs and recent database dumps on the droplet; changes nothing
  step "Scheduled jobs"
  remote 'n=0
    for u in root $(ls /home); do
      l=$(crontab -l -u "$u" 2>/dev/null | grep -vE "^[[:space:]]*(#|$)")
      [ -n "$l" ] && { echo "  $u:"; echo "$l" | sed "s/^/    /"; n=1; }
    done
    for f in /etc/cron.d/* /etc/cron.daily/*; do
      grep -qiE "mysqldump|backup" "$f" 2>/dev/null && { echo "  $f"; n=1; }
    done
    systemctl list-timers --all --no-pager --no-legend 2>/dev/null | grep -iE "backup|dump|mysql" | sed "s/^/  timer: /" | grep . && n=1
    [ $n = 1 ] || echo "  ! No backup job scheduled"; true' || bad "SSH to $SERVER failed"

  step "Backup files"
  remote 'f=$(find / -xdev -type f \( -name "*.sql" -o -name "*.sql.gz" -o -name "*.sql.gz.*" -o -name "*.sql.gpg" -o -name "*.sql.enc" \) -mtime -60 -printf "%T@ %TY-%Tm-%Td %TH:%TM  %s  %p\n" 2>/dev/null \
      | grep -vE "/(proc|opt/daftar-albaqala|usr|var/lib/mysql)/" | sort -rn | head -8)
    if [ -z "$f" ]; then echo "  ✖ No database dump found on the droplet (last 60 days)"; exit 0; fi
    echo "$f" | cut -d" " -f2- | sed "s/^/    /"
    age=$(( ( $(date +%s) - $(echo "$f" | head -1 | cut -d. -f1) ) / 3600 ))
    if [ $age -le 26 ]; then echo "  ✔ Newest dump is ${age}h old"; else echo "  ! Newest dump is ${age}h old"; fi' || bad "SSH to $SERVER failed"
  info "DigitalOcean's own Backups/Snapshots are not visible from here: Droplet → Backups tab."
}

cmd_logs() { step "Server log ($PM2_NAME)"; remote "pm2 logs $PM2_NAME --lines ${1:-60} --nostream"; }

# ── Dispatch ────────────────────────────────────────────────────────────────
COMMANDS=(health pull test server web release apk phone logs backup version merge)
c="${1:-}"; shift || true
if [[ " ${COMMANDS[*]} " == *" $c "* ]]; then
  t=$SECONDS; "cmd_$c" "$@"; printf '\n%sDone in %ss%s\n' "$D" "$((SECONDS - t))" "$N"
else
  echo "Usage: scripts/deploy.sh ${COMMANDS[*]}" | sed 's/ /|/4g'; exit 1
fi
