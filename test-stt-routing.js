const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const DEFAULT_VOICE_PROXY_URL =
  "https://tf-sarvam-voice-proxy.stackcrafttechnology.workers.dev";

function getCliArg(prefix) {
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : "";
}

const VOICE_PROXY_URL = (
  getCliArg("--proxy=") ||
  process.env.SARVAM_VOICE_PROXY_URL ||
  DEFAULT_VOICE_PROXY_URL
).replace(/\/$/, "");

const LIVE_SARVAM_KEY =
  getCliArg("--sarvam-key=") || process.env.SARVAM_API_KEY || "";

const SKIP_LIVE = process.argv.includes("--offline");

function createFakeAudioBlob(size = 2048) {
  return new Blob([new Uint8Array(size).fill(7)], { type: "audio/webm" });
}

function loadTranslatorWithMockFetch(mockFetch, configOverrides = {}) {
  const code = fs.readFileSync(
    path.join(__dirname, "Front-End", "Public", "ai-translator.js"),
    "utf8"
  );

  const listeners = new Map();
  const windowObj = {
    TF_AI_CONFIG: {
      sarvamApiKey: "test-sarvam-key",
      sarvamModel: "saaras:v4",
      sarvamTtsModel: "bulbul:v3",
      sarvamVoiceProxyUrl: "",
      geminiApiKey: "AQ.test-gemini-flash-key",
      geminiSttModel: "gemini-3.5-flash-lite",
      geminiFallbackSttModel: "gemini-3.8-flash",
      geminiTtsModel: "gemini-3.8-flash-lite-tts",
      groqApiKey: "gsk_test_groq_key",
      groqApiKeys: ["gsk_test_groq_key"],
      hfApiToken: "hf_test_token",
      proxyBaseUrl: "",
      ...configOverrides,
    },
    dispatchEvent: () => {},
    addEventListener: (k, fn) => listeners.set(k, fn),
    removeEventListener: (k) => listeners.delete(k),
  };

  const sandbox = {
    window: windowObj,
    fetch: mockFetch,
    FormData,
    Blob,
    Uint8Array,
    ArrayBuffer,
    DataView,
    URL,
    btoa: (str) => Buffer.from(str, "binary").toString("base64"),
    atob: (str) => Buffer.from(str, "base64").toString("binary"),
    CustomEvent: class CustomEvent {
      constructor(type, opts) {
        this.type = type;
        this.detail = opts?.detail;
      }
    },
    console: { ...console, info: () => {}, warn: () => {} },
    setTimeout,
    clearTimeout,
    Date,
    Math,
    URLSearchParams,
    JSON,
  };

  vm.runInNewContext(code, sandbox, { filename: "ai-translator.js" });
  return windowObj;
}

function jsonResp(status, bodyObj) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => bodyObj,
    text: async () => JSON.stringify(bodyObj),
  };
}

function geminiTextResp(text) {
  return jsonResp(200, {
    candidates: [{ content: { parts: [{ text }] } }],
  });
}

function extractVoiceList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data?.voices)) return payload.data.voices;
  if (Array.isArray(payload?.voices)) return payload.voices;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

