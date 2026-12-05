/* Локальный сервер для «Картотеки»:
   - раздаёт статику PWA
   - ищет обложки русских и зарубежных изданий без CORS (/api/covers)
   - распознаёт книги по фото через OpenRouter + Gemini Vision (/api/recognize), если задан OPENROUTER_API_KEY в окружении */
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT) || 8787;
const ROOT = __dirname;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

async function findCovers(title = "", author = "") {
  const urls = [];
  const q = `${title} ${author}`.trim();
  if (!q) return urls;

  // 1. ЛитРес — качественные русскоязычные обложки
  try {
    const lr = await fetch(
      `https://api.litres.ru/foundation/api/search?q=${encodeURIComponent(q)}&types=text_book&types=audiobook&limit=10`,
      { headers: { "User-Agent": "Mozilla/5.0" } }
    );
    if (lr.ok) {
      const j = await lr.json();
      for (const item of j.payload?.data || []) {
        const cu = item.instance?.cover_url;
        if (cu) urls.push(`https://cv2.litres.ru${cu.replace("/cover/", "/cover_max1500/")}`);
      }
    }
  } catch {}

  // 2. Open Library — международные обложки
  try {
    const surname = (author || "").trim().split(/\s+/).pop() || "";
    const ol = await fetch(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(`${title} ${surname}`.trim())}&limit=8&fields=cover_i`
    );
    if (ol.ok) {
      const j = await ol.json();
      for (const d of j.docs || []) {
        if (d.cover_i) urls.push(`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`);
      }
    }
  } catch {}

  return [...new Set(urls)];
}

async function recognizeBooksByPhoto(imageDataUrl, clientKey, clientModel) {
  const apiKey = (clientKey || process.env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) {
    return { status: 401, data: { error: "MISSING_KEY" } };
  }
  const models = [
    clientModel,
    "google/gemini-3.8-flash",
    "google/gemini-3.5-flash",
    "google/gemini-2.5-flash-lite",
  ].filter(Boolean);

  const prompt =
    "Ты эксперт-библиограф. Распознай все книги на этом фото (это может быть одна обложка, стопка книг, корешки на полке или сфотографированный список книг). " +
    "Верни СТРОГО валидный JSON-объект вида: {\"books\":[{\"title\":\"Точное название книги\",\"author\":\"Имя и фамилия автора\",\"pages\":320}]}. " +
    "Если автор на обложке не виден, вспомни реального автора этой книги. Исправляй опечатки, пиши названия на том языке, на котором книга (преимущественно на русском). Если число страниц неизвестно, ставь null.";

  let lastErr = "Не удалось распознать изображение";
  for (const model of [...new Set(models)]) {
    try {
      const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "X-Title": "Kartoteka Bookshelf",
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: prompt },
                { type: "image_url", image_url: { url: imageDataUrl } },
              ],
            },
          ],
          response_format: { type: "json_object" },
        }),
      });
      const txt = await r.text();
      if (!r.ok) {
        lastErr = txt.slice(0, 200);
        continue;
      }
      const j = JSON.parse(txt);
      const raw = j.choices?.[0]?.message?.content || "{}";
      const clean = raw.replace(/^```json\s*|```\s*$/g, "").trim();
      const parsed = JSON.parse(clean);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.books) ? parsed.books : [parsed];
      return { status: 200, data: { books: list.filter((b) => b && b.title), model } };
    } catch (e) {
      lastErr = e.message;
    }
  }
  return { status: 502, data: { error: lastErr } };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 12 * 1024 * 1024) req.destroy();
    });
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); } catch (e) { reject(e); }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);

  if (u.pathname === "/api/ai-status") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ serverKey: Boolean(process.env.OPENROUTER_API_KEY) }));
  }

  if (u.pathname === "/api/covers") {
    const title = u.searchParams.get("title") || "";
    const author = u.searchParams.get("author") || "";
    const urls = await findCovers(title, author);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ urls }));
  }

  if (u.pathname === "/api/recognize" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const result = await recognizeBooksByPhoto(body.image, body.apiKey, body.model);
      res.writeHead(result.status, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify(result.data));
    } catch (e) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: e.message }));
    }
  }

  let rel = decodeURIComponent(u.pathname === "/" ? "/index.html" : u.pathname);
  const safePath = path.normalize(path.join(ROOT, rel));
  if (!safePath.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(safePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    const ext = path.extname(safePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Картотека запущена: http://localhost:${PORT}`);
});
