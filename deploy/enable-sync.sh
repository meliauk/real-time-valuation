#!/usr/bin/env bash
set -euo pipefail
[[ "$1" =~ ^[0-9]+-[0-9]+$ ]]
id=$1
api=/apps/fund-api
web=/apps/fund-web
envfile=/etc/fund-api.env
site=/etc/nginx/snippets/fund-site.conf
old_api=$(readlink -f "$api/current")
old_web=$(readlink -f "$web/current")
[[ "$old_api" == "$api/releases/"* && "$old_web" == "$web/releases/"* ]]
[[ -f "$envfile" && -f "$site" && ! -e "$api/releases/$id" && ! -e "$web/releases/$id" ]]
grep -q '^REDIS_PASSWORD=.' "$envfile"
grep -q '^SUPABASE_KEY=.' "$envfile"
grep -q '^DATA_MODE=supabase$' "$envfile"
grep -q '^NODE_ENV=production$' "$envfile"
grep -q '^SUPABASE_URL=https://mkrwnqvpdhnlixbtbikk.supabase.co$' "$envfile"
backup="/etc/fund-sync-backup-$id"
install -d -m 700 "$backup"
cp -p "$envfile" "$backup/api.env"
cp -p "$site" "$backup/site.conf"
printf '%s\n%s\n' "$old_api" "$old_web" > "$backup/releases"
release="$web/releases/$id"
mkdir "$release"
tar -xzf "$web/$id.tgz" -C "$release"
test -s "$release/index.html"
if [[ -d "$old_web/assets" ]]; then
  cp -an "$old_web/assets/." "$release/assets/"
fi
chmod -R a+rX "$release"
restore() {
  trap - ERR
  set +e
  cp -p "$backup/api.env" "$envfile"
  cp -p "$backup/site.conf" "$site"
  ln -sfnT "$old_api" "$api/current"
  ln -sfnT "$old_web" "$web/current"
  systemctl restart fund-api
  nginx -t && systemctl reload nginx
  exit 1
}
trap restore ERR
sed -i -E '/^(SYNC_ENABLED|REDIS_ENABLED)=/d' "$envfile"
printf '\nSYNC_ENABLED=true\nREDIS_ENABLED=true\n' >> "$envfile"
chmod 600 "$envfile"
python3 - "$site" <<'PY'
import re,sys
from pathlib import Path
file = Path(sys.argv[1])
text = file.read_text()
pattern = r'(?ms)(^[ \t]*location\s+/api/v1/\s*\{)([^{}]*)(\})'
def replace(match):
    body = re.sub(r'(?m)^[ \t]*client_max_body_size\s+[^;]+;[ \t]*\n?', '', match[2])
    return match[1] + '\n    client_max_body_size 512k;' + body + match[3]
updated, count = re.subn(pattern, replace, text)
if count != 1:
    raise SystemExit('Expected one API location')
file.write_text(updated)
PY
nginx -t
bash "$api/$id-activate.sh" "$id"
systemctl reload nginx
check() {
  curl -fsS --max-time 5 http://127.0.0.1:3000/health | python3 -c 'import json,sys
d=json.load(sys.stdin)
s=d.get("sync") or {}
sys.exit(0 if d.get("redis")=="ready" and s.get("enabled") and s.get("queueEnabled") and s.get("workerRunning") else 1)'
}
for i in {1..15}; do
  if check; then break; fi
  sleep 1
done
check || restore
status=$(curl --max-time 10 -sS --resolve fund-api.v0710.top:443:127.0.0.1 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"expected":0,"payload":{"test":true}}' https://fund-api.v0710.top/api/v1/sync)
[[ "$status" == 401 ]] || restore
ln -s "$release" "$web/next-$id"
mv -Tf "$web/next-$id" "$web/current"
curl -fsS --max-time 10 --resolve fund.v0710.top:443:127.0.0.1 https://fund.v0710.top/version.json | cmp - "$release/version.json"
trap - ERR
echo "Production sync active: $id"
