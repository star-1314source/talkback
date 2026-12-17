#!/usr/bin/env bash
# 讲回去 TalkBack — macOS / Linux 启动脚本
cd "$(dirname "$0")" || exit 1
exec python3 server.py --open "$@"
