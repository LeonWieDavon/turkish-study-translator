/**
 * WortBlick TR – Offline-Parser (parser.js)
 * Verantwortlich für:
 * - ASCII-Normalisierung (türkische Sonderzeichen <-> ASCII)
 * - Vokalharmonie-Prüfung (2-fache und 4-fache Harmonie)
 * - Suffix-Zerlegung & Stamm-Validierung
 */

(function (global) {
  "use strict";

  const BACK_VOWELS = new Set(["a", "ı", "o", "u"]);
  const FRONT_VOWELS = new Set(["e", "i", "ö", "ü"]);
  const ALL_VOWELS = new Set(["a", "ı", "o", "u", "e", "i", "ö", "ü"]);
  const ASCII_FALLBACK_CHARS = new Set(["c", "g", "i", "o", "s", "u"]);

  const SPECIAL_WORDS = {
    "seni": { root: "sen", rootMeaning: "du", meaning: "dich", suffixes: [{ text: "-i", role: "Akkusativ" }], confident: true },
    "eve": { root: "ev", rootMeaning: "Haus", meaning: "nach Hause", suffixes: [{ text: "-e", role: "Dativ (Richtung)" }], confident: true },
    "okuldan": { root: "okul", rootMeaning: "Schule", meaning: "von der Schule / aus der Schule", suffixes: [{ text: "-dan", role: "Ablativ (von/aus)" }], confident: true },
    "aldım": { root: "al", rootMeaning: "nehmen / kaufen", meaning: "ich habe gekauft/genommen", suffixes: [{ text: "-dı", role: "Vergangenheit" }, { text: "-m", role: "ich (1. Sg.)" }], confident: true },
    "geliyorlar": { root: "gel", rootMeaning: "kommen", meaning: "sie kommen (gerade)", suffixes: [{ text: "-iyor", role: "Verlaufsform (Präsens)" }, { text: "-lar", role: "sie (3. Pl.)" }], confident: true },
    "seviyorum": { root: "sev", rootMeaning: "lieben", meaning: "ich liebe", suffixes: [{ text: "-iyor", role: "Verlaufsform (Präsens)" }, { text: "-um", role: "ich (1. Sg.)" }], confident: true }
  };

  /**
   * Suffix-Definitionen (längste Suffixe zuerst):
   * harmony:
   * - "back"      : 2-fache Harmonie nach Hinterzungenvokal (a, ı, o, u) -> a
   * - "front"     : 2-fache Harmonie nach Vorderzungenvokal (e, i, ö, ü) -> e
   * - "4-a-ı"     : 4-fache Harmonie nach a, ı -> ı
   * - "4-e-i"     : 4-fache Harmonie nach e, i -> i
   * - "4-o-u"     : 4-fache Harmonie nach o, u -> u
   * - "4-ö-ü"     : 4-fache Harmonie nach ö, ü -> ü
   * - "any"       : Suffix folgt direkt auf Vokal (z. B. -yor nach Vokalstamm wie oku-yor)
   * requiresVowelStem: true, wenn der Stamm auf einen Vokal enden muss (z. B. oku + yor)
   */
  const SUFFIXES = [
    { s: "ıyorlar", harmony: "4-a-ı", parts: [["-ıyor", "Verlaufsform (Präsens)"], ["-lar", "sie (3. Pl.)"]] },
    { s: "iyorlar", harmony: "4-e-i", parts: [["-iyor", "Verlaufsform (Präsens)"], ["-lar", "sie (3. Pl.)"]] },
    { s: "uyorlar", harmony: "4-o-u", parts: [["-uyor", "Verlaufsform (Präsens)"], ["-lar", "sie (3. Pl.)"]] },
    { s: "üyorlar", harmony: "4-ö-ü", parts: [["-üyor", "Verlaufsform (Präsens)"], ["-lar", "sie (3. Pl.)"]] },
    { s: "ıyorum", harmony: "4-a-ı", parts: [["-ıyor", "Verlaufsform (Präsens)"], ["-um", "ich (1. Sg.)"]] },
    { s: "iyorum", harmony: "4-e-i", parts: [["-iyor", "Verlaufsform (Präsens)"], ["-um", "ich (1. Sg.)"]] },
    { s: "uyorum", harmony: "4-o-u", parts: [["-uyor", "Verlaufsform (Präsens)"], ["-um", "ich (1. Sg.)"]] },
    { s: "üyorum", harmony: "4-ö-ü", parts: [["-üyor", "Verlaufsform (Präsens)"], ["-um", "ich (1. Sg.)"]] },
    { s: "ıyorsun", harmony: "4-a-ı", parts: [["-ıyor", "Verlaufsform (Präsens)"], ["-sun", "du (2. Sg.)"]] },
    { s: "iyorsun", harmony: "4-e-i", parts: [["-iyor", "Verlaufsform (Präsens)"], ["-sun", "du (2. Sg.)"]] },
    { s: "uyorsun", harmony: "4-o-u", parts: [["-uyor", "Verlaufsform (Präsens)"], ["-sun", "du (2. Sg.)"]] },
    { s: "üyorsun", harmony: "4-ö-ü", parts: [["-üyor", "Verlaufsform (Präsens)"], ["-sun", "du (2. Sg.)"]] },
    { s: "ıyoruz", harmony: "4-a-ı", parts: [["-ıyor", "Verlaufsform (Präsens)"], ["-uz", "wir (1. Pl.)"]] },
    { s: "iyoruz", harmony: "4-e-i", parts: [["-iyor", "Verlaufsform (Präsens)"], ["-uz", "wir (1. Pl.)"]] },
    { s: "uyoruz", harmony: "4-o-u", parts: [["-uyor", "Verlaufsform (Präsens)"], ["-uz", "wir (1. Pl.)"]] },
    { s: "üyoruz", harmony: "4-ö-ü", parts: [["-üyor", "Verlaufsform (Präsens)"], ["-uz", "wir (1. Pl.)"]] },

    { s: "larım", harmony: "back", parts: [["-lar", "Plural"], ["-ım", "mein (1. Sg.)"]] },
    { s: "lerim", harmony: "front", parts: [["-ler", "Plural"], ["-im", "mein (1. Sg.)"]] },
    { s: "ların", harmony: "back", parts: [["-lar", "Plural"], ["-ın", "dein / Genitiv"]] },
    { s: "lerin", harmony: "front", parts: [["-ler", "Plural"], ["-in", "dein / Genitiv"]] },

    { s: "yorlar", harmony: "any", requiresVowelStem: true, parts: [["-yor", "Verlaufsform (Präsens)"], ["-lar", "sie (3. Pl.)"]] },
    { s: "yorum", harmony: "any", requiresVowelStem: true, parts: [["-yor", "Verlaufsform (Präsens)"], ["-um", "ich (1. Sg.)"]] },
    { s: "yorsun", harmony: "any", requiresVowelStem: true, parts: [["-yor", "Verlaufsform (Präsens)"], ["-sun", "du (2. Sg.)"]] },
    { s: "yoruz", harmony: "any", requiresVowelStem: true, parts: [["-yor", "Verlaufsform (Präsens)"], ["-uz", "wir (1. Pl.)"]] },
    { s: "ıyor", harmony: "4-a-ı", parts: [["-ıyor", "Verlaufsform (Präsens)"]] },
    { s: "iyor", harmony: "4-e-i", parts: [["-iyor", "Verlaufsform (Präsens)"]] },
    { s: "uyor", harmony: "4-o-u", parts: [["-uyor", "Verlaufsform (Präsens)"]] },
    { s: "üyor", harmony: "4-ö-ü", parts: [["-üyor", "Verlaufsform (Präsens)"]] },
    { s: "yor", harmony: "any", requiresVowelStem: true, parts: [["-yor", "Verlaufsform (Präsens)"]] },

    { s: "dım", harmony: "4-a-ı", parts: [["-dı", "Vergangenheit"], ["-m", "ich"]] },
    { s: "dim", harmony: "4-e-i", parts: [["-di", "Vergangenheit"], ["-m", "ich"]] },
    { s: "dum", harmony: "4-o-u", parts: [["-du", "Vergangenheit"], ["-m", "ich"]] },
    { s: "düm", harmony: "4-ö-ü", parts: [["-dü", "Vergangenheit"], ["-m", "ich"]] },
    { s: "tım", harmony: "4-a-ı", parts: [["-tı", "Vergangenheit"], ["-m", "ich"]] },
    { s: "tim", harmony: "4-e-i", parts: [["-ti", "Vergangenheit"], ["-m", "ich"]] },
    { s: "tum", harmony: "4-o-u", parts: [["-tu", "Vergangenheit"], ["-m", "ich"]] },
    { s: "tüm", harmony: "4-ö-ü", parts: [["-tü", "Vergangenheit"], ["-m", "ich"]] },
    { s: "dan", harmony: "back", parts: [["-dan", "aus / von (Ablativ)"]] },
    { s: "den", harmony: "front", parts: [["-den", "aus / von (Ablativ)"]] },
    { s: "tan", harmony: "back", parts: [["-tan", "aus / von (Ablativ)"]] },
    { s: "ten", harmony: "front", parts: [["-ten", "aus / von (Ablativ)"]] },
    { s: "lar", harmony: "back", parts: [["-lar", "Plural"]] },
    { s: "ler", harmony: "front", parts: [["-ler", "Plural"]] },

    { s: "dı", harmony: "4-a-ı", parts: [["-dı", "Vergangenheit"]] },
    { s: "di", harmony: "4-e-i", parts: [["-di", "Vergangenheit"]] },
    { s: "du", harmony: "4-o-u", parts: [["-du", "Vergangenheit"]] },
    { s: "dü", harmony: "4-ö-ü", parts: [["-dü", "Vergangenheit"]] },
    { s: "tı", harmony: "4-a-ı", parts: [["-tı", "Vergangenheit"]] },
    { s: "ti", harmony: "4-e-i", parts: [["-ti", "Vergangenheit"]] },
    { s: "tu", harmony: "4-o-u", parts: [["-tu", "Vergangenheit"]] },
    { s: "tü", harmony: "4-ö-ü", parts: [["-tü", "Vergangenheit"]] },
    { s: "da", harmony: "back", parts: [["-da", "in / an / bei (Lokativ)"]] },
    { s: "de", harmony: "front", parts: [["-de", "in / an / bei (Lokativ)"]] },
    { s: "ta", harmony: "back", parts: [["-ta", "in / an / bei (Lokativ)"]] },
    { s: "te", harmony: "front", parts: [["-te", "in / an / bei (Lokativ)"]] },
    { s: "ım", harmony: "4-a-ı", parts: [["-ım", "mein (1. Sg.)"]] },
    { s: "im", harmony: "4-e-i", parts: [["-im", "mein (1. Sg.)"]] },
    { s: "um", harmony: "4-o-u", parts: [["-um", "mein (1. Sg.)"]] },
    { s: "üm", harmony: "4-ö-ü", parts: [["-üm", "mein (1. Sg.)"]] },
    { s: "ın", harmony: "4-a-ı", parts: [["-ın", "dein / Genitiv"]] },
    { s: "in", harmony: "4-e-i", parts: [["-in", "dein / Genitiv"]] },
    { s: "un", harmony: "4-o-u", parts: [["-un", "dein / Genitiv"]] },
    { s: "ün", harmony: "4-ö-ü", parts: [["-ün", "dein / Genitiv"]] },

    { s: "a", harmony: "back", parts: [["-a", "nach / zu (Dativ)"]] },
    { s: "e", harmony: "front", parts: [["-e", "nach / zu (Dativ)"]] },
    { s: "ı", harmony: "4-a-ı", parts: [["-ı", "Akkusativ (oder Poss. 3. Sg.)"]] },
    { s: "i", harmony: "4-e-i", parts: [["-i", "Akkusativ (oder Poss. 3. Sg.)"]] },
    { s: "u", harmony: "4-o-u", parts: [["-u", "Akkusativ (oder Poss. 3. Sg.)"]] },
    { s: "ü", harmony: "4-ö-ü", parts: [["-ü", "Akkusativ (oder Poss. 3. Sg.)"]] },
    { s: "m", harmony: "any", requiresVowelStem: true, parts: [["-m", "mein (1. Sg.)"]] }
  ];

  function cleanWord(str) {
    return (str || "")
      .toLocaleLowerCase("tr-TR")
      .replace(/[.,!?;:"'()]/g, "")
      .trim();
  }

  function normalizeTrAscii(str) {
    return cleanWord(str)
      .replace(/ç/g, "c")
      .replace(/ğ/g, "g")
      .replace(/ı/g, "i")
      .replace(/ö/g, "o")
      .replace(/ş/g, "s")
      .replace(/ü/g, "u");
  }

  /**
   * Prüft, ob eine Eingabe (mit oder ohne türkische Sonderzeichen) auf das Zielwort/-suffix passt.
   * ASCII-Zeichen (c, g, i, o, s, u) dürfen türkische Sonderzeichen (ç, ğ, ı, ö, ş, ü) vertreten,
   * aber ein explizit getipptes türkisches Zeichen (z. B. "ı" in "evım") darf NICHT als "i" zählen.
   */
  function matchesWithAsciiFallback(inputStr, targetTrStr) {
    if (!inputStr || !targetTrStr || inputStr.length !== targetTrStr.length) return false;
    for (let i = 0; i < inputStr.length; i++) {
      const ch = inputStr[i];
      const target = targetTrStr[i];
      if (ch === target) continue;
      if (ASCII_FALLBACK_CHARS.has(ch) && normalizeTrAscii(target) === ch) continue;
      return false;
    }
    return true;
  }

  function buildAsciiIndex(dict) {
    const index = {};
    for (const key of Object.keys(dict || {})) {
      const norm = normalizeTrAscii(key);
      if (!index[norm]) index[norm] = key;
    }
    return index;
  }

  function getLastVowel(word) {
    const cleaned = cleanWord(word);
    for (let i = cleaned.length - 1; i >= 0; i--) {
      const ch = cleaned[i];
      if (ALL_VOWELS.has(ch)) return ch;
    }
    return null;
  }

  function endsWithVowel(word) {
    const cleaned = cleanWord(word);
    if (!cleaned) return false;
    return ALL_VOWELS.has(cleaned[cleaned.length - 1]);
  }

  /**
   * Prüft die türkische Vokalharmonie zwischen Stamm und Suffix-Definition.
   */
  function checkVowelHarmony(stem, suffixDef) {
    if (!suffixDef) return false;
    if (suffixDef.requiresVowelStem && !endsWithVowel(stem)) return false;
    if (suffixDef.harmony === "any") return true;

    const lastVowel = getLastVowel(stem);
    if (!lastVowel) return false;

    switch (suffixDef.harmony) {
      case "back":
        return BACK_VOWELS.has(lastVowel);
      case "front":
        return FRONT_VOWELS.has(lastVowel);
      case "4-a-ı":
        return lastVowel === "a" || lastVowel === "ı";
      case "4-e-i":
        return lastVowel === "e" || lastVowel === "i";
      case "4-o-u":
        return lastVowel === "o" || lastVowel === "u";
      case "4-ö-ü":
        return lastVowel === "ö" || lastVowel === "ü";
      default:
        return false;
    }
  }

  function resolveDictHit(candidate, fullDict, asciiIndex) {
    if (fullDict[candidate]) return candidate;
    const candidateNorm = normalizeTrAscii(candidate);
    const asciiHit = asciiIndex[candidateNorm];
    if (asciiHit && matchesWithAsciiFallback(candidate, asciiHit)) {
      return asciiHit;
    }
    return null;
  }

  /**
   * Zerlegt ein einzelnes türkisches Wort offline.
   * Gibt bei unbekanntem Stamm oder Vokalharmonie-Fehler `confident: false` zurück,
   * damit der KI-Fallback greifen kann.
   */
  function offlineParseWord(rawWord, options = {}) {
    const w = cleanWord(rawWord);
    if (!w) return null;

    const coreDict = options.coreDict || {};
    const learnedDict = options.learnedDict || {};
    const typoMap = options.typoMap || {};
    const fullDict = { ...coreDict, ...learnedDict };

    // 0. Bekannter Tippfehler aus typo-map.json
    if (typoMap[w]) {
      const sug = typoMap[w];
      return {
        word: rawWord,
        root: sug.root,
        rootMeaning: sug.rootMeaning || fullDict[sug.root] || "",
        meaning: sug.meaning || sug.rootMeaning || "?",
        suffixes: [],
        confident: false,
        possibleTypo: true,
        knownTypo: true,
        suggestions: [sug]
      };
    }

    const asciiIndex = buildAsciiIndex(fullDict);

    // 1. Exakter Treffer im Wörterbuch
    if (fullDict[w]) {
      return {
        word: rawWord,
        root: w,
        rootMeaning: fullDict[w],
        meaning: fullDict[w],
        suffixes: [],
        confident: true
      };
    }

    // 2. ASCII-Treffer (z. B. "arkadas" -> "arkadaş")
    const asciiHit = resolveDictHit(w, fullDict, asciiIndex);
    if (asciiHit) {
      return {
        word: rawWord,
        root: asciiHit,
        rootMeaning: fullDict[asciiHit],
        meaning: fullDict[asciiHit],
        suffixes: [],
        confident: true
      };
    }

    // 3. Feste Sonderformen
    if (SPECIAL_WORDS[w]) {
      return { word: rawWord, ...SPECIAL_WORDS[w] };
    }

    // 4. Suffix-Suche mit strenger Stamm- und Vokalharmonie-Prüfung
    // Wichtig: `w` wird in der Schleife niemals mutiert.
    let harmonyViolation = null;

    for (const s of SUFFIXES) {
      if (w.length - s.s.length < 2) continue;

      const rawSuffix = w.slice(w.length - s.s.length);
      if (!matchesWithAsciiFallback(rawSuffix, s.s)) continue;

      const candidate = w.slice(0, w.length - s.s.length);
      const hit = resolveDictHit(candidate, fullDict, asciiIndex);
      if (!hit) continue;

      if (checkVowelHarmony(hit, s)) {
        const foundSuffixes = s.parts.map(p => ({ text: p[0], role: p[1] }));
        return {
          word: rawWord,
          root: hit,
          rootMeaning: fullDict[hit],
          meaning: fullDict[hit] + (foundSuffixes.length ? " + Suffixe" : ""),
          suffixes: foundSuffixes,
          confident: true
        };
      }

      // Bekannter Stamm + erkanntes Suffix, aber Vokalharmonie verletzt (z. B. "arkadaşlerim")
      if (!harmonyViolation) {
        harmonyViolation = {
          root: hit,
          rootMeaning: fullDict[hit],
          suffixes: s.parts.map(p => ({ text: p[0], role: p[1] }))
        };
      }
    }

    if (harmonyViolation) {
      return {
        word: rawWord,
        root: harmonyViolation.root,
        rootMeaning: harmonyViolation.rootMeaning,
        meaning: "? (Vokalharmonie-Fehler vermutet)",
        suffixes: harmonyViolation.suffixes,
        confident: false,
        possibleTypo: true,
        harmonyError: true
      };
    }

    // Kein gültiger Stamm + Suffix gefunden (z. B. "arkadaşlrım" oder unbekanntes Wort)
    return {
      word: rawWord,
      root: w,
      rootMeaning: "(unbekannter Stamm)",
      meaning: "?",
      suffixes: [],
      confident: false,
      possibleTypo: true
    };
  }

  function analyzeOfflineSentence(sentence, options = {}) {
    const tokens = (sentence || "").split(/\s+/).filter(Boolean);
    const words = tokens.map(t => offlineParseWord(t, options)).filter(Boolean);
    const unknownWords = words.filter(w => !w.confident).map(w => w.word);
    const built = words.map(w => w.confident ? w.meaning : w.root).join(" ");
    return {
      translation: built + (unknownWords.length ? " (Offline-Rohübersetzung – Lücken)" : " (Offline-Rohübersetzung)"),
      words,
      unknownWords,
      confident: unknownWords.length === 0
    };
  }

  const api = {
    BACK_VOWELS,
    FRONT_VOWELS,
    SPECIAL_WORDS,
    SUFFIXES,
    cleanWord,
    normalizeTrAscii,
    matchesWithAsciiFallback,
    buildAsciiIndex,
    getLastVowel,
    endsWithVowel,
    checkVowelHarmony,
    offlineParseWord,
    analyzeOfflineSentence
  };

  global.WortBlickParser = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
