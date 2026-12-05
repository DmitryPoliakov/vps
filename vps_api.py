#!/usr/bin/env python3
"""Сервер «Картотеки» на VPS в Нидерландах (порт 8095 -> nginx HTTPS).
Берёт ключ OpenRouter из серверного .env (никаких пин-кодов и ключей на телефоне!),
ищет русские обложки на ЛитРес и распознаёт фото обложек/полок через Gemini Vision напрямую из Европы."""

import json
import os
import re
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = int(os.getenv("PORT", "8095"))
ENV_FILE = Path(os.getenv("ENV_FILE", "/opt/kartoteka/.env"))


def load_env_file(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env_file(ENV_FILE)


def fetch_json(url: str, method: str = "GET", headers: dict | None = None, payload: dict | None = None, timeout: int = 45) -> tuple[int, dict]:
    hdrs = {"User-Agent": "Mozilla/5.0 Kartoteka/1.0"}
    if headers:
        hdrs.update(headers)
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            return resp.status, json.loads(body) if body.strip() else {}
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(body)
        except Exception:
            return e.code, {"error": body[:300]}


def search_covers(title: str, author: str) -> list[str]:
    urls: list[str] = []
    q = f"{title} {author}".strip()
    if not q:
        return urls

    # 1. ЛитРес — русскоязычные обложки в высоком разрешении
    try:
        lr_url = f"https://api.litres.ru/foundation/api/search?q={urllib.parse.quote(q)}&types=text_book&types=audiobook&limit=10"
        code, j = fetch_json(lr_url, timeout=10)
        if code == 200:
            for item in (j.get("payload") or {}).get("data") or []:
                cu = (item.get("instance") or {}).get("cover_url")
                if cu:
                    urls.append("https://cv2.litres.ru" + cu.replace("/cover/", "/cover_max1500/"))
    except Exception:
        pass

    # 2. Open Library — международные обложки
    try:
        surname = (author or "").strip().split()[-1] if (author or "").strip() else ""
        ol_q = f"{title} {surname}".strip()
        ol_url = f"https://openlibrary.org/search.json?q={urllib.parse.quote(ol_q)}&limit=8&fields=cover_i"
        code, j = fetch_json(ol_url, timeout=10)
        if code == 200:
            for d in j.get("docs") or []:
                if d.get("cover_i"):
                    urls.append(f"https://covers.openlibrary.org/b/id/{d['cover_i']}-L.jpg")
    except Exception:
        pass

    seen = set()
    out = []
    for u in urls:
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


def recognize_photo(image_data_url: str, preferred_model: str | None = None) -> tuple[int, dict]:
    api_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        return 500, {"error": "На сервере не задан OPENROUTER_API_KEY"}

    models = []
    for m in [preferred_model, os.getenv("OPENROUTER_MODEL"), "google/gemini-3.5-flash", "google/gemini-3.8-flash", "google/gemini-2.5-flash-lite"]:
        if m and m not in models:
            models.append(m)

    prompt = (
        "Ты эксперт-библиограф. Распознай все книги на этом фото (обложка, стопка книг, корешки на полке или сфотографированный список книг). "
        'Верни СТРОГО валидный JSON-объект вида: {"books":[{"title":"Точное название книги","author":"Имя и фамилия автора","pages":320}]}. '
        "Если автор на обложке не виден, вспомни реального автора этой книги. Пиши названия на русском, если книга русскоязычная. Если число страниц неизвестно, ставь null."
    )

    last_err = "Не удалось распознать изображение"
    for model in models:
        try:
            code, j = fetch_json(
                "https://openrouter.ai/api/v1/chat/completions",
                method="POST",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "X-Title": "Kartoteka Bookshelf NL",
                },
                payload={
                    "model": model,
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": prompt},
                                {"type": "image_url", "image_url": {"url": image_data_url}},
                            ],
                        }
                    ],
                    "response_format": {"type": "json_object"},
                },
                timeout=50,
            )
            if code != 200:
                last_err = f"OpenRouter {code}: {str(j)[:180]}"
                continue
            raw = (((j.get("choices") or [{}])[0].get("message") or {}).get("content") or "{}").strip()
            raw = re.sub(r"^```json\s*|\s*```$", "", raw).strip()
            parsed = json.loads(raw)
            items = parsed if isinstance(parsed, list) else parsed.get("books", [parsed])
            books = [b for b in items if isinstance(b, dict) and b.get("title")]
            return 200, {"books": books, "model": model}
        except Exception as e:
            last_err = str(e)

    return 502, {"error": last_err}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, status: int, data: dict) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self._send_json(200, {"ok": True})

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            return self._send_json(200, {"ok": True, "aiReady": bool(os.getenv("OPENROUTER_API_KEY"))})
        if parsed.path == "/api/covers":
            qs = urllib.parse.parse_qs(parsed.query)
            title = (qs.get("title") or [""])[0]
            author = (qs.get("author") or [""])[0]
            return self._send_json(200, {"urls": search_covers(title, author)})
        self._send_json(404, {"error": "Not found"})

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/recognize":
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 15 * 1024 * 1024:
                return self._send_json(400, {"error": "Некорректный размер снимка"})
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            image = body.get("image") or ""
            if not image.startswith("data:image/"):
                return self._send_json(400, {"error": "Ожидалось изображение"})
            status, res = recognize_photo(image, body.get("model"))
            return self._send_json(status, res)
        self._send_json(404, {"error": "Not found"})


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Kartoteka API listening on 127.0.0.1:{PORT}", flush=True)
    srv.serve_forever()
