(function () {
  const DEFAULT_CONFIG = {
    hfApiToken: "",
    groqApiKey: "",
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

  function getConfig() {
    return { ...DEFAULT_CONFIG, ...(window.TF_AI_CONFIG || {}) };
  }

  function hasValidCredentials() {
    const cfg = getConfig();
    return Boolean(cfg.proxyBaseUrl || cfg.hfApiToken || cfg.groqApiKey);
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
        : "webm";

    return { cleanBlob, cleanMime, ext };
  }

  // --------------------------------------------------------------------------
  // 1. Whisper AI Speech-to-Text & Direct Tamil-Audio -> English Translation
  // --------------------------------------------------------------------------
  async function transcribeWithWhisper(audioBlob, sourceLang = "en") {
    const cfg = getConfig();
    if (!audioBlob || audioBlob.size < 1000) return "";

    const langCode = sourceLang === "ta" ? "ta" : "en";
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    const { cleanBlob, cleanMime, ext } = prepareAudioUpload(audioBlob);

    if (cfg.groqApiKey || proxyBase) {
      const groqUrl = proxyBase
        ? `${proxyBase}/groq/openai/v1/audio/transcriptions`
        : "https://api.groq.com/openai/v1/audio/transcriptions";

      // Use full whisper-large-v3 for Tamil accuracy; fast turbo model for English
      const modelId =
        langCode === "ta"
          ? cfg.whisperAccurateModel || "whisper-large-v3"
          : cfg.whisperModel || "whisper-large-v3-turbo";

      const formData = new FormData();
      formData.append("file", cleanBlob, `speech.${ext}`);
      formData.append("model", modelId);
      formData.append("language", langCode);
      formData.append("response_format", "json");
      formData.append("temperature", "0");

      const headers = {};
      if (cfg.groqApiKey && !proxyBase) {
        headers.Authorization = `Bearer ${cfg.groqApiKey}`;
      }

      try {
        const res = await fetch(groqUrl, {
          method: "POST",
          headers,
          body: formData,
        });

        if (res.ok) {
          const data = await res.json();
          return cleanTranscript(data?.text);
        }

        const errBody = await res.text().catch(() => "");
        console.warn(`[TF-AI] Groq Whisper (${modelId}) ${res.status}:`, errBody);
        if (!cfg.hfApiToken) {
          throw new Error(`WHISPER_ERROR_${res.status}: ${errBody}`);
        }
      } catch (err) {
        console.warn("[TF-AI] Groq Whisper failed, trying HF fallback:", err.message);
        if (!cfg.hfApiToken && !proxyBase) throw err;
      }
    }

    // Fallback: Hugging Face Serverless Whisper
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

  // Direct Speech-to-English Translation via Groq whisper-large-v3 (/audio/translations)
  async function translateAudioToEnglishWithWhisper(audioBlob) {
    const cfg = getConfig();
    if (!audioBlob || audioBlob.size < 1000) return "";
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    if (!cfg.groqApiKey && !proxyBase) return "";

    const { cleanBlob, ext } = prepareAudioUpload(audioBlob);
    const groqUrl = proxyBase
      ? `${proxyBase}/groq/openai/v1/audio/translations`
      : "https://api.groq.com/openai/v1/audio/translations";

    const formData = new FormData();
    formData.append("file", cleanBlob, `speech.${ext}`);
    formData.append("model", cfg.whisperAccurateModel || "whisper-large-v3");
    formData.append("response_format", "json");
    formData.append("temperature", "0");

    const headers = {};
    if (cfg.groqApiKey && !proxyBase) {
      headers.Authorization = `Bearer ${cfg.groqApiKey}`;
    }

    try {
      const res = await fetch(groqUrl, {
        method: "POST",
        headers,
        body: formData,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        console.warn(`[TF-AI] Groq Whisper Audio Translation ${res.status}:`, errBody);
        return "";
      }

      const data = await res.json();
      const translated = cleanTranscript(data?.text);
      if (translated) {
        console.info("[TF-AI] Engine: Whisper Large V3 Audio Translation (ta -> en)");
      }
      return translated;
    } catch (err) {
      console.warn("[TF-AI] Groq Whisper Audio Translation error:", err.message);
      return "";
    }
  }

  // --------------------------------------------------------------------------
  // 2. OPUS-MT (en -> ta) + Active Groq Models (ta <-> en) + MyMemory Backup
  // --------------------------------------------------------------------------
  const unavailableModelsUntil = new Map();

  function isModelCoolingDown(modelKey) {
    return Date.now() < (unavailableModelsUntil.get(modelKey) || 0);
  }

  function coolDownModel(modelKey, ms = 10 * 60 * 1000) {
    unavailableModelsUntil.set(modelKey, Date.now() + ms);
  }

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
          const errBody = await res.text().catch(() => "");
          console.warn(`[TF-AI] HF ${modelId} returned ${res.status}:`, errBody);
          if ([400, 401, 403, 404, 410, 422].includes(res.status)) {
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
    } catch (err) {
      console.warn(`[TF-AI] HF ${modelId} error:`, err.message);
      coolDownModel(modelId);
    }

    return "";
  }

  async function translateWithGroq(text, sourceLang, targetLang) {
    const cfg = getConfig();
    const proxyBase = cfg.proxyBaseUrl ? cfg.proxyBaseUrl.replace(/\/$/, "") : "";
    if (!cfg.groqApiKey && !proxyBase) return "";

    const groqUrl = proxyBase
      ? `${proxyBase}/groq/openai/v1/chat/completions`
      : "https://api.groq.com/openai/v1/chat/completions";

    const srcName = sourceLang === "ta" ? "Tamil" : "English";
    const tgtName = targetLang === "ta" ? "Tamil" : "English";

    const headers = { "Content-Type": "application/json" };
    if (cfg.groqApiKey && !proxyBase) {
      headers.Authorization = `Bearer ${cfg.groqApiKey}`;
    }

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
            content: `You are a real-time voice call translator. Translate the user's ${srcName} speech (including colloquial Tamil or Tanglish) into natural, accurate spoken ${tgtName}. Output ONLY the translated ${tgtName} sentence with no quotes, tags, or explanations.`,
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

      try {
        const res = await fetch(groqUrl, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });

        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          console.warn(`[TF-AI] Groq (${modelId}) ${res.status}:`, errBody);
          if ([400, 403, 404].includes(res.status)) {
            coolDownModel(modelId);
          }
          continue;
        }

        const data = await res.json();
        const raw = String(data?.choices?.[0]?.message?.content || "")
          .replace(/<think>[\s\S]*?<\/think>/gi, "")
          .trim()
          .replace(/^["']|["']$/g, "");

        if (raw) {
          console.info(`[TF-AI] Engine: Groq (${modelId})`);
          return raw;
        }
      } catch (err) {
        console.warn(`[TF-AI] Groq (${modelId}) network error:`, err.message);
      }
    }

    return "";
  }

  async function translateWithMyMemoryFallback(text, sourceLang, targetLang) {
    try {
      const langPair = `${sourceLang === "ta" ? "ta" : "en"}|${targetLang === "ta" ? "ta" : "en"}`;
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(langPair)}`;
      const res = await fetch(url);
      if (!res.ok) return "";
      const data = await res.json();
      const translated = String(data?.responseData?.translatedText || "").trim();
      if (!translated || translated.toUpperCase().includes("MYMEMORY WARNING")) return "";
      console.info("[TF-AI] Engine: MyMemory fallback");
      return translated;
    } catch {
      return "";
    }
  }

  async function translateWithOpusMT(text, sourceLang = "en", targetLang = "ta") {
    const clean = String(text || "").trim();
    if (!clean) return "";
    if (sourceLang === targetLang) return clean;

    const isEnToTa = sourceLang === "en" && targetLang === "ta";

    // 1. OPUS-MT via HF Inference (currently deployed for English -> Tamil only)
    if (isEnToTa) {
      const opusResult = await callHfOpusEnToTa(clean);
      if (opusResult) {
        console.info("[TF-AI] Engine: OPUS-MT (Helsinki-NLP/opus-mt-en-dra)");
        return opusResult;
      }
    }

    // 2. Fast Groq public models (handles both Tamil -> English & English -> Tamil)
    const groqResult = await translateWithGroq(clean, sourceLang, targetLang);
    if (groqResult) return groqResult;

    // 3. Last-resort MyMemory fallback
    const mmResult = await translateWithMyMemoryFallback(clean, sourceLang, targetLang);
    if (mmResult) return mmResult;

    throw new Error("ALL_TRANSLATION_ENGINES_FAILED");
  }

  // --------------------------------------------------------------------------
  // 3. Shared AudioContext & Reliable Chrome/Mobile Web Speech Playback
  // --------------------------------------------------------------------------
  let sharedAudioCtx = null;
  let isSpeakingTTS = false;
  let speechQueue = [];
  let cachedVoices = [];
  let activeUtterance = null;
  let ttsSafetyTimer = null;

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
      // Reset any stalled synthesis state without queuing a hanging blank utterance
      if (!isSpeakingTTS) {
        window.speechSynthesis.cancel();
      }
      window.speechSynthesis.resume();
    } catch {
      // Ignore unlock errors
    }
  }

  function pickVoiceForLang(targetLang) {
    const voices = loadSpeechVoices();
    const prefix = targetLang === "ta" ? "ta" : "en";
    const preferredLocales =
      targetLang === "ta" ? ["ta-in", "ta"] : ["en-in", "en-us", "en-gb", "en"];

    // Prefer OS local voices first (Google remote voices frequently fail silently on Windows Chrome)
    const localVoices = voices.filter((v) => v.localService);
    for (const pool of [localVoices, voices]) {
      for (const loc of preferredLocales) {
        const match = pool.find((v) => v.lang?.toLowerCase() === loc);
        if (match) return match;
      }
      const prefixMatch = pool.find((v) => v.lang?.toLowerCase().startsWith(prefix));
      if (prefixMatch) return prefixMatch;
    }

    return null;
  }

  function finishCurrentUtterance() {
    clearTimeout(ttsSafetyTimer);
    ttsSafetyTimer = null;
    activeUtterance = null;
    setTimeout(() => {
      isSpeakingTTS = false;
      if (speechQueue.length === 0) {
        emitSpeakingState(false);
      }
      processSpeechQueue();
    }, 180);
  }

  function processSpeechQueue() {
    if (isSpeakingTTS || speechQueue.length === 0) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      speechQueue = [];
      return;
    }

    const next = speechQueue.shift();
    const utterance = new SpeechSynthesisUtterance(next.text);
    const voice = pickVoiceForLang(next.lang);

    utterance.lang = next.lang === "ta" ? "ta-IN" : "en-US";
    if (voice) utterance.voice = voice;
    utterance.rate = 1.0;
    utterance.pitch = 1;
    utterance.volume = 1;

    activeUtterance = utterance;
    isSpeakingTTS = true;
    emitSpeakingState(true);

    let finished = false;
    const onDone = (ev) => {
      if (finished) return;
      finished = true;
      if (ev?.type === "error" && ev.error !== "interrupted" && ev.error !== "canceled") {
        console.warn("[TF-AI] Web Speech playback error:", ev.error);
      }
      finishCurrentUtterance();
    };

    utterance.onstart = () => {
      console.info(
        `[TF-AI] Audio playing (${utterance.lang}, voice: ${voice?.name || "system default"}):`,
        next.text
      );
    };
    utterance.onend = onDone;
    utterance.onerror = onDone;

    clearTimeout(ttsSafetyTimer);
    ttsSafetyTimer = setTimeout(onDone, Math.max(5500, next.text.length * 150));

    try {
      // Clear any stuck Chromium queue before speaking
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
      window.speechSynthesis.resume();
      setTimeout(() => {
        if (!finished) {
          window.speechSynthesis.speak(utterance);
        }
      }, 40);
    } catch (err) {
      console.warn("[TF-AI] speechSynthesis.speak failed:", err);
      onDone();
    }
  }

  function speakTranslatedText(text, targetLang = "en") {
    const clean = String(text || "").trim();
    if (!clean) return;
    if (speechQueue.length >= 3) {
      speechQueue = speechQueue.slice(-1);
    }
    speechQueue.push({ text: clean, lang: targetLang === "ta" ? "ta" : "en" });
    processSpeechQueue();
  }

  function cancelSpeech() {
    clearTimeout(ttsSafetyTimer);
    ttsSafetyTimer = null;
    activeUtterance = null;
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
      console.warn("[TF-AI] Voice capture unavailable.");
      return { stop: () => {} };
    }

    const audioOnlyStream = new MediaStream([rawAudioTrack]);

    const resumeCtx = () => {
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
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

    const SPEECH_RMS_THRESHOLD = 0.015;
    const SILENCE_STOP_MS = 950;
    const MAX_CHUNK_MS = 7000;
    const MIN_SPEECH_MS = 500;

    function startSegment() {
      if (stopped || recorder) return;
      chunks = [];
      try {
        recorder = mimeType
          ? new MediaRecorder(audioOnlyStream, { mimeType })
          : new MediaRecorder(audioOnlyStream);
      } catch (err) {
        console.warn("[TF-AI] MediaRecorder init failed:", err);
        recorder = null;
        return;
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
        if (!stopped && duration >= MIN_SPEECH_MS && blob.size > 1000) {
          console.info(`[TF-AI] Captured speech clip (${duration}ms, ${blob.size} bytes)`);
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
        if (!recorder) {
          startSegment();
        } else if (now - speechStartedAt >= MAX_CHUNK_MS) {
          stopSegment();
        }
      } else if (recorder && now - lastVoiceAt >= SILENCE_STOP_MS) {
        stopSegment();
      }
    }, 85);

    console.info("[TF-AI] Voice capture pipeline active.");

    return {
      stop() {
        stopped = true;
        clearInterval(pollInterval);
        window.removeEventListener("pointerdown", resumeCtx);
        window.removeEventListener("keydown", resumeCtx);
        stopSegment();
        try {
          source.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      },
    };
  }

  window.TFTestAITranslate = async (
    text = "வணக்கம், எல்லாம் நல்லா இருக்கீங்களா",
    from = "ta",
    to = "en"
  ) => {
    unlockSpeech();
    const out = await translateWithOpusMT(text, from, to);
    console.info(`[TF-AI TEST] (${from} -> ${to}):`, out);
    speakTranslatedText(out, to);
    return out;
  };

  window.TFAITranslator = {
    hasValidCredentials,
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