const fs = require("fs");
const path = require("path");

// Load key=value pairs from root .env
const envPath = path.join(__dirname, ".env");
const envVars = {};

if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx > 0) {
        const key = trimmed.slice(0, eqIdx).trim();
        const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
        envVars[key] = val;
      }
    });
}

const aiConfigContent = `window.TF_AI_CONFIG = {
  hfApiToken: ${JSON.stringify(envVars.HF_API_TOKEN || "")},
  groqApiKey: ${JSON.stringify(envVars.GROQ_API_KEY || "")},
  proxyBaseUrl: ${JSON.stringify(envVars.AI_PROXY_URL || "")},
  whisperModel: "whisper-large-v3-turbo",
  hfWhisperModel: "openai/whisper-large-v3-turbo",
  opusEnToTaModel: "Helsinki-NLP/opus-mt-en-dra",
  opusTaToEnModel: "Helsinki-NLP/opus-mt-dra-en"
};
`;

fs.writeFileSync(
  path.join(__dirname, "Front-End", "Public", "ai-config.js"),
  aiConfigContent,
  "utf8"
);

console.log("Generated Front-End/Public/ai-config.js");