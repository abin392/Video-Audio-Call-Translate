(function () {
  const DEFAULT_CONFIG = {
    hfApiToken: "",
    groqApiKey: "",
    groqApiKeys: [],
    sarvamApiKey: "",
    sarvamModel: "saaras:v4",
    sarvamTtsModel: "bulbul:v3",
    sarvamVoiceProxyUrl: "",
    geminiApiKey: "",
    geminiSttModel: "gemini-3.5-flash-lite",
    geminiFallbackSttModel: "gemini-3.8-flash",
    geminiTtsModel: "gemini-3.8-flash-lite-tts",
    proxyBaseUrl: "",
    whisperModel: "whisper-large-v3-turbo",
    whisperAccurateModel: "whisper-large-v3",
    hfWhisperModel: "openai/whisper-large-v3-turbo",
    opusEnToTaModel: "Helsinki-NLP/opus-mt-en-dra",
    groqTranslateModels: [
      "openai/gpt-oss-20b",
      "qwen/qwen3.8-27b",
      "openai/gpt-oss-120b",
    ],
  };

  const LANG_META = {
    en: { name: "English", bcp47: "en-US", sarvam: "en-IN", tts: ["en-in", "en-us", "en-gb", "en"] },
    ta: { name: "Tamil", bcp47: "ta-IN", sarvam: "ta-IN", tts: ["ta-in", "ta"] },
    hi: { name: "Hindi", bcp47: "hi-IN", sarvam: "hi-IN", tts: ["hi-in", "hi"] },
    ml: { name: "Malayalam", bcp47: "ml-IN", sarvam: "ml-IN", tts: ["ml-in", "ml"] },
    ja: { name: "Japanese", bcp47: "ja-JP", sarvam: null, tts: ["ja-jp", "ja"] },
  };

  const SARVAM_PRIMARY_LANGS = new Set(["ta", "hi", "ml"]);
  const GOOGLE_PRIMARY_LANGS = new Set(["en", "ja"]);

  const VOICE_CATALOG = {
    ta: {
      sarvam: { male: "vijay", female: "kavitha" },
      gemini: { male: "Charon", female: "Aoede" },
      webSpeech: {
        male: ["valluvar", "male", "man", "david", "ravi"],
        female: ["pallavi", "female", "woman", "heera", "kalpana"],
      },
    },
    ml: {
      sarvam: { male: "gokul", female: "kavya" },
      gemini: { male: "Orus", female: "Kore" },
      webSpeech: {
        male: ["midhun", "male", "man", "ravi"],
        female: ["sobhana", "female", "woman", "heera"],
      },
    },
    hi: {
      sarvam: { male: "kabir", female: "priya" },
      gemini: { male: "Puck", female: "Zephyr" },
      webSpeech: {
        male: ["madhur", "hemant", "male", "man"],
        female: ["swara", "kalpana", "female", "woman"],
      },
    },
    en: {
      sarvam: { male: "vijay", female: "kavitha" },
      gemini: { male: "Charon", female: "Aoede" },
      webSpeech: {
        male: ["david", "mark", "guy", "andrew", "ravi", "prabhat", "male", "man"],
        female: ["zira", "aria", "jenny", "samantha", "neerja", "heera", "female", "woman"],
      },
    },
    ja: {
      gemini: { male: "Puck", female: "Kore" },
      webSpeech: {
        male: ["keita", "ichiro", "otoya", "male", "man"],
        female: ["nanami", "haruka", "ayumi", "kyoko", "female", "woman"],
      },
    },
  };

  function normalizeGender(gender) {
    return String(gender || "").trim().toLowerCase() === "female" ? "female" : "male";
  }

  function normalizeLang(lang) {
    const code = String(lang || "en").toLowerCase();
    return LANG_META[code] ? code : "en";
  }

  function getConfig() {
    return { ...DEFAULT_CONFIG, ...(window.TF_AI_CONFIG || {}) };
  }

  function getGroqKeys() {
    const cfg = getConfig();
    const list = [];
    if (Array.isArray(cfg.groqApiKeys)) {
      cfg.groqApiKeys.forEach((k) => {
        const clean = String(k || "").trim();
        if (clean && !list.includes(clean)) list.push(clean);
      });
    }
    const single = String(cfg.groqApiKey || "").trim();
    if (single && !list.includes(single)) list.unshift(single);
    return list;
  }

  function hasValidCredentials() {
    const cfg = getConfig();
    return Boolean(
      cfg.proxyBaseUrl ||
        cfg.sarvamApiKey ||
        cfg.geminiApiKey ||
        cfg.hfApiToken ||
        getGroqKeys().length > 0
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function cleanTranscript(rawText) {
    const text = String(rawText || "").trim();
    if (text.length < 2) return "";
    const lower = text.toLowerCase().replace(/[.!?,]/g, "").trim();
    const noisePhrases = new Set([
      "thank you",
      "thanks for watching",
      "you",
      "bye",
      "subtitles by",
      "mbc",
      "silence",
    ]);
    if (noisePhrases.has(lower)) return "";
    return text;
  }

  function prepareAudioUpload(audioBlob) {
    const cleanMime = (audioBlob.type || "audio/webm").split(";")[0];
    const cleanBlob =
      audioBlob.type === cleanMime
        ? audioBlob
        : new Blob([audioBlob], { type: cleanMime });

    const ext = cleanMime.includes("mp4")
      ? "mp4"
      : cleanMime.includes("ogg")
        ? "ogg"
        : cleanMime.includes("wav")
          ? "wav"
          : "webm";

    return { cleanBlob, cleanMime, ext };
  }

  async function blobToBase64(blob) {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  // --------------------------------------------------------------------------
  // Provider Cooldown & Debug Trace State (Sarvam -> Google Cloud -> Whisper)
  // --------------------------------------------------------------------------
  const sttProviderCooldowns = {
    sarvam: 0,
    google: 0,
    whisper: 0,
  };

  const debugState = {
    verbose: true,
    simulateLimits: {
      sarvam: false,
      google: false,
      whisper: false,
    },
    history: [],
  };

  function recordDebugEvent(event) {
    const entry = { ts: new Date().toISOString(), ...event };
    debugState.history.push(entry);
    if (debugState.history.length > 50) debugState.history.shift();
    if (debugState.verbose) {
      console.info("[TF-STT-DEBUG]", entry);
    }
  }

  function isProviderCoolingDown(provider) {
    return Date.now() < (sttProviderCooldowns[provider] || 0);
  }

  function markProviderExhausted(provider, cooldownMs, reason) {
    sttProviderCooldowns[provider] = Date.now() + cooldownMs;
    recordDebugEvent({
      phase: "limit-switch",
      provider,
      cooldownSec: Math.ceil(cooldownMs / 1000),
      reason,
    });
  }

  function getSttProviderChain(sourceLang = "en") {
    const lang = normalizeLang(sourceLang);
    if (SARVAM_PRIMARY_LANGS.has(lang)) {
      return ["sarvam", "google", "whisper"];
    }
    if (GOOGLE_PRIMARY_LANGS.has(lang)) {
      return ["google", "whisper"];
    }
    return ["whisper"];
  }

  // --------------------------------------------------------------------------
  // Secure Multi-Key & Per-Model Rate-Limit Manager for Groq (Whisper & LLM)
  // --------------------------------------------------------------------------
  let activeGroqKeyIndex = 0;
  const disabledGroqKeys = new Set();
  const groqKeyModelCooldowns = new Map();
  const unavailableModelsUntil = new Map();

  function isModelCoolingDown(modelKey) {
    return Date.now() < (unavailableModelsUntil.get(modelKey) || 0);
  }

  function coolDownModel(modelKey, ms = 10 * 60 * 1000) {
    unavailableModelsUntil.set(modelKey, Date.now() + ms);
  }

  function isKeyModelCoolingDown(keyIdx, modelId) {
    return Date.now() < (groqKeyModelCooldowns.get(`${keyIdx}:${modelId}`) || 0);
  }

  function coolDownKeyModel(keyIdx, modelId, ms) {
    groqKeyModelCooldowns.set(`${keyIdx}:${modelId}`, Date.now() + ms);
  }

  function parseGroqCooldownMs(retryAfterHeader, resetHeader, errBodyText = "") {
    const retrySec = Number(retryAfterHeader);
    if (Number.isFinite(retrySec) && retrySec > 0) {
      return Math.ceil(retrySec * 1000) + 500;
    }

    const resetStr = String(resetHeader || "").trim();
    if (resetStr) {
      let totalMs = 0;
      const regex = /(\d+(?:\.\d+)?)(ms|s|m|h)/gi;
      let match;
      while ((match = regex.exec(resetStr)) !== null) {
        const val = parseFloat(match[1]);
        const unit = match[2].toLowerCase();
        if (unit === "ms") totalMs += val;
        else if (unit === "s") totalMs += val * 1000;
        else if (unit === "m") totalMs += val * 60 * 1000;
        else if (unit === "h") totalMs += val * 3600 * 1000;
      }
      if (totalMs > 0) return Math.ceil(totalMs) + 500;
    }

    if (/day|daily|rpd|tpd|asd|requests per day/i.test(errBodyText)) {
      return 60 * 60 * 1000;
    }
    return 65 * 1000;
  }

  async function executeGroqWithFailover({
    directUrl,
    proxyPath,
    modelId,
    buildFetchOptions,
  }) {
    if (isModelCoolingDown(modelId)) {
      return { ok: false, status: 0, rateLimited: false, errBody: "MODEL_COOLDOWN" };
    }

    const cfg = getConfig();
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";

    if (proxyBase) {
      try {
        const opts = buildFetchOptions(null);
        const res = await fetch(`${proxyBase}${proxyPath}`, opts);
        if (res.ok) return { ok: true, data: await res.json() };
        const errBody = await res.text().catch(() => "");
        if (res.status === 404) coolDownModel(modelId);
        return { ok: false, status: res.status, rateLimited: res.status === 429, errBody };
      } catch (err) {
        return { ok: false, status: 0, rateLimited: false, errBody: err.message };
      }
    }

    const keys = getGroqKeys();
    if (keys.length === 0) {
      return { ok: false, status: 0, rateLimited: false, errBody: "NO_GROQ_KEYS" };
    }

    const startIdx = activeGroqKeyIndex % keys.length;
    let lastFailure = { ok: false, status: 429, rateLimited: true, errBody: "ALL_KEYS_COOLING_DOWN" };

    for (let offset = 0; offset < keys.length; offset += 1) {
      const keyIdx = (startIdx + offset) % keys.length;
      if (disabledGroqKeys.has(keyIdx)) continue;
      if (isKeyModelCoolingDown(keyIdx, modelId)) continue;

      const apiKey = keys[keyIdx];
      try {
        const opts = buildFetchOptions(apiKey);
        const res = await fetch(directUrl, opts);

        if (res.ok) {
          activeGroqKeyIndex = keyIdx;
          const remainingReq = res.headers.get("x-ratelimit-remaining-requests");
          if (remainingReq !== null && Number(remainingReq) <= 0) {
            const resetMs = parseGroqCooldownMs(
              null,
              res.headers.get("x-ratelimit-reset-requests"),
              "daily"
            );
            coolDownKeyModel(keyIdx, modelId, resetMs);
            if (keys.length > 1) {
              activeGroqKeyIndex = (keyIdx + 1) % keys.length;
            }
          }
          return { ok: true, data: await res.json() };
        }

        const errBody = await res.text().catch(() => "");
        const isBlockedAccess =
          res.status === 400 && /blocked_api_access/i.test(errBody);

        if (res.status === 401 || res.status === 403 || isBlockedAccess) {
          disabledGroqKeys.add(keyIdx);
          lastFailure = { ok: false, status: res.status, rateLimited: false, errBody };
          continue;
        }

        if (res.status === 429) {
          const cooldownMs = parseGroqCooldownMs(
            res.headers.get("retry-after"),
            res.headers.get("x-ratelimit-reset-requests"),
            errBody
          );
          coolDownKeyModel(keyIdx, modelId, cooldownMs);
          lastFailure = { ok: false, status: 429, rateLimited: true, errBody };
          continue;
        }

        if (res.status === 400 || res.status === 404) {
          coolDownModel(modelId);
          return { ok: false, status: res.status, rateLimited: false, errBody };
        }

        lastFailure = { ok: false, status: res.status, rateLimited: false, errBody };
      } catch (err) {
        lastFailure = { ok: false, status: 0, rateLimited: false, errBody: err.message };
      }
    }

    return lastFailure;
  }

  // --------------------------------------------------------------------------
  // 1A. Sarvam AI Speech-to-Text (Primary for Tamil, Hindi, Malayalam)
  // --------------------------------------------------------------------------
  async function transcribeWithSarvam(audioBlob, sourceLang = "ta") {
    const lang = normalizeLang(sourceLang);
    const meta = LANG_META[lang];
    if (!meta?.sarvam) {
      return { ok: false, limitHit: false, reason: "UNSUPPORTED_LANG", text: "" };
    }

    if (debugState.simulateLimits.sarvam) {
      markProviderExhausted("sarvam", 5 * 60 * 1000, "SIMULATED_429_LIMIT");
      return { ok: false, limitHit: true, status: 429, reason: "SIMULATED_LIMIT", text: "" };
    }

    if (isProviderCoolingDown("sarvam")) {
      return { ok: false, limitHit: true, status: 429, reason: "COOLDOWN_ACTIVE", text: "" };
    }

    const cfg = getConfig();
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    if (!cfg.sarvamApiKey && !proxyBase) {
      return { ok: false, limitHit: false, reason: "SARVAM_KEY_MISSING", text: "" };
    }

    const { cleanBlob, ext } = prepareAudioUpload(audioBlob);
    const url = proxyBase
      ? `${proxyBase}/sarvam/speech-to-text`
      : "https://api.sarvam.ai/speech-to-text";

    const formData = new FormData();
    formData.append("file", cleanBlob, `speech.${ext}`);
    formData.append("model", cfg.sarvamModel || "saaras:v4");
    formData.append("mode", "transcribe");
    formData.append("language_code", meta.sarvam);

    const headers = {};
    if (cfg.sarvamApiKey && !proxyBase) {
      headers["api-subscription-key"] = cfg.sarvamApiKey;
    }

    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: formData,
      });

      if (res.ok) {
        const data = await res.json();
        return {
          ok: true,
          provider: "sarvam",
          text: cleanTranscript(data?.transcript || data?.text),
        };
      }

      const errBody = await res.text().catch(() => "");
      const isLimitOrQuota =
        res.status === 429 ||
        res.status === 402 ||
        /quota|limit|credit|insufficient|rate/i.test(errBody);

      if (isLimitOrQuota || res.status === 401 || res.status === 403) {
        const cooldownMs = isLimitOrQuota ? 15 * 60 * 1000 : 10 * 60 * 1000;
        markProviderExhausted("sarvam", cooldownMs, `HTTP_${res.status}`);
      }

      return {
        ok: false,
        limitHit: isLimitOrQuota,
        status: res.status,
        reason: `SARVAM_HTTP_${res.status}: ${errBody}`,
        text: "",
      };
    } catch (err) {
      return {
        ok: false,
        limitHit: false,
        status: 0,
        reason: `SARVAM_NETWORK_ERROR: ${err.message}`,
        text: "",
      };
    }
  }

  // --------------------------------------------------------------------------
  // 1B. Google Cloud Speech-to-Text (Primary for English & Japanese; Fallback #1 for Sarvam)
  // --------------------------------------------------------------------------
  async function transcribeWithGoogleCloud(audioBlob, sourceLang = "en") {
    const lang = normalizeLang(sourceLang);
    const meta = LANG_META[lang];

    if (debugState.simulateLimits.google) {
      markProviderExhausted("google", 5 * 60 * 1000, "SIMULATED_429_LIMIT");
      return { ok: false, limitHit: true, status: 429, reason: "SIMULATED_LIMIT", text: "" };
    }

    if (isProviderCoolingDown("google")) {
      return { ok: false, limitHit: true, status: 429, reason: "COOLDOWN_ACTIVE", text: "" };
    }

    const cfg = getConfig();
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    if (!cfg.geminiApiKey && !proxyBase) {
      return { ok: false, limitHit: false, reason: "GEMINI_API_KEY_MISSING", text: "" };
    }

    const { cleanBlob, cleanMime } = prepareAudioUpload(audioBlob);
    const audioBase64 = await blobToBase64(cleanBlob);
    const models = [
      cfg.geminiSttModel || "gemini-3.5-flash-lite",
      cfg.geminiFallbackSttModel || "gemini-3.8-flash",
    ].filter((m, idx, arr) => m && arr.indexOf(m) === idx);

    let lastErr = { ok: false, limitHit: false, status: 0, reason: "GOOGLE_FLASH_FAILED", text: "" };

    for (const modelId of models) {
      const url = proxyBase
        ? `${proxyBase}/gemini/v1beta/models/${encodeURIComponent(modelId)}:generateContent`
        : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;

      const headers = { "Content-Type": "application/json" };
      if (cfg.geminiApiKey && !proxyBase) {
        headers["x-goog-api-key"] = cfg.geminiApiKey;
      }

      try {
        const res = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `Transcribe the spoken ${meta.name} (${meta.bcp47}) audio accurately in native ${meta.name} script. Return ONLY the verbatim spoken text with no timestamps, quotes, or explanations. If there is only silence or noise, return an empty string.`,
                  },
                  {
                    inline_data: {
                      mime_type: cleanMime || "audio/webm",
                      data: audioBase64,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0,
              maxOutputTokens: 256,
            },
          }),
        });

        if (res.ok) {
          const data = await res.json();
          const rawText = (data?.candidates?.[0]?.content?.parts || [])
            .map((p) => p?.text || "")
            .join(" ")
            .trim();
          return {
            ok: true,
            provider: `google-flash (${modelId})`,
            text: cleanTranscript(rawText),
          };
        }

        const errBody = await res.text().catch(() => "");
        const isQuota =
          res.status === 429 ||
          /RESOURCE_EXHAUSTED|quota|rate|limit/i.test(errBody);

        lastErr = {
          ok: false,
          limitHit: isQuota,
          status: res.status,
          reason: `GEMINI_${modelId}_HTTP_${res.status}: ${errBody}`,
          text: "",
        };

        if (res.status === 429 || res.status === 404) continue;
        if (res.status === 401 || res.status === 403) {
          markProviderExhausted("google", 10 * 60 * 1000, `GEMINI_AUTH_${res.status}`);
          return lastErr;
        }
      } catch (err) {
        lastErr = {
          ok: false,
          limitHit: false,
          status: 0,
          reason: `GEMINI_NETWORK_ERROR: ${err.message}`,
          text: "",
        };
      }
    }

    if (lastErr.limitHit) {
      markProviderExhausted("google", 65 * 1000, "GEMINI_429_LIMIT");
    }
    return lastErr;
  }

  // --------------------------------------------------------------------------
  // 1C. Whisper AI Speech-to-Text (Final Fallback: Groq -> HF)
  // --------------------------------------------------------------------------
  async function transcribeWithWhisper(audioBlob, sourceLang = "en") {
    const cfg = getConfig();
    if (!audioBlob || audioBlob.size < 500) return "";
    if (debugState.simulateLimits.whisper) {
      markProviderExhausted("whisper", 5 * 60 * 1000, "SIMULATED_429_LIMIT");
      throw new Error("WHISPER_SIMULATED_LIMIT_429");
    }

    const langCode = normalizeLang(sourceLang);
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    const { cleanBlob, cleanMime, ext } = prepareAudioUpload(audioBlob);

    if (getGroqKeys().length > 0 || proxyBase) {
      const primaryModel =
        langCode === "en"
          ? cfg.whisperModel || "whisper-large-v3-turbo"
          : cfg.whisperAccurateModel || "whisper-large-v3";
      const secondaryModel =
        primaryModel === "whisper-large-v3"
          ? "whisper-large-v3-turbo"
          : "whisper-large-v3";

      let lastErr = null;

      for (const modelId of [primaryModel, secondaryModel]) {
        const result = await executeGroqWithFailover({
          directUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
          proxyPath: "/groq/openai/v1/audio/transcriptions",
          modelId,
          buildFetchOptions: (apiKey) => {
            const formData = new FormData();
            formData.append("file", cleanBlob, `speech.${ext}`);
            formData.append("model", modelId);
            formData.append("language", langCode);
            formData.append("response_format", "json");
            formData.append("temperature", "0");

            const headers = {};
            if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
            return { method: "POST", headers, body: formData };
          },
        });

        if (result.ok) {
          return cleanTranscript(result.data?.text);
        }

        lastErr = result;
        if (result.rateLimited) continue;
        break;
      }

      if (!cfg.hfApiToken && lastErr) {
        throw new Error(`WHISPER_ERROR_${lastErr.status}: ${lastErr.errBody}`);
      }
    }

    if (cfg.hfApiToken || proxyBase) {
      const hfUrl = proxyBase
        ? `${proxyBase}/hf/hf-inference/models/${cfg.hfWhisperModel}`
        : `https://router.huggingface.co/hf-inference/models/${cfg.hfWhisperModel}`;

      const headers = { "Content-Type": cleanMime };
      if (cfg.hfApiToken && !proxyBase) {
        headers.Authorization = `Bearer ${cfg.hfApiToken}`;
      }

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const res = await fetch(hfUrl, {
          method: "POST",
          headers,
          body: cleanBlob,
        });

        if (res.status === 503 && attempt === 0) {
          const waitData = await res.json().catch(() => ({}));
          const waitMs = Math.min(6000, Math.max(1500, (waitData.estimated_time || 2) * 1000));
          await sleep(waitMs);
          continue;
        }

        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          throw new Error(`HF_WHISPER_ERROR_${res.status}: ${errBody}`);
        }

        const data = await res.json();
        return cleanTranscript(data?.text);
      }
    }

    throw new Error("AI_API_KEY_MISSING");
  }

  // --------------------------------------------------------------------------
  // 1D. Unified Auto-Routed STT Pipeline
  //     ta/hi/ml -> Sarvam -> Google Cloud -> Whisper
  //     en/ja    -> Google Cloud -> Whisper
  // --------------------------------------------------------------------------
  async function transcribeSpeechWithRouting(audioBlob, sourceLang = "en") {
    if (!audioBlob || audioBlob.size < 500) {
      return { text: "", provider: "none", attempts: [] };
    }

    const lang = normalizeLang(sourceLang);
    const chain = getSttProviderChain(lang);
    const attempts = [];

    for (const provider of chain) {
      if (provider === "sarvam") {
        const res = await transcribeWithSarvam(audioBlob, lang);
        attempts.push({ provider: "sarvam", ok: res.ok, reason: res.reason || "OK" });
        if (res.ok) {
          recordDebugEvent({ phase: "stt-success", lang, provider: "sarvam", attempts });
          return { text: res.text, provider: "sarvam", attempts };
        }
        recordDebugEvent({
          phase: "stt-failover",
          lang,
          from: "sarvam",
          to: "google",
          reason: res.reason,
        });
        continue;
      }

      if (provider === "google") {
        const res = await transcribeWithGoogleCloud(audioBlob, lang);
        attempts.push({ provider: res.provider || "google", ok: res.ok, reason: res.reason || "OK" });
        if (res.ok) {
          recordDebugEvent({
            phase: "stt-success",
            lang,
            provider: res.provider || "google",
            attempts,
          });
          return { text: res.text, provider: res.provider || "google", attempts };
        }
        recordDebugEvent({
          phase: "stt-failover",
          lang,
          from: "google",
          to: "whisper",
          reason: res.reason,
        });
        continue;
      }

      if (provider === "whisper") {
        try {
          const text = await transcribeWithWhisper(audioBlob, lang);
          attempts.push({ provider: "whisper", ok: true, reason: "OK" });
          recordDebugEvent({ phase: "stt-success", lang, provider: "whisper", attempts });
          return { text, provider: "whisper", attempts };
        } catch (err) {
          attempts.push({ provider: "whisper", ok: false, reason: err.message });
          recordDebugEvent({
            phase: "stt-failed",
            lang,
            provider: "whisper",
            reason: err.message,
          });
        }
      }
    }

    throw new Error(`ALL_STT_PROVIDERS_FAILED: ${JSON.stringify(attempts)}`);
  }

  // Keep existing direct audio translation helper for backwards compatibility
  async function translateAudioToEnglishWithWhisper(audioBlob) {
    const cfg = getConfig();
    if (!audioBlob || audioBlob.size < 1000) return "";
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    if (getGroqKeys().length === 0 && !proxyBase) return "";

    const { cleanBlob, ext } = prepareAudioUpload(audioBlob);
    const modelId = cfg.whisperAccurateModel || "whisper-large-v3";

    const result = await executeGroqWithFailover({
      directUrl: "https://api.groq.com/openai/v1/audio/translations",
      proxyPath: "/groq/openai/v1/audio/translations",
      modelId,
      buildFetchOptions: (apiKey) => {
        const formData = new FormData();
        formData.append("file", cleanBlob, `speech.${ext}`);
        formData.append("model", modelId);
        formData.append("response_format", "json");
        formData.append("temperature", "0");

        const headers = {};
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        return { method: "POST", headers, body: formData };
      },
    });

    return result.ok ? cleanTranscript(result.data?.text) : "";
  }

  // --------------------------------------------------------------------------
  // 2. Multi-Language Text Translation (OPUS-MT en->ta, Groq all pairs, MyMemory)
  // --------------------------------------------------------------------------
  async function callHfOpusEnToTa(text) {
    const cfg = getConfig();
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    const modelId = cfg.opusEnToTaModel || "Helsinki-NLP/opus-mt-en-dra";
    if ((!cfg.hfApiToken && !proxyBase) || isModelCoolingDown(modelId)) return "";

    const url = proxyBase
      ? `${proxyBase}/hf/hf-inference/models/${modelId}`
      : `https://router.huggingface.co/hf-inference/models/${modelId}`;

    const headers = { "Content-Type": "application/json" };
    if (cfg.hfApiToken && !proxyBase) {
      headers.Authorization = `Bearer ${cfg.hfApiToken}`;
    }

    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const res = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify({ inputs: `>>tam<< ${text}` }),
        });

        if (res.status === 503 && attempt === 0) {
          const waitData = await res.json().catch(() => ({}));
          const waitMs = Math.min(4500, Math.max(1500, (waitData.estimated_time || 2) * 1000));
          await sleep(waitMs);
          continue;
        }

        if (!res.ok) {
          if ([400, 401, 402, 403, 404, 410, 422].includes(res.status)) {
            coolDownModel(modelId);
          }
          return "";
        }

        const data = await res.json();
        const translated = Array.isArray(data)
          ? data[0]?.translation_text
          : data?.translation_text;
        return String(translated || "").trim();
      }
    } catch {
      coolDownModel(modelId);
    }

    return "";
  }

  async function translateWithGroq(text, sourceLang, targetLang) {
    const cfg = getConfig();
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    if (getGroqKeys().length === 0 && !proxyBase) return "";

    const srcName = LANG_META[normalizeLang(sourceLang)].name;
    const tgtName = LANG_META[normalizeLang(targetLang)].name;

    const candidates = Array.isArray(cfg.groqTranslateModels)
      ? cfg.groqTranslateModels
      : ["openai/gpt-oss-20b", "qwen/qwen3.8-27b", "openai/gpt-oss-120b"];

    for (const modelId of candidates) {
      if (isModelCoolingDown(modelId)) continue;

      const body = {
        model: modelId,
        temperature: 0.2,
        max_completion_tokens: 512,
        messages: [
          {
            role: "system",
            content: `You are a real-time voice call translator. Translate the user's spoken ${srcName} (including colloquial or code-mixed speech) into natural, accurate spoken ${tgtName} in native ${tgtName} script. Output ONLY the translated ${tgtName} sentence with no quotes, tags, or explanations.`,
          },
          { role: "user", content: text },
        ],
      };

      if (modelId.startsWith("openai/gpt-oss")) {
        body.reasoning_effort = "low";
        body.reasoning_format = "hidden";
      } else if (modelId.startsWith("qwen/")) {
        body.reasoning_effort = "none";
      }

      const serializedBody = JSON.stringify(body);
      const result = await executeGroqWithFailover({
        directUrl: "https://api.groq.com/openai/v1/chat/completions",
        proxyPath: "/groq/openai/v1/chat/completions",
        modelId,
        buildFetchOptions: (apiKey) => {
          const headers = { "Content-Type": "application/json" };
          if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
          return { method: "POST", headers, body: serializedBody };
        },
      });

      if (!result.ok) continue;

      const raw = String(result.data?.choices?.[0]?.message?.content || "")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim()
        .replace(/^["']|["']$/g, "");

      if (raw) return raw;
    }

    return "";
  }

  async function translateWithMyMemoryFallback(text, sourceLang, targetLang) {
    try {
      const langPair = `${normalizeLang(sourceLang)}|${normalizeLang(targetLang)}`;
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(langPair)}`;
      const res = await fetch(url);
      if (!res.ok) return "";
      const data = await res.json();
      const translated = String(data?.responseData?.translatedText || "").trim();
      if (!translated || translated.toUpperCase().includes("MYMEMORY WARNING")) return "";
      return translated;
    } catch {
      return "";
    }
  }

  async function translateWithOpusMT(text, sourceLang = "en", targetLang = "ta") {
    const clean = String(text || "").trim();
    const src = normalizeLang(sourceLang);
    const tgt = normalizeLang(targetLang);
    if (!clean) return "";
    if (src === tgt) return clean;

    if (src === "en" && tgt === "ta") {
      const opusResult = await callHfOpusEnToTa(clean);
      if (opusResult) return opusResult;
    }

    const groqResult = await translateWithGroq(clean, src, tgt);
    if (groqResult) return groqResult;

    // Fallback to Google Flash (AQ. key) if Groq is rate-limited or unavailable
    const cfg = getConfig();
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    if (cfg.geminiApiKey || proxyBase) {
      const modelId = cfg.geminiSttModel || "gemini-3.5-flash-lite";
      const srcName = LANG_META[src].name;
      const tgtName = LANG_META[tgt].name;
      const url = proxyBase
        ? `${proxyBase}/gemini/v1beta/models/${encodeURIComponent(modelId)}:generateContent`
        : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
      const headers = { "Content-Type": "application/json" };
      if (cfg.geminiApiKey && !proxyBase) headers["x-goog-api-key"] = cfg.geminiApiKey;

      try {
        const res = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `Translate this spoken ${srcName} sentence into natural spoken ${tgtName} in native ${tgtName} script. Return ONLY the translated sentence with no quotes or explanations:\n${clean}`,
                  },
                ],
              },
            ],
            generationConfig: { temperature: 0.1, maxOutputTokens: 256 },
          }),
        });
        if (res.ok) {
          const data = await res.json();
          const geminiText = (data?.candidates?.[0]?.content?.parts || [])
            .map((p) => p?.text || "")
            .join(" ")
            .trim()
            .replace(/^["'`]+|["'`]+$/g, "");
          if (geminiText) return geminiText;
        }
      } catch {
        // Fall through to MyMemory
      }
    }

    const mmResult = await translateWithMyMemoryFallback(clean, src, tgt);
    if (mmResult) return mmResult;

    throw new Error("ALL_TRANSLATION_ENGINES_FAILED");
  }

  // --------------------------------------------------------------------------
  // 3. Male/Female Neural TTS (Sarvam Bulbul + Gemini Flash AQ.)
  //    + Gender-Matched Web Speech API Fallback
  // --------------------------------------------------------------------------
  let sharedAudioCtx = null;
  let isSpeakingTTS = false;
  let speechQueue = [];
  let cachedVoices = [];
  let activeUtterance = null;
  let activeAudioEl = null;
  let activeAudioUrl = null;
  let ttsSafetyTimer = null;
  const ttsProviderCooldowns = { sarvam: 0, gemini: 0 };

  function isTtsCoolingDown(provider) {
    return Date.now() < (ttsProviderCooldowns[provider] || 0);
  }

  function coolDownTts(provider, ms = 600000) {
    ttsProviderCooldowns[provider] = Date.now() + ms;
  }

  function base64ToUint8Array(base64) {
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function wrapPcm16AsWavBlob(pcmBytes, sampleRate = 24000, numChannels = 1) {
    const header = new ArrayBuffer(44);
    const view = new DataView(header);
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
    };
    const byteRate = sampleRate * numChannels * 2;
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + pcmBytes.byteLength, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, numChannels * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, pcmBytes.byteLength, true);
    return new Blob([header, pcmBytes], { type: "audio/wav" });
  }

  async function synthesizeWithSarvamBulbul(text, lang, gender) {
    const cfg = getConfig();
    const meta = LANG_META[lang];
    const speaker = VOICE_CATALOG[lang]?.sarvam?.[gender];
    if (!cfg.sarvamApiKey || !meta?.sarvam || !speaker || isTtsCoolingDown("sarvam")) {
      return null;
    }

    try {
      const res = await fetch("https://api.sarvam.ai/text-to-speech", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "api-subscription-key": cfg.sarvamApiKey,
        },
        body: JSON.stringify({
          text,
          language_code: meta.sarvam,
          model: cfg.sarvamTtsModel || "bulbul:v3",
          speaker,
          pace: 1.0,
          speech_sample_rate: 24000,
          output_audio_codec: "mp3",
          enable_preprocessing: true,
        }),
      });

      if (!res.ok) {
        if ([401, 402, 403, 429].includes(res.status)) coolDownTts("sarvam", 300000);
        return null;
      }

      const data = await res.json();
      const b64 = Array.isArray(data?.audios) ? data.audios[0] : "";
      if (!b64) return null;
      return {
        provider: `sarvam-bulbul (${speaker})`,
        blob: new Blob([base64ToUint8Array(b64)], { type: "audio/mpeg" }),
      };
    } catch {
      return null;
    }
  }

  async function synthesizeWithGeminiFlashTts(text, lang, gender) {
    const cfg = getConfig();
    const voiceName = VOICE_CATALOG[lang]?.gemini?.[gender];
    if (!cfg.geminiApiKey || !voiceName || isTtsCoolingDown("gemini")) return null;

    const modelId = cfg.geminiTtsModel || "gemini-3.8-flash-lite-tts";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": cfg.geminiApiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
      });

      if (!res.ok) {
        if ([401, 403, 404, 429].includes(res.status)) coolDownTts("gemini", 180000);
        return null;
      }

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p) => p?.inlineData?.data || p?.inline_data?.data);
      const inline = audioPart?.inlineData || audioPart?.inline_data;
      if (!inline?.data) return null;

      const mime = String(inline.mimeType || inline.mime_type || "audio/wav").toLowerCase();
      const bytes = base64ToUint8Array(inline.data);
      const blob =
        mime.includes("l16") || mime.includes("pcm")
          ? wrapPcm16AsWavBlob(bytes, 24000, 1)
          : new Blob([bytes], { type: mime.split(";")[0] || "audio/wav" });

      return { provider: `gemini-tts (${voiceName})`, blob };
    } catch {
      return null;
    }
  }

  function audioBufferToMonoWavBlob(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels || 1;
    const length = audioBuffer.length;
    const sampleRate = audioBuffer.sampleRate || 24000;
    const mono = new Float32Array(length);

    for (let ch = 0; ch < numChannels; ch += 1) {
      const chData = audioBuffer.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        mono[i] += chData[i] / numChannels;
      }
    }

    const pcmBytes = new Uint8Array(length * 2);
    const view = new DataView(pcmBytes.buffer);
    for (let i = 0; i < length; i += 1) {
      const s = Math.max(-1, Math.min(1, mono[i]));
      view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }

    return wrapPcm16AsWavBlob(pcmBytes, sampleRate, 1);
  }

  async function convertBlobToCleanWav(audioBlob) {
    const audioCtx = ensureAudioContext();
    if (!audioCtx) return audioBlob;
    try {
      const rawBuf = await audioBlob.arrayBuffer();
      const decoded = await audioCtx.decodeAudioData(rawBuf.slice(0));
      return audioBufferToMonoWavBlob(decoded);
    } catch {
      return audioBlob;
    }
  }

  function getSarvamVoiceEndpoint(path) {
    const cfg = getConfig();
    const voiceProxy = String(cfg.sarvamVoiceProxyUrl || "").trim().replace(/\/$/, "");
    if (voiceProxy) return `${voiceProxy}${path}`;
    const proxyBase = String(cfg.proxyBaseUrl || "").trim().replace(/\/$/, "");
    if (proxyBase) return `${proxyBase}/sarvam${path}`;
    return `https://api.sarvam.ai${path}`;
  }

  async function deleteSarvamVoiceClone(voiceId) {
    const cleanId = String(voiceId || "").trim();
    const cfg = getConfig();
    if (!cleanId || (!cfg.sarvamApiKey && !cfg.sarvamVoiceProxyUrl && !cfg.proxyBaseUrl)) {
      return false;
    }
    const url = getSarvamVoiceEndpoint(`/voices/delete/${encodeURIComponent(cleanId)}`);
    const headers = {};
    if (cfg.sarvamApiKey) {
      headers["api-subscription-key"] = cfg.sarvamApiKey;
    }
    try {
      const res = await fetch(url, { method: "DELETE", headers });
      return res.ok || res.status === 404;
    } catch {
      return false;
    }
  }

  async function createSarvamVoiceClone(
    audioBlob,
    { name = "tf-user-voice", language = "en-IN", gender = "", previousVoiceId = "" } = {}
  ) {
    const cfg = getConfig();
    if (!cfg.sarvamApiKey && !cfg.sarvamVoiceProxyUrl && !cfg.proxyBaseUrl) {
      throw new Error("Sarvam API key is not loaded yet. Please refresh and try again.");
    }
    if (!audioBlob || audioBlob.size < 2000) {
      throw new Error("Recording is too short. Please speak clearly for the full 5 seconds.");
    }

    const wavBlob = await convertBlobToCleanWav(audioBlob);
    const safeName =
      String(name || "tf-user-voice")
        .replace(/[^a-zA-Z0-9 _-]/g, "")
        .trim()
        .slice(0, 60) || "tf-user-voice";

    const formData = new FormData();
    formData.append("file", wavBlob, "voice-sample.wav");
    formData.append("name", safeName);
    formData.append("language", language || "en-IN");
    formData.append("style", "conversational");
    formData.append("remove_background_noise", "true");
    if (gender === "male" || gender === "female") {
      formData.append("gender", gender);
    }

    const url = getSarvamVoiceEndpoint("/voices/create");
    const headers = {};
    if (cfg.sarvamApiKey) {
      headers["api-subscription-key"] = cfg.sarvamApiKey;
    }

    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers,
        body: formData,
      });
    } catch {
      throw new Error(
        cfg.sarvamVoiceProxyUrl
          ? "Could not reach the Voice Clone proxy. Check your internet connection and Worker URL."
          : "Voice Clone proxy URL (sarvamVoiceProxyUrl) is missing in Firestore appConfig/runtimeKeys."
      );
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason =
        data?.error?.failure_reasons?.[0] ||
        data?.error?.message ||
        data?.detail ||
        `Voice clone creation failed (HTTP ${res.status}).`;
      throw new Error(reason);
    }

    const voiceId = data?.data?.voice_id || data?.voice_id || "";
    if (!voiceId) {
      throw new Error("Sarvam API did not return a cloned voice ID.");
    }

    // Auto-delete the user's previous Sarvam voice slot when re-recording
    if (previousVoiceId && previousVoiceId !== voiceId) {
      await deleteSarvamVoiceClone(previousVoiceId).catch(() => false);
    }

    return {
      voiceId,
      referenceText: data?.data?.reference_text || "",
      language: language || "en-IN",
    };
  }

  async function synthesizeWithSarvamVoiceClone(text, lang, voiceId) {
    const cleanVoiceId = String(voiceId || "").trim();
    const cfg = getConfig();
    const meta = LANG_META[lang];

    // Sarvam Instant Voice Cloning supports Indic languages + en-IN (Japanese falls back automatically)
    if (
      !cleanVoiceId ||
      !meta?.sarvam ||
      (!cfg.sarvamApiKey && !cfg.sarvamVoiceProxyUrl && !cfg.proxyBaseUrl) ||
      isTtsCoolingDown("sarvam")
    ) {
      return null;
    }

    const formData = new FormData();
    formData.append("voice_id", cleanVoiceId);
    formData.append("text", text);
    formData.append("language_code", meta.sarvam);
    formData.append("output_audio_codec", "mp3");
    formData.append("speech_sample_rate", "24000");

    const url = getSarvamVoiceEndpoint("/voices/clone");
    const headers = {};
    if (cfg.sarvamApiKey) {
      headers["api-subscription-key"] = cfg.sarvamApiKey;
    }

    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: formData,
      });

      if (!res.ok) {
        if ([401, 402, 403, 429].includes(res.status)) coolDownTts("sarvam", 300000);
        return null;
      }

      const data = await res.json();
      const b64 =
        data?.audio || data?.audio_b64 || (Array.isArray(data?.audios) ? data.audios[0] : "");
      if (!b64) return null;

      return {
        provider: `sarvam-voice-clone (${cleanVoiceId.slice(0, 12)})`,
        blob: new Blob([base64ToUint8Array(b64)], { type: "audio/mpeg" }),
      };
    } catch {
      return null;
    }
  }

  async function synthesizeNeuralVoice(text, targetLang, gender, options = {}) {
    const lang = normalizeLang(targetLang);
    const g = normalizeGender(gender);

    if (options?.voiceId) {
      const cloned = await synthesizeWithSarvamVoiceClone(text, lang, options.voiceId);
      if (cloned) return cloned;
    }

    // Tamil, Malayalam, Hindi: Sarvam Bulbul -> Gemini Flash TTS
    if (SARVAM_PRIMARY_LANGS.has(lang)) {
      const sarvam = await synthesizeWithSarvamBulbul(text, lang, g);
      if (sarvam) return sarvam;
      const gemini = await synthesizeWithGeminiFlashTts(text, lang, g);
      if (gemini) return gemini;
      return null;
    }

    // English: Gemini Flash TTS -> Sarvam Bulbul (en-IN)
    if (lang === "en") {
      const gemini = await synthesizeWithGeminiFlashTts(text, lang, g);
      if (gemini) return gemini;
      const sarvam = await synthesizeWithSarvamBulbul(text, lang, g);
      if (sarvam) return sarvam;
      return null;
    }

    // Japanese: Gemini Flash TTS
    if (lang === "ja") {
      const gemini = await synthesizeWithGeminiFlashTts(text, lang, g);
      if (gemini) return gemini;
      return null;
    }

    return null;
  }

  function ensureAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      try {
        sharedAudioCtx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (sharedAudioCtx.state === "suspended") {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  }

  function emitSpeakingState(speaking) {
    window.dispatchEvent(
      new CustomEvent("tf-tts-speaking", { detail: { speaking: Boolean(speaking) } })
    );
  }

  function loadSpeechVoices() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
    const list = window.speechSynthesis.getVoices();
    if (list && list.length > 0) cachedVoices = list;
    return cachedVoices;
  }

  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    loadSpeechVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadSpeechVoices);
  }

  function unlockSpeech() {
    ensureAudioContext();
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      loadSpeechVoices();
      if (!isSpeakingTTS) window.speechSynthesis.cancel();
      window.speechSynthesis.resume();
    } catch {
      // Ignore unlock errors
    }
  }

  function pickVoiceForLang(targetLang, gender = "male") {
    const lang = normalizeLang(targetLang);
    const g = normalizeGender(gender);
    const voices = loadSpeechVoices();
    const preferredLocales = LANG_META[lang].tts;
    const genderHints = VOICE_CATALOG[lang]?.webSpeech?.[g] || [];

    const langVoices = voices.filter((v) => {
      const vl = (v.lang || "").toLowerCase();
      return preferredLocales.includes(vl) || vl.startsWith(lang);
    });

    for (const hint of genderHints) {
      const match = langVoices.find((v) => (v.name || "").toLowerCase().includes(hint));
      if (match) return match;
    }

    const localVoices = langVoices.filter((v) => v.localService);
    return localVoices[0] || langVoices[0] || null;
  }

  function cleanupActiveAudioEl() {
    if (activeAudioEl) {
      try {
        activeAudioEl.onended = null;
        activeAudioEl.onerror = null;
        activeAudioEl.pause();
        activeAudioEl.src = "";
      } catch {
        // Ignore cleanup errors
      }
      activeAudioEl = null;
    }
    if (activeAudioUrl) {
      try {
        URL.revokeObjectURL(activeAudioUrl);
      } catch {
        // Ignore revoke errors
      }
      activeAudioUrl = null;
    }
  }

  function finishCurrentUtterance() {
    clearTimeout(ttsSafetyTimer);
    ttsSafetyTimer = null;
    activeUtterance = null;
    cleanupActiveAudioEl();
    setTimeout(() => {
      isSpeakingTTS = false;
      if (speechQueue.length === 0) emitSpeakingState(false);
      processSpeechQueue();
    }, 160);
  }

  function speakWithBrowserFallback(text, lang, gender, onDone) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      onDone();
      return;
    }

    const g = normalizeGender(gender);
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = pickVoiceForLang(lang, g);

    utterance.lang = LANG_META[lang].bcp47;
    if (voice) utterance.voice = voice;
    utterance.rate = 1.0;
    utterance.pitch = g === "male" ? 0.92 : 1.08;
    utterance.volume = 1;

    activeUtterance = utterance;
    utterance.onend = onDone;
    utterance.onerror = onDone;

    clearTimeout(ttsSafetyTimer);
    ttsSafetyTimer = setTimeout(onDone, Math.max(5500, text.length * 150));

    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
      window.speechSynthesis.resume();
      setTimeout(() => {
        if (activeUtterance === utterance) window.speechSynthesis.speak(utterance);
      }, 40);
    } catch {
      onDone();
    }
  }

  async function processSpeechQueue() {
    if (isSpeakingTTS || speechQueue.length === 0) return;

    const next = speechQueue.shift();
    const lang = normalizeLang(next.lang);
    const gender = normalizeGender(next.gender);

    isSpeakingTTS = true;
    emitSpeakingState(true);

    let finished = false;
    const onDone = () => {
      if (finished) return;
      finished = true;
      finishCurrentUtterance();
    };

    try {
      const neural = await synthesizeNeuralVoice(next.text, lang, gender, {
        voiceId: next.voiceId || "",
      });
      if (finished || !isSpeakingTTS) return;

      if (neural?.blob) {
        console.info(`[TF-TTS] Playing ${neural.provider} (${lang}, ${gender})`);
        const url = URL.createObjectURL(neural.blob);
        activeAudioUrl = url;
        const audio = new Audio(url);
        activeAudioEl = audio;
        audio.onended = onDone;
        audio.onerror = () => {
          cleanupActiveAudioEl();
          speakWithBrowserFallback(next.text, lang, gender, onDone);
        };

        clearTimeout(ttsSafetyTimer);
        ttsSafetyTimer = setTimeout(onDone, Math.max(8000, next.text.length * 180));

        await audio.play();
        return;
      }
    } catch (err) {
      console.warn("[TF-TTS] Falling back to browser speech:", err?.message || err);
    }

    if (!finished && isSpeakingTTS) {
      speakWithBrowserFallback(next.text, lang, gender, onDone);
    }
  }

  function speakTranslatedText(text, targetLang = "en", gender = "male", options = {}) {
    const clean = String(text || "").trim();
    if (!clean) return;
    if (speechQueue.length >= 6) speechQueue = speechQueue.slice(-2);
    speechQueue.push({
      text: clean,
      lang: normalizeLang(targetLang),
      gender: normalizeGender(gender),
      voiceId: String(options?.voiceId || "").trim(),
    });
    processSpeechQueue();
  }

  function cancelSpeech() {
    clearTimeout(ttsSafetyTimer);
    ttsSafetyTimer = null;
    activeUtterance = null;
    cleanupActiveAudioEl();
    speechQueue = [];
    isSpeakingTTS = false;
    emitSpeakingState(false);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
  }

  function isSpeakingNow() {
    return isSpeakingTTS;
  }

  // --------------------------------------------------------------------------
  // 4. Time-Domain RMS Voice Activity Capture Pipeline
  // --------------------------------------------------------------------------
  function getSupportedAudioMimeType() {
    if (typeof MediaRecorder === "undefined") return "";
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/mp4",
    ];
    return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
  }

  function createVoiceCapturePipeline({ stream, onSpeechBlob }) {
    const rawAudioTrack = stream?.getAudioTracks?.()[0];
    const audioCtx = ensureAudioContext();
    if (!audioCtx || !rawAudioTrack || typeof MediaRecorder === "undefined") {
      return { stop: () => {} };
    }

    const audioOnlyStream = new MediaStream([rawAudioTrack]);
    const resumeCtx = () => {
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    };
    resumeCtx();
    window.addEventListener("pointerdown", resumeCtx, { passive: true });
    window.addEventListener("keydown", resumeCtx, { passive: true });

    const source = audioCtx.createMediaStreamSource(audioOnlyStream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.4;
    source.connect(analyser);

    const timeData = new Uint8Array(analyser.fftSize);
    const mimeType = getSupportedAudioMimeType();

    let stopped = false;
    let recorder = null;
    let chunks = [];
    let speechStartedAt = 0;
    let lastVoiceAt = 0;

    // Tuned for both desktop Host mics and softer mobile/laptop Member mics
    const SPEECH_RMS_THRESHOLD = 0.01;
    const SILENCE_STOP_MS = 900;
    const MAX_CHUNK_MS = 7000;
    const MIN_SPEECH_MS = 380;
    let fallbackClonedTrack = null;

    function startSegment() {
      if (stopped || recorder) return;
      chunks = [];
      try {
        recorder = mimeType
          ? new MediaRecorder(audioOnlyStream, { mimeType })
          : new MediaRecorder(audioOnlyStream);
      } catch {
        try {
          if (!fallbackClonedTrack || fallbackClonedTrack.readyState !== "live") {
            fallbackClonedTrack = rawAudioTrack.clone();
          }
          const clonedStream = new MediaStream([fallbackClonedTrack]);
          recorder = mimeType
            ? new MediaRecorder(clonedStream, { mimeType })
            : new MediaRecorder(clonedStream);
        } catch {
          recorder = null;
          return;
        }
      }

      speechStartedAt = Date.now();
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        const duration = Date.now() - speechStartedAt;
        const cleanMime = (mimeType || "audio/webm").split(";")[0];
        const blob = new Blob(chunks, { type: cleanMime });
        chunks = [];
        recorder = null;
        if (!stopped && duration >= MIN_SPEECH_MS && blob.size > 700) {
          onSpeechBlob?.(blob);
        }
      };

      try {
        recorder.start(200);
      } catch {
        recorder = null;
      }
    }

    function stopSegment() {
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          recorder = null;
        }
      }
    }

    const pollInterval = setInterval(() => {
      if (stopped) return;
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
        return;
      }
      if (isSpeakingNow() || !rawAudioTrack.enabled || rawAudioTrack.readyState !== "live") {
        stopSegment();
        return;
      }

      analyser.getByteTimeDomainData(timeData);
      let sumSquares = 0;
      for (let i = 0; i < timeData.length; i += 1) {
        const centered = (timeData[i] - 128) / 128;
        sumSquares += centered * centered;
      }
      const rms = Math.sqrt(sumSquares / timeData.length);
      const now = Date.now();

      if (rms >= SPEECH_RMS_THRESHOLD) {
        lastVoiceAt = now;
        if (!recorder) startSegment();
        else if (now - speechStartedAt >= MAX_CHUNK_MS) stopSegment();
      } else if (recorder && now - lastVoiceAt >= SILENCE_STOP_MS) {
        stopSegment();
      }
    }, 85);

    return {
      stop() {
        stopped = true;
        clearInterval(pollInterval);
        window.removeEventListener("pointerdown", resumeCtx);
        window.removeEventListener("keydown", resumeCtx);
        stopSegment();
        if (fallbackClonedTrack) {
          try {
            fallbackClonedTrack.stop();
          } catch {
            // Ignore stop errors
          }
          fallbackClonedTrack = null;
        }
        try {
          source.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      },
    };
  }

  // --------------------------------------------------------------------------
  // 5. Built-In Test Debug & Status Controls (Browser Console)
  // --------------------------------------------------------------------------
  function getProviderStatus() {
    const now = Date.now();
    const cfg = getConfig();
    return {
      sarvam: {
        configured: Boolean(cfg.sarvamApiKey || cfg.proxyBaseUrl),
        languages: ["ta", "hi", "ml"],
        coolingDownSec: Math.max(0, Math.ceil((sttProviderCooldowns.sarvam - now) / 1000)),
        simulatedLimit: debugState.simulateLimits.sarvam,
      },
      google: {
        configured: Boolean(cfg.geminiApiKey || cfg.proxyBaseUrl),
        languages: ["en", "ja"],
        mode: cfg.geminiSttModel || "gemini-3.5-flash-lite",
        coolingDownSec: Math.max(0, Math.ceil((sttProviderCooldowns.google - now) / 1000)),
        simulatedLimit: debugState.simulateLimits.google,
      },
      whisper: {
        configured: Boolean(getGroqKeys().length > 0 || cfg.hfApiToken || cfg.proxyBaseUrl),
        languages: ["en", "ta", "hi", "ml", "ja"],
        coolingDownSec: Math.max(0, Math.ceil((sttProviderCooldowns.whisper - now) / 1000)),
        simulatedLimit: debugState.simulateLimits.whisper,
      },
    };
  }

  function getGroqKeyStatus() {
    const keys = getGroqKeys();
    const now = Date.now();
    return keys.map((_, idx) => {
      const cooldowns = {};
      groqKeyModelCooldowns.forEach((until, mapKey) => {
        if (mapKey.startsWith(`${idx}:`) && until > now) {
          cooldowns[mapKey.slice(mapKey.indexOf(":") + 1)] = `${Math.ceil((until - now) / 1000)}s`;
        }
      });
      return {
        keySlot: `Key #${idx + 1}`,
        active: idx === activeGroqKeyIndex % Math.max(1, keys.length),
        disabled: disabledGroqKeys.has(idx),
        cooldowns,
      };
    });
  }

  window.TFSttDebug = {
    getChain: getSttProviderChain,
    getStatus: getProviderStatus,
    getHistory: () => [...debugState.history],
    simulateLimit(provider, enabled = true) {
      if (provider in debugState.simulateLimits) {
        debugState.simulateLimits[provider] = Boolean(enabled);
        if (!enabled) sttProviderCooldowns[provider] = 0;
        recordDebugEvent({ phase: "debug-toggle", provider, simulatedLimit: Boolean(enabled) });
      }
      return getProviderStatus();
    },
    resetAllLimits() {
      sttProviderCooldowns.sarvam = 0;
      sttProviderCooldowns.google = 0;
      sttProviderCooldowns.whisper = 0;
      debugState.simulateLimits.sarvam = false;
      debugState.simulateLimits.google = false;
      debugState.simulateLimits.whisper = false;
      debugState.history = [];
      return getProviderStatus();
    },
  };

  window.TFAITranslator = {
    VOICE_CATALOG,
    createSarvamVoiceClone,
    deleteSarvamVoiceClone,
    hasValidCredentials,
    getSttProviderChain,
    getProviderStatus,
    getGroqKeyStatus,
    transcribeSpeechWithRouting,
    transcribeWithSarvam,
    transcribeWithGoogleCloud,
    transcribeWithWhisper,
    translateAudioToEnglishWithWhisper,
    translateWithOpusMT,
    unlockSpeech,
    speakTranslatedText,
    cancelSpeech,
    isSpeakingNow,
    createVoiceCapturePipeline,
  };
})();