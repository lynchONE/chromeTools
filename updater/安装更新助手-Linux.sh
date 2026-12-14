#!/bin/bash
# 在扩展根目录运行：bash updater/安装更新助手-Linux.sh
set -eu
if [[ ! -x /usr/bin/python3 ]]; then
  printf '请先安装系统 Python 3。\n' >&2
  exit 1
fi
exec /usr/bin/python3 -I "$(dirname "$0")/install-linux.py" "$@"