async function runTests() {
  const results = [];
  let liveVoiceSummary = null;

  async function test(id, name, fn) {
    try {
      const outcome = await fn();
      if (outcome && outcome.skipped) {
        results.push({ id, name, status: "SKIP", note: outcome.reason || "" });
      } else {
        results.push({ id, name, status: "PASS" });
      }
    } catch (err) {
      results.push({ id, name, status: "FAIL", error: err.message });
    }
  }

  // TC-01, TC-02, TC-03: Tamil, Hindi, Malayalam -> Sarvam AI (saaras:v4)
  for (const [id, lang, expectedBcp] of [
    ["TC-01", "ta", "ta-IN"],
    ["TC-02", "hi", "hi-IN"],
    ["TC-03", "ml", "ml-IN"],
  ]) {
    await test(id, `${lang} routes directly to Sarvam AI (${expectedBcp})`, async () => {
      const calls = [];
      const win = loadTranslatorWithMockFetch(async (url, opts) => {
        calls.push({
          url,
          apiKey: opts.headers?.["api-subscription-key"],
          model: opts.body?.get?.("model"),
          langField: opts.body?.get?.("language_code"),
        });
        if (url.includes("api.sarvam.ai/speech-to-text")) {
          return jsonResp(200, { transcript: `sarvam-${lang}-ok` });
        }
        throw new Error(`Unexpected provider call: ${url}`);
      });

      const out = await win.TFAITranslator.transcribeSpeechWithRouting(
        createFakeAudioBlob(),
        lang
      );
      assert.strictEqual(out.provider, "sarvam");
      assert.strictEqual(out.text, `sarvam-${lang}-ok`);
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].apiKey, "test-sarvam-key");
      assert.strictEqual(calls[0].model, "saaras:v4");
      assert.strictEqual(calls[0].langField, expectedBcp);
    });
  }

  // TC-04, TC-05: English, Japanese -> Google Flash (gemini-3.5-flash-lite with AQ. key)
  for (const [id, lang, expectedBcp] of [
    ["TC-04", "en", "en-US"],
    ["TC-05", "ja", "ja-JP"],
  ]) {
    await test(id, `${lang} routes directly to Google Flash (${expectedBcp})`, async () => {
      const calls = [];
      const win = loadTranslatorWithMockFetch(async (url, opts) => {
        const parsed = JSON.parse(opts.body);
        calls.push({
          url,
          apiKey: opts.headers?.["x-goog-api-key"],
          prompt: parsed?.contents?.[0]?.parts?.[0]?.text || "",
          hasAudio: Boolean(parsed?.contents?.[0]?.parts?.[1]?.inline_data?.data),
        });
        if (
          url.includes(
            "generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
          )
        ) {
          return geminiTextResp(`flash-${lang}-ok`);
        }
        throw new Error(`Unexpected provider call: ${url}`);
      });

      const out = await win.TFAITranslator.transcribeSpeechWithRouting(
        createFakeAudioBlob(),
        lang
      );
      assert.strictEqual(out.provider, "google-flash (gemini-3.5-flash-lite)");
      assert.strictEqual(out.text, `flash-${lang}-ok`);
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].apiKey, "AQ.test-gemini-flash-key");
      assert.ok(calls[0].prompt.includes(expectedBcp));
      assert.strictEqual(calls[0].hasAudio, true);
    });
  }

  // TC-06: Sarvam limit (429) -> Auto-switch to Google Flash
  await test("TC-06", "Sarvam 429 limit auto-switches to Google Flash", async () => {
    const calledUrls = [];
    const win = loadTranslatorWithMockFetch(async (url) => {
      calledUrls.push(url);
      if (url.includes("api.sarvam.ai")) {
        return jsonResp(429, { error: "Rate limit exceeded" });
      }
      if (url.includes("gemini-3.5-flash-lite:generateContent")) {
        return geminiTextResp("google-flash-took-over");
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const out = await win.TFAITranslator.transcribeSpeechWithRouting(
      createFakeAudioBlob(),
      "ta"
    );
    assert.strictEqual(out.provider, "google-flash (gemini-3.5-flash-lite)");
    assert.strictEqual(out.text, "google-flash-took-over");
    assert.strictEqual(calledUrls.length, 2);
    assert.ok(win.TFSttDebug.getStatus().sarvam.coolingDownSec > 0);
  });

  // TC-07: Primary Google Flash (3.5-flash-lite) 429 -> Fallback Google Flash (3.8-flash)
  await test("TC-07", "Flash-Lite 429 falls back to Gemini 3.8 Flash before Whisper", async () => {
    const calledUrls = [];
    const win = loadTranslatorWithMockFetch(async (url) => {
      calledUrls.push(url);
      if (url.includes("gemini-3.5-flash-lite:generateContent")) {
        return jsonResp(429, { error: { status: "RESOURCE_EXHAUSTED" } });
      }
      if (url.includes("gemini-3.8-flash:generateContent")) {
        return geminiTextResp("flash-3.8-backup-ok");
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const out = await win.TFAITranslator.transcribeSpeechWithRouting(
      createFakeAudioBlob(),
      "en"
    );
    assert.strictEqual(out.provider, "google-flash (gemini-3.8-flash)");
    assert.strictEqual(out.text, "flash-3.8-backup-ok");
    assert.strictEqual(calledUrls.length, 2);
  });

  // TC-08: Sarvam (402) + Both Google Flash models (429) -> Auto-switch to Whisper AI
  await test("TC-08", "Sarvam + Google Flash limits auto-switch to Whisper AI", async () => {
    const calledUrls = [];
    const win = loadTranslatorWithMockFetch(async (url) => {
      calledUrls.push(url);
      if (url.includes("api.sarvam.ai")) {
        return jsonResp(402, { error: "Insufficient credits" });
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        return jsonResp(429, { error: { status: "RESOURCE_EXHAUSTED" } });
      }
      if (url.includes("api.groq.com/openai/v1/audio/transcriptions")) {
        return jsonResp(200, { text: "whisper-final-fallback" });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const out = await win.TFAITranslator.transcribeSpeechWithRouting(
      createFakeAudioBlob(),
      "ml"
    );
    assert.strictEqual(out.provider, "whisper");
    assert.strictEqual(out.text, "whisper-final-fallback");
    assert.strictEqual(calledUrls.length, 4);
    assert.ok(win.TFSttDebug.getStatus().google.coolingDownSec > 0);
  });

  // TC-09: Both Google Flash models (429) on Japanese -> Auto-switch to Whisper AI
  await test("TC-09", "Google Flash 429 on Japanese auto-switches to Whisper AI", async () => {
    const calledUrls = [];
    const win = loadTranslatorWithMockFetch(async (url) => {
      calledUrls.push(url);
      if (url.includes("generativelanguage.googleapis.com")) {
        return jsonResp(429, { error: { status: "RESOURCE_EXHAUSTED" } });
      }
      if (url.includes("api.groq.com/openai/v1/audio/transcriptions")) {
        return jsonResp(200, { text: "こんにちは" });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const out = await win.TFAITranslator.transcribeSpeechWithRouting(
      createFakeAudioBlob(),
      "ja"
    );
    assert.strictEqual(out.provider, "whisper");
    assert.strictEqual(out.text, "こんにちは");
    assert.strictEqual(calledUrls.length, 3);
  });

  // TC-10: Cooldown skips exhausted Sarvam immediately without retrying network call
  await test("TC-10", "Cooldown skips exhausted Sarvam on subsequent Indic call", async () => {
    let sarvamCalls = 0;
    const win = loadTranslatorWithMockFetch(async (url) => {
      if (url.includes("api.sarvam.ai")) {
        sarvamCalls += 1;
        return jsonResp(429, { error: "Rate limit exceeded" });
      }
      if (url.includes("gemini-3.5-flash-lite:generateContent")) {
        return geminiTextResp("fast-skip-ok");
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    await win.TFAITranslator.transcribeSpeechWithRouting(createFakeAudioBlob(), "hi");
    const second = await win.TFAITranslator.transcribeSpeechWithRouting(
      createFakeAudioBlob(),
      "ta"
    );
    assert.strictEqual(sarvamCalls, 1);
    assert.strictEqual(second.provider, "google-flash (gemini-3.5-flash-lite)");
  });

  // TC-11: Short spoken words (750 bytes) are accepted (not dropped by 1000-byte cutoff)
  await test("TC-11", "Short speech clip (750 bytes) is transcribed instead of dropped", async () => {
    const win = loadTranslatorWithMockFetch(async (url) => {
      if (url.includes("gemini-3.5-flash-lite:generateContent")) {
        return geminiTextResp("Hello");
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const out = await win.TFAITranslator.transcribeSpeechWithRouting(
      createFakeAudioBlob(750),
      "en"
    );
    assert.strictEqual(out.provider, "google-flash (gemini-3.5-flash-lite)");
    assert.strictEqual(out.text, "Hello");
  });

  // TC-12: TFSttDebug status & simulateLimit controls reflect AQ. Flash config
  await test("TC-12", "TFSttDebug reports configured status and simulated failovers", async () => {
    const win = loadTranslatorWithMockFetch(async (url) => {
      if (url.includes("api.groq.com/openai/v1/audio/transcriptions")) {
        return jsonResp(200, { text: "simulated-whisper-ok" });
      }
      throw new Error(`Should have skipped simulated providers: ${url}`);
    });

    const status = win.TFSttDebug.getStatus();
    assert.strictEqual(status.sarvam.configured, true);
    assert.strictEqual(status.google.configured, true);
    assert.strictEqual(status.google.mode, "gemini-3.5-flash-lite");
    assert.strictEqual(status.whisper.configured, true);

    win.TFSttDebug.simulateLimit("sarvam", true);
    win.TFSttDebug.simulateLimit("google", true);
    const out = await win.TFAITranslator.transcribeSpeechWithRouting(
      createFakeAudioBlob(),
      "ta"
    );
    assert.strictEqual(out.provider, "whisper");
    assert.strictEqual(out.text, "simulated-whisper-ok");

    win.TFSttDebug.resetAllLimits();
    assert.strictEqual(win.TFSttDebug.getStatus().sarvam.simulatedLimit, false);
    assert.strictEqual(win.TFSttDebug.getStatus().google.simulatedLimit, false);
  });

  // TC-13: Multi-language translation (OPUS-MT en->ta, Groq ta->ja, Gemini Flash backup on Groq 429)
  await test("TC-13", "Translation uses OPUS-MT (en->ta), Groq (ta->ja), and Flash backup on Groq 429", async () => {
    let groqFailMode = false;
    const win = loadTranslatorWithMockFetch(async (url) => {
      if (
        url.includes("router.huggingface.co/hf-inference/models/Helsinki-NLP/opus-mt-en-dra")
      ) {
        return jsonResp(200, [{ translation_text: "வணக்கம்" }]);
      }
      if (url.includes("api.groq.com/openai/v1/chat/completions")) {
        if (groqFailMode) return jsonResp(429, { error: "rate_limit_exceeded" });
        return jsonResp(200, {
          choices: [{ message: { content: "こんにちは" } }],
        });
      }
      if (
        url.includes(
          "generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
        )
      ) {
        return geminiTextResp("नमस्ते");
      }
      throw new Error(`Unexpected translation URL: ${url}`);
    });

    const taOut = await win.TFAITranslator.translateWithOpusMT("Hello", "en", "ta");
    assert.strictEqual(taOut, "வணக்கம்");

    const jaOut = await win.TFAITranslator.translateWithOpusMT("வணக்கம்", "ta", "ja");
    assert.strictEqual(jaOut, "こんにちは");

    groqFailMode = true;
    const hiOut = await win.TFAITranslator.translateWithOpusMT("Hello", "en", "hi");
    assert.strictEqual(hiOut, "नमस्ते");
  });

  // TC-14: Voice Clone create & re-record cleanup route through sarvamVoiceProxyUrl
  await test("TC-14", "Voice Clone create & old-slot delete route through sarvamVoiceProxyUrl", async () => {
    const calls = [];
    const win = loadTranslatorWithMockFetch(
      async (url, opts) => {
        calls.push({
          url,
          method: opts.method || "GET",
          apiKey: opts.headers?.["api-subscription-key"],
          voiceName: opts.body?.get?.("name") || "",
          lang: opts.body?.get?.("language") || "",
        });
        if (url === `${VOICE_PROXY_URL}/voices/create` && opts.method === "POST") {
          return jsonResp(200, {
            data: { voice_id: "svc-new-user-123", reference_text: "ok" },
          });
        }
        if (
          url === `${VOICE_PROXY_URL}/voices/delete/svc-old-user-001` &&
          opts.method === "DELETE"
        ) {
          return jsonResp(200, { deleted: true });
        }
        throw new Error(`Unexpected voice clone URL: ${opts.method} ${url}`);
      },
      { sarvamVoiceProxyUrl: VOICE_PROXY_URL }
    );

    const created = await win.TFAITranslator.createSarvamVoiceClone(
      createFakeAudioBlob(4096),
      {
        name: "Abin Raj u12345",
        language: "ta-IN",
        gender: "male",
        previousVoiceId: "svc-old-user-001",
      }
    );

    // Allow background previous-voice delete promise to fire
    await new Promise((resolve) => setTimeout(resolve, 15));

    assert.strictEqual(created.voiceId, "svc-new-user-123");
    assert.strictEqual(created.language, "ta-IN");
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(calls[0].url, `${VOICE_PROXY_URL}/voices/create`);
    assert.strictEqual(calls[0].voiceName, "Abin Raj u12345");
    assert.strictEqual(calls[0].apiKey, "test-sarvam-key");
    assert.strictEqual(calls[1].method, "DELETE");
    assert.strictEqual(calls[1].url, `${VOICE_PROXY_URL}/voices/delete/svc-old-user-001`);
  });

  // TC-15: Setting sarvamVoiceProxyUrl does not alter standard STT routing
  await test("TC-15", "sarvamVoiceProxyUrl isolates Voice Clone without affecting STT routing", async () => {
    const calledUrls = [];
    const win = loadTranslatorWithMockFetch(
      async (url) => {
        calledUrls.push(url);
        if (url.includes("api.sarvam.ai/speech-to-text")) {
          return jsonResp(200, { transcript: "stt-unchanged-ok" });
        }
        throw new Error(`STT should stay on api.sarvam.ai, got: ${url}`);
      },
      { sarvamVoiceProxyUrl: VOICE_PROXY_URL }
    );

    const stt = await win.TFAITranslator.transcribeSpeechWithRouting(
      createFakeAudioBlob(),
      "ta"
    );
    assert.strictEqual(stt.provider, "sarvam");
    assert.strictEqual(stt.text, "stt-unchanged-ok");
    assert.strictEqual(calledUrls.length, 1);
  });

  // TC-16: Live Proxy Control Access — Allowed origins pass CORS preflight (204)
  await test("TC-16", `Live Proxy CORS allows authorized origins (${VOICE_PROXY_URL})`, async () => {
    if (SKIP_LIVE) return { skipped: true, reason: "--offline flag set" };

    const allowedOrigins = [
      "https://tf-studio-a8bb0.web.app",
      "http://localhost:5500",
    ];

    for (const origin of allowedOrigins) {
      const res = await fetch(`${VOICE_PROXY_URL}/voices/create`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "Content-Type, api-subscription-key",
        },
      });
      assert.strictEqual(
        res.status,
        204,
        `Expected 204 for allowed origin ${origin}, got ${res.status}`
      );
      assert.strictEqual(
        res.headers.get("access-control-allow-origin"),
        origin,
        `CORS header mismatch for ${origin}`
      );
    }
  });

  // TC-17: Live Proxy Control Access — Unauthorized origins (403) & non-/voices routes (404) blocked
  await test("TC-17", "Live Proxy blocks unauthorized origins (403) and disallowed routes (404)", async () => {
    if (SKIP_LIVE) return { skipped: true, reason: "--offline flag set" };

    const blockedOriginRes = await fetch(`${VOICE_PROXY_URL}/voices`, {
      method: "OPTIONS",
      headers: { Origin: "https://unauthorized-site.example" },
    });
    assert.strictEqual(
      blockedOriginRes.status,
      403,
      `Expected 403 for unauthorized origin, got ${blockedOriginRes.status}`
    );

    const blockedRouteRes = await fetch(`${VOICE_PROXY_URL}/speech-to-text`, {
      method: "GET",
      headers: { Origin: "https://tf-studio-a8bb0.web.app" },
    });
    assert.strictEqual(
      blockedRouteRes.status,
      404,
      `Expected 404 for disallowed route /speech-to-text, got ${blockedRouteRes.status}`
    );
  });

  // TC-18: Live Sarvam Voice Clone Inventory — Count + User Names via Proxy
  await test("TC-18", "Live Proxy lists created voice clone count & user names", async () => {
    if (SKIP_LIVE) return { skipped: true, reason: "--offline flag set" };

    const headers = { Origin: "https://tf-studio-a8bb0.web.app" };
    if (LIVE_SARVAM_KEY) {
      headers["api-subscription-key"] = LIVE_SARVAM_KEY;
    }

    const res = await fetch(`${VOICE_PROXY_URL}/voices`, {
      method: "GET",
      headers,
    });

    if (res.status === 401 && !LIVE_SARVAM_KEY) {
      return {
        skipped: true,
        reason:
          "Pass --sarvam-key=YOUR_KEY (or set SARVAM_API_KEY in Worker Secrets) to list live cloned users",
      };
    }

    assert.strictEqual(
      res.ok,
      true,
      `Proxy GET /voices failed with HTTP ${res.status}`
    );

    const payload = await res.json();
    const voices = extractVoiceList(payload);

    liveVoiceSummary = {
      count: voices.length,
      voices: voices.map((v, index) => ({
        "#": index + 1,
        userName: v?.name || v?.voice_name || "Unnamed User",
        voiceId: v?.voice_id || v?.id || "-",
        language: v?.language || v?.language_code || "-",
        gender: v?.gender || "-",
        status: v?.status || v?.state || "ready",
      })),
    };
  });

  // Print 1-based table (#1 to #18) + explicit summary
  const formattedTable = {};
  results.forEach((r, idx) => {
    formattedTable[`#${idx + 1}`] = {
      id: r.id,
      status: r.status,
      name: r.name,
      ...(r.note ? { note: r.note } : {}),
      ...(r.error ? { error: r.error } : {}),
    };
  });

  console.table(formattedTable);

  if (liveVoiceSummary) {
    console.log(
      `\nVoice Clones Created on Sarvam (${VOICE_PROXY_URL}): ${liveVoiceSummary.count} user(s)`
    );
    if (liveVoiceSummary.voices.length > 0) {
      console.table(liveVoiceSummary.voices);
    } else {
      console.log("No cloned voices found in this Sarvam workspace yet.");
    }
  } else if (!SKIP_LIVE && !LIVE_SARVAM_KEY) {
    console.log(
      "\nTip: To print the live voice clone count & user names, run:\n  node test-stt-routing.js --sarvam-key=YOUR_SARVAM_API_KEY"
    );
  }

  const passed = results.filter((r) => r.status === "PASS").length;
  const skipped = results.filter((r) => r.status === "SKIP").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(
    `\nTotal: ${results.length} | Passed: ${passed} | Skipped: ${skipped} | Failed: ${failed}`
  );

  if (failed > 0) {
    process.exitCode = 1;
  }
}

runTests().catch((err) => {
  console.error("Test runner crashed:", err);
  process.exitCode = 1;
});