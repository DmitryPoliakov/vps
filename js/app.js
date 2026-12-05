/* Картотека — личная библиотека в духе Apple Music. Чистый JS, данные в localStorage. */
(() => {
  "use strict";

  const STORE_KEY = "kartoteka.v2";
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const plural = (n, f) => { const a = Math.abs(n) % 100, b = a % 10; return f[a > 10 && a < 20 ? 2 : b > 1 && b < 5 ? 1 : b === 1 ? 0 : 2]; };
  const books = (n) => `${n} ${plural(n, ["книга", "книги", "книг"])}`;
  const uid = () => "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const STATUS = { read: "Прочитано", reading: "Читаю", planned: "В планах" };
  const FORMATS = { paper: "Бумажная", ebook: "Электронная", audio: "Аудиокнига" };
  const FORMAT_SHORT = { paper: "Бумага", ebook: "E-book", audio: "Аудио" };
  const MOODS = ["уютная", "до слёз", "смешная", "перечитать", "мотивирует", "классика", "для души", "подарить", "философская", "детская"];
  const PALETTES = [
    ["#1f3b2f", "#0c1a14", "#e9dcb8"], ["#4a1621", "#1c080d", "#f0d9a8"], ["#18284a", "#090f1f", "#d9c38e"],
    ["#3b1f44", "#150a1a", "#ecd6c0"], ["#5a3a17", "#20130a", "#f4e6c4"], ["#173f46", "#071a1d", "#e6d5a6"],
    ["#2b2b33", "#0e0e12", "#c9a86a"], ["#5b2a1c", "#1e0c07", "#f1dcc0"], ["#2c3a1a", "#0f1608", "#eadfb0"],
  ];

  /* ---------------- state ---------------- */
  let state = load();
  let ui = { view: "library", filter: "all", sort: "order", query: "", openId: null };

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && Array.isArray(s.books)) {
        // Бережно подливаем новые стартовые книги (например, новый год), не теряя пользовательские правки
        const existingIds = new Set(s.books.map((b) => b.id));
        let changed = false;
        for (const sb of window.SEED_BOOKS || []) {
          if (!existingIds.has(sb.id)) {
            s.books.push(structuredClone(sb));
            changed = true;
          }
        }
        // Если «Роман с самим собой» в 2025 ещё числился «reading» без пользовательских заметок, синхронизируем статус (т.к. дочитана в 2026)
        const b15 = s.books.find((b) => b.id === "b2025-15");
        if (b15 && b15.status === "reading" && !b15.notes && !b15.rating) {
          b15.title = "Роман с самим собой (1/2)";
          b15.status = "read";
          b15.notes = "Первая половина книги прочитана в 2025 году, дочитана в начале 2026-го.";
          changed = true;
        }
        s.goals = { ...window.SEED_GOALS, ...(s.goals || {}) };
        const merged = { goals: {}, readingMinutes: 0, ...s };
        if (changed) localStorage.setItem(STORE_KEY, JSON.stringify(merged));
        return merged;
      }
    } catch (e) { /* испорченные данные — начинаем с исходных */ }
    return { books: structuredClone(window.SEED_BOOKS), goals: { ...window.SEED_GOALS }, readingMinutes: 0 };
  }
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  const byId = (id) => state.books.find((b) => b.id === id);
  const years = () => [...new Set(state.books.map((b) => b.year).concat(Object.keys(state.goals).map(Number)))].sort((a, b) => b - a);

  function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
  const palette = (b) => PALETTES[hash(b.title + b.author) % PALETTES.length];

  /* ---------------- covers ---------------- */
  function coverHTML(b, cls = "") {
    const p = palette(b);
    const loading = !b.cover && !b.coverTried ? " loading" : "";
    return `<div class="cover ${cls}${loading}" data-cover="${b.id}">
      <div class="gen" style="background:linear-gradient(155deg,${p[0]},${p[1]});--g-ink:${p[2]}">
        <div class="gen-author">${esc(b.author)}</div><div class="gen-orn"></div><div class="gen-title">${esc(b.title)}</div>
      </div>
      ${b.cover ? `<img src="${esc(b.cover)}" alt="Обложка: ${esc(b.title)}" loading="lazy" onerror="this.remove()">` : ""}
    </div>`;
  }
  const coverBg = (b) => b.cover ? `background-image:url('${esc(b.cover)}')` : `background:linear-gradient(155deg,${palette(b)[0]},${palette(b)[1]})`;

  async function searchCovers(title, author) {
    const surname = (author || "").trim().split(/\s+/).pop() || "";
    const urls = [];
    const qFull = `${title} ${author}`.trim();

    // 1. Облачный поиск русских обложек ЛитРес (работает прямо на GitHub Pages / iPhone без своего сервера)
    if (qFull) {
      const target = `https://api.litres.ru/foundation/api/search?q=${encodeURIComponent(qFull)}&types=text_book&types=audiobook&limit=8`;
      for (const proxy of [
        `https://api.allorigins.win/raw?url=${encodeURIComponent(target)}`,
        `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(target)}`,
      ]) {
        try {
          const pr = await fetch(proxy);
          if (pr.ok) {
            const j = await pr.json();
            for (const item of j.payload?.data || []) {
              const cu = item.instance?.cover_url;
              if (cu) urls.push(`https://cv2.litres.ru${cu.replace("/cover/", "/cover_max1500/")}`);
            }
            if (urls.length) break;
          }
        } catch (e) { /* пробуем следующий облачный источник */ }
      }
    }

    // 2. Open Library
    if (urls.length < 3) {
      try {
        const r = await fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(`${title} ${surname}`.trim())}&limit=8&fields=cover_i`);
        const j = await r.json();
        for (const d of j.docs || []) if (d.cover_i) urls.push(`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`);
      } catch (e) { /* ignore */ }
    }

    // 3. Google Books
    if (urls.length < 3) {
      try {
        const r = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(`${title} ${surname}`.trim())}&printType=books&maxResults=8`);
        if (r.ok) {
          const j = await r.json();
          for (const it of j.items || []) {
            const l = it.volumeInfo?.imageLinks;
            const u = l && (l.thumbnail || l.smallThumbnail);
            if (u) urls.push(u.replace("http://", "https://").replace("&edge=curl", "") + "&fife=w600-h900");
          }
        }
      } catch (e) { /* нет сети — используем сгенерированную обложку */ }
    }
    return [...new Set(urls)];
  }

  let coverQueueRunning = false;
  async function runCoverQueue() {
    if (coverQueueRunning) return;
    coverQueueRunning = true;
    let b;
    while ((b = state.books.find((x) => !x.cover && !x.coverTried))) {
      const found = await searchCovers(b.title, b.author);
      b.coverTried = true;
      if (found[0]) b.cover = found[0];
      save();
      refreshCover(b);
      await new Promise((r) => setTimeout(r, 200));
    }
    coverQueueRunning = false;
  }
  function refreshCover(b) {
    $$(`[data-cover="${b.id}"]`).forEach((el) => {
      const cls = [...el.classList].filter((c) => c !== "cover" && c !== "loading").join(" ");
      el.outerHTML = coverHTML(b, cls);
    });
    $$(`[data-bg="${b.id}"]`).forEach((el) => el.setAttribute("style", coverBg(b)));
  }

  /* ---------------- filtering ---------------- */
  function visibleBooks(list = state.books) {
    const q = ui.query.trim().toLowerCase();
    let out = list.filter((b) => {
      if (ui.filter !== "all" && b.status !== ui.filter) return false;
      if (!q) return true;
      return [b.title, b.author, ...(b.tags || []), String(b.year)].join(" ").toLowerCase().includes(q);
    });
    const cmp = {
      order: (a, b) => a.order - b.order,
      rating: (a, b) => (b.rating || 0) - (a.rating || 0) || a.order - b.order,
      author: (a, b) => a.author.localeCompare(b.author, "ru"),
      title: (a, b) => a.title.localeCompare(b.title, "ru"),
    }[ui.sort];
    return out.sort(cmp);
  }

  /* ---------------- sidebar ---------------- */
  const ICONS = {
    library: '<svg viewBox="0 0 24 24"><path d="M4 4h4v16H4zM10 4h4v16h-4zM16.5 4.5l3.8 1-4 15-3.8-1z"/></svg>',
    reading: '<svg viewBox="0 0 24 24"><path d="M2 5h6a4 4 0 0 1 4 4v11a3 3 0 0 0-3-3H2zM22 5h-6a4 4 0 0 0-4 4v11a3 3 0 0 1 3-3h7z"/></svg>',
    planned: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    quotes: '<svg viewBox="0 0 24 24"><path d="M7 7h4v4c0 3-1.5 5-4 6M15 7h4v4c0 3-1.5 5-4 6"/></svg>',
    stats: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  };
  function readerRank(n) {
    if (n >= 50) return "Хранитель манускриптов";
    if (n >= 25) return "Коллекционер историй";
    if (n >= 12) return "Почётный библиофил";
    if (n >= 5) return "Ночной чтец";
    return "Искатель сюжетов";
  }
  function renderSidebar() {
    const c = (s) => state.books.filter((b) => b.status === s).length;
    const readCount = c("read");
    const qn = state.books.reduce((n, b) => n + (b.quotes?.length || 0), 0);
    const item = (view, label, count) => `<button class="nav-item ${ui.view === view ? "active" : ""}" data-action="nav" data-view="${view}">${ICONS[view]}<span>${label}</span>${count != null ? `<span class="count">${count}</span>` : ""}</button>`;
    $("#sidebar").innerHTML = `
      <div class="brand"><div class="brand-mark">К</div><div class="brand-name">Картотека</div></div>
      <nav class="nav-group">
        <div class="nav-title">Медиатека</div>
        ${item("library", "Библиотека", state.books.length)}
        ${item("reading", "Сейчас читаю", c("reading"))}
        ${item("planned", "Хочу прочитать", c("planned"))}
        ${item("quotes", "Цитаты", qn)}
        ${item("stats", "Статистика")}
      </nav>
      <nav class="nav-group years">
        <div class="nav-title">Годы</div>
        ${years().map((y) => `<button class="nav-item ${ui.view === "year:" + y ? "active" : ""}" data-action="nav" data-view="year:${y}"><span class="nav-year">${y}</span><span class="count">${state.books.filter((b) => b.year === y).length}</span></button>`).join("")}
        <button class="nav-item nav-add" data-action="add-year"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Новый год</button>
      </nav>
      <div class="exlibris">
        <div class="exlibris-eyebrow">Ex Libris</div>
        <div class="exlibris-rank">${readerRank(readCount)}</div>
        <div class="exlibris-sub">${books(readCount)} за плечами${state.readingMinutes ? ` · ${state.readingMinutes} мин в тишине` : ""}</div>
      </div>
      <div class="sidebar-foot">
        <button class="nav-item" data-action="scan-photo"><svg viewBox="0 0 24 24"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>Добавить по фото (ИИ)</button>
        <button class="nav-item" data-action="bulk"><svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>Импорт списком</button>
        <button class="nav-item" data-action="settings"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>Настройки ИИ и копий</button>
        <button class="nav-item" data-action="export"><svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg>Сохранить копию</button>
        <button class="nav-item" data-action="import"><svg viewBox="0 0 24 24"><path d="M12 15V3M7 8l5-5 5 5M4 21h16"/></svg>Загрузить копию</button>
        <button class="nav-item" data-action="reset-seed"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/></svg>Сбросить к исходным</button>
      </div>`;
  }

  /* ---------------- views ---------------- */
  function render() {
    renderSidebar();
    const v = ui.view;
    const html = v === "stats" ? viewStats() : v === "quotes" ? viewQuotes() : viewShelves();
    $("#view").innerHTML = html;
    animateRings();
    runCoverQueue();
  }

  function cardHTML(b, showNum) {
    const badge = b.status === "reading" ? `<div class="card-bar"><i style="width:${b.progress || 0}%"></i></div>`
      : b.status === "planned" ? `<span class="card-badge plan">В планах</span>` : "";
    const fmt = b.format && b.format !== "paper" && b.status !== "reading" ? `<span class="card-fmt">${FORMAT_SHORT[b.format]}</span>` : "";
    return `<button class="card" data-action="open" data-id="${b.id}">
      <div class="card-cover">${coverHTML(b)}
        ${showNum ? `<span class="card-num">${b.order}</span>` : ""}${badge}${fmt}
        <span class="card-open"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>
      </div>
      <div><div class="card-title">${esc(b.title)}</div><div class="card-author">${esc(b.author)}</div>
      ${b.rating ? `<div class="card-stars" aria-label="Оценка ${b.rating} из 5">${"★".repeat(b.rating)}</div>` : ""}</div>
    </button>`;
  }

  function ringHTML(y, done, goal) {
    const C = 2 * Math.PI * 36, pct = goal ? Math.min(done / goal, 1) : 0;
    return `<button class="ring" data-action="goal" data-year="${y}" title="Цель на ${y}: ${goal || "не задана"}. Нажмите, чтобы изменить">
      <svg viewBox="0 0 84 84"><circle class="track" cx="42" cy="42" r="36"/><circle class="bar" cx="42" cy="42" r="36" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-offset="${C * (1 - pct)}"/></svg>
      <span class="ring-label"><span><b>${done}/${goal || "—"}</b><small>цель</small></span></span></button>`;
  }
  function animateRings() { requestAnimationFrame(() => $$(".ring .bar").forEach((c) => (c.style.strokeDashoffset = c.dataset.offset))); }

  function viewShelves() {
    const v = ui.view;
    const onlyYear = v.startsWith("year:") ? Number(v.slice(5)) : null;
    const forcedStatus = v === "reading" || v === "planned" ? v : null;
    const savedFilter = ui.filter;
    if (forcedStatus) ui.filter = forcedStatus;
    const list = visibleBooks();
    ui.filter = savedFilter;

    const title = onlyYear ? `Книги ${onlyYear} года` : forcedStatus === "reading" ? "Сейчас читаю" : forcedStatus === "planned" ? "Хочу прочитать" : "Библиотека";
    const authors = new Set(list.map((b) => b.author)).size;
    const sub = ui.query ? `По запросу «${esc(ui.query)}»: ${books(list.length)}` : `${books(list.length)}, ${authors} ${plural(authors, ["автор", "автора", "авторов"])}`;

    const chips = forcedStatus ? "" : ["all", "read", "reading", "planned"].map((f) =>
      `<button class="chip ${ui.filter === f ? "on" : ""}" data-action="filter" data-f="${f}">${f === "all" ? "Все" : STATUS[f]}</button>`).join("");
    const sort = `<select class="chip" data-action="sort" aria-label="Сортировка">
      ${[["order", "По порядку"], ["rating", "По оценке"], ["author", "По автору"], ["title", "По названию"]].map(([k, l]) => `<option value="${k}" ${ui.sort === k ? "selected" : ""}>${l}</option>`).join("")}</select>`;

    const yearPills = forcedStatus ? "" : `<div class="year-pills">
      <button class="chip ${!onlyYear ? "on" : ""}" data-action="nav" data-view="library">Все годы</button>
      ${years().map((y) => `<button class="chip ${onlyYear === y ? "on" : ""}" data-action="nav" data-view="year:${y}">${y}</button>`).join("")}
      <button class="chip" data-action="add-year">+ Год</button>
    </div>`;

    const isIOSBrowser = /iPhone|iPad|iPod/i.test(navigator.userAgent) && !window.navigator.standalone && !localStorage.getItem("kartoteka.hideIosHint");
    const iosHint = isIOSBrowser ? `<div class="ios-banner">
      <div><b>Установите «Картотеку» на iPhone:</b> нажмите <b>«Поделиться»</b> в Safari и выберите <b>«На экран „Домой“»</b> — приложение откроется во весь экран без рамок.</div>
      <button class="icon-btn" data-action="dismiss-ios" aria-label="Скрыть подсказку"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    </div>` : "";

    let html = `${iosHint}${yearPills}<div class="page-head"><div><h1 class="page-title">${title}</h1><div class="page-sub">${sub}</div></div><div class="toolbar">${chips}${sort}</div></div>`;

    // «Сейчас читаю» — главный герой страницы
    const reading = state.books.filter((b) => b.status === "reading");
    if (!ui.query && !forcedStatus && ui.filter === "all" && reading.length && (!onlyYear || reading.some((b) => b.year === onlyYear))) {
      const r = onlyYear ? reading.find((b) => b.year === onlyYear) : reading[0];
      const pagesLeft = r.pages ? Math.round(r.pages * (1 - (r.progress || 0) / 100)) : null;
      html += `<section class="now" data-action="open" data-id="${r.id}" tabindex="0" role="button" aria-label="Открыть «${esc(r.title)}»">
        <div class="now-bg" data-bg="${r.id}" style="${coverBg(r)}"></div>
        ${coverHTML(r)}
        <div>
          <div class="now-label"><span class="pulse"></span>Сейчас читаю</div>
          <h2 class="now-title">${esc(r.title)}</h2>
          <div class="now-author">${esc(r.author)}</div>
          <div class="progress"><i style="width:${r.progress || 0}%"></i></div>
          <div class="now-meta"><span><b>${r.progress || 0}%</b> прочитано</span>${pagesLeft != null ? `<span>осталось <b>${pagesLeft}</b> стр.</span>` : ""}</div>
        </div>
      </section>`;
    }

    if (forcedStatus) {
      html += list.length ? `<div class="grid">${list.map((b) => cardHTML(b)).join("")}</div>`
        : emptyHTML(forcedStatus === "reading" ? "Сейчас ничего не читается" : "Список желаний пуст",
          forcedStatus === "reading" ? "Откройте книгу и поставьте статус «Читаю», она появится здесь." : "Добавьте книги, которые хочется прочитать, и кнопка «Что почитать?» выберет одну за вас.");
      return html;
    }

    const ys = onlyYear ? [onlyYear] : years();
    let any = false;
    for (const y of ys) {
      const inYear = list.filter((b) => b.year === y);
      if (!inYear.length && (ui.query || ui.filter !== "all")) continue;
      any = true;
      const all = state.books.filter((b) => b.year === y);
      const done = all.filter((b) => b.status === "read").length;
      const goal = state.goals[y] || all.length;
      const fav = topAuthor(all);
      html += `<section class="shelf" id="year-${y}">
        <div class="shelf-head">
          <h2 class="shelf-year">${y}</h2>
          <div class="shelf-info"><strong>${books(all.length)} в списке</strong>
            <span>${done} ${plural(done, ["прочитана", "прочитаны", "прочитано"])}${fav ? `, чаще всех — ${esc(fav[0])}` : ""}</span></div>
          ${ringHTML(y, done, goal)}
        </div>
        <div class="grid">${inYear.map((b) => cardHTML(b, ui.sort === "order")).join("")}
          ${!ui.query ? `<button class="add-card" data-action="add" data-year="${y}"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Добавить в ${y}</button>` : ""}
        </div>
      </section>`;
    }
    if (!any) html += emptyHTML("Ничего не нашлось", "Попробуйте другое название или имя автора.");
    return html;
  }

  function topAuthor(list) {
    const m = {};
    list.forEach((b) => (m[b.author] = (m[b.author] || 0) + 1));
    const top = Object.entries(m).sort((a, b) => b[1] - a[1])[0];
    return top && top[1] > 1 ? top : null;
  }
  const emptyHTML = (h, p) => `<div class="empty"><h3>${h}</h3><p>${p}</p><button class="btn primary" data-action="add">Добавить книгу</button></div>`;

  function viewQuotes() {
    const items = [];
    state.books.forEach((b) => (b.quotes || []).forEach((q) => items.push({ b, q })));
    const q = ui.query.toLowerCase();
    const list = items.filter(({ b, q: qq }) => !q || (qq.text + b.title + b.author).toLowerCase().includes(q));
    let html = `<div class="page-head"><div><h1 class="page-title">Цитаты</h1><div class="page-sub">Строки, которые захотелось сохранить: ${list.length}</div></div></div>`;
    if (!list.length) return html + `<div class="empty"><h3>Здесь будут ваши цитаты</h3><p>Откройте любую книгу и сохраните фразу в разделе «Цитаты», она появится на этой стене.</p></div>`;
    return html + `<div class="quote-wall">${list.map(({ b, q }) => `
      <figure class="quote-card" data-action="open" data-id="${b.id}">
        <p>${esc(q.text)}</p>
        <footer>${coverHTML(b, "sm")}<div><b>${esc(b.title)}</b><small>${esc(b.author)}${q.page ? `, стр. ${esc(q.page)}` : ""}</small></div></footer>
      </figure>`).join("")}</div>`;
  }

  function viewStats() {
    const all = state.books, read = all.filter((b) => b.status === "read");
    const rated = all.filter((b) => b.rating);
    const avg = rated.length ? (rated.reduce((s, b) => s + b.rating, 0) / rated.length).toFixed(1) : "—";
    const pages = read.reduce((s, b) => s + (Number(b.pages) || 0), 0);
    const quotes = all.reduce((s, b) => s + (b.quotes?.length || 0), 0);

    const authors = {};
    all.forEach((b) => (authors[b.author] = (authors[b.author] || 0) + 1));
    const topA = Object.entries(authors).sort((a, b) => b[1] - a[1]).slice(0, 7);
    const maxA = topA[0]?.[1] || 1;

    const ys = years();
    const perYear = ys.map((y) => [y, all.filter((b) => b.year === y && b.status === "read").length]);
    const maxY = Math.max(1, ...perYear.map((p) => p[1]));

    const tags = {};
    all.forEach((b) => (b.tags || []).forEach((t) => (tags[t] = (tags[t] || 0) + 1)));

    const y = ys[0];
    const yBooks = all.filter((b) => b.year === y);
    const yRead = yBooks.filter((b) => b.status === "read");
    const fav = topAuthor(yBooks);
    const best = [...yBooks].filter((b) => b.rating).sort((a, b) => b.rating - a.rating)[0];
    const bars = (rows, max) => `<div class="bars">${rows.map(([k, v]) => `<div class="bar-row"><span>${esc(k)}</span><div class="bar-track"><i style="width:${(v / max) * 100}%"></i></div><b>${v}</b></div>`).join("")}</div>`;

    return `<div class="page-head"><div><h1 class="page-title">Статистика</h1><div class="page-sub">Ваша читательская жизнь в цифрах</div></div></div>
      <section class="wrapped">
        <h2>Итоги ${y} года</h2>
        <p>${yRead.length ? `${books(yRead.length)} прочитано из ${yBooks.length}.` : "Год только начинается."}
        ${fav ? ` Главный автор года — ${esc(fav[0])}: ${books(fav[1])}.` : ""}
        ${best ? ` Выше всех оценена «${esc(best.title)}».` : " Поставьте книгам оценки, и здесь появится книга года."}</p>
        <div class="wrapped-covers">${yRead.slice(0, 14).map((b) => coverHTML(b, "sm")).join("")}</div>
      </section>
      <div class="stats-grid">
        <div class="stat"><b>${read.length}</b><span>${plural(read.length, ["книга прочитана", "книги прочитаны", "книг прочитано"])}</span></div>
        <div class="stat"><b>${pages || "—"}</b><span>${pages ? "страниц перевёрнуто" : "страниц: укажите объём в карточках книг"}</span></div>
        <div class="stat"><b>${avg}</b><span>средняя оценка${rated.length ? `, по ${rated.length} ${plural(rated.length, ["книге", "книгам", "книгам"])}` : ""}</span></div>
        <div class="stat"><b>${quotes}</b><span>${plural(quotes, ["цитата сохранена", "цитаты сохранены", "цитат сохранено"])}</span></div>
      </div>
      <div class="stats-cols">
        <div class="panel"><h3>Любимые авторы</h3>${bars(topA, maxA)}</div>
        <div class="panel-stack">
          <div class="panel"><h3>Прочитано по годам</h3>${bars(perYear.map(([a, b]) => [String(a), b]), maxY)}</div>
          <div class="panel"><h3>Настроения</h3>${Object.keys(tags).length ? `<div class="tags">${Object.entries(tags).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<button class="tag" data-action="search" data-q="${esc(t)}">${esc(t)} <small>${n}</small></button>`).join("")}</div>` : `<p class="empty-note">Отмечайте книги метками вроде «уютная» или «до слёз», чтобы потом находить их по настроению.</p>`}</div>
        </div>
      </div>`;
  }

  /* ---------------- book sheet ---------------- */
  function openBook(id) {
    ui.openId = id;
    renderSheet();
    const sheet = $("#sheet");
    sheet.hidden = false;
    sheet.scrollTop = 0;
    document.body.style.overflow = "hidden";
  }
  function closeBook() {
    ui.openId = null;
    $("#sheet").hidden = true;
    document.body.style.overflow = "";
    render();
  }

  function renderSheet() {
    const b = byId(ui.openId);
    if (!b) return closeBook();
    const same = state.books.filter((x) => x.author === b.author && x.id !== b.id);
    const daysTxt = b.startedAt && b.finishedAt ? Math.max(1, Math.round((new Date(b.finishedAt) - new Date(b.startedAt)) / 864e5) + 1) : null;
    const usedTags = new Set(state.books.flatMap((x) => x.tags || []));
    const suggest = [...new Set([...MOODS, ...usedTags])].filter((t) => !(b.tags || []).includes(t)).slice(0, 10);

    $("#sheet").innerHTML = `
      <div class="sheet-bg" data-bg="${b.id}" style="${coverBg(b)}"></div><div class="sheet-veil"></div>
      <div class="sheet-inner">
        <div class="sheet-top">
          <button class="btn ghost sm" data-action="close"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>Назад</button>
          <div class="row">
            <button class="btn ghost sm" data-action="edit" data-id="${b.id}">Изменить</button>
            <button class="btn danger sm" data-action="delete" data-id="${b.id}">Удалить</button>
          </div>
        </div>
        <div class="sheet-hero">
          <div>
            <div class="tilt" id="tilt">${coverHTML(b, "lg")}</div>
            <div class="cover-actions">
              <button class="btn ghost sm" data-action="pick-cover" data-id="${b.id}">Другая обложка</button>
              <button class="btn ghost sm" data-action="upload-cover" data-id="${b.id}">Своё фото</button>
            </div>
          </div>
          <div>
            <div class="sheet-kicker">${b.year}, № ${b.order} в списке</div>
            <h1 class="sheet-title">${esc(b.title)}</h1>
            <div class="sheet-author"><button data-action="search" data-q="${esc(b.author)}">${esc(b.author)}</button></div>
            <div class="sheet-facts">
              <div class="fact"><small>Моя оценка</small><div class="stars">${[1, 2, 3, 4, 5].map((n) => `<button class="${n <= (b.rating || 0) ? "on" : ""}" data-action="rate" data-n="${n}" aria-label="${n} из 5">★</button>`).join("")}</div></div>
              <div class="fact"><small>Статус</small><div class="segmented">${Object.entries(STATUS).map(([k, l]) => `<button class="${b.status === k ? "on" : ""}" data-action="status" data-s="${k}">${l}</button>`).join("")}</div></div>
              <div class="fact"><small>Формат</small><div class="segmented">${Object.entries(FORMATS).map(([k, l]) => `<button class="${(b.format || "paper") === k ? "on" : ""}" data-action="format" data-fmt="${k}">${l}</button>`).join("")}</div></div>
            </div>
            <div class="sheet-facts">
              ${b.pages ? `<div class="fact"><small>Объём</small><b>${b.pages} стр.</b></div>` : ""}
              ${daysTxt ? `<div class="fact"><small>Прочитана за</small><b>${daysTxt} ${plural(daysTxt, ["день", "дня", "дней"])}</b></div>` : ""}
              ${daysTxt && b.pages ? `<div class="fact"><small>Темп</small><b>${Math.round(b.pages / daysTxt)} стр. в день</b></div>` : ""}
            </div>
          </div>
        </div>

        <div class="panels">
          <div class="panel-stack">
            <div class="panel">
              <h3>Заметки</h3>
              <textarea class="input" id="notes" placeholder="Что зацепило, о чём подумалось, кому посоветовать…">${esc(b.notes)}</textarea>
            </div>
            <div class="panel">
              <h3>Цитаты</h3>
              ${(b.quotes || []).map((q, i) => `<blockquote class="quote"><p>${esc(q.text)}</p>${q.page ? `<cite>стр. ${esc(q.page)}</cite>` : ""}<div style="position:absolute;top:8px;right:8px;display:flex;gap:2px"><button class="icon-btn" data-action="share-quote" data-i="${i}" title="Скачать открытку с цитатой"><svg viewBox="0 0 24 24"><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3M12 4v12M8 8l4-4 4 4"/></svg></button><button class="icon-btn x" style="position:static;opacity:.75" data-action="del-quote" data-i="${i}" aria-label="Удалить цитату"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div></blockquote>`).join("") || `<p class="empty-note">Пока ни одной. Сохраните строчку, к которой хочется вернуться.</p>`}
              <div class="field"><textarea class="input" id="quote-text" rows="2" style="min-height:70px" placeholder="Текст цитаты"></textarea></div>
              <div class="row"><input class="input" id="quote-page" placeholder="Страница" style="width:120px"><button class="btn ghost sm" data-action="add-quote">Сохранить цитату</button></div>
            </div>
          </div>
          <div class="panel-stack">
            <div class="panel">
              <h3>Прогресс</h3>
              <div class="field"><label>Прочитано</label>
                <div class="range-row"><input type="range" id="progress" min="0" max="100" step="5" value="${b.progress || 0}"><output id="progress-out">${b.progress || 0}%</output></div></div>
              <div class="row">
                <div class="field"><label for="started">Начало</label><input class="input" type="date" id="started" value="${b.startedAt || ""}"></div>
                <div class="field"><label for="finished">Финиш</label><input class="input" type="date" id="finished" value="${b.finishedAt || ""}"></div>
              </div>
              <div class="field" style="margin:0"><label for="pages">Страниц в книге</label><input class="input" type="number" min="1" id="pages" value="${b.pages || ""}" placeholder="Например, 384"></div>
            </div>
            <div class="panel">
              <h3>Настроение</h3>
              <div class="tags" style="margin-bottom:14px">${(b.tags || []).map((t, i) => `<span class="tag">${esc(t)}<button data-action="del-tag" data-i="${i}" aria-label="Убрать метку">×</button></span>`).join("") || `<span class="empty-note" style="margin:0">Какая она, эта книга?</span>`}</div>
              <div class="tags">${suggest.map((t) => `<button class="tag suggest" data-action="add-tag" data-t="${esc(t)}">+ ${esc(t)}</button>`).join("")}</div>
              <div class="row" style="margin-top:14px"><input class="input" id="tag-input" placeholder="Своя метка" style="flex:1"><button class="btn ghost sm" data-action="add-tag-input">Добавить</button></div>
            </div>
          </div>
        </div>

        ${same.length ? `<h2 class="section-title">Ещё у автора: ${esc(b.author)}</h2>
          <div class="row-scroll">${same.map((x) => cardHTML(x)).join("")}</div>` : ""}
      </div>`;

    bindSheetInputs(b);
    runCoverQueue();
  }

  function bindSheetInputs(b) {
    let t;
    $("#notes").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { b.notes = e.target.value; save(); }, 300); });
    $("#progress").addEventListener("input", (e) => { $("#progress-out").textContent = e.target.value + "%"; });
    $("#progress").addEventListener("change", (e) => {
      b.progress = Number(e.target.value);
      if (b.progress === 100 && b.status !== "read") return setStatus(b, "read");
      if (b.progress > 0 && b.progress < 100 && b.status !== "reading") b.status = "reading";
      save(); renderSheet();
    });
    $("#started").addEventListener("change", (e) => { b.startedAt = e.target.value; save(); renderSheet(); });
    $("#finished").addEventListener("change", (e) => { b.finishedAt = e.target.value; save(); renderSheet(); });
    $("#pages").addEventListener("change", (e) => { b.pages = Number(e.target.value) || null; save(); renderSheet(); });
    $("#tag-input").addEventListener("keydown", (e) => { if (e.key === "Enter") act("add-tag-input"); });

    // лёгкий 3D-наклон обложки за курсором
    const tilt = $("#tilt");
    tilt.addEventListener("mousemove", (e) => {
      const r = tilt.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      tilt.firstElementChild.style.transform = `rotateY(${x * 14}deg) rotateX(${-y * 14}deg)`;
    });
    tilt.addEventListener("mouseleave", () => (tilt.firstElementChild.style.transform = ""));
  }

  function setStatus(b, s) {
    const was = b.status;
    b.status = s;
    if (s === "read") { b.progress = 100; if (!b.finishedAt) b.finishedAt = new Date().toISOString().slice(0, 10); }
    if (s === "planned") b.progress = 0;
    if (s === "reading" && !b.startedAt) b.startedAt = new Date().toISOString().slice(0, 10);
    save(); renderSheet();
    if (s === "read" && was !== "read") { confetti(); toast(`«${b.title}» прочитана`); }
  }

  /* ---------------- modals ---------------- */
  function modal(html) {
    const m = $("#modal");
    m.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true">${html}</div>`;
    m.hidden = false;
    setTimeout(() => $("input, textarea, select, button.primary", m)?.focus(), 30);
    return m;
  }
  function closeModal() { $("#modal").hidden = true; $("#modal").innerHTML = ""; }

  function confirmBox(title, text, okLabel) {
    return new Promise((resolve) => {
      const m = modal(`<h2>${title}</h2><p class="hint">${text}</p><div class="modal-foot"><button class="btn ghost" data-r="0">Отмена</button><button class="btn primary" data-r="1">${okLabel}</button></div>`);
      m.onclick = (e) => { const r = e.target.closest("[data-r]"); if (r || e.target === m) { m.onclick = null; closeModal(); resolve(r?.dataset.r === "1"); } };
    });
  }

  function bookForm(b, defaults = {}) {
    const isNew = !b;
    const d = b || { title: "", author: "", year: defaults.year || years()[0] || new Date().getFullYear(), status: "planned", pages: "", cover: "" };
    const m = modal(`
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px">
        <h2 style="margin:0">${isNew ? "Новая книга" : "Изменить книгу"}</h2>
        ${isNew ? `<button type="button" class="btn ghost sm" id="f-scan-switch"><svg viewBox="0 0 24 24"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg><span>По фото</span></button>` : ""}
      </div>
      <p class="hint">${isNew ? "Заполните вручную или сфотографируйте обложку — мы сами подберём картинку." : "Правки сохранятся сразу после нажатия кнопки."}</p>
      <form id="book-form">
        <div class="field"><label for="f-title">Название</label><input class="input" id="f-title" required value="${esc(d.title)}"></div>
        <div class="field"><label for="f-author">Автор</label><input class="input" id="f-author" list="authors" value="${esc(d.author)}">
          <datalist id="authors">${[...new Set(state.books.map((x) => x.author))].map((a) => `<option value="${esc(a)}">`).join("")}</datalist></div>
        <div class="row">
          <div class="field"><label for="f-year">Год списка</label><input class="input" type="number" id="f-year" value="${d.year}"></div>
          <div class="field"><label for="f-status">Статус</label><select class="input" id="f-status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${d.status === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
          <div class="field"><label for="f-pages">Страниц</label><input class="input" type="number" id="f-pages" value="${d.pages || ""}"></div>
        </div>
        <div class="field"><label for="f-cover">Ссылка на обложку</label>
          <div class="row"><input class="input" id="f-cover" style="flex:1" placeholder="Пусто — найдём автоматически" value="${esc(d.cover)}"><button type="button" class="btn ghost sm" id="f-find">Найти</button></div></div>
        <div class="found" id="found"></div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-close>Отмена</button><button class="btn primary">${isNew ? "Добавить в картотеку" : "Сохранить"}</button></div>
      </form>`);

    if ($("#f-scan-switch", m)) {
      $("#f-scan-switch", m).onclick = () => {
        const yr = Number($("#f-year", m)?.value) || d.year;
        closeModal();
        photoScanModal(yr);
      };
    }
    $("#f-find", m).onclick = async () => {
      const box = $("#found", m);
      box.innerHTML = `<p class="empty-note">Ищем обложки…</p>`;
      const urls = await searchCovers($("#f-title", m).value, $("#f-author", m).value);
      box.innerHTML = urls.length ? urls.slice(0, 12).map((u) => `<button type="button" data-url="${esc(u)}"><img src="${esc(u)}" alt="" onerror="this.parentElement.remove()"></button>`).join("") : `<p class="empty-note">Ничего не нашлось. Вставьте ссылку на картинку или загрузите фото в карточке книги.</p>`;
    };
    $("#found", m).onclick = (e) => {
      const btn = e.target.closest("[data-url]"); if (!btn) return;
      $$("#found button", m).forEach((x) => x.classList.remove("on")); btn.classList.add("on");
      $("#f-cover", m).value = btn.dataset.url;
    };
    $("[data-close]", m).onclick = closeModal;
    $("#book-form", m).onsubmit = (e) => {
      e.preventDefault();
      const v = {
        title: $("#f-title", m).value.trim(), author: $("#f-author", m).value.trim() || "Автор неизвестен",
        year: Number($("#f-year", m).value) || new Date().getFullYear(), status: $("#f-status", m).value,
        pages: Number($("#f-pages", m).value) || null, cover: $("#f-cover", m).value.trim(),
      };
      if (!v.title) return;
      if (isNew) {
        const order = Math.max(0, ...state.books.filter((x) => x.year === v.year).map((x) => x.order)) + 1;
        const nb = { id: uid(), order, rating: 0, notes: "", quotes: [], tags: [], progress: v.status === "read" ? 100 : 0, coverTried: !!v.cover, ...v };
        state.books.push(nb);
        if (!state.goals[v.year]) state.goals[v.year] = state.books.filter((x) => x.year === v.year).length;
        toast(`«${v.title}» в картотеке`);
      } else {
        if (b.year !== v.year) b.order = Math.max(0, ...state.books.filter((x) => x.year === v.year).map((x) => x.order)) + 1;
        if (v.cover !== b.cover) b.coverTried = !!v.cover;
        Object.assign(b, v);
        toast("Изменения сохранены");
      }
      save(); closeModal();
      if (ui.openId) renderSheet(); render();
    };
  }

  async function pickCover(b) {
    const m = modal(`<h2>Другая обложка</h2><p class="hint">Выберите издание, которое стоит у вас на полке.</p><div class="found" id="found"><p class="empty-note">Ищем обложки…</p></div>
      <div class="field"><label for="c-url">Или ссылка на картинку</label><input class="input" id="c-url" placeholder="https://…"></div>
      <div class="modal-foot"><button class="btn ghost" data-close>Отмена</button><button class="btn ghost" data-gen>Без фото, только оформление</button><button class="btn primary" data-ok>Поставить</button></div>`);
    let chosen = "";
    $("[data-close]", m).onclick = closeModal;
    $("[data-gen]", m).onclick = () => { b.cover = ""; b.coverTried = true; save(); closeModal(); renderSheet(); };
    $("[data-ok]", m).onclick = () => { const u = $("#c-url", m).value.trim() || chosen; if (u) { b.cover = u; b.coverTried = true; save(); } closeModal(); renderSheet(); };
    const urls = await searchCovers(b.title, b.author);
    const box = $("#found", m); if (!box) return;
    box.innerHTML = urls.length ? urls.slice(0, 15).map((u) => `<button type="button" class="${u === b.cover ? "on" : ""}" data-url="${esc(u)}"><img src="${esc(u)}" alt="" onerror="this.parentElement.remove()"></button>`).join("") : `<p class="empty-note">Ничего не нашлось. Вставьте ссылку ниже или загрузите своё фото.</p>`;
    box.onclick = (e) => { const btn = e.target.closest("[data-url]"); if (!btn) return; $$("button", box).forEach((x) => x.classList.remove("on")); btn.classList.add("on"); chosen = btn.dataset.url; };
  }

  function uploadCover(b) {
    const input = $("#file-cover");
    input.onchange = () => {
      const f = input.files[0]; if (!f) return;
      const img = new Image();
      img.onload = () => {
        // ужимаем до 600px по ширине, чтобы не переполнить localStorage
        const w = Math.min(600, img.width), h = Math.round(img.height * (w / img.width));
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        b.cover = c.toDataURL("image/jpeg", 0.85); b.coverTried = true;
        try { save(); toast("Обложка обновлена"); } catch (e) { toast("Не хватает места в хранилище браузера"); }
        renderSheet(); URL.revokeObjectURL(img.src);
      };
      img.src = URL.createObjectURL(f);
      input.value = "";
    };
    input.click();
  }

  function goalModal(y) {
    const cur = state.goals[y] || state.books.filter((b) => b.year === y).length;
    const m = modal(`<h2>Цель на ${y}</h2><p class="hint">Сколько книг хочется прочитать за год? Кольцо на полке будет заполняться по мере чтения.</p>
      <div class="field"><label for="g">Книг за год</label><input class="input" type="number" id="g" min="1" value="${cur}"></div>
      <div class="modal-foot"><button class="btn ghost" data-close>Отмена</button><button class="btn primary" data-ok>Сохранить цель</button></div>`);
    $("[data-close]", m).onclick = closeModal;
    const ok = () => { state.goals[y] = Math.max(1, Number($("#g", m).value) || cur); save(); closeModal(); render(); toast(`Цель на ${y}: ${books(state.goals[y])}`); };
    $("[data-ok]", m).onclick = ok;
    $("#g", m).onkeydown = (e) => e.key === "Enter" && ok();
  }

  function yearModal() {
    const next = Math.max(new Date().getFullYear(), ...years()) + (years().includes(new Date().getFullYear()) ? 1 : 0);
    const m = modal(`<h2>Новый год чтения</h2><p class="hint">Появится новая полка, на которую можно складывать книги.</p>
      <div class="row"><div class="field"><label for="y">Год</label><input class="input" type="number" id="y" value="${next}"></div>
      <div class="field"><label for="yg">Цель, книг</label><input class="input" type="number" id="yg" value="15"></div></div>
      <div class="modal-foot"><button class="btn ghost" data-close>Отмена</button><button class="btn primary" data-ok>Создать полку</button></div>`);
    $("[data-close]", m).onclick = closeModal;
    $("[data-ok]", m).onclick = () => {
      const y = Number($("#y", m).value); if (!y) return;
      state.goals[y] = Number($("#yg", m).value) || 12; save(); closeModal();
      ui.view = "year:" + y; render(); toast(`Полка ${y} готова`);
    };
  }

  function oracle() {
    const pool = state.books.filter((b) => b.status === "planned");
    if (!pool.length) {
      const m = modal(`<h2>Что почитать?</h2><p class="hint">Список «Хочу прочитать» пока пуст. Добавьте туда несколько книг, и здесь можно будет вытянуть одну наугад.</p><div class="modal-foot"><button class="btn ghost" data-close>Закрыть</button><button class="btn primary" data-addp>Добавить книгу</button></div>`);
      $("[data-close]", m).onclick = closeModal;
      $("[data-addp]", m).onclick = () => { closeModal(); bookForm(null); };
      return;
    }
    const m = modal(`<div class="oracle spinning"><div class="oracle-stage" id="o-stage"></div><h2 class="oracle-title" id="o-title">Тасуем картотеку…</h2><p class="oracle-author" id="o-author">&nbsp;</p>
      <div class="modal-foot" style="justify-content:center"><button class="btn ghost" data-again>Ещё раз</button><button class="btn primary" data-go disabled>Начать читать</button></div></div>`);
    let pick;
    const spin = () => {
      $("[data-go]", m).disabled = true;
      let i = 0; const total = 14 + Math.floor(Math.random() * 6);
      const step = () => {
        pick = pool[Math.floor(Math.random() * pool.length)];
        $("#o-stage", m).innerHTML = coverHTML(pick);
        if (++i < total) setTimeout(step, 40 + i * i * 1.6);
        else { $("#o-title", m).textContent = pick.title; $("#o-author", m).textContent = pick.author; $("[data-go]", m).disabled = false; }
      };
      step();
    };
    $("[data-again]", m).onclick = spin;
    $("[data-go]", m).onclick = () => { closeModal(); openBook(pick.id); setStatus(pick, "reading"); toast("Приятного чтения"); };
    spin();
  }

  /* ---------------- bulk import, timer & quote card ---------------- */
  function parseBookLine(raw) {
    let s = raw.replace(/^\s*\d+[\.\)\-:]?\s*/, "").trim();
    if (!s) return null;
    let progress = null;
    const pm = s.match(/\s+(\d+)\s*\/\s*(\d+)\s*$/);
    if (pm) {
      progress = Math.min(100, Math.round((Number(pm[1]) / Math.max(1, Number(pm[2]))) * 100));
      s = s.slice(0, pm.index).trim();
    }
    let title = "", author = "";
    const qm = s.match(/[«"“]([^»"”]+)[»"”]/);
    if (qm) {
      title = qm[1].trim();
      author = (s.slice(0, qm.index) + " " + s.slice(qm.index + qm[0].length)).replace(/^[\s—–\-]+|[\s—–\-]+$/g, "").trim();
    } else if (/\s[—–\-]\s/.test(s)) {
      const parts = s.split(/\s[—–\-]\s/);
      author = parts[0].trim();
      title = parts.slice(1).join(" — ").trim();
    } else {
      title = s;
    }
    return { title: title || s, author: author || "Автор неизвестен", progress };
  }

  function bulkModal() {
    const defYear = ui.view.startsWith("year:") ? Number(ui.view.slice(5)) : (years()[0] || new Date().getFullYear());
    const m = modal(`
      <h2>Импорт списком</h2>
      <p class="hint">Вставьте список книг (по одной на строке, в кавычках «…» или через тире). Обложки подтянутся сами!</p>
      <div class="row">
        <div class="field"><label for="b-year">Год полки</label><input class="input" type="number" id="b-year" value="${defYear}"></div>
        <div class="field"><label for="b-status">Статус</label><select class="input" id="b-status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${k === "read" ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      </div>
      <div class="field"><label for="b-list">Список книг</label>
        <textarea class="input" id="b-list" style="min-height:170px;font-family:var(--sans);font-size:14px" placeholder="1. Фредрик Бакман «Медвежий угол»&#10;2. «Щегол» Донна Тартт&#10;3. Михаил Булгаков — Мастер и Маргарита"></textarea>
      </div>
      <div class="modal-foot"><button class="btn ghost" data-close>Отмена</button><button class="btn primary" data-ok>Добавить книги</button></div>`);
    $("[data-close]", m).onclick = closeModal;
    $("[data-ok]", m).onclick = () => {
      const year = Number($("#b-year", m).value) || new Date().getFullYear();
      const baseStatus = $("#b-status", m).value;
      const lines = $("#b-list", m).value.split(/\r?\n/).map(parseBookLine).filter(Boolean);
      if (!lines.length) return $("#b-list", m).focus();
      let order = Math.max(0, ...state.books.filter((x) => x.year === year).map((x) => x.order));
      for (const item of lines) {
        const status = item.progress != null && item.progress < 100 ? "reading" : baseStatus;
        const progress = item.progress != null ? item.progress : status === "read" ? 100 : 0;
        state.books.push({
          id: uid(), year, order: ++order, title: item.title, author: item.author,
          status, progress, rating: 0, format: "paper", cover: "", coverTried: false,
          pages: null, notes: "", quotes: [], tags: [],
        });
      }
      state.goals[year] = Math.max(state.goals[year] || 0, state.books.filter((x) => x.year === year).length);
      save(); closeModal();
      ui.view = "year:" + year;
      render();
      toast(`Добавлено: ${books(lines.length)} в ${year} год`);
    };
  }

  let timerState = { sec: 25 * 60, total: 25 * 60, running: false, id: null };
  function fmtTime(s) { return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; }
  function updateTimerBadge() {
    const btn = $("#btn-timer"), badge = $("#timer-badge");
    if (!btn || !badge) return;
    btn.classList.toggle("active-timer", timerState.running);
    badge.textContent = timerState.running ? fmtTime(timerState.sec) : "Сессия";
    const face = $("#t-face");
    if (face) face.textContent = fmtTime(timerState.sec);
  }
  function chime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [528, 660, 792].forEach((freq, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine"; o.frequency.value = freq;
        g.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.18);
        g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + i * 0.18 + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 1.4);
        o.connect(g); g.connect(ctx.destination);
        o.start(ctx.currentTime + i * 0.18); o.stop(ctx.currentTime + i * 0.18 + 1.5);
      });
    } catch {}
  }
  function timerModal() {
    const readingBook = state.books.find((x) => x.status === "reading");
    const m = modal(`
      <h2>Сессия чтения</h2>
      <p class="hint">${readingBook ? `Сейчас открыта книга «${esc(readingBook.title)}». Посвятите ей несколько спокойных минут.` : "Отложите телефон, налейте чай и погрузитесь в книгу."}</p>
      <div class="timer-face" id="t-face">${fmtTime(timerState.sec)}</div>
      <div class="timer-presets">
        ${[15, 25, 45, 60].map((min) => `<button class="chip ${timerState.total === min * 60 ? "on" : ""}" data-min="${min}">${min} мин</button>`).join("")}
      </div>
      <div class="modal-foot" style="justify-content:center">
        <button class="btn ghost" data-reset>Сброс</button>
        <button class="btn primary" id="t-toggle">${timerState.running ? "Пауза" : "Начать чтение"}</button>
      </div>`);
    $$("[data-min]", m).forEach((b) => (b.onclick = () => {
      clearInterval(timerState.id); timerState.running = false;
      timerState.total = timerState.sec = Number(b.dataset.min) * 60;
      $$("[data-min]", m).forEach((x) => x.classList.toggle("on", x === b));
      $("#t-toggle", m).textContent = "Начать чтение";
      updateTimerBadge();
    }));
    $("[data-reset]", m).onclick = () => {
      clearInterval(timerState.id); timerState.running = false; timerState.sec = timerState.total;
      $("#t-toggle", m).textContent = "Начать чтение";
      updateTimerBadge();
    };
    $("#t-toggle", m).onclick = () => {
      if (timerState.running) {
        clearInterval(timerState.id); timerState.running = false;
        $("#t-toggle", m).textContent = "Продолжить";
      } else {
        timerState.running = true;
        $("#t-toggle", m).textContent = "Пауза";
        timerState.id = setInterval(() => {
          timerState.sec--;
          if (timerState.sec <= 0) {
            clearInterval(timerState.id); timerState.running = false;
            const mins = Math.round(timerState.total / 60);
            state.readingMinutes = (state.readingMinutes || 0) + mins;
            timerState.sec = timerState.total;
            save(); chime(); confetti(); renderSidebar();
            toast(`Сессия завершена: +${mins} мин чтения!`);
          }
          updateTimerBadge();
        }, 1000);
      }
      updateTimerBadge();
    };
  }

  function shareQuoteCard(b, q) {
    const c = document.createElement("canvas");
    c.width = 1080; c.height = 1080;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 1080, 1080);
    g.addColorStop(0, "#1c1624"); g.addColorStop(0.6, "#110f16"); g.addColorStop(1, "#09080c");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 1080, 1080);
    ctx.strokeStyle = "rgba(201, 168, 106, 0.42)"; ctx.lineWidth = 2;
    ctx.strokeRect(56, 56, 968, 968);
    ctx.strokeStyle = "rgba(201, 168, 106, 0.16)"; ctx.lineWidth = 1;
    ctx.strokeRect(70, 70, 940, 940);

    ctx.fillStyle = "#C9A86A";
    ctx.font = "italic 600 130px Georgia, serif";
    ctx.fillText("«", 110, 210);

    ctx.fillStyle = "#EDE6D6";
    const size = q.text.length > 240 ? 36 : q.text.length > 130 ? 44 : 54;
    ctx.font = `italic 500 ${size}px Georgia, serif`;
    const words = q.text.split(/\s+/);
    const lines = [];
    let cur = "";
    for (const w of words) {
      const test = cur ? cur + " " + w : w;
      if (ctx.measureText(test).width > 820) { lines.push(cur); cur = w; }
      else cur = test;
    }
    if (cur) lines.push(cur);
    let y = 300;
    for (const ln of lines.slice(0, 11)) {
      ctx.fillText(ln, 120, y);
      y += size * 1.42;
    }

    ctx.fillStyle = "#C9A86A";
    ctx.fillRect(120, 865, 90, 2);
    ctx.font = "600 30px system-ui, sans-serif";
    ctx.fillStyle = "#EDE6D6";
    ctx.fillText(b.title.length > 44 ? b.title.slice(0, 44) + "…" : b.title, 120, 918);
    ctx.font = "400 24px system-ui, sans-serif";
    ctx.fillStyle = "#8F8798";
    ctx.fillText(`${b.author}${q.page ? ` · стр. ${q.page}` : ""}`, 120, 958);

    const a = document.createElement("a");
    a.href = c.toDataURL("image/png");
    a.download = `quote-${b.id}.png`;
    a.click();
    toast("Открытка с цитатой сохранена в PNG");
  }

  /* ---------------- AI photo scanner & encrypted cloud vault (OpenRouter + Gemini Vision) ---------------- */
  const AI_KEY_STORE = "kartoteka.openrouterKey";
  const AI_MODEL_STORE = "kartoteka.openrouterModel";
  const DEFAULT_AI_MODEL = "google/gemini-3.8-flash";

  // Зашифрованный сейф (AES-256-GCM + PBKDF2-SHA256, 250 000 итераций).
  // Боты на GitHub не могут прочитать ключ без пин-кода, а на iPhone он расшифровывается 1 раз и запоминается навсегда.
  const ENCRYPTED_KEY_VAULT = {
    iter: 250000,
    salt: "/ztqxMPEe7+egXN9nyo5eA==",
    iv: "8CEAxum9JGDIhKOZ",
    ct: "k/d4F7K78R3tS1+Bwjj4BIlz+H6l3Qckhvj6ftX8Ytno0qldj21YvyajzuvH0pvnHyuhkzQobo3GCirvRvpgClwTn5aJJwHSRA97RSpgBVgytbIIWhQhCgE=",
  };

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function unlockVaultWithPin(pin) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey("raw", enc.encode(String(pin).trim()), "PBKDF2", false, ["deriveKey"]);
    const aesKey = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: b64ToBytes(ENCRYPTED_KEY_VAULT.salt), iterations: ENCRYPTED_KEY_VAULT.iter, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    const dec = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(ENCRYPTED_KEY_VAULT.iv) }, aesKey, b64ToBytes(ENCRYPTED_KEY_VAULT.ct));
    const key = new TextDecoder().decode(dec).trim();
    if (!key) throw new Error("BAD_PIN");
    localStorage.setItem(AI_KEY_STORE, key);
    return key;
  }

  function getAiKey() { return (localStorage.getItem(AI_KEY_STORE) || "").trim(); }
  function getAiModel() { return (localStorage.getItem(AI_MODEL_STORE) || DEFAULT_AI_MODEL).trim(); }

  function compressImageFile(file, maxSide = 960, quality = 0.78) {
    return new Promise((resolve, reject) => {
      // На iPhone 16 Pro createImageBitmap надёжнее обрабатывает 24–48 МП HEIC/JPEG снимки с камеры без утечки памяти Safari
      if (window.createImageBitmap) {
        createImageBitmap(file)
          .then((bmp) => {
            const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
            const w = Math.max(1, Math.round(bmp.width * scale));
            const h = Math.max(1, Math.round(bmp.height * scale));
            const c = document.createElement("canvas");
            c.width = w; c.height = h;
            const ctx = c.getContext("2d");
            ctx.fillStyle = "#0F0E13";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(bmp, 0, 0, w, h);
            if (bmp.close) bmp.close();
            resolve(c.toDataURL("image/jpeg", quality));
          })
          .catch(() => fallbackFileReader(file, maxSide, quality, resolve, reject));
      } else {
        fallbackFileReader(file, maxSide, quality, resolve, reject);
      }
    });
  }

  function fallbackFileReader(file, maxSide, quality, resolve, reject) {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Не удалось прочитать фото с телефона"));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => reject(new Error("Формат снимка не поддерживается браузером (выберите JPEG/PNG или снимите скриншот)"));
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function postJsonSafariSafe(url, headers, bodyObj, timeoutMs = 45000) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url, true);
      xhr.timeout = timeoutMs;
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.onload = () => resolve({ status: xhr.status, ok: xhr.status >= 200 && xhr.status < 300, text: xhr.responseText || "" });
      xhr.ontimeout = () => reject(new Error("Превышено время ожидания ответа ИИ"));
      xhr.onerror = () => reject(new Error("NETWORK_BLOCKED"));
      xhr.send(JSON.stringify(bodyObj));
    });
  }

  async function callGeminiVision(imageDataUrl) {
    const clientKey = getAiKey().replace(/[^\x20-\x7E]/g, "").trim();
    const preferredModel = getAiModel();
    if (!clientKey) throw new Error("NEED_PIN");

    const prompt =
      "Ты эксперт-библиограф. Распознай все книги на этом фото (обложка, стопка книг, корешки на полке или сфотографированный список книг). " +
      "Верни СТРОГО валидный JSON-объект вида: {\"books\":[{\"title\":\"Точное название книги\",\"author\":\"Имя и фамилия автора\",\"pages\":320}]}. " +
      "Если автор на обложке не виден, вспомни реального автора этой книги. Пиши названия на русском, если книга русскоязычная. Если число страниц неизвестно, ставь null.";

    const models = [...new Set(["google/gemini-3.5-flash", preferredModel, "google/gemini-3.8-flash", "google/gemini-2.5-flash-lite"])];
    let lastErr = "Не удалось связаться с OpenRouter";

    for (const model of models) {
      try {
        const payload = {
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
        };
        const r = await postJsonSafariSafe(
          "https://openrouter.ai/api/v1/chat/completions",
          {
            Authorization: `Bearer ${clientKey}`,
            "Content-Type": "application/json",
          },
          payload
        );
        if (!r.ok) {
          if (r.status === 401 || r.status === 403) throw new Error("BAD_KEY");
          lastErr = `Ошибка сервера ИИ (${r.status})`;
          continue;
        }
        const j = JSON.parse(r.text);
        const raw = (j.choices?.[0]?.message?.content || "{}").replace(/^```json\s*|```\s*$/g, "").trim();
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.books) ? parsed.books : [parsed];
        return list.filter((b) => b && b.title);
      } catch (e) {
        if (e.message === "BAD_KEY") throw e;
        if (e.message === "NETWORK_BLOCKED") {
          lastErr = "Соединение с openrouter.ai прервано сетью оператора — попробуйте включить VPN на iPhone или повторите попытку";
        } else {
          lastErr = e.message;
        }
      }
    }
    throw new Error(lastErr);
  }

  function settingsModal(onDone) {
    const unlocked = Boolean(getAiKey());
    const curModel = getAiModel();
    const m = modal(`
      <h2>Настройки и облачный ИИ</h2>
      <p class="hint">${unlocked ? "✅ ИИ-сканер разблокирован и готов к работе в облаке." : "🔒 Введите пин-код один раз, чтобы разблокировать облачный ключ Gemini на этом устройстве."}</p>
      <div class="field">
        <label for="s-pin">${unlocked ? "Пин-код (уже активирован на этом устройстве)" : "Пин-код для разблокировки ИИ"}</label>
        <input class="input" type="password" inputmode="numeric" id="s-pin" placeholder="${unlocked ? "Активировано ••••••" : "Введите 6 цифр пин-кода"}" autocomplete="off">
      </div>
      <div class="field">
        <label for="s-model">Модель Gemini для распознавания фото</label>
        <select class="input" id="s-model">
          ${[
            ["google/gemini-3.8-flash", "Gemini 3.8 Flash (быстрая и точная)"],
            ["google/gemini-3.5-flash", "Gemini 3.5 Flash"],
            ["google/gemini-2.5-flash-lite", "Gemini 2.5 Flash Lite (экономная)"],
          ].map(([id, lbl]) => `<option value="${id}" ${curModel === id ? "selected" : ""}>${lbl}</option>`).join("")}
        </select>
      </div>
      <details style="margin:10px 0 14px;color:var(--muted);font-size:13px">
        <summary style="cursor:pointer">Заменить на другой ключ OpenRouter вручную</summary>
        <div class="field" style="margin-top:8px">
          <input class="input" type="password" id="s-key" placeholder="Новый ключ (необязательно)" autocomplete="off">
        </div>
      </details>
      <div class="row" style="margin:14px 0 8px">
        <button type="button" class="btn ghost sm" data-s-act="export">Сохранить копию (.json)</button>
        <button type="button" class="btn ghost sm" data-s-act="import">Загрузить копию</button>
        <button type="button" class="btn danger sm" data-s-act="reset">Сбросить к исходным</button>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" data-close>Закрыть</button>
        <button type="button" class="btn primary" id="s-save">Сохранить</button>
      </div>`);
    $("[data-close]", m).onclick = closeModal;
    $$("[data-s-act]", m).forEach((btn) => {
      btn.onclick = () => {
        const a = btn.dataset.sAct;
        closeModal();
        if (a === "export") exportData();
        if (a === "import") importData();
        if (a === "reset") act("reset-seed");
      };
    });
    $("#s-save", m).onclick = async () => {
      const pinVal = $("#s-pin", m).value.trim();
      const manualKey = $("#s-key", m).value.trim();
      if (manualKey) {
        localStorage.setItem(AI_KEY_STORE, manualKey);
      } else if (pinVal) {
        try {
          await unlockVaultWithPin(pinVal);
        } catch {
          toast("Неверный пин-код");
          return $("#s-pin", m).focus();
        }
      }
      localStorage.setItem(AI_MODEL_STORE, $("#s-model", m).value);
      closeModal();
      toast(getAiKey() ? "ИИ-сканер активирован" : "Настройки сохранены");
      if (typeof onDone === "function") onDone();
    };
  }

  function photoScanModal(defaultYear) {
    const defYear = defaultYear || (ui.view.startsWith("year:") ? Number(ui.view.slice(5)) : (years()[0] || new Date().getFullYear()));
    const m = modal(`
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px">
        <h2 style="margin:0">Добавить по фото</h2>
        <button type="button" class="btn ghost sm" id="sc-manual">Вручную</button>
      </div>
      <p class="hint">Сфотографируйте обложку, целую стопку книг, корешки на полке или бумажный список — Gemini распознает названия и авторов.</p>
      <div class="row">
        <div class="field"><label for="sc-year">Год полки</label><input class="input" type="number" id="sc-year" value="${defYear}"></div>
        <div class="field"><label for="sc-status">Статус</label><select class="input" id="sc-status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${k === "planned" ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      </div>
      <div class="scan-drop" id="sc-drop">
        <button type="button" class="scan-tile" id="sc-cam">
          <svg viewBox="0 0 24 24"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          <span>Камера iPhone</span>
          <small>Снять обложку или полку</small>
        </button>
        <button type="button" class="scan-tile" id="sc-lib">
          <svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
          <span>Из фотоплёнки</span>
          <small>Скриншот или фото</small>
        </button>
      </div>
      <div id="sc-stage"></div>
      <div class="modal-foot">
        <button type="button" class="btn ghost sm" id="sc-key-btn" style="margin-right:auto">${getAiKey() ? "ИИ активен ✓" : "Пин-код ИИ"}</button>
        <button type="button" class="btn ghost" data-close>Закрыть</button>
        <button type="button" class="btn primary" id="sc-add" hidden>Добавить в картотеку</button>
      </div>`);

    let recognized = [];
    let snappedPhoto = "";

    $("[data-close]", m).onclick = closeModal;
    $("#sc-manual", m).onclick = () => { const yr = Number($("#sc-year", m).value) || defYear; closeModal(); bookForm(null, { year: yr }); };
    $("#sc-key-btn", m).onclick = () => { closeModal(); settingsModal(() => photoScanModal(defYear)); };

    const handleFile = async (file) => {
      if (!file) return;
      const stage = $("#sc-stage", m);
      const addBtn = $("#sc-add", m);
      addBtn.hidden = true;
      try {
        snappedPhoto = await compressImageFile(file, 1280, 0.84);
        stage.innerHTML = `<div class="scan-preview"><img src="${snappedPhoto}" alt="Фото книги"><div class="scan-laser"></div></div><p class="empty-note" style="text-align:center">Gemini рассматривает фото и ищет обложки…</p>`;
        const items = await callGeminiVision(snappedPhoto);
        if (!items.length) {
          stage.innerHTML = `<div class="scan-preview"><img src="${snappedPhoto}" alt=""></div><p class="empty-note">На фото не удалось разглядеть книги. Попробуйте снять крупнее или заполните вручную.</p>`;
          return;
        }
        // Параллельно подтягиваем красивые каталожные обложки для каждой найденной книги
        recognized = await Promise.all(
          items.map(async (it) => {
            const found = await searchCovers(it.title, it.author || "");
            return {
              checked: true,
              title: it.title || "",
              author: it.author || "Автор неизвестен",
              pages: Number(it.pages) || null,
              // если одна книга и в каталоге нет обложки — можно использовать само снятое фото
              cover: found[0] || (items.length === 1 ? snappedPhoto : ""),
            };
          })
        );
        renderRecognized();
      } catch (err) {
        if (err.message === "NEED_PIN" || err.message === "BAD_KEY") {
          stage.innerHTML = `
            <div class="panel" style="padding:16px;margin-bottom:12px">
              <p class="empty-note" style="color:var(--paper);margin-bottom:10px">${err.message === "BAD_KEY" ? "Ключ требует повторной разблокировки. Введите пин-код:" : "🔒 Введите ваш пин-код один раз — ключ Gemini расшифруется на iPhone и запомнится навсегда:"}</p>
              <div class="row">
                <input class="input" type="password" inputmode="numeric" id="sc-inline-pin" placeholder="6 цифр пин-кода" style="flex:1">
                <button type="button" class="btn primary sm" id="sc-save-retry">Разблокировать</button>
              </div>
            </div>`;
          const unlockNow = async () => {
            const p = $("#sc-inline-pin", stage).value.trim();
            if (!p) return $("#sc-inline-pin", stage).focus();
            try {
              await unlockVaultWithPin(p);
              $("#sc-key-btn", m).textContent = "ИИ активен ✓";
              toast("ИИ разблокирован!");
              handleFile(file);
            } catch {
              toast("Неверный пин-код");
              $("#sc-inline-pin", stage).select();
            }
          };
          $("#sc-save-retry", stage).onclick = unlockNow;
          $("#sc-inline-pin", stage).onkeydown = (ev) => ev.key === "Enter" && unlockNow();
          setTimeout(() => $("#sc-inline-pin", stage)?.focus(), 40);
        } else {
          stage.innerHTML = `<p class="empty-note">Не удалось распознать фото (${esc(err.message)}). Попробуйте ещё раз или добавьте книгу вручную.</p>`;
        }
      }
    };

    function renderRecognized() {
      const stage = $("#sc-stage", m);
      const addBtn = $("#sc-add", m);
      stage.innerHTML = `
        <p class="empty-note" style="margin-bottom:10px">Найдено: <b>${books(recognized.length)}</b>. При желании поправьте название прямо в строке:</p>
        <div class="scan-list">
          ${recognized.map((r, i) => `
            <div class="scan-item">
              <div class="cover sm">${r.cover ? `<img src="${esc(r.cover)}" alt="">` : `<div class="gen" style="background:#2a2232"><div class="gen-title">${esc(r.title)}</div></div>`}</div>
              <div class="scan-item-fields">
                <input class="scan-item-title" data-idx="${i}" data-k="title" value="${esc(r.title)}" aria-label="Название">
                <input class="scan-item-author" data-idx="${i}" data-k="author" value="${esc(r.author)}" aria-label="Автор">
              </div>
              <input type="checkbox" data-idx="${i}" data-k="checked" ${r.checked ? "checked" : ""} aria-label="Выбрать книгу">
            </div>`).join("")}
        </div>`;
      stage.oninput = (e) => {
        const el = e.target;
        const idx = Number(el.dataset.idx);
        if (Number.isNaN(idx)) return;
        if (el.dataset.k === "checked") recognized[idx].checked = el.checked;
        else recognized[idx][el.dataset.k] = el.value;
      };
      addBtn.hidden = false;
      addBtn.textContent = `Добавить (${recognized.filter((x) => x.checked).length})`;
      stage.onchange = () => {
        addBtn.textContent = `Добавить (${recognized.filter((x) => x.checked).length})`;
      };
    }

    $("#sc-add", m).onclick = () => {
      const chosen = recognized.filter((x) => x.checked && x.title.trim());
      if (!chosen.length) return toast("Отметьте хотя бы одну книгу");
      const year = Number($("#sc-year", m).value) || defYear;
      const status = $("#sc-status", m).value;
      let order = Math.max(0, ...state.books.filter((x) => x.year === year).map((x) => x.order));
      for (const item of chosen) {
        state.books.push({
          id: uid(),
          year,
          order: ++order,
          title: item.title.trim(),
          author: item.author.trim() || "Автор неизвестен",
          status,
          progress: status === "read" ? 100 : 0,
          rating: 0,
          format: "paper",
          cover: item.cover || "",
          coverTried: Boolean(item.cover),
          pages: item.pages,
          notes: "",
          quotes: [],
          tags: [],
        });
      }
      state.goals[year] = Math.max(state.goals[year] || 0, state.books.filter((x) => x.year === year).length);
      save();
      closeModal();
      ui.view = "year:" + year;
      render();
      toast(`Добавлено по фото: ${books(chosen.length)}`);
    };

    const camInput = $("#file-scan-cam");
    const libInput = $("#file-scan-lib");
    camInput.onchange = () => { const f = camInput.files[0]; camInput.value = ""; handleFile(f); };
    libInput.onchange = () => { const f = libInput.files[0]; libInput.value = ""; handleFile(f); };
    $("#sc-cam", m).onclick = () => camInput.click();
    $("#sc-lib", m).onclick = () => libInput.click();
  }

  /* ---------------- misc ---------------- */
  let toastT;
  function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 2400); }

  function confetti() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const colors = ["#C9A86A", "#E3C68C", "#EDE6D6", "#8A2B3B"];
    for (let i = 0; i < 70; i++) {
      const s = document.createElement("i"); s.className = "spark";
      s.style.background = colors[i % colors.length];
      s.style.left = innerWidth / 2 + "px"; s.style.top = innerHeight / 2 + "px";
      document.body.appendChild(s);
      const a = Math.random() * Math.PI * 2, d = 160 + Math.random() * 320;
      s.animate([{ transform: "translate(0,0) rotate(0)", opacity: 1 },
        { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d + 240}px) rotate(${Math.random() * 720}deg)`, opacity: 0 }],
        { duration: 1300 + Math.random() * 700, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = () => s.remove();
    }
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `kartoteka-${new Date().toISOString().slice(0, 10)}.json`;
    a.click(); URL.revokeObjectURL(a.href);
    toast("Копия картотеки сохранена");
  }
  function importData() {
    const input = $("#file-import");
    input.onchange = async () => {
      const f = input.files[0]; if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        if (!Array.isArray(data.books)) throw new Error();
        if (await confirmBox("Загрузить копию?", `В файле ${books(data.books.length)}. Текущая картотека будет заменена.`, "Заменить")) {
          state = { goals: {}, ...data }; save(); render(); toast("Картотека загружена");
        }
      } catch (e) { toast("Файл не похож на копию картотеки"); }
      input.value = "";
    };
    input.click();
  }

  /* ---------------- actions ---------------- */
  async function act(action, el) {
    const b = ui.openId ? byId(ui.openId) : null;
    switch (action) {
      case "nav": ui.view = el.dataset.view; ui.filter = "all"; if (!$("#sheet").hidden) closeBook(); render(); $(".main").scrollTop = 0; break;
      case "open": openBook(el.dataset.id); break;
      case "close": closeBook(); break;
      case "filter": ui.filter = el.dataset.f; render(); break;
      case "add": bookForm(null, { year: Number(el?.dataset.year) || undefined }); break;
      case "add-year": yearModal(); break;
      case "goal": goalModal(Number(el.dataset.year)); break;
      case "scan-photo": photoScanModal(); break;
      case "settings": settingsModal(); break;
      case "dismiss-ios": localStorage.setItem("kartoteka.hideIosHint", "1"); render(); break;
      case "bulk": bulkModal(); break;
      case "export": exportData(); break;
      case "import": importData(); break;
      case "reset-seed":
        if (await confirmBox("Сбросить к исходному списку?", "Все 15 книг 2025 года с русскими обложками вернутся к стартовому виду.", "Сбросить")) {
          localStorage.removeItem(STORE_KEY);
          state = load();
          render();
          toast("Исходная картотека восстановлена");
        }
        break;
      case "search":
        if (!$("#sheet").hidden) closeBook();
        ui.query = el.dataset.q; $("#search").value = ui.query; ui.view = "library"; ui.filter = "all"; render(); break;
      case "edit": bookForm(byId(el.dataset.id)); break;
      case "delete": {
        const x = byId(el.dataset.id);
        if (await confirmBox("Удалить книгу?", `«${esc(x.title)}» исчезнет из картотеки вместе с заметками и цитатами.`, "Удалить")) {
          state.books = state.books.filter((y) => y.id !== x.id);
          state.books.filter((y) => y.year === x.year && y.order > x.order).forEach((y) => y.order--);
          save(); closeBook(); toast("Книга удалена");
        }
        break;
      }
      case "pick-cover": pickCover(byId(el.dataset.id)); break;
      case "upload-cover": uploadCover(byId(el.dataset.id)); break;
      case "rate": b.rating = b.rating === Number(el.dataset.n) ? 0 : Number(el.dataset.n); save(); renderSheet(); break;
      case "status": setStatus(b, el.dataset.s); break;
      case "format": b.format = el.dataset.fmt; save(); renderSheet(); break;
      case "share-quote": shareQuoteCard(b, b.quotes[Number(el.dataset.i)]); break;
      case "add-quote": {
        const text = $("#quote-text").value.trim(); if (!text) return $("#quote-text").focus();
        (b.quotes ||= []).push({ text, page: $("#quote-page").value.trim() }); save(); renderSheet(); toast("Цитата сохранена"); break;
      }
      case "del-quote": b.quotes.splice(Number(el.dataset.i), 1); save(); renderSheet(); break;
      case "add-tag": (b.tags ||= []).push(el.dataset.t); save(); renderSheet(); break;
      case "add-tag-input": {
        const t = $("#tag-input").value.trim().toLowerCase();
        if (t && !(b.tags ||= []).includes(t)) { b.tags.push(t); save(); renderSheet(); }
        break;
      }
      case "del-tag": b.tags.splice(Number(el.dataset.i), 1); save(); renderSheet(); break;
    }
  }

  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el || el.tagName === "SELECT") return;
    e.preventDefault();
    act(el.dataset.action, el);
  });
  document.addEventListener("change", (e) => {
    if (e.target.dataset.action === "sort") { ui.sort = e.target.value; render(); }
  });
  $("#modal").addEventListener("mousedown", (e) => { if (e.target.id === "modal" && !$("#modal").onclick) closeModal(); });
  $("#btn-add").onclick = () => bookForm(null);
  $("#btn-photo").onclick = () => photoScanModal();
  $("#btn-settings-mob").onclick = () => settingsModal();
  $("#btn-random").onclick = oracle;
  $("#btn-bulk").onclick = bulkModal;
  $("#btn-timer").onclick = timerModal;

  // Свайп от левого края на iPhone для закрытия карточки книги
  let touchStartX = 0, touchStartY = 0;
  $("#sheet").addEventListener("touchstart", (e) => {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });
  $("#sheet").addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = Math.abs(e.changedTouches[0].clientY - touchStartY);
    if (touchStartX < 36 && dx > 85 && dy < 60 && !$("#sheet").hidden) closeBook();
  }, { passive: true });

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  let st;
  $("#search").addEventListener("input", (e) => {
    clearTimeout(st);
    st = setTimeout(() => { ui.query = e.target.value; if (ui.view === "stats") ui.view = "library"; render(); }, 120);
  });

  document.addEventListener("keydown", (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (e.key === "Escape") {
      if (!$("#modal").hidden) return closeModal();
      if (!$("#sheet").hidden) return closeBook();
      if (typing) document.activeElement.blur();
    }
    if (typing) return;
    if (e.key === "/") { e.preventDefault(); $("#search").focus(); }
    if ((e.key === "Enter" || e.key === " ") && document.activeElement.matches(".now")) { e.preventDefault(); openBook(document.activeElement.dataset.id); }
  });
  $(".main").addEventListener("scroll", (e) => e.target.classList.toggle("scrolled", e.target.scrollTop > 4), { passive: true });

  render();
})();
