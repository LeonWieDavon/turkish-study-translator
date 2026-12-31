/**
 * WortBlick TR – Hauptanwendung (app.js)
 * Verantwortlich für:
 * - UI-Events & Einstellungen
 * - Rendering von Analyse-Ergebnissen & Wortschatz
 * - Gemini-API-Fallback (nur bei Parser-Lücken oder wenn erzwungen)
 */

(function () {
  "use strict";

  const Parser = window.WortBlickParser;
  const Sync = window.WortBlickSync;
  const { STORAGE_KEYS, DEFAULT_MODEL, CORE_DICT_URL } = Sync;

  const APP_VERSION = "31.12.2026 · 18:15";
  const DRAFTS_KEY = "wortblick_tr_drafts_v1";
  const THEME_KEY = "wortblick_tr_theme";
  const FONT_SIZE_KEY = "wortblick_tr_font_size";

  let CORE_DICT = {};
  let currentMode = "tr-de";
  let currentRole = null; // "admin" | "guest" | null
  let modeDrafts = { "tr-de": "", "de-tr": "" };
  const modeResults = { "tr-de": null, "de-tr": null };
  const modeStatus = { "tr-de": "", "de-tr": "" };

  function updateAdminVisibility() {
    const adminEl = document.getElementById("adminControls");
    if (!adminEl) return;
    // Admin-Bereich zeigen, wenn als Admin angemeldet ODER wenn noch keine statische Worker-URL hinterlegt ist
    const showAdmin = currentRole === "admin" || (!Sync.DEFAULT_PROXY_URL && currentRole !== "guest");
    adminEl.style.display = showAdmin ? "block" : "none";
  }

  let themeSwitchTimer = null;

  function applyTheme(theme, animate = false) {
    const t = theme === "light" ? "light" : "dark";
    const root = document.documentElement;
    if (animate && root.getAttribute("data-theme") !== t) {
      root.classList.add("theme-switching");
      clearTimeout(themeSwitchTimer);
      themeSwitchTimer = setTimeout(() => {
        root.classList.remove("theme-switching");
      }, 460);
    }
    root.setAttribute("data-theme", t);
    localStorage.setItem(THEME_KEY, t);
    document.querySelectorAll("[data-theme-choice]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-theme-choice") === t);
    });
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", t === "light" ? "#f1f5f9" : "#0f172a");
  }

  function applyFontSize(sizePx) {
    const allowed = [14, 16, 18, 20];
    const num = Number(sizePx);
    const size = allowed.includes(num) ? num : 16;
    document.documentElement.style.fontSize = size + "px";
    localStorage.setItem(FONT_SIZE_KEY, String(size));
    document.querySelectorAll("[data-font-size]").forEach(btn => {
      btn.classList.toggle("active", Number(btn.getAttribute("data-font-size")) === size);
    });
  }

  function loadDrafts() {
    const saved = Sync.loadJson(DRAFTS_KEY, {});
    modeDrafts = {
      "tr-de": typeof saved["tr-de"] === "string" ? saved["tr-de"] : "",
      "de-tr": typeof saved["de-tr"] === "string" ? saved["de-tr"] : ""
    };
  }

  function saveDraft(mode, value) {
    modeDrafts[mode] = value;
    Sync.saveJson(DRAFTS_KEY, modeDrafts);
  }

  const SAMPLE_SETS = {
    "tr-de": [
      { label: "Arkadaşlarım...", text: "Arkadaşlarım yarın eve geliyorlar." },
      { label: "Teyzem...", text: "Teyzem okuldan kitap aldı." },
      { label: "Seni çok seviyorum", text: "Seni çok seviyorum." }
    ],
    "de-tr": [
      { label: "Ich vermisse dich...", text: "Ich vermisse dich sehr." },
      { label: "Wann kommst du...", text: "Wann kommst du nach Hause?" },
      { label: "Kein Problem...", text: "Das macht nichts, kein Problem." }
    ]
  };

  const GRAMMAR_CATEGORY_LABELS = {
    konjugation: "Konjugation",
    kasus: "Kasus",
    harmonie: "Harmonie",
    possessiv: "Possessiv",
    gelernt: "Gelernt"
  };

  const CORE_GRAMMAR_RULES = [
    {
      category: "konjugation",
      title: "Verlaufsform Präsens (-(ı/i/u/ü)yor)",
      desc: "Bindevokal nach 4-facher Harmonie; Personalendungen danach immer mit u/o (-um, -sun, -, -uz, -sunuz, -lar).",
      example: "geliyorum · seviyorsun · okuyorlar"
    },
    {
      category: "konjugation",
      title: "Bestimmte Vergangenheit (-dı/-di/-du/-dü)",
      desc: "4-fache Vokalharmonie; nach f,s,t,k,ç,ş,h,p wird d zu t (-tı/-ti/-tu/-tü). Personalendungen: -m, -n, -, -k, -nız, -lar.",
      example: "aldım · geldin · gitti · gördük"
    },
    {
      category: "konjugation",
      title: "Zukunft / Futur (-(y)acak / -(y)ecek)",
      desc: "2-fache Vokalharmonie (a/e). Vor Vokal-Personalendungen wird k zu ğ erweicht (-acağım / -eceğim).",
      example: "geleceğim · yapacaksın · alacaklar"
    },
    {
      category: "konjugation",
      title: "Verneinung bei Verben (-ma / -me)",
      desc: "Steht direkt nach dem Verbstamm (2-fache Harmonie). Vor -yor verengt sich a/e zu ı/i/u/ü (-mıyor/-miyor/-muyor/-müyor).",
      example: "gelmedim · bilmiyorum · gitmeyeceğim"
    },
    {
      category: "kasus",
      title: "Akkusativ (-ı/-i/-u/-ü) – direktes Objekt",
      desc: "Markiert bestimmte direkte Objekte (z. B. bei sevmek, görmek, bilmek). Nach Vokal mit Bindekonsonant y (-yı/-yi/-yu/-yü).",
      example: "Onu seviyorum · Kitabı aldım · Seni görüyorum"
    },
    {
      category: "kasus",
      title: "Dativ (-a/-e) – Richtung / Empfänger",
      desc: "Antwortet auf „wohin?“ oder „wem?“ (z. B. bei gitmek, gelmek, vermek). Nach Vokal mit y (-ya/-ye).",
      example: "Eve gidiyorum · Ona kitap verdim"
    },
    {
      category: "kasus",
      title: "Lokativ (-da/-de) & Ablativ (-dan/-den)",
      desc: "Lokativ = Ort (in/an/bei), Ablativ = Herkunft (aus/von). Nach f,s,t,k,ç,ş,h,p wird d zu t (-ta/-te, -tan/-ten).",
      example: "evde · okuldan · kitapta · işten"
    },
    {
      category: "kasus",
      title: "Genitiv (-(n)ın / -(n)in / -(n)un / -(n)ün)",
      desc: "Zeigt Besitz („wessen?“). 4-fache Vokalharmonie; nach Vokal mit Bindekonsonant n.",
      example: "arkadaşın evi · annenin kitabı"
    },
    {
      category: "harmonie",
      title: "Große Vokalharmonie (2-fach: a / e)",
      desc: "Nach Hinterzungenvokal (a, ı, o, u) folgt a; nach Vorderzungenvokal (e, i, ö, ü) folgt e.",
      example: "arkadaş → arkadaşlar · ev → evler"
    },
    {
      category: "harmonie",
      title: "Kleine Vokalharmonie (4-fach: ı / i / u / ü)",
      desc: "a/ı → ı · e/i → i · o/u → u · ö/ü → ü (z. B. Possessiv, Akkusativ, Vergangenheit, -yor).",
      example: "arkadaşım · evim · okulum · gözüm"
    },
    {
      category: "harmonie",
      title: "Konsonantenangleichung (Fıstıkçı Şahap)",
      desc: "Endet ein Stamm auf f, s, t, k, ç, ş, h, p, werden anlautende d/c/g im Suffix stimmlos zu t/ç/k.",
      example: "kitap + da → kitapta · arkadaş + dan → arkadaştan"
    },
    {
      category: "harmonie",
      title: "Konsonantenerweichung (p, ç, t, k → b, c, d, ğ)",
      desc: "Folgt auf p, ç, t, k ein Vokal-Suffix, werden diese meist erweicht (Ausnahmen bei kurzen/Fremdwörtern).",
      example: "kitap + ı → kitabı · ağaç + a → ağaca"
    },
    {
      category: "possessiv",
      title: "Plural (-lar / -ler)",
      desc: "2-fache Vokalharmonie. Nach Zahlen steht im Türkischen KEIN Plural-Suffix.",
      example: "arkadaşlar · evler · iki kitap (nicht kitaplar)"
    },
    {
      category: "possessiv",
      title: "Possessivendungen (mein, dein, sein/ihr ...)",
      desc: "1. Sg. -(ı)m · 2. Sg. -(ı)n · 3. Sg. -(s)ı · 1. Pl. -(ı)mız · 2. Pl. -(ı)nız · 3. Pl. -ları/-leri (4-fache Harmonie).",
      example: "arkadaşım · teyzem · evimiz · arabası"
    }
  ];

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function loadCoreDict() {
    try {
      const res = await fetch(CORE_DICT_URL, { cache: "no-store" });
      if (res.ok) CORE_DICT = await res.json();
    } catch {
      CORE_DICT = {};
    }
    renderVocab();
  }

  function updateKeyStatus() {
    const k = localStorage.getItem(STORAGE_KEYS.apiKey) || "";
    const m = localStorage.getItem(STORAGE_KEYS.model) || DEFAULT_MODEL;
    const forceAi = localStorage.getItem(STORAGE_KEYS.forceAi) === "1";
    const { proxyUrl, proxyPass } = Sync.getProxyConfig();
    const { gistId, token } = Sync.getGistConfig();
    const hasProxy = Boolean(proxyUrl && proxyPass);
    const el = document.getElementById("keyStatus");

    if (hasProxy) {
      el.textContent = forceAi
        ? `Worker-Proxy · KI erzwungen (${m})`
        : `Worker-Proxy + Offline-First (${m})`;
      return;
    }

    const syncTag = (gistId && token) ? "Gist-Sync an" : "nur lokal";
    if (forceAi && k) el.textContent = `KI erzwungen (${m}) · ${syncTag}`;
    else if (k) el.textContent = `Offline-First + KI-Fallback (${m}) · ${syncTag}`;
    else el.textContent = `Nur Offline-Parser · ${syncTag}`;
  }

  async function saveSettings() {
    const proxyUrl = document.getElementById("proxyUrl").value.trim().replace(/\/+$/, "");
    const proxyPass = document.getElementById("proxyPass").value.trim();
    const k = document.getElementById("apiKey").value.trim();
    const m = document.getElementById("modelName").value.trim() || DEFAULT_MODEL;
    const forceAi = document.getElementById("forceAi").checked;
    const gistId = document.getElementById("gistId").value.trim();
    const token = document.getElementById("ghToken").value.trim();

    localStorage.setItem(STORAGE_KEYS.model, m);
    localStorage.setItem(STORAGE_KEYS.forceAi, forceAi ? "1" : "0");

    if (proxyUrl) localStorage.setItem(STORAGE_KEYS.proxyUrl, proxyUrl);
    else localStorage.removeItem(STORAGE_KEYS.proxyUrl);

    if (proxyPass) localStorage.setItem(STORAGE_KEYS.proxyPass, proxyPass);
    else localStorage.removeItem(STORAGE_KEYS.proxyPass);

    if (k) localStorage.setItem(STORAGE_KEYS.apiKey, k);
    else localStorage.removeItem(STORAGE_KEYS.apiKey);

    if (gistId) localStorage.setItem(STORAGE_KEYS.gistId, gistId);
    else localStorage.removeItem(STORAGE_KEYS.gistId);

    if (token) localStorage.setItem(STORAGE_KEYS.ghToken, token);
    else localStorage.removeItem(STORAGE_KEYS.ghToken);

    updateKeyStatus();
    const status = document.getElementById("keyStatus");
    const effectiveProxy = Sync.getProxyConfig();

    if (effectiveProxy.proxyUrl && effectiveProxy.proxyPass) {
      status.textContent = "Gespeichert · Prüfe Verbindung...";
      try {
        const info = await Sync.pingProxy();
        currentRole = info?.role || null;
        updateAdminVisibility();
        const roleLabel = info?.role === "admin"
          ? (info?.gistEnabled ? "Admin · Gist-Sync an" : "Admin · nur KI")
          : "Gast · nur KI";
        status.textContent = `Verbunden (${roleLabel})`;
        if (info?.role === "admin" && info?.gistEnabled) {
          await Sync.pullAllFromGist({ overwriteLocal: false, silentGuest: true }).catch(() => {});
          renderVocab();
          renderSuffixes();
          renderGrammar();
          renderPhrases();
        }
      } catch (err) {
        currentRole = null;
        updateAdminVisibility();
        status.textContent = "Zugang fehlgeschlagen: " + (err?.message || String(err));
      }
    } else {
      currentRole = null;
      updateAdminVisibility();
      status.textContent += " · Gespeichert";
    }
  }

  async function syncNow() {
    const status = document.getElementById("keyStatus");
    if (!Sync.hasSyncConfig()) {
      status.textContent = "Worker oder Gist-ID/Token fehlt (erst Speichern klicken).";
      return;
    }
    status.textContent = "Synchronisiere mit GitHub Gist...";
    try {
      await Sync.pullAllFromGist({ overwriteLocal: false, silentGuest: false });
      await Sync.pushAllToGist({ silentGuest: false });
      renderVocab();
      renderSuffixes();
      renderGrammar();
      renderPhrases();
      const wCount = Object.keys(Sync.loadLearnedDict()).length;
      const tCount = Object.keys(Sync.loadTypoMap()).length;
      const sCount = Object.keys(Sync.loadLearnedSuffixes()).length;
      const pCount = Sync.loadSavedPhrases().length;
      status.textContent = `Sync OK (${wCount} Wörter · ${pCount} Sätze · ${tCount} Typos · ${sCount} Suffixe).`;
    } catch (err) {
      status.textContent = "Sync-Fehler: " + (err?.message || String(err));
    }
  }

  async function pullOverwriteFromGist() {
    const status = document.getElementById("keyStatus");
    if (!Sync.hasSyncConfig()) {
      status.textContent = "Worker oder Gist-ID/Token fehlt (erst Speichern klicken).";
      return;
    }
    status.textContent = "Lade Gist-Stand (lokal überschreiben)...";
    try {
      await Sync.pullAllFromGist({ overwriteLocal: true, silentGuest: false });
      renderVocab();
      renderSuffixes();
      renderGrammar();
      renderPhrases();
      const wCount = Object.keys(Sync.loadLearnedDict()).length;
      const tCount = Object.keys(Sync.loadTypoMap()).length;
      const sCount = Object.keys(Sync.loadLearnedSuffixes()).length;
      const pCount = Sync.loadSavedPhrases().length;
      status.textContent = `Gist übernommen (${wCount} Wörter · ${pCount} Sätze · ${tCount} Typos · ${sCount} Suffixe).`;
    } catch (err) {
      status.textContent = "Pull-Fehler: " + (err?.message || String(err));
    }
  }

  function clearCache() {
    Sync.clearCacheStorage();
    renderGrammar();
    document.getElementById("statusMsg").textContent =
      "Satz-Cache geleert (gelernte Wörter, Typos & Suffixe bleiben).";
  }

  function exportData() {
    const payload = Sync.buildExportPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "wortblick-tr-backup.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  function importData(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        Sync.importPayload(parsed);
        renderVocab();
        renderSuffixes();
        renderGrammar();
        renderPhrases();
        document.getElementById("statusMsg").textContent = "Backup importiert.";
      } catch {
        document.getElementById("statusMsg").textContent =
          "Import fehlgeschlagen: ungültige JSON-Datei.";
      }
    };
    reader.readAsText(file);
    event.target.value = "";
  }

  function renderVocab() {
    const learned = Sync.loadLearnedDict();
    const query = (document.getElementById("vocabSearch").value || "")
      .trim()
      .toLocaleLowerCase("tr-TR");
    const filter = document.getElementById("vocabFilter").value;

    const entriesMap = new Map();
    Object.entries(CORE_DICT).forEach(([k, v]) => {
      entriesMap.set(k, { tr: k, de: v, source: "core" });
    });
    Object.entries(learned).forEach(([k, v]) => {
      entriesMap.set(k, { tr: k, de: v, source: "learned" });
    });

    const allEntries = Array.from(entriesMap.values()).sort((a, b) =>
      a.tr.localeCompare(b.tr, "tr")
    );
    const learnedCount = Object.keys(learned).length;
    document.getElementById("learnedSummary").textContent =
      `Wortschatz (${learnedCount} gelernt · ${allEntries.length} gesamt)`;

    const filtered = allEntries.filter(item => {
      if (filter === "learned" && item.source !== "learned") return false;
      if (filter === "core" && item.source !== "core") return false;
      if (!query) return true;
      return (
        item.tr.toLocaleLowerCase("tr-TR").includes(query) ||
        item.de.toLocaleLowerCase("de-DE").includes(query)
      );
    });

    const listEl = document.getElementById("learnedList");
    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-msg">Keine Einträge für diesen Filter gefunden.</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        item => `
      <div class="vocab-item">
        <div class="vocab-top">
          <span class="vocab-tr">${escapeHtml(item.tr)}</span>
          <span class="vocab-tag ${item.source}">${item.source === "learned" ? "gelernt" : "basis"}</span>
        </div>
        <div class="vocab-de">${escapeHtml(item.de)}</div>
      </div>
    `
      )
      .join("");
  }

  function renderSuffixes() {
    const store = Sync.loadLearnedSuffixes();
    const query = (document.getElementById("suffixSearch")?.value || "")
      .trim()
      .toLocaleLowerCase("tr-TR");

    const entries = Object.entries(store)
      .map(([suffix, info]) => ({
        suffix,
        role: info?.role || "",
        count: info?.count || 0,
        examples: Array.isArray(info?.examples) ? info.examples : []
      }))
      .sort((a, b) => b.count - a.count || a.suffix.localeCompare(b.suffix, "tr"));

    const summaryEl = document.getElementById("grammarSummary");
    if (summaryEl) {
      summaryEl.textContent = `Suffixe & Grammatik (${entries.length})`;
    }

    const filtered = entries.filter(item => {
      if (!query) return true;
      return (
        item.suffix.toLocaleLowerCase("tr-TR").includes(query) ||
        item.role.toLocaleLowerCase("de-DE").includes(query) ||
        item.examples.some(ex => ex.toLocaleLowerCase("tr-TR").includes(query))
      );
    });

    const listEl = document.getElementById("suffixList");
    if (!listEl) return;

    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-msg">${
        entries.length
          ? "Keine Suffixe für diese Suche gefunden."
          : "Noch keine Suffixe gelernt. Analysiere einen Satz, um Suffixe zu sammeln."
      }</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        item => `
      <div class="suffix-item">
        <div class="suffix-top">
          <span class="badge suf">${escapeHtml(item.suffix)}</span>
          <span class="suffix-count">${item.count}×</span>
        </div>
        <div class="suffix-role">${escapeHtml(item.role || "Suffix")}</div>
        ${
          item.examples.length
            ? `<div class="suffix-examples">Beispiele: ${escapeHtml(item.examples.join(", "))}</div>`
            : ""
        }
      </div>
    `
      )
      .join("");
  }

  function formatShortTime(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString("de-DE", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function renderGrammar() {
    const listEl = document.getElementById("grammarList");
    if (!listEl) return;

    const category = document.getElementById("grammarCategory")?.value || "all";
    const sortBy = document.getElementById("grammarSort")?.value || "newest";
    const query = (document.getElementById("grammarSearch")?.value || "")
      .trim()
      .toLocaleLowerCase("de-DE");

    // Gesammelte Grammatik-Hinweise aus dem Satz-Cache (z. B. Kasusfehler von der KI)
    const cache = Sync.loadCache();
    const seenReasons = new Set();
    const learnedNotes = [];

    Object.entries(cache).forEach(([sentence, data], idx) => {
      const ts = data?.savedAt ? Date.parse(data.savedAt) : (idx + 1);
      (data?.words || []).forEach(w => {
        if (w.errorReason && !seenReasons.has(w.errorReason)) {
          seenReasons.add(w.errorReason);
          const corr = w.suggestions?.[0]?.word;
          learnedNotes.push({
            category: "gelernt",
            fromSession: true,
            savedAt: data?.savedAt || "",
            sortTime: Number.isNaN(ts) ? (idx + 1) : ts,
            title: corr ? `${w.word} → ${corr}` : (w.word || "Hinweis"),
            desc: w.errorReason,
            example: `Satz: ${sentence}`
          });
        }
      });
    });

    const coreItems = CORE_GRAMMAR_RULES.map((r, idx) => ({
      ...r,
      fromSession: false,
      savedAt: "",
      sortTime: 0,
      baseOrder: idx
    }));

    const allItems = [...learnedNotes, ...coreItems];
    const filtered = allItems.filter(item => {
      if (category !== "all" && item.category !== category) return false;
      if (!query) return true;
      return (
        item.title.toLocaleLowerCase("de-DE").includes(query) ||
        item.desc.toLocaleLowerCase("de-DE").includes(query) ||
        item.example.toLocaleLowerCase("tr-TR").includes(query)
      );
    });

    filtered.sort((a, b) => {
      if (sortBy === "alpha") {
        return a.title.localeCompare(b.title, "de");
      }
      if (sortBy === "oldest") {
        if (a.fromSession !== b.fromSession) return a.fromSession ? -1 : 1;
        if (a.fromSession && b.fromSession) return a.sortTime - b.sortTime;
        return (a.baseOrder || 0) - (b.baseOrder || 0);
      }
      // Standard: "newest" -> neu gelernte Regeln nach Zeitstempel ganz oben
      if (a.fromSession !== b.fromSession) return a.fromSession ? -1 : 1;
      if (a.fromSession && b.fromSession) return b.sortTime - a.sortTime;
      return (a.baseOrder || 0) - (b.baseOrder || 0);
    });

    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-msg">Keine Grammatikregeln für diesen Filter gefunden.</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        item => `
      <div class="grammar-item${item.fromSession ? " from-session" : ""}">
        <div class="grammar-head">
          <div class="grammar-title">${escapeHtml(item.title)}</div>
          <span class="grammar-cat">${escapeHtml(GRAMMAR_CATEGORY_LABELS[item.category] || item.category)}</span>
        </div>
        <div class="grammar-desc">${escapeHtml(item.desc)}</div>
        <div class="grammar-example">${escapeHtml(item.example)}</div>
        ${item.savedAt ? `<div class="grammar-time">Gelernt: ${escapeHtml(formatShortTime(item.savedAt))}</div>` : ""}
      </div>
    `
      )
      .join("");
  }

  function renderPhrases() {
    const list = Sync.loadSavedPhrases();
    const summaryEl = document.getElementById("phrasesSummary");
    if (summaryEl) {
      summaryEl.textContent = `Gespeicherte Sätze DE → TR (${list.length})`;
    }

    const query = (document.getElementById("phraseSearch")?.value || "")
      .trim()
      .toLocaleLowerCase("de-DE");

    const filtered = list.filter(item => {
      if (!query) return true;
      return (
        (item.de || "").toLocaleLowerCase("de-DE").includes(query) ||
        (item.tr || "").toLocaleLowerCase("tr-TR").includes(query) ||
        (item.note || "").toLocaleLowerCase("de-DE").includes(query)
      );
    });

    const listEl = document.getElementById("phrasesList");
    if (!listEl) return;

    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-msg">${
        list.length
          ? "Keine gespeicherten Sätze für diese Suche gefunden."
          : "Noch keine DE → TR Sätze gespeichert. Wechsle oben auf „Deutsch → Türkisch“."
      }</div>`;
      return;
    }

    listEl.innerHTML = "";
    filtered.forEach(item => {
      const row = document.createElement("div");
      row.className = "phrase-item";

      const content = document.createElement("div");
      content.className = "phrase-content";
      content.innerHTML = `
        <div class="phrase-tr">${escapeHtml(item.tr)}</div>
        <div class="phrase-de">${escapeHtml(item.de)}</div>
        ${item.note ? `<div class="phrase-note">${escapeHtml(item.note)}</div>` : ""}
      `;
      content.addEventListener("click", () => {
        setMode("de-tr");
        document.getElementById("inputText").value = item.de;
        saveDraft("de-tr", item.de);
        renderResult({
          translation: item.tr,
          note: item.note || "",
          words: item.words || [],
          mode: "de-tr"
        });
        document.getElementById("statusMsg").textContent =
          "Gespeicherter Satz geladen (0 API-Calls).";
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "phrase-del";
      delBtn.title = "Satz löschen";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", e => {
        e.stopPropagation();
        Sync.deleteSavedPhrase(item.de);
        renderPhrases();
        Sync.pushAllToGist().catch(() => {});
        document.getElementById("statusMsg").textContent = `Satz gelöscht & synchronisiert.`;
      });

      row.appendChild(content);
      row.appendChild(delBtn);
      listEl.appendChild(row);
    });
  }

  function clearResultView() {
    const area = document.getElementById("resultArea");
    if (area) area.style.display = "none";
    const trans = document.getElementById("fullTranslation");
    if (trans) trans.textContent = "";
    const noteEl = document.getElementById("translationNote");
    if (noteEl) {
      noteEl.textContent = "";
      noteEl.style.display = "none";
    }
    const grid = document.getElementById("wordsGrid");
    if (grid) grid.innerHTML = "";
  }

  function setMode(mode, options = {}) {
    const inputEl = document.getElementById("inputText");
    const statusEl = document.getElementById("statusMsg");
    if (!options.skipSaveCurrent) {
      if (inputEl) saveDraft(currentMode, inputEl.value);
      if (statusEl) modeStatus[currentMode] = statusEl.textContent || "";
    }

    currentMode = mode === "de-tr" ? "de-tr" : "tr-de";
    const isDeTr = currentMode === "de-tr";

    document.getElementById("modeTrDeBtn")?.classList.toggle("active", !isDeTr);
    document.getElementById("modeDeTrBtn")?.classList.toggle("active", isDeTr);

    const phrasesCard = document.getElementById("phrasesCard");
    if (phrasesCard) {
      phrasesCard.style.display = isDeTr ? "block" : "none";
    }

    document.getElementById("inputLabel").textContent = isDeTr
      ? "Deutscher Satz (Enter = natürlich ins Türkische übersetzen, Shift+Enter = neue Zeile)"
      : "Türkischer Satz (Enter = suchen, Shift+Enter = neue Zeile)";

    if (inputEl) {
      inputEl.placeholder = isDeTr
        ? "z. B. Ich vermisse dich sehr."
        : "z. B. Teyzem yarın eve geliyor.";
      inputEl.value = modeDrafts[currentMode] || "";
    }

    if (statusEl) {
      statusEl.textContent = modeStatus[currentMode] || "";
    }

    if (modeResults[currentMode]) {
      renderResult(modeResults[currentMode]);
    } else {
      clearResultView();
    }

    document.getElementById("analyzeBtn").textContent = isDeTr
      ? "Auf Türkisch formulieren & speichern"
      : "Übersetzen & Zerlegen";

    const sampleWrap = document.getElementById("sampleButtons");
    sampleWrap.innerHTML = "";
    SAMPLE_SETS[currentMode].forEach(s => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sample";
      btn.textContent = s.label;
      btn.addEventListener("click", () => {
        document.getElementById("inputText").value = s.text;
        saveDraft(currentMode, s.text);
        analyze();
      });
      sampleWrap.appendChild(btn);
    });
  }

  async function callGeminiJson(prompt, model) {
    const { proxyUrl, proxyPass } = Sync.getProxyConfig();
    const apiKey = localStorage.getItem(STORAGE_KEYS.apiKey) || "";
    let res;

    if (proxyUrl && proxyPass) {
      res = await fetch(`${proxyUrl}/api/gemini`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${proxyPass}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ model, prompt })
      });
    } else if (apiKey) {
      res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json" }
          })
        }
      );
    } else {
      throw new Error("Kein Worker-Passwort und kein Gemini API-Key hinterlegt.");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || data?.error || "API-Fehler: " + res.status);
    }
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    return JSON.parse(text);
  }

  async function translateDeToTrWithGemini(sentence, model) {
    const prompt = `Übersetze diesen deutschen Satz in absolut natürliches, alltagstaugliches Muttersprachler-Türkisch (keine steife Wort-für-Wort-Übersetzung): "${sentence}".
Zerlege anschließend den erzeugten türkischen Satz Wort für Wort inklusive Stamm und Suffixen für einen Deutschlernenden.
Gib in "note" optional einen kurzen deutschen Hinweis (1 Satz), falls Muttersprachler eine besondere Wendung nutzen oder es eine höflichere/lockerere Variante gibt.
Antworte NUR als gültiges JSON ohne Markdown:
{
  "translation": "natürlicher türkischer Satz",
  "note": "kurzer Hinweis zur muttersprachlichen Formulierung (oder leer)",
  "words": [
    {
      "word": "türkisches Wort",
      "root": "Wortstamm",
      "rootMeaning": "deutsche Grundbedeutung",
      "meaning": "Bedeutung im Satzkontext",
      "suffixes": [{"text": "-di", "role": "Vergangenheit"}]
    }
  ]
}`;
    const parsed = await callGeminiJson(prompt, model);
    parsed.words = (parsed.words || []).map(w => ({ ...w, confident: true }));
    parsed.mode = "de-tr";
    return parsed;
  }

  async function analyzeWithGemini(sentence, model) {
    const prompt = `Analysiere diesen türkischen Satz für einen Deutschlernenden: "${sentence}".
Prüfe für jedes Wort streng:
1. Tippfehler oder Vokalharmonie-Fehler -> setze "possibleTypo": true.
2. Grammatik-, Kasus- oder Kongruenzfehler im Satzkontext (z. B. falscher Fall wie Dativ "ona" statt Akkusativ "onu" bei "seviyorum", falsches Suffix oder falsche Verbform) -> setze "grammarError": true und erkläre kurz auf Deutsch in "errorReason", warum es falsch ist.
Wenn "possibleTypo" oder "grammarError" true ist, gib 1 bis 3 korrekte Formen in "suggestions" an (jeweils mit "word", "root", "rootMeaning" und "meaning").
Antworte NUR als gültiges JSON ohne Markdown:
{
  "translation": "natürliche deutsche Satzübersetzung (bei Fehlern ggf. mit Hinweis auf die gemeinte Bedeutung)",
  "words": [
    {
      "word": "Originalwort",
      "root": "Wortstamm",
      "rootMeaning": "deutsche Grundbedeutung",
      "meaning": "Bedeutung im Satzkontext",
      "possibleTypo": false,
      "grammarError": false,
      "errorReason": "",
      "suggestions": [
        { "word": "onu", "root": "o", "rootMeaning": "er/sie/es", "meaning": "ihn/sie" }
      ],
      "suffixes": [{"text": "-u", "role": "Akkusativ"}]
    }
  ]
}`;
    const parsed = await callGeminiJson(prompt, model);
    parsed.words = (parsed.words || []).map(w => ({ ...w, confident: true }));
    return parsed;
  }

  async function analyze() {
    const sentence = document.getElementById("inputText").value.trim();
    if (!sentence) return;

    const btn = document.getElementById("analyzeBtn");
    const status = document.getElementById("statusMsg");
    btn.disabled = true;

    const cache = Sync.loadCache();
    const apiKey = localStorage.getItem(STORAGE_KEYS.apiKey) || "";
    const { proxyUrl, proxyPass } = Sync.getProxyConfig();
    const hasAiAccess = Boolean((proxyUrl && proxyPass) || apiKey);
    const model = localStorage.getItem(STORAGE_KEYS.model) || DEFAULT_MODEL;
    const forceAi = localStorage.getItem(STORAGE_KEYS.forceAi) === "1";

    try {
      if (currentMode === "de-tr") {
        const existing = Sync.findSavedPhrase(sentence);
        let result;

        if (existing && !forceAi) {
          result = {
            translation: existing.tr,
            note: existing.note || "",
            words: existing.words || [],
            mode: "de-tr"
          };
          status.textContent = "Aus gespeicherten Sätzen geladen (0 API-Calls).";
        } else if (hasAiAccess) {
          status.textContent = `Übersetze ins natürliche Türkisch mit ${model}...`;
          result = await translateDeToTrWithGemini(sentence, model);
          Sync.upsertSavedPhrase({
            de: sentence,
            tr: result.translation || "",
            note: result.note || "",
            words: result.words || []
          });
          Sync.saveLearnedWords(result.words);
          Sync.recordLearnedSuffixes(result.words);
          renderVocab();
          renderPhrases();
          Sync.pushAllToGist().catch(() => {});
          status.textContent = "Übersetzt & in Sätzen gespeichert.";
        } else {
          status.textContent = "Für Deutsch → Türkisch wird ein Worker-Passwort oder Gemini API-Key benötigt.";
          return;
        }

        renderResult(result);
        renderSuffixes();
        renderGrammar();
        return;
      }

      const offline = Parser.analyzeOfflineSentence(sentence, {
        coreDict: CORE_DICT,
        learnedDict: Sync.loadLearnedDict(),
        typoMap: Sync.loadTypoMap()
      });
      const needsAi = forceAi || !offline.confident;
      let result;

      if (!needsAi) {
        result = offline;
        Sync.recordLearnedSuffixes(result.words);
        status.textContent = "Offline vollständig verstanden (0 API-Calls).";
      } else if (cache[sentence]) {
        result = cache[sentence];
        Sync.recordLearnedSuffixes(result.words);
        status.textContent = "Lücke im Parser – aus Satz-Cache geladen (0 API-Calls).";
      } else if (hasAiAccess) {
        status.textContent = `Lücke (${offline.unknownWords.join(", ")}) → frage ${model}...`;
        result = await analyzeWithGemini(sentence, model);
        result.savedAt = new Date().toISOString();
        cache[sentence] = result;
        Sync.saveCache(cache);
        Sync.saveLearnedWords(result.words);
        Sync.recordLearnedSuffixes(result.words);
        renderVocab();
        Sync.pushAllToGist().catch(() => {});
        status.textContent = "KI-Fallback genutzt & gespeichert.";
      } else {
        result = offline;
        Sync.recordLearnedSuffixes(result.words);
        status.textContent = `Unbekannt / Fehler vermutet: ${offline.unknownWords.join(", ")} (kein Zugang konfiguriert).`;
      }

      renderResult(result);
      renderSuffixes();
      renderGrammar();
    } catch (err) {
      status.textContent = "Fehler: " + err.message;
    } finally {
      btn.disabled = false;
    }
  }

  function acceptSuggestion(originalWord, suggestion, options = {}) {
    const isGrammarError = options.isGrammarError === true;
    const learned = Sync.loadLearnedDict();
    const cleanRoot = Parser.cleanWord(suggestion.root || suggestion.word);
    const cleanWord = Parser.cleanWord(suggestion.word || cleanRoot);

    if (cleanRoot && (suggestion.rootMeaning || suggestion.meaning)) {
      learned[cleanRoot] = suggestion.rootMeaning || suggestion.meaning;
    } else if (cleanWord && suggestion.meaning) {
      learned[cleanWord] = suggestion.meaning;
    }

    const status = document.getElementById("statusMsg");

    if (isGrammarError) {
      // Kontextabhängige Grammatik-/Kasusfehler (z. B. "ona" statt "onu") NICHT in typo-map.json speichern,
      // da das Wort in anderen Sätzen korrekt sein kann. Stattdessen im Eingabefeld korrigieren.
      Sync.saveJson(STORAGE_KEYS.learnedDict, learned);
      renderVocab();
      const inputEl = document.getElementById("inputText");
      if (inputEl && originalWord && suggestion.word) {
        const escaped = originalWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        inputEl.value = inputEl.value.replace(new RegExp(`(^|\\s)${escaped}(?=\\s|[.,!?;:]|$)`), `$1${suggestion.word}`);
        saveDraft(currentMode, inputEl.value);
      }
      status.textContent = `"${originalWord}" im Satz zu "${suggestion.word || cleanWord}" korrigiert.`;
      return;
    }

    // Echte Tippfehler merken, damit sie beim nächsten Mal als Tippfehler markiert bleiben
    Sync.saveTypoMapping(originalWord, {
      word: cleanWord,
      root: cleanRoot,
      rootMeaning: suggestion.rootMeaning || "",
      meaning: suggestion.meaning || ""
    });

    // Falls der Tippfehler versehentlich im LEARNED_DICT gelandet war, dort entfernen
    const wrongKey = Parser.cleanWord(originalWord);
    if (wrongKey && wrongKey !== cleanRoot && wrongKey !== cleanWord && learned[wrongKey]) {
      delete learned[wrongKey];
    }

    Sync.saveJson(STORAGE_KEYS.learnedDict, learned);
    renderVocab();
    Sync.pushAllToGist().catch(() => {});

    status.textContent = `"${originalWord}" als Tippfehler zu "${cleanWord}" verknüpft & synchronisiert.`;
  }

  function renderResult(data) {
    const resultMode = data.mode === "de-tr" ? "de-tr" : "tr-de";
    modeResults[resultMode] = data;

    document.getElementById("resultArea").style.display = "block";
    document.getElementById("translationLabel").textContent =
      data.mode === "de-tr"
        ? "Natürliches Türkisch (Muttersprachler-Formulierung)"
        : "Sinngemäße Übersetzung (Deutsch)";
    document.getElementById("fullTranslation").textContent = data.translation || "";

    const noteEl = document.getElementById("translationNote");
    if (data.note) {
      noteEl.textContent = data.note;
      noteEl.style.display = "block";
    } else {
      noteEl.textContent = "";
      noteEl.style.display = "none";
    }

    const grid = document.getElementById("wordsGrid");
    grid.innerHTML = "";

    (data.words || []).forEach(w => {
      const hasSuggestions = Array.isArray(w.suggestions) && w.suggestions.length > 0;
      const isTypo = w.possibleTypo === true;
      const isGrammarError = w.grammarError === true;
      const hasError = isTypo || isGrammarError;
      const isUncertain = w.confident === false || hasError;

      const card = document.createElement("div");
      card.className = "word-card" + (isUncertain ? " uncertain" : "");

      if (hasError) {
        const badge = document.createElement("div");
        badge.className = "typo-badge";
        if (w.harmonyError) {
          badge.textContent = "Vokalharmonie-Fehler vermutet";
        } else if (isGrammarError && !isTypo) {
          badge.textContent = "Grammatik- / Kasusfehler";
        } else {
          badge.textContent = "Tippfehler vermutet";
        }
        card.appendChild(badge);
      }

      if (w.errorReason) {
        const reasonEl = document.createElement("div");
        reasonEl.className = "error-reason";
        reasonEl.textContent = w.errorReason;
        card.appendChild(reasonEl);
      }

      if (hasError && hasSuggestions) {
        const sugWrap = document.createElement("div");
        sugWrap.className = "typo-suggestions";
        w.suggestions.forEach(s => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "typo-btn";
          btn.textContent = `Meintest du: ${s.word || s.root || ""}?`;
          btn.addEventListener("click", () =>
            acceptSuggestion(w.word || "", s, { isGrammarError: isGrammarError && !isTypo })
          );
          sugWrap.appendChild(btn);
        });
        card.appendChild(sugWrap);
      }

      const title = document.createElement("div");
      title.className = "word-title";
      title.textContent = w.word || "";
      card.appendChild(title);

      const meaning = document.createElement("div");
      meaning.className = "word-meaning";
      meaning.textContent = w.meaning || "";
      card.appendChild(meaning);

      const morphList = document.createElement("div");
      morphList.className = "morph-list";

      const rootItem = document.createElement("div");
      rootItem.className = "morph-item";
      rootItem.innerHTML = `<span class="badge root">${escapeHtml(w.root || "")}</span><span>${escapeHtml(w.rootMeaning || "Stamm")}</span>`;
      morphList.appendChild(rootItem);

      (w.suffixes || []).forEach(s => {
        const sufItem = document.createElement("div");
        sufItem.className = "morph-item";
        sufItem.innerHTML = `<span class="badge suf">${escapeHtml(s.text)}</span><span>${escapeHtml(s.role)}</span>`;
        morphList.appendChild(sufItem);
      });

      card.appendChild(morphList);
      grid.appendChild(card);
    });
  }

  function bindEvents() {
    document.getElementById("saveSettingsBtn").addEventListener("click", saveSettings);
    document.getElementById("syncNowBtn").addEventListener("click", syncNow);
    document.getElementById("pullOverwriteBtn").addEventListener("click", pullOverwriteFromGist);
    document.getElementById("clearCacheBtn").addEventListener("click", clearCache);
    document.getElementById("exportDataBtn").addEventListener("click", exportData);
    document.getElementById("importFileInput").addEventListener("change", importData);

    document.getElementById("analyzeBtn").addEventListener("click", analyze);
    document.getElementById("vocabSearch").addEventListener("input", renderVocab);
    document.getElementById("vocabFilter").addEventListener("change", renderVocab);
    document.getElementById("suffixSearch").addEventListener("input", renderSuffixes);
    document.getElementById("grammarCategory").addEventListener("change", renderGrammar);
    document.getElementById("grammarSort").addEventListener("change", renderGrammar);
    document.getElementById("grammarSearch").addEventListener("input", renderGrammar);
    document.getElementById("phraseSearch").addEventListener("input", renderPhrases);

    document.getElementById("inputText").addEventListener("input", e => {
      saveDraft(currentMode, e.target.value);
    });

    document.getElementById("modeTrDeBtn").addEventListener("click", () => setMode("tr-de"));
    document.getElementById("modeDeTrBtn").addEventListener("click", () => setMode("de-tr"));

    document.querySelectorAll("[data-theme-choice]").forEach(btn => {
      btn.addEventListener("click", () => applyTheme(btn.getAttribute("data-theme-choice"), true));
    });
    document.querySelectorAll("[data-font-size]").forEach(btn => {
      btn.addEventListener("click", () => applyFontSize(btn.getAttribute("data-font-size")));
    });

    document.getElementById("copyTranslationBtn").addEventListener("click", async () => {
      const text = document.getElementById("fullTranslation").textContent || "";
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        document.getElementById("statusMsg").textContent = "Übersetzung in die Zwischenablage kopiert.";
      } catch {
        document.getElementById("statusMsg").textContent = "Kopieren nicht möglich (Browser-Berechtigung).";
      }
    });

    // Tabs im linken Dropdown (Suffixe / Grammatik)
    document.querySelectorAll(".side-tab[data-side-tab]").forEach(tabBtn => {
      tabBtn.addEventListener("click", () => {
        const target = tabBtn.getAttribute("data-side-tab");
        document.querySelectorAll(".side-tab[data-side-tab]").forEach(b => {
          b.classList.toggle("active", b === tabBtn);
        });
        document.getElementById("suffixesTab").style.display = target === "suffixes" ? "block" : "none";
        document.getElementById("grammarTab").style.display = target === "grammar" ? "block" : "none";
      });
    });

    // Enter im Textfeld löst Suche aus (Shift+Enter = Zeilenumbruch)
    document.getElementById("inputText").addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        analyze();
      }
    });
  }

  async function init() {
    const status = document.getElementById("keyStatus");
    try {
      bindEvents();

      document.getElementById("modelName").value =
        localStorage.getItem(STORAGE_KEYS.model) || DEFAULT_MODEL;
      document.getElementById("forceAi").checked =
        localStorage.getItem(STORAGE_KEYS.forceAi) === "1";

      const pUrl = localStorage.getItem(STORAGE_KEYS.proxyUrl);
      const pPass = localStorage.getItem(STORAGE_KEYS.proxyPass);
      const k = localStorage.getItem(STORAGE_KEYS.apiKey);
      const g = localStorage.getItem(STORAGE_KEYS.gistId);
      const t = localStorage.getItem(STORAGE_KEYS.ghToken);
      if (pUrl) document.getElementById("proxyUrl").value = pUrl;
      if (pPass) document.getElementById("proxyPass").value = pPass;
      if (k) document.getElementById("apiKey").value = k;
      if (g) document.getElementById("gistId").value = g;
      if (t) document.getElementById("ghToken").value = t;

      const versionEl = document.getElementById("appVersion");
      if (versionEl) versionEl.textContent = `Version: ${APP_VERSION}`;

      applyTheme(localStorage.getItem(THEME_KEY) || "dark");
      applyFontSize(localStorage.getItem(FONT_SIZE_KEY) || 16);
      loadDrafts();
      setMode("tr-de", { skipSaveCurrent: true });
      updateAdminVisibility();
      updateKeyStatus();
      renderVocab();
      renderSuffixes();
      renderGrammar();
      renderPhrases();

      await loadCoreDict();
      const { proxyUrl, proxyPass } = Sync.getProxyConfig();
      if (proxyUrl && proxyPass) {
        try {
          const info = await Sync.pingProxy();
          currentRole = info?.role || null;
          updateAdminVisibility();
          if (info?.role === "admin" && info?.gistEnabled) {
            const pulled = await Sync.pullAllFromGist({ overwriteLocal: false, silentGuest: true });
            if (pulled) {
              renderVocab();
              renderSuffixes();
              renderGrammar();
              renderPhrases();
            }
          }
          const roleLabel = info?.role === "admin"
            ? (info?.gistEnabled ? "Admin · Gist-Sync an" : "Admin · nur KI")
            : "Gast · nur KI";
          status.textContent = `Verbunden (${roleLabel})`;
        } catch (err) {
          currentRole = null;
          updateAdminVisibility();
          status.textContent = "Zugang fehlgeschlagen: " + (err?.message || String(err));
        }
      } else {
        await Sync.pullAllFromGist({ overwriteLocal: false, silentGuest: true })
          .then(pulled => {
            if (pulled) {
              renderVocab();
              renderSuffixes();
              renderGrammar();
              renderPhrases();
            }
          })
          .catch(err => {
            status.textContent = "Start-Sync fehlgeschlagen: " + (err?.message || err);
          });
        updateKeyStatus();
      }
    } catch (err) {
      status.textContent = "Init-Fehler: " + (err?.message || String(err));
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
