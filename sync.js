/**
 * WortBlick TR – Speicher & GitHub-Gist-Sync (sync.js)
 * Verantwortlich für:
 * - localStorage-Verwaltung (Wörterbuch, Typos, Suffixe, Satz-Cache, Einstellungen)
 * - 3-Datei-Sync mit privatem GitHub Gist (Pull, Push, Gist-Überschreiben)
 * - JSON-Backup Export & Import
 */

(function (global) {
  "use strict";

  const CORE_DICT_URL = "./dict-tr-core.json";
  const GIST_FILES = {
    learned: "learned-words.json",
    typos: "typo-map.json",
    suffixes: "learned-suffixes.json"
  };

  const STORAGE_KEYS = {
    cache: "wortblick_tr_cache_v1",
    learnedDict: "wortblick_tr_learned_dict_v1",
    typoMap: "wortblick_tr_typo_map_v1",
    learnedSuffixes: "wortblick_tr_learned_suffixes_v1",
    apiKey: "wortblick_tr_apikey",
    model: "wortblick_tr_model",
    forceAi: "wortblick_tr_force_ai",
    gistId: "wortblick_tr_gist_id",
    ghToken: "wortblick_tr_gh_token"
  };

  const DEFAULT_MODEL = "gemini-flash-lite-latest";

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function loadCache() { return loadJson(STORAGE_KEYS.cache, {}); }
  function saveCache(cache) { saveJson(STORAGE_KEYS.cache, cache); }
  function clearCacheStorage() { localStorage.removeItem(STORAGE_KEYS.cache); }

  function loadLearnedDict() { return loadJson(STORAGE_KEYS.learnedDict, {}); }
  function loadTypoMap() { return loadJson(STORAGE_KEYS.typoMap, {}); }
  function loadLearnedSuffixes() { return loadJson(STORAGE_KEYS.learnedSuffixes, {}); }

  function cleanKey(str) {
    return (str || "")
      .toLocaleLowerCase("tr-TR")
      .replace(/[.,!?;:"'()]/g, "")
      .trim();
  }

  function saveTypoMapping(wrongWord, suggestion) {
    const wrongKey = cleanKey(wrongWord);
    if (!wrongKey || !suggestion) return;
    const map = loadTypoMap();
    map[wrongKey] = {
      word: suggestion.word || suggestion.root || wrongKey,
      root: suggestion.root || suggestion.word || wrongKey,
      rootMeaning: suggestion.rootMeaning || suggestion.meaning || "",
      meaning: suggestion.meaning || suggestion.rootMeaning || ""
    };
    saveJson(STORAGE_KEYS.typoMap, map);
  }

  function recordLearnedSuffixes(words) {
    const store = loadLearnedSuffixes();
    for (const w of words || []) {
      const wordText = (w.word || "").trim();
      for (const s of w.suffixes || []) {
        const key = (s.text || "").trim();
        if (!key) continue;
        if (!store[key]) {
          store[key] = { role: s.role || "", count: 0, examples: [] };
        }
        store[key].count += 1;
        if (s.role && !store[key].role) store[key].role = s.role;
        if (wordText && !store[key].examples.includes(wordText)) {
          store[key].examples = [wordText, ...store[key].examples].slice(0, 5);
        }
      }
    }
    saveJson(STORAGE_KEYS.learnedSuffixes, store);
  }

  function saveLearnedWords(words) {
    const learned = loadLearnedDict();
    for (const w of words || []) {
      if (w.possibleTypo || w.grammarError) continue;
      const clean = cleanKey(w.word);
      const root = cleanKey(w.root);
      if (root && w.rootMeaning) learned[root] = w.rootMeaning;
      if (clean && w.meaning && (!w.suffixes || w.suffixes.length === 0)) {
        learned[clean] = w.meaning;
      }
    }
    saveJson(STORAGE_KEYS.learnedDict, learned);
  }

  function getGistConfig() {
    return {
      gistId: (localStorage.getItem(STORAGE_KEYS.gistId) || "").trim(),
      token: (localStorage.getItem(STORAGE_KEYS.ghToken) || "").trim()
    };
  }

  function parseGistJson(data, filename) {
    const raw = data?.files?.[filename]?.content;
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  /**
   * Führt lokale und Remote-Daten zusammen.
   * Gist-Priorität: Remote-Einträge überschreiben gleichnamige lokale Einträge.
   * Mit `overwriteLocal: true` wird der lokale Stand komplett durch den Gist-Stand ersetzt
   * (so werden im Gist gelöschte Einträge auch lokal entfernt).
   */
  function mergeGistData(localData, remoteData, overwriteLocal = false) {
    if (overwriteLocal) {
      return {
        learned: { ...(remoteData.learned || {}) },
        typos: { ...(remoteData.typos || {}) },
        suffixes: { ...(remoteData.suffixes || {}) }
      };
    }

    const mergedLearned = { ...(localData.learned || {}), ...(remoteData.learned || {}) };
    const mergedTypos = { ...(localData.typos || {}), ...(remoteData.typos || {}) };

    const mergedSuffixes = { ...(localData.suffixes || {}) };
    for (const [k, remoteVal] of Object.entries(remoteData.suffixes || {})) {
      const localVal = mergedSuffixes[k];
      if (!localVal) {
        mergedSuffixes[k] = remoteVal;
      } else {
        mergedSuffixes[k] = {
          role: remoteVal.role || localVal.role || "",
          count: Math.max(localVal.count || 0, remoteVal.count || 0),
          examples: Array.from(new Set([...(remoteVal.examples || []), ...(localVal.examples || [])])).slice(0, 5)
        };
      }
    }

    return {
      learned: mergedLearned,
      typos: mergedTypos,
      suffixes: mergedSuffixes
    };
  }

  async function pullAllFromGist(options = {}) {
    const overwriteLocal = options.overwriteLocal === true;
    const { gistId, token } = getGistConfig();
    if (!gistId || !token) return false;

    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }
    });
    if (!res.ok) throw new Error("Gist-Pull HTTP " + res.status);
    const data = await res.json();

    const remoteData = {
      learned: parseGistJson(data, GIST_FILES.learned),
      typos: parseGistJson(data, GIST_FILES.typos),
      suffixes: parseGistJson(data, GIST_FILES.suffixes)
    };

    const localData = {
      learned: loadLearnedDict(),
      typos: loadTypoMap(),
      suffixes: loadLearnedSuffixes()
    };

    const merged = mergeGistData(localData, remoteData, overwriteLocal);
    saveJson(STORAGE_KEYS.learnedDict, merged.learned);
    saveJson(STORAGE_KEYS.typoMap, merged.typos);
    saveJson(STORAGE_KEYS.learnedSuffixes, merged.suffixes);
    return true;
  }

  async function pushAllToGist() {
    const { gistId, token } = getGistConfig();
    if (!gistId || !token) return false;

    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        files: {
          [GIST_FILES.learned]: { content: JSON.stringify(loadLearnedDict(), null, 2) },
          [GIST_FILES.typos]: { content: JSON.stringify(loadTypoMap(), null, 2) },
          [GIST_FILES.suffixes]: { content: JSON.stringify(loadLearnedSuffixes(), null, 2) }
        }
      })
    });
    if (!res.ok) throw new Error("Gist-Push HTTP " + res.status);
    return true;
  }

  function buildExportPayload() {
    return {
      cache: loadCache(),
      learnedDict: loadLearnedDict(),
      typoMap: loadTypoMap(),
      learnedSuffixes: loadLearnedSuffixes()
    };
  }

  function importPayload(parsed) {
    if (!parsed || typeof parsed !== "object") {
      throw new Error("Ungültige Backup-Struktur.");
    }
    if (parsed.cache) saveCache({ ...loadCache(), ...parsed.cache });
    if (parsed.learnedDict) saveJson(STORAGE_KEYS.learnedDict, { ...loadLearnedDict(), ...parsed.learnedDict });
    if (parsed.typoMap) saveJson(STORAGE_KEYS.typoMap, { ...loadTypoMap(), ...parsed.typoMap });
    if (parsed.learnedSuffixes) saveJson(STORAGE_KEYS.learnedSuffixes, { ...loadLearnedSuffixes(), ...parsed.learnedSuffixes });
  }

  const api = {
    CORE_DICT_URL,
    GIST_FILES,
    STORAGE_KEYS,
    DEFAULT_MODEL,
    loadJson,
    saveJson,
    loadCache,
    saveCache,
    clearCacheStorage,
    loadLearnedDict,
    loadTypoMap,
    loadLearnedSuffixes,
    saveTypoMapping,
    recordLearnedSuffixes,
    saveLearnedWords,
    getGistConfig,
    parseGistJson,
    mergeGistData,
    pullAllFromGist,
    pushAllToGist,
    buildExportPayload,
    importPayload
  };

  global.WortBlickSync = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
