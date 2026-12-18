#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
讲回去 TalkBack · 本地服务
================================
零第三方依赖：只用 Python 3 标准库。

它做两件事：
  1. 把 app/ 目录作为静态站点托管（默认 http://127.0.0.1:8788）
  2. 把浏览器的 AI 请求转发给 DeepSeek（POST /api/chat），API Key 只留在本机 .env 里

用法：
    python server.py            # 启动，默认 8788 端口
    python server.py --port 9000 --open
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import socket
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
APP_DIR = ROOT / "app"
VERSION = "2.4.0"

DEFAULT_BASE = "https://api.deepseek.com/v1"
DEFAULT_MODEL = "deepseek-chat"
OPENMAIC_URL = os.environ.get("TALKBACK_OPENMAIC", "http://localhost:3000")

mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/json; charset=utf-8", ".json")


# --------------------------------------------------------------------------- #
# 配置读取
# --------------------------------------------------------------------------- #
def read_env_file(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path.exists():
        return out
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        val = val.strip().strip('"').strip("'")
        out[key.strip()] = val
    return out


def load_config() -> dict[str, str]:
    """优先级：真实环境变量 > .env.local > .env"""
    cfg: dict[str, str] = {}
    for name in (".env", ".env.local"):
        cfg.update({k: v for k, v in read_env_file(ROOT / name).items() if v})

    extra = os.environ.get("TALKBACK_ENV", "").strip()
    if extra:
        cfg.update({k: v for k, v in read_env_file(Path(extra)).items() if v})

    key = (
        os.environ.get("TALKBACK_API_KEY")
        or os.environ.get("DEEPSEEK_API_KEY")
        or cfg.get("TALKBACK_API_KEY")
        or cfg.get("DEEPSEEK_API_KEY")
        or cfg.get("OPENAI_API_KEY")
        or ""
    ).strip()
    base = (
        os.environ.get("TALKBACK_BASE_URL")
        or cfg.get("TALKBACK_BASE_URL")
        or cfg.get("DEEPSEEK_BASE_URL")
        or cfg.get("OPENAI_BASE_URL")
        or DEFAULT_BASE
    ).strip().rstrip("/")
    model = (os.environ.get("TALKBACK_MODEL") or cfg.get("TALKBACK_MODEL") or DEFAULT_MODEL).strip()
    openmaic = (os.environ.get("TALKBACK_OPENMAIC") or cfg.get("TALKBACK_OPENMAIC") or OPENMAIC_URL).strip()
    return {"key": key, "base": base, "model": model, "openmaic": openmaic}


def port_open(host: str, port: int, timeout: float = 0.35) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def openmaic_alive(url: str) -> bool:
    try:
        p = urlparse(url)
        host = p.hostname or "localhost"
        port = p.port or (443 if p.scheme == "https" else 80)
        return port_open(host, port)
    except Exception:
        return False


def openmaic_frame_info(url: str, app_port: int | None = None) -> dict:
    """探测 OpenMAIC 是否在线，以及它的 CSP 是否允许被本服务（另一个端口）内嵌。

    OpenMAIC 默认只发 `frame-ancestors 'self'`，跨端口 iframe 会被浏览器拦下；
    在它的 .env.local 里加 ALLOWED_FRAME_ANCESTORS=http://127.0.0.1:8788 并重启即可放行。
    """
    info = {"url": url, "alive": openmaic_alive(url), "embeddable": False, "frameAncestors": [], "reason": ""}
    if not info["alive"]:
        info["reason"] = "offline"
        return info
    try:
        req = urllib.request.Request(url, method="GET", headers={"User-Agent": f"TalkBack/{VERSION}"})
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            headers = resp.headers
    except Exception:
        info["reason"] = "probe_failed"
        return info
    csp = headers.get("Content-Security-Policy", "") or ""
    xfo = (headers.get("X-Frame-Options", "") or "").strip().lower()
    m = re.search(r"frame-ancestors\s+([^;]+)", csp, re.I)
    origins = [x.strip().lower() for x in m.group(1).split() if x.strip()] if m else []
    info["frameAncestors"] = origins
    allowed = {"*", "http://127.0.0.1:*", "http://localhost:*", "http://127.0.0.1", "http://localhost"}
    if app_port:
        allowed |= {f"http://127.0.0.1:{app_port}", f"http://localhost:{app_port}"}
    if origins:
        # 'self' 只代表 OpenMAIC 自己的源；TalkBack 是另一个端口，不能算
        info["embeddable"] = any(o == "*" or o in allowed for o in origins)
    elif not xfo:
        info["embeddable"] = True
    info["reason"] = "" if info["embeddable"] else "blocked"
    return info


# --------------------------------------------------------------------------- #
# 上游调用
# --------------------------------------------------------------------------- #
def call_deepseek(cfg: dict[str, str], body: dict) -> tuple[int, dict]:
    if not cfg["key"]:
        return 400, {
            "ok": False,
            "error": "no_key",
            "message": "本地服务还没有配置 API Key：把 .env.example 复制为 .env，填入 TALKBACK_API_KEY 后重启。",
        }
    payload = {
        "model": body.get("model") or cfg["model"],
        "messages": body.get("messages") or [],
        "temperature": float(body.get("temperature", 0.6)),
        "max_tokens": int(body.get("max_tokens", 2600)),
        "stream": False,
    }
    if body.get("json_mode", True):
        payload["response_format"] = {"type": "json_object"}

    req = urllib.request.Request(
        f"{cfg['base']}/chat/completions",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {cfg['key']}",
            "User-Agent": f"TalkBack/{VERSION}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        content = data["choices"][0]["message"]["content"]
        usage = data.get("usage", {})
        return 200, {
            "ok": True,
            "content": content,
            "model": data.get("model", payload["model"]),
            "usage": {"prompt": usage.get("prompt_tokens", 0), "completion": usage.get("completion_tokens", 0)},
        }
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", errors="ignore")[:600]
        except Exception:
            pass
        hint = {
            401: "API Key 无效或已过期，请检查 .env 里的 TALKBACK_API_KEY。",
            402: "账户余额不足，请到 DeepSeek 平台充值。",
            429: "请求太频繁了，等几秒再试一次。",
        }.get(e.code, f"模型服务返回 HTTP {e.code}。")
        return 502, {"ok": False, "error": "upstream", "status": e.code, "message": hint, "detail": detail}
    except Exception as e:  # 超时 / 断网
        return 502, {"ok": False, "error": "network", "message": f"连不上模型服务：{e}"}


# --------------------------------------------------------------------------- #
# HTTP 处理
# --------------------------------------------------------------------------- #
class Handler(BaseHTTPRequestHandler):
    server_version = f"TalkBack/{VERSION}"
    cfg: dict[str, str] = {}

    # 静音默认访问日志，只保留错误
    def log_message(self, fmt, *args):
        if args and str(args[1] if len(args) > 1 else "").startswith(("4", "5")):
            sys.stderr.write("[http] %s\n" % (fmt % args))

    # ---- helpers ----------------------------------------------------------
    def send_json(self, status: int, obj: dict):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def read_json(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
        except ValueError:
            return None
        if length <= 0 or length > 16 * 1024 * 1024:  # 含手写笔记图片（base64）时体积会大一些
            return None
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return None

    def serve_static(self, rel: str, head: bool = False):
        rel = rel.split("?", 1)[0]
        if rel in ("", "/"):
            rel = "/index.html"
        target = (APP_DIR / rel.lstrip("/")).resolve()
        if not str(target).startswith(str(APP_DIR.resolve())):
            self.send_error(403)
            return
        if target.is_dir():
            target = target / "index.html"
        if not target.exists():
            self.send_error(404, "Not Found")
            return
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        raw = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if not head:
            self.wfile.write(raw)

    # ---- routes -----------------------------------------------------------
    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/health":
            cfg = self.cfg
            self.send_json(
                200,
                {
                    "ok": True,
                    "app": "talkback",
                    "version": VERSION,
                    "mode": "server",
                    "hasKey": bool(cfg["key"]),
                    "model": cfg["model"],
                    "base": cfg["base"],
                    "openmaic": openmaic_frame_info(cfg["openmaic"], self.server.server_port),
                },
            )
            return
        if path == "/api/openmaic":
            self.send_json(200, openmaic_frame_info(self.cfg["openmaic"], self.server.server_port))
            return
        self.serve_static(path)

    def do_HEAD(self):
        path = urlparse(self.path).path
        if path == "/api/health":
            raw = json.dumps(
                {"ok": True, "app": "talkback", "version": VERSION}, ensure_ascii=False
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        self.serve_static(path, head=True)

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/chat":
            body = self.read_json()
            if body is None:
                self.send_json(400, {"ok": False, "error": "bad_request", "message": "请求体不是合法 JSON。"})
                return
            if not self.cfg["key"]:
                self.send_json(
                    400,
                    {
                        "ok": False,
                        "error": "no_key",
                        "message": "还没有配置 API Key：复制 .env.example 为 .env，填入 TALKBACK_API_KEY 后重启服务。",
                    },
                )
                return
            status, result = call_deepseek(self.cfg, body)
            self.send_json(status, result)
            return
        self.send_json(404, {"ok": False, "error": "not_found"})

    # ---- 兼容性 -----------------------------------------------------------
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Allow", "GET, POST, OPTIONS")
        self.end_headers()


def main():
    ap = argparse.ArgumentParser(description="讲回去 TalkBack 本地服务")
    ap.add_argument("--port", type=int, default=8788, help="端口（默认 8788）")
    ap.add_argument("--host", default="127.0.0.1", help="监听地址（默认仅本机）")
    ap.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    ap.add_argument("--no-color", action="store_true")
    args = ap.parse_args()

    if not APP_DIR.exists():
        sys.exit("找不到 app/ 目录，请在项目根目录运行 server.py")

    cfg = load_config()
    Handler.cfg = cfg
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    url = f"http://127.0.0.1:{args.port}"

    print("")
    print("  讲回去 TalkBack  ·  本地服务已启动")
    print("  " + "─" * 46)
    print(f"  打开地址   {url}")
    print(f"  模型通道   {cfg['base']}  ({cfg['model']})")
    print(f"  API Key    {'已配置 OK' if cfg['key'] else '未配置 — 复制 .env.example 为 .env 并填入 TALKBACK_API_KEY'}")
    print(f"  OpenMAIC   {cfg['openmaic']}  {'在线 OK' if openmaic_alive(cfg['openmaic']) else '未启动（上课时可稍后再开）'}")
    print("  " + "─" * 46)
    print("  按 Ctrl+C 停止")
    print("")

    if args.open:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  已停止，下次见。")
        httpd.server_close()


if __name__ == "__main__":
    main()
