const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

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
      geminiApiKey: "AQ.test-gemini-flash-key",
      geminiSttModel: "gemini-3.5-flash-lite",
      geminiFallbackSttModel: "gemini-3.8-flash",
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
    btoa: (str) => Buffer.from(str, "binary").toString("base64"),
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

async function runTests() {
  const results = [];

  async function test(id, name, fn) {
    try {
      await fn();
      results.push({ id, name, status: "PASS" });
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
        if (url.includes("generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent")) {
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
    // 1 Sarvam + 2 Google Flash models + 1 Groq Whisper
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
    // 2 Google Flash models + 1 Groq Whisper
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
      if (url.includes("router.huggingface.co/hf-inference/models/Helsinki-NLP/opus-mt-en-dra")) {
        return jsonResp(200, [{ translation_text: "வணக்கம்" }]);
      }
      if (url.includes("api.groq.com/openai/v1/chat/completions")) {
        if (groqFailMode) return jsonResp(429, { error: "rate_limit_exceeded" });
        return jsonResp(200, {
          choices: [{ message: { content: "こんにちは" } }],
        });
      }
      if (url.includes("generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent")) {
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

  console.table(results);
  const failed = results.filter((r) => r.status === "FAIL");
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

runTests();