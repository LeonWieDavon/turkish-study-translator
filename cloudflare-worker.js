/**
 * WortBlick TR – Cloudflare Worker Proxy (cloudflare-worker.js)
 *
 * Speichert API-Keys & GitHub-Token sicher serverseitig als Cloudflare-Secrets.
 * Unterstützt zwei Rollen:
 * - ADMIN_PASS : Voller Zugriff auf Gemini-KI (/api/gemini) + GitHub Gist Sync (/api/gist)
 * - GUEST_PASS : Temporärer Gast-Zugriff NUR auf Gemini-KI (/api/gemini), optional mit Ablaufdatum (GUEST_EXPIRES)
 *
 * Benötigte Secrets / Variablen im Cloudflare Worker Dashboard (Settings -> Variables and Secrets):
 *
 * Als SECRET anlegen (verschlüsselt):
 * - GEMINI_API_KEY        (Pflicht)  : Dein persönlicher Gemini API-Key (nur für Admin)
 * - ADMIN_PASS            (Pflicht)  : Dein persönliches Admin-Passwort
 * - GH_TOKEN              (optional) : GitHub Token (Gists R/W) für Sync (nur für Admin)
 * - GUEST_PASS            (optional) : Temporäres Passwort für Bekannte (nur KI, kein Gist)
 * - GUEST_GEMINI_API_KEY  (optional) : Separater Gemini API-Key nur für Gäste (Pflicht, wenn GUEST_PASS genutzt wird)
 *
 * Als normale TEXT-VARIABLE anlegen (kein Secret nötig):
 * - GIST_ID               (optional) : Deine GitHub Gist-ID
 * - DEFAULT_MODEL         (optional) : Globales Gemini-Modell für alle (Standard: "gemini-flash-lite-latest")
 * - GUEST_EXPIRES         (optional) : Ablaufdatum für Gast-Passwort, z. B. "2027-01-15" oder "2027-01-15T23:59:59Z"
 * - ALLOWED_ORIGIN        (optional) : z. B. "https://deinname.github.io" (Standard: "*")
 */

export default {
  async fetch(request, env) {
    const corsHeaders = buildCorsHeaders(request, env);

    // CORS-Preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const auth = authenticate(request, env);
    if (!auth.ok) {
      return jsonResponse({ error: auth.error }, auth.status, corsHeaders);
    }

    const globalModel = String(env.DEFAULT_MODEL || "gemini-flash-lite-latest").trim();

    try {
      // 1. Verbindungstest & Rollen-Info
      if (url.pathname === "/api/ping" && request.method === "GET") {
        const gistEnabled = auth.role === "admin" && Boolean(env.GH_TOKEN && env.GIST_ID);
        return jsonResponse(
          {
            ok: true,
            role: auth.role,
            gistEnabled,
            model: globalModel
          },
          200,
          corsHeaders
        );
      }

      // 2. Gemini API Proxy (Admin -> GEMINI_API_KEY, Gast -> GUEST_GEMINI_API_KEY)
      if (url.pathname === "/api/gemini" && request.method === "POST") {
        const geminiApiKey = auth.role === "admin"
          ? env.GEMINI_API_KEY
          : env.GUEST_GEMINI_API_KEY;

        if (!geminiApiKey) {
          const msg = auth.role === "admin"
            ? "GEMINI_API_KEY ist im Worker nicht konfiguriert."
            : "GUEST_GEMINI_API_KEY ist im Worker nicht konfiguriert.";
          return jsonResponse({ error: msg }, 500, corsHeaders);
        }

        const body = await request.json();
        // Gäste nutzen immer das zentral vom Admin festgelegte Modell (kein Wechsel auf teure Modelle möglich)
        const model = auth.role === "admin"
          ? String(body?.model || globalModel).trim()
          : globalModel;
        const prompt = String(body?.prompt || "").trim();

        if (!prompt) {
          return jsonResponse({ error: "Prompt fehlt." }, 400, corsHeaders);
        }
        // Einfacher Schutz gegen Missbrauch extrem langer Prompts
        if (prompt.length > 4000) {
          return jsonResponse({ error: "Prompt zu lang." }, 400, corsHeaders);
        }

        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { responseMimeType: "application/json" }
            })
          }
        );

        const text = await geminiRes.text();
        return new Response(text, {
          status: geminiRes.status,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json; charset=utf-8"
          }
        });
      }

      // 3. GitHub Gist Sync Proxy (NUR für Admin!)
      if (url.pathname === "/api/gist" && (request.method === "GET" || request.method === "PATCH")) {
        if (auth.role !== "admin") {
          return jsonResponse({ error: "Gist-Sync ist im Gast-Modus deaktiviert." }, 403, corsHeaders);
        }
        if (!env.GH_TOKEN || !env.GIST_ID) {
          return jsonResponse({ error: "GH_TOKEN oder GIST_ID ist im Worker nicht konfiguriert." }, 500, corsHeaders);
        }

        const gistUrl = `https://api.github.com/gists/${encodeURIComponent(env.GIST_ID)}`;
        const ghHeaders = {
          Authorization: `Bearer ${env.GH_TOKEN}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "WortBlick-TR-Worker"
        };

        let ghRes;
        if (request.method === "GET") {
          ghRes = await fetch(gistUrl, { method: "GET", headers: ghHeaders });
        } else {
          const payload = await request.json();
          ghRes = await fetch(gistUrl, {
            method: "PATCH",
            headers: { ...ghHeaders, "Content-Type": "application/json" },
            body: JSON.stringify({ files: payload?.files || {} })
          });
        }

        const text = await ghRes.text();
        return new Response(text, {
          status: ghRes.status,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json; charset=utf-8"
          }
        });
      }

      return jsonResponse({ error: "Unbekannter Endpunkt." }, 404, corsHeaders);
    } catch (err) {
      return jsonResponse({ error: err?.message || "Interner Worker-Fehler." }, 500, corsHeaders);
    }
  }
};

function buildCorsHeaders(request, env) {
  const allowed = (env.ALLOWED_ORIGIN || "*").trim();
  const reqOrigin = request.headers.get("Origin") || "";
  const originHeader = allowed === "*" ? "*" : (reqOrigin === allowed ? allowed : allowed);
  return {
    "Access-Control-Allow-Origin": originHeader,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400"
  };
}

function authenticate(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";

  if (!token) {
    return { ok: false, status: 401, error: "Passwort fehlt." };
  }

  if (env.ADMIN_PASS && safeEqual(token, String(env.ADMIN_PASS))) {
    return { ok: true, role: "admin" };
  }

  if (env.GUEST_PASS && safeEqual(token, String(env.GUEST_PASS))) {
    if (env.GUEST_EXPIRES) {
      const expiresAt = Date.parse(String(env.GUEST_EXPIRES));
      if (!Number.isNaN(expiresAt) && Date.now() > expiresAt) {
        return { ok: false, status: 403, error: "Gast-Zugang ist abgelaufen." };
      }
    }
    return { ok: true, role: "guest" };
  }

  return { ok: false, status: 401, error: "Ungültiges Passwort." };
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function jsonResponse(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...headers,
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}
