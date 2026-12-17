#!/usr/bin/env bash
# 在服务器激活前端发布包
# 只做「解包 + 切换 current 软链 + 健康检查」，不修改 nginx 配置，避免覆盖线上站点设置
set -euo pipefail
[[ "${1:-}" =~ ^[0-9]+-[0-9]+$ ]]

BASE=/apps/fund-web
ID="$1"
REL="$BASE/releases/$ID"

mkdir -p "$BASE/releases"
rm -rf "$REL"
mkdir -p "$REL"
tar -xzf "$BASE/$ID.tgz" -C "$REL"
chmod -R a+rX "$BASE"
ln -sfn "$REL" "$BASE/current"
rm -f "$BASE/$ID.tgz"

# 只保留最近 5 个版本，避免磁盘无限增长
ls -1dt "$BASE"/releases/* 2>/dev/null | tail -n +6 | xargs -r rm -rf

# 健康检查：直接打本机，绕开 DNS 与 CDN
for _ in {1..10}; do
  if curl -fsS --max-time 3 --resolve fund.v0710.top:443:127.0.0.1 https://fund.v0710.top/ >/dev/null; then
    echo "activated $REL"
    exit 0
  fi
  sleep 1
done

echo "health check failed for $REL"
exit 1
