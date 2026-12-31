# Projektkontext: WortBlick TR (Türkisch–Deutsch Lernapp)

## 1. Ziel & Anforderungen
- **Zweck:** Web-App zum Erlernen der türkischen Sprache (Türkisch → Deutsch).
- **Funktion:**
  - Sinngemäße deutsche Übersetzung eines türkischen Satzes.
  - Wort-für-Wort-Zerlegung inklusive Stamm- und Suffix-Analyse.
- **Plattform & Hosting:** Optimiert für Windows 11 & Android, gehostet als statische Seite über **GitHub Pages** (kein Live-Python-Backend).
- **Kostenkontrolle (Offline-First):**
  - Grundwörterbuch, gelernte Wörter, ASCII-Normalisierung und Suffix-Zerlegung laufen lokal im Browser.
  - Die **Google Gemini API** (`gemini-flash-lite-latest`) wird **nur als Fallback** aufgerufen, wenn der Offline-Parser ein Wort nicht sicher versteht (oder wenn „KI immer erzwingen“ manuell aktiviert ist).
- **Geräteübergreifender Sync:** Automatische Synchronisation zwischen PC und Handy über ein privates **GitHub Gist** (kein eigener Server).

---

## 2. Aktueller Aufbau & Dateien
- **`index.html`:** Derzeit Single-File-App (HTML, CSS und gesamtes JavaScript in einer Datei).
- **`dict-tr-core.json`:** Statisches Basis-Wörterbuch im selben Verzeichnis (Grundformen/Stämme, wird per `fetch("./dict-tr-core.json", { cache: "no-store" })` geladen).
- **Privates GitHub Gist (3 JSON-Dateien unter einer `GIST_ID`):**
  - `learned-words.json` – von der KI / durch Tippfehler-Korrekturen gelernte Stämme & Grundbedeutungen.
  - `typo-map.json` – Zuordnung von Tippfehlern zu ihren korrigierten Zielwörtern (z. B. `akadas` → `arkadaş`), damit Tippfehler auch offline als solche markiert bleiben.
  - `learned-suffixes.json` – Statistik/Beispiele zu begegneten Suffixen (`role`, `count`, max. 5 `examples`).

### Browser-Speicher (`localStorage`-Keys)
- `wortblick_tr_cache_v1` – Satz-Cache (API-Antworten für ganze Sätze)
- `wortblick_tr_learned_dict_v1` – lokales Wörterbuch gelernter Wörter
- `wortblick_tr_typo_map_v1` – lokale Tippfehler-Zuordnung
- `wortblick_tr_learned_suffixes_v1` – lokale Suffix-Statistik
- `wortblick_tr_apikey` – Gemini API-Key (niemals ins Repo committen)
- `wortblick_tr_model` – Modell-ID (Default: `gemini-flash-lite-latest`)
- `wortblick_tr_force_ai` – Override-Flag (`"1"` / `"0"`)
- `wortblick_tr_gist_id` – Gist-ID
- `wortblick_tr_gh_token` – Fine-Grained/Classic GitHub Token (nur Gists R/W, niemals ins Repo committen)

---

## 3. Bereits umgesetzt
- **Responsives UI (Dark Theme):**
  - Eingabe-Textarea: `Enter` löst die Suche aus, `Shift+Enter` fügt einen Zeilenumbruch ein.
  - Aufklappbares Einstellungs- & Sync-Panel (Gemini-Key, Modell-ID, „KI immer erzwingen“, Gist-ID, GitHub Token, Speichern, Jetzt syncen, Cache leeren, Export/Import als `.json`).
  - Einziges aus-/einklappbares Wortschatz-Dropdown (**„Wortschatz“**) mit Live-Suche (Türkisch & Deutsch) und Quellenfilter (`Alle Quellen`, `Nur gelernt (KI/Sync)`, `Nur Basis-JSON`).
  - Redundante Abschnitte (*„Verlauf (lokal gespeichert)“* und separates *„dict-tr-core.json“*-Dropdown) wurden bereits entfernt.
- **Offline-First-Analyse (`analyze` & `offlineParseWord`):**
  - Exakter Lookup gegen `CORE_DICT` + `LEARNED_DICT`.
  - ASCII-Normalisierung (`ç→c`, `ğ→g`, `ı→i`, `ö→o`, `ş→s`, `ü→u`) für Eingaben ohne türkische Sonderzeichen (z. B. `arkadas` → `arkadaş`).
  - Fallback auf `SPECIAL_WORDS` und `SUFFIXES`.
  - Konfidenz-Flag (`confident: true/false`) steuert, ob Gemini angefragt wird.
- **KI-Tippfehler-Erkennung:**
  - Gemini-Prompt liefert `possibleTypo: true` und `suggestions` (1–3 Korrekturen mit `word`, `root`, `rootMeaning`, `meaning`).
  - Wortkarten zeigen bei vermuteten Tippfehlern ein Badge (`Tippfehler vermutet`) und anklickbare Buttons (`Meintest du: ...?`).
  - `acceptSuggestion(...)` speichert **nur das korrigierte Wort** in `learned-words.json` und verknüpft das falsche Wort in `typo-map.json`.
- **3-Datei-Gist-Sync (`pullAllFromGist` / `pushAllToGist`):**
  - Synchronisiert `learned-words.json`, `typo-map.json` und `learned-suffixes.json` in einem einzigen `PATCH`-Request.
  - Robuste Fehlerbehandlung in `init()` und `syncNow()` (Statusanzeige statt dauerhaftem „Initialisiere...“).

---

## 4. Bekannte Probleme & offene Baustellen (Nächste Schritte)
1. **Offline-Parser: fehlende Vokalharmonie & zu naives Suffix-Matching:**
   - **`arkadaşlerim` wird fälschlich als richtig akzeptiert**, obwohl nach Hinterzungenvokal `a` nur `-larım` erlaubt ist (große Vokalharmonie fehlt).
   - **`arkadaşlrım` wird fälschlich akzeptiert / falsch zerlegt**, weil nach dem Abschneiden von Suffixen die Stamm- und Mittelteil-Validierung zu locker ist.
   - **Aufgabe:** In `offlineParseWord` echte Vokalharmonie-Prüfung (`BACK_VOWELS`: `a, ı, o, u` / `FRONT_VOWELS`: `e, i, ö, ü`) einbauen; bei Verstoß oder unpassendem Stamm `confident: false, possibleTypo: true` setzen, damit der KI-Fallback greift.
2. **Doppelte Deklaration prüfen:**
   - Sicherstellen, dass in `offlineParseWord` `w` und `fullDict` genau **einmal** und **vor** dem Zugriff auf `typoMap[w]` deklariert sind.
3. **Sync-Priorität bei Löschungen im Gist:**
   - Aktuell gewinnt in `pullAllFromGist()` der lokale Stand (`{ ...remoteLearned, ...loadLearnedDict() }`). Dadurch tauchen im Gist gelöschte Wörter (wie `akadas`) nach einem Sync wieder auf, solange sie noch im `localStorage` stehen.
   - **Aufgabe:** Gist-Priorität überdenken (z. B. `{ ...loadLearnedDict(), ...remoteLearned }` oder Option „Lokal komplett mit Gist überschreiben“).
4. **Modularisierung (empfohlen):**
   - Zur besseren Wartbarkeit `index.html` aufteilen in:
     - `index.html` (Markup & CSS)
     - `parser.js` (ASCII-Normalisierung, Vokalharmonie, Suffix-Logik)
     - `sync.js` (GitHub Gist Pull/Push, Backup Export/Import)
     - `app.js` (UI, Events, Rendering, Gemini-API-Call)
5. **Noch offen / bewusst zurückgestellt:**
   - Konzept für einen strukturierten **Grammatikregel-Speicher** (z. B. feste Regel-Tags + Beispielsätze statt Freitext) ist noch nicht festgelegt und soll **nicht** eigenmächtig umgesetzt werden.

---

## 5. Arbeitsregeln für den Agenten
- **Sprache:** Code-Kommentare, UI-Texte und Antworten auf Deutsch.
- **Keine Secrets im Repo:** Niemals Gemini API-Keys oder GitHub Tokens in Dateien committen.
- **Keine unnötigen API-Calls:** Änderungen am Parser müssen offline-first bleiben; nach jedem Fix prüfen, dass gültige Wörter aus `dict-tr-core.json` (inkl. ASCII-Varianten) 0 API-Calls verursachen und Tippfehler/Vokalharmonie-Fehler `confident: false` liefern.
- **Änderungen als klare Diffs liefern** und nicht ohne Rücksprache komplette Features entfernen.
