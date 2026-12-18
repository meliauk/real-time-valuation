#!/usr/bin/env bash
set -euo pipefail
[[ "$1" =~ ^[0-9]+-[0-9]+$ ]]
cd /apps/fund-api
export PATH="/apps/fund-api/node/bin:$PATH"
release="releases/$1"
mkdir -p releases
mkdir "$release"
tar -xzf "$1.tgz" -C "$release"
(cd "$release" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
previous=$(readlink current || true)
activate() {
  ln -s "$1" "next-$2" && mv -Tf "next-$2" current || return 1
  sudo -n systemctl restart fund-api.service || return 1
  if systemctl is-enabled --quiet fund-collector.service; then
    sudo -n systemctl restart fund-collector.service || return 1
  fi
}
ready() {
  for i in {1..15}; do
    if curl -fsS --max-time 2 http://127.0.0.1:3000/health | grep -q '"status":"alive"'; then
      if ! systemctl is-enabled --quiet fund-collector.service || systemctl is-active --quiet fund-collector.service; then
        return 0
      fi
    fi
    sleep 1
  done
  return 1
}
# 只保留最近 5 个版本：current 指向的目录永不删除，其余按时间保留最新 4 个
prune() {
  local current_target
  current_target=$(readlink -f current || true)
  {
    ls -1dt releases/* 2>/dev/null || true
  } | while read -r dir; do
    [ "$(readlink -f "$dir" 2>/dev/null)" = "$current_target" ] && continue
    printf '%s\n' "$dir"
  done | tail -n +5 | xargs -r rm -rf || true
  echo "保留版本数：$(ls -1 releases | wc -l)"
}

if activate "$release" "$1" && ready; then
  echo "Running $release"
  prune
else
  if [[ -n "$previous" ]]; then activate "$previous" "rollback-$1" && ready; fi
  exit 1
fi
