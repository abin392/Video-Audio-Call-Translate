import { auth, db } from "./firebase-config.js";
import {
  onAuthStateChanged,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  onSnapshot,
  setDoc,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

let currentAdminEmail = "";

const API_PROVIDER_DEFS = [
  {
    key: "sarvam",
    name: "Sarvam AI",
    models: "Saaras v4 STT · Bulbul v3 TTS · Instant Voice Clone",
    gpuLabel: "GPU Inference · 12h",
    defaultNote: "₹100 Free Credit Pool · 50 Voice Slots",
    firestoreField: "sarvamApiKey",
    placeholder: "sk_...",
    hint: "Updates appConfig/runtimeKeys.sarvamApiKey and resets Limit Completed status.",
    extractKey: (cfg) => cfg?.sarvamApiKey || "",
  },
  {
    key: "gemini",
    name: "Google Gemini Flash",
    models: "gemini-3.5-flash-lite · gemini-3.8-flash",
    gpuLabel: "Cloud TPU / GPU · 12h",
    defaultNote: "Primary EN/JA STT + Indic Fallback",
    firestoreField: "geminiApiKey",
    placeholder: "AQ... or AIza...",
    hint: "Updates appConfig/runtimeKeys.geminiApiKey and resets Limit Completed status.",
    extractKey: (cfg) => cfg?.geminiApiKey || "",
  },
  {
    key: "groq",
    name: "Groq Whisper & LLM",
    models: "whisper-large-v3-turbo · Multi-language Translation",
    gpuLabel: "LPU / GPU Compute · 12h",
    defaultNote: "Final STT Failover + Fast Translation",
    firestoreField: "groqApiKey",
    supportsMultiple: true,
    placeholder: "gsk_... (separate multiple keys with commas)",
    hint: "Updates both groqApiKey and groqApiKeys[] in appConfig/runtimeKeys.",
    extractKey: (cfg) => {
      if (Array.isArray(cfg?.groqApiKeys) && cfg.groqApiKeys.length > 0) {
        return `${cfg.groqApiKeys[0]} (${cfg.groqApiKeys.length} keys)`;
      }
      return cfg?.groqApiKey || "";
    },
  },
  {
    key: "huggingface",
    name: "Hugging Face OPUS-MT",
    models: "Helsinki-NLP/opus-mt-en-dra · Whisper Backup",
    gpuLabel: "Inference GPU · 12h",
    defaultNote: "EN → TA Neural Translation",
    firestoreField: "hfApiToken",
    placeholder: "hf_...",
    hint: "Updates appConfig/runtimeKeys.hfApiToken and resets Limit Completed status.",
    extractKey: (cfg) => cfg?.hfApiToken || "",
  },
];

// DOM References
const adminAuthGate = document.getElementById("adminAuthGate");
const adminGateText = document.getElementById("adminGateText");
const adminAppShell = document.getElementById("adminAppShell");
const adminProfileWrap = document.getElementById("adminProfileWrap");
const adminProfileBtn = document.getElementById("adminProfileBtn");
const adminProfileDropdown = document.getElementById("adminProfileDropdown");
const adminNavAvatar = document.getElementById("adminNavAvatar");
const adminNavName = document.getElementById("adminNavName");
const adminDropAvatar = document.getElementById("adminDropAvatar");
const adminDropName = document.getElementById("adminDropName");
const adminDropEmail = document.getElementById("adminDropEmail");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");

const kpiTotalUsers = document.getElementById("kpiTotalUsers");
const kpiUsersSub = document.getElementById("kpiUsersSub");
const kpiNewUsers7d = document.getElementById("kpiNewUsers7d");
const kpiNewUsers30d = document.getElementById("kpiNewUsers30d");
const kpiGrowthPct = document.getElementById("kpiGrowthPct");
const kpiLimitReachedCount = document.getElementById("kpiLimitReachedCount");
const kpiApiHealthChip = document.getElementById("kpiApiHealthChip");
const kpiApiCallsSub = document.getElementById("kpiApiCallsSub");
const kpiVoiceClonesCount = document.getElementById("kpiVoiceClonesCount");
const kpiEligibleEmailsSub = document.getElementById("kpiEligibleEmailsSub");

const rangeButtons = Array.from(document.querySelectorAll(".range-btn"));
const userGrowthCanvas = document.getElementById("userGrowthCanvas");
const apiCardsGrid = document.getElementById("apiCardsGrid");
const resetAllLimitsBtn = document.getElementById("resetAllLimitsBtn");

const addEligibleEmailForm = document.getElementById("addEligibleEmailForm");
const eligibleEmailInput = document.getElementById("eligibleEmailInput");
const addEligibleEmailBtn = document.getElementById("addEligibleEmailBtn");
const eligibleEmailFeedback = document.getElementById("eligibleEmailFeedback");
const eligibleCountBadge = document.getElementById("eligibleCountBadge");
const eligibleEmailList = document.getElementById("eligibleEmailList");
const createdClonesCountBadge = document.getElementById("createdClonesCountBadge");
const clonedUsersGrid = document.getElementById("clonedUsersGrid");

const changeApiKeyModal = document.getElementById("changeApiKeyModal");
const changeKeyTitle = document.getElementById("changeKeyTitle");
const changeKeyCurrentMask = document.getElementById("changeKeyCurrentMask");
const changeApiKeyForm = document.getElementById("changeApiKeyForm");
const changeKeyProvider = document.getElementById("changeKeyProvider");
const newApiKeyInput = document.getElementById("newApiKeyInput");
const toggleKeyVisibilityBtn = document.getElementById("toggleKeyVisibilityBtn");
const changeKeyHint = document.getElementById("changeKeyHint");
const changeKeyError = document.getElementById("changeKeyError");
const saveNewApiKeyBtn = document.getElementById("saveNewApiKeyBtn");
const closeChangeKeyModal = document.getElementById("closeChangeKeyModal");
const cancelChangeKeyBtn = document.getElementById("cancelChangeKeyBtn");
const adminToast = document.getElementById("adminToast");

// State
let allUsers = [];
let runtimeKeysData = {};
let apiUsageData = {};
let allowedCloneEmails = [];
let activeChartRange = "7d";
let growthChartInstance = null;
let unsubscribers = [];
let toastTimer = null;

function showToast(msg) {
  if (!adminToast) return;
  adminToast.textContent = msg;
  adminToast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => adminToast.classList.remove("is-visible"), 2600);
}

function getInitials(name, email) {
  const src = String(name || email || "TF").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function renderAvatar(el, photoURL, name, email) {
  if (!el) return;
  el.innerHTML = "";
  if (photoURL) {
    const img = document.createElement("img");
    img.src = photoURL;
    img.alt = name || "User";
    img.referrerPolicy = "no-referrer";
    img.onerror = () => {
      el.textContent = getInitials(name, email);
    };
    el.appendChild(img);
  } else {
    el.textContent = getInitials(name, email);
  }
}

function maskApiKey(rawKey) {
  const clean = String(rawKey || "").trim();
  if (!clean) return "Not configured";
  const keyPart = clean.split(" ")[0];
  const suffixNote = clean.includes("(") ? ` ${clean.slice(clean.indexOf("("))}` : "";
  if (keyPart.length <= 8) return `••••${keyPart.slice(-3)}${suffixNote}`;
  return `${keyPart.slice(0, 4)}••••••${keyPart.slice(-4)}${suffixNote}`;
}

function parseTimestampMs(raw) {
  if (!raw) return null;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw?.toMillis === "function") return raw.toMillis();
  if (typeof raw?.seconds === "number") return raw.seconds * 1000;
  const parsed = Date.parse(String(raw));
  return Number.isNaN(parsed) ? null : parsed;
}

function formatRelativeTime(ms) {
  if (!ms) return "No activity yet";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ============================================================================
// 1. User Count & Real-Time Account Creation Growth Chart
// ============================================================================
function buildGrowthSeries(users, range) {
  const now = new Date();
  const labels = [];
  const dailyCounts = [];
  const cumulativeCounts = [];

  const datedUsers = users
    .map((u) => ({
      ...u,
      createdMs:
        parseTimestampMs(u.createdAt) ||
        parseTimestampMs(u.created_at) ||
        parseTimestampMs(u.joinedAt) ||
        parseTimestampMs(u.voiceCloneUpdatedAt) ||
        null,
    }))
    .filter((u) => u.createdMs !== null);

  const undatedCount = users.length - datedUsers.length;

  if (range === "monthly") {
    const monthBuckets = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthBuckets.push({
        year: d.getFullYear(),
        month: d.getMonth(),
        label: d.toLocaleDateString(undefined, { month: "short", year: "2-digit" }),
        startMs: d.getTime(),
        endMs: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime(),
        count: 0,
      });
    }

    let beforeWindow = undatedCount;
    datedUsers.forEach((u) => {
      if (u.createdMs < monthBuckets[0].startMs) {
        beforeWindow += 1;
        return;
      }
      const bucket = monthBuckets.find(
        (b) => u.createdMs >= b.startMs && u.createdMs < b.endMs
      );
      if (bucket) bucket.count += 1;
    });

    let running = beforeWindow;
    monthBuckets.forEach((b) => {
      running += b.count;
      labels.push(b.label);
      dailyCounts.push(b.count);
      cumulativeCounts.push(running);
    });
  } else {
    const days = range === "30d" ? 30 : 7;
    const dayBuckets = [];
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    for (let i = days - 1; i >= 0; i -= 1) {
      const d = new Date(todayStart.getTime() - i * 86400000);
      dayBuckets.push({
        label: d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        startMs: d.getTime(),
        endMs: d.getTime() + 86400000,
        count: 0,
      });
    }

    let beforeWindow = undatedCount;
    datedUsers.forEach((u) => {
      if (u.createdMs < dayBuckets[0].startMs) {
        beforeWindow += 1;
        return;
      }
      const bucket = dayBuckets.find(
        (b) => u.createdMs >= b.startMs && u.createdMs < b.endMs
      );
      if (bucket) bucket.count += 1;
    });

    let running = beforeWindow;
    dayBuckets.forEach((b) => {
      running += b.count;
      labels.push(b.label);
      dailyCounts.push(b.count);
      cumulativeCounts.push(running);
    });
  }

  return { labels, dailyCounts, cumulativeCounts };
}

function renderUserMetricsAndChart() {
  const nowMs = Date.now();
  const sevenDaysAgo = nowMs - 7 * 86400000;
  const thirtyDaysAgo = nowMs - 30 * 86400000;

  let new7d = 0;
  let new30d = 0;
  allUsers.forEach((u) => {
    const ms =
      parseTimestampMs(u.createdAt) ||
      parseTimestampMs(u.created_at) ||
      parseTimestampMs(u.joinedAt);
    if (ms && ms >= sevenDaysAgo) new7d += 1;
    if (ms && ms >= thirtyDaysAgo) new30d += 1;
  });

  if (kpiTotalUsers) kpiTotalUsers.textContent = String(allUsers.length);
  if (kpiUsersSub) {
    kpiUsersSub.textContent = `${allUsers.length} total account${allUsers.length === 1 ? "" : "s"} in Firestore`;
  }
  if (kpiNewUsers7d) kpiNewUsers7d.textContent = String(new7d);
  if (kpiNewUsers30d) kpiNewUsers30d.textContent = `${new30d} accounts in last 30 days`;
  if (kpiGrowthPct) kpiGrowthPct.textContent = `+${new7d} (7d)`;

  if (!userGrowthCanvas || typeof window.Chart === "undefined") return;

  const { labels, dailyCounts, cumulativeCounts } = buildGrowthSeries(
    allUsers,
    activeChartRange
  );

  if (growthChartInstance) {
    growthChartInstance.destroy();
  }

  const ctx = userGrowthCanvas.getContext("2d");
  const fillGrad = ctx.createLinearGradient(0, 0, 0, 270);
  fillGrad.addColorStop(0, "rgba(21, 195, 138, 0.34)");
  fillGrad.addColorStop(1, "rgba(21, 195, 138, 0.0)");

  growthChartInstance = new window.Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Total Users",
          data: cumulativeCounts,
          borderColor: "#15c38a",
          backgroundColor: fillGrad,
          fill: true,
          tension: 0.35,
          borderWidth: 2.5,
          pointRadius: 3,
          pointHoverRadius: 5,
          pointBackgroundColor: "#15c38a",
        },
        {
          label: "New Signups",
          data: dailyCounts,
          borderColor: "#38bdf8",
          backgroundColor: "rgba(56, 189, 248, 0.12)",
          fill: false,
          tension: 0.3,
          borderWidth: 2,
          borderDash: [4, 4],
          pointRadius: 2.5,
          pointBackgroundColor: "#38bdf8",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          labels: { color: "#cbd5e1", boxWidth: 12, font: { size: 12 } },
        },
        tooltip: {
          backgroundColor: "#0f172a",
          borderColor: "rgba(255,255,255,0.14)",
          borderWidth: 1,
          titleColor: "#f8fafc",
          bodyColor: "#cbd5e1",
        },
      },
      scales: {
        x: {
          grid: { color: "rgba(255,255,255,0.05)" },
          ticks: { color: "#94a3b8", maxRotation: 0 },
        },
        y: {
          beginAtZero: true,
          grid: { color: "rgba(255,255,255,0.05)" },
          ticks: { color: "#94a3b8", precision: 0 },
        },
      },
    },
  });
}

// ============================================================================
// 2. Real-Time API Key Status Cards (Active / Limit Completed + Key Rotation)
// ============================================================================
function formatUtcHourKey(dateObj) {
  const yyyy = dateObj.getUTCFullYear();
  const mm = String(dateObj.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dateObj.getUTCDate()).padStart(2, "0");
  const hh = String(dateObj.getUTCHours()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}-${hh}`;
}

function buildProviderHourlySeries(stats, hours = 12) {
  const now = new Date();
  const hourlyMap = stats?.hourly && typeof stats.hourly === "object" ? stats.hourly : {};
  const series = [];

  for (let i = hours - 1; i >= 0; i -= 1) {
    const slot = new Date(now.getTime() - i * 3600000);
    const key = formatUtcHourKey(slot);
    const count = Math.max(0, Number(hourlyMap[key] || 0));
    const localLabel = slot.toLocaleTimeString([], { hour: "numeric", hour12: true });
    series.push({ key, count, localLabel });
  }

  // Fallback for legacy activity recorded before hourly buckets were enabled
  const hasHourlyPoints = series.some((pt) => pt.count > 0);
  const lastUsedMs = parseTimestampMs(stats?.lastUsedAt);
  const legacyCount = Math.max(0, Number(stats?.requests || 0));
  if (!hasHourlyPoints && legacyCount > 0 && lastUsedMs) {
    const diffHours = Math.floor((Date.now() - lastUsedMs) / 3600000);
    if (diffHours >= 0 && diffHours < hours) {
      const idx = hours - 1 - diffHours;
      if (series[idx]) series[idx].count = legacyCount;
    }
  }

  return series;
}

function renderProviderGpuGraph(def, stats, { hasKey, limitReached }) {
  const series = buildProviderHourlySeries(stats, 12);
  const total12h = series.reduce((sum, pt) => sum + pt.count, 0);
  const peak = Math.max(1, ...series.map((pt) => pt.count));
  const lastLatencyMs = Number(stats?.lastLatencyMs || 0);

  const width = 280;
  const height = 54;
  const padX = 5;
  const padTop = 8;
  const padBottom = 6;
  const usableW = width - padX * 2;
  const usableH = height - padTop - padBottom;
  const baselineY = padTop + usableH;

  const points = series.map((pt, idx) => {
    const x = padX + (idx / Math.max(1, series.length - 1)) * usableW;
    const y = total12h > 0 ? baselineY - (pt.count / peak) * usableH : baselineY;
    return { ...pt, x, y };
  });

  let linePath = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i += 1) {
    const p0 = points[i - 1];
    const p1 = points[i];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    linePath += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }

  const lastPt = points[points.length - 1];
  const areaPath = `${linePath} L ${lastPt.x.toFixed(1)} ${baselineY.toFixed(1)} L ${points[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;

  const toneClass = !hasKey ? "is-idle" : limitReached ? "is-limit" : "is-active";
  const gradId = `gpuGrad-${def.key}`;
  const midLabel = series[Math.floor(series.length / 2)]?.localLabel || "6h ago";
  const telemetrySummary =
    total12h > 0
      ? `${total12h.toLocaleString()} req${lastLatencyMs > 0 ? ` · ${lastLatencyMs} ms` : ""}`
      : lastLatencyMs > 0
        ? `Idle · ${lastLatencyMs} ms`
        : "Idle";

  const hoverDots = points
    .map(
      (pt) => `
        <g class="api-gpu-point">
          <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="6" fill="transparent">
            <title>${escapeHtml(pt.localLabel)}: ${pt.count} request${pt.count === 1 ? "" : "s"}</title>
          </circle>
          ${
            pt.count > 0
              ? `<circle class="api-gpu-dot" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="2.2" />`
              : ""
          }
        </g>`
    )
    .join("");

  return `
    <div class="api-gpu-panel ${toneClass}" aria-label="${escapeHtml(def.name)} GPU graphic usage">
      <div class="api-gpu-head">
        <span class="api-gpu-title">
          <span class="api-gpu-dot-indicator" aria-hidden="true"></span>
          <span>${escapeHtml(def.gpuLabel || "GPU Usage · 12h")}</span>
        </span>
        <span class="api-gpu-telemetry">${escapeHtml(telemetrySummary)}</span>
      </div>

      <div class="api-gpu-chart-wrap">
        <svg class="api-gpu-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(def.name)} 12-hour compute activity">
          <defs>
            <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="currentColor" stop-opacity="0.28" />
              <stop offset="100%" stop-color="currentColor" stop-opacity="0.01" />
            </linearGradient>
          </defs>
          <line class="api-gpu-grid" x1="${padX}" y1="${(padTop + usableH * 0.35).toFixed(1)}" x2="${width - padX}" y2="${(padTop + usableH * 0.35).toFixed(1)}" />
          <line class="api-gpu-grid" x1="${padX}" y1="${baselineY.toFixed(1)}" x2="${width - padX}" y2="${baselineY.toFixed(1)}" />
          ${total12h > 0 ? `<path class="api-gpu-area" d="${areaPath}" fill="url(#${gradId})" />` : ""}
          <path class="api-gpu-line" d="${linePath}" />
          ${hoverDots}
          <circle class="api-gpu-live-node" cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="3" />
        </svg>
      </div>

      <div class="api-gpu-axis">
        <span>12h ago</span>
        <span>${escapeHtml(midLabel)}</span>
        <span>Now</span>
      </div>
    </div>
  `;
}

function renderApiUsageCards() {
  if (!apiCardsGrid) return;

  const providersMap = apiUsageData?.providers || {};
  let limitCompletedCount = 0;

  apiCardsGrid.innerHTML = API_PROVIDER_DEFS.map((def) => {
    const rawKey = def.extractKey(runtimeKeysData);
    const hasKey = Boolean(String(rawKey || "").trim());
    const stats = providersMap[def.key] || {};

    const limitReached = Boolean(stats.limitReached);
    const lastUsedMs = parseTimestampMs(stats.lastUsedAt);
    const lastErrorCode = stats.lastErrorCode || "";
    const lastErrorMsg = stats.lastErrorMsg || "";
    const quotaNote = stats.quotaNote || def.defaultNote;

    if (limitReached) limitCompletedCount += 1;

    let badgeClass = "is-active";
    let badgeText = "Active";
    if (!hasKey) {
      badgeClass = "is-missing";
      badgeText = "Key Missing";
    } else if (limitReached) {
      badgeClass = "is-limit";
      badgeText = "Limit Completed";
    }

    return `
      <article class="api-card ${limitReached ? "is-limit-completed" : ""}">
        <div class="api-card-head">
          <div>
            <h3 class="api-provider-name">${escapeHtml(def.name)}</h3>
            <p class="api-provider-models">${escapeHtml(def.models)}</p>
          </div>
          <span class="api-status-badge ${badgeClass}">${badgeText}</span>
        </div>

        <div class="api-key-meta">
          <span class="api-key-mask">${escapeHtml(maskApiKey(rawKey))}</span>
          <span>${escapeHtml(quotaNote)}</span>
        </div>

        <div class="api-metrics-row">
          <span>Status: <strong>${escapeHtml(badgeText)}</strong></span>
          <span>Last activity: ${escapeHtml(formatRelativeTime(lastUsedMs))}</span>
        </div>

        ${
          limitReached
            ? `<div class="api-error-banner">
                 Limit completed${lastErrorCode ? ` (HTTP ${escapeHtml(lastErrorCode)})` : ""}${
                 lastErrorMsg ? ` — ${escapeHtml(lastErrorMsg)}` : " — Backup AI failover active"
               }
               </div>`
            : ""
        }

        <div class="api-card-actions">
          ${
            limitReached
              ? `<button type="button" class="btn-outline-sm" data-action="reset-provider" data-provider="${def.key}">
                   Clear Limit Flag
                 </button>`
              : ""
          }
          <button type="button" class="btn-accent-sm" data-action="change-key" data-provider="${def.key}">
            Change API Key
          </button>
        </div>

        ${renderProviderGpuGraph(def, stats, { hasKey, limitReached })}
      </article>
    `;
  }).join("");

  if (kpiLimitReachedCount) {
    kpiLimitReachedCount.textContent = `${limitCompletedCount} / ${API_PROVIDER_DEFS.length}`;
  }
  if (kpiApiHealthChip) {
    kpiApiHealthChip.textContent =
      limitCompletedCount > 0 ? `${limitCompletedCount} At Limit` : "All Healthy";
    kpiApiHealthChip.classList.toggle("is-red", limitCompletedCount > 0);
    kpiApiHealthChip.classList.toggle("is-green", limitCompletedCount === 0);
  }
  if (kpiApiCallsSub) {
    kpiApiCallsSub.textContent =
      limitCompletedCount > 0
        ? `${limitCompletedCount} provider${limitCompletedCount === 1 ? "" : "s"} flagged Limit Completed`
        : "All 4 providers Active";
  }
}

async function clearProviderLimitFlag(providerKey) {
  const def = API_PROVIDER_DEFS.find((d) => d.key === providerKey);
  if (!def) return;
  try {
    await setDoc(
      doc(db, "appConfig", "apiUsageStatus"),
      {
        providers: {
          [providerKey]: {
            limitReached: false,
            lastErrorCode: "",
            lastErrorMsg: "",
            resetAt: Date.now(),
          },
        },
        updatedAt: Date.now(),
      },
      { merge: true }
    );
    showToast(`${def.name} status set back to Active.`);
  } catch (err) {
    console.error("Clear provider limit flag error:", err);
    showToast("Unable to clear limit flag. Check Firestore rules.");
  }
}

function openChangeApiKeyModal(providerKey) {
  const def = API_PROVIDER_DEFS.find((d) => d.key === providerKey);
  if (!def || !changeApiKeyModal) return;

  const rawKey = def.extractKey(runtimeKeysData);
  changeKeyProvider.value = providerKey;
  changeKeyTitle.textContent = `Change ${def.name} API Key`;
  changeKeyCurrentMask.textContent = `Current key: ${maskApiKey(rawKey)}`;
  newApiKeyInput.value = "";
  newApiKeyInput.type = "password";
  newApiKeyInput.placeholder = def.placeholder || "Paste new API key";
  if (toggleKeyVisibilityBtn) toggleKeyVisibilityBtn.textContent = "Show";
  if (changeKeyHint) changeKeyHint.textContent = def.hint || "";
  if (changeKeyError) changeKeyError.textContent = "";
  if (saveNewApiKeyBtn) {
    saveNewApiKeyBtn.disabled = false;
    saveNewApiKeyBtn.textContent = "Save API Key";
  }

  changeApiKeyModal.classList.add("is-visible");
  changeApiKeyModal.setAttribute("aria-hidden", "false");
  setTimeout(() => newApiKeyInput?.focus(), 60);
}

function closeChangeApiKeyModal() {
  if (!changeApiKeyModal) return;
  changeApiKeyModal.classList.remove("is-visible");
  changeApiKeyModal.setAttribute("aria-hidden", "true");
  if (newApiKeyInput) {
    newApiKeyInput.value = "";
    newApiKeyInput.type = "password";
  }
  if (changeKeyError) changeKeyError.textContent = "";
}

// ============================================================================
// 3. Premium Voice Clone Eligibility & Created Cloned Users Cards
// ============================================================================
function renderVoiceCloneSection() {
  const clonedUsers = allUsers.filter(
    (u) => Boolean(String(u.sarvamVoiceId || "").trim())
  );
  const clonedEmailSet = new Set(
    clonedUsers.map((u) => String(u.email || "").trim().toLowerCase()).filter(Boolean)
  );

  // Update KPI & badges
  if (kpiVoiceClonesCount) kpiVoiceClonesCount.textContent = String(clonedUsers.length);
  if (kpiEligibleEmailsSub) {
    kpiEligibleEmailsSub.textContent = `${allowedCloneEmails.length} eligible email account${
      allowedCloneEmails.length === 1 ? "" : "s"
    }`;
  }
  if (eligibleCountBadge) eligibleCountBadge.textContent = String(allowedCloneEmails.length);
  if (createdClonesCountBadge) {
    createdClonesCountBadge.textContent = `${clonedUsers.length} active`;
  }

  // Render Approved Eligible Emails List
  if (eligibleEmailList) {
    if (allowedCloneEmails.length === 0) {
      eligibleEmailList.innerHTML = `<div class="empty-state">No eligible user emails added yet. Add an email above to grant Voice Clone access.</div>`;
    } else {
      eligibleEmailList.innerHTML = allowedCloneEmails
        .map((email) => {
          const hasCloned = clonedEmailSet.has(email);
          const isAdminAccount = Boolean(currentAdminEmail && email === currentAdminEmail);
          return `
            <div class="eligible-row">
              <div class="eligible-email-info">
                <span class="eligible-email-text">${escapeHtml(email)}</span>
                <span class="eligible-email-state ${hasCloned ? "is-cloned" : ""}">
                  ${hasCloned ? "Voice clone created" : "Eligible · Waiting for user recording"}${
                    isAdminAccount ? " · Admin" : ""
                  }
                </span>
              </div>
              <button
                type="button"
                class="btn-danger-sm"
                data-action="remove-eligible-email"
                data-email="${escapeHtml(email)}"
              >
                Remove
              </button>
            </div>
          `;
        })
        .join("");
    }
  }

  // Render Already Created Cloned Users Detail Cards
  if (clonedUsersGrid) {
    if (clonedUsers.length === 0) {
      clonedUsersGrid.innerHTML = `<div class="empty-state">No users have created a Sarvam Voice Clone yet.</div>`;
    } else {
      clonedUsersGrid.innerHTML = clonedUsers
        .map((u) => {
          const name = u.username || u.fullName || u.email || "TF User";
          const email = u.email || "No email";
          const voiceId = String(u.sarvamVoiceId || "").trim();
          const lang = u.voiceCloneLang || "en-IN";
          const updated = formatRelativeTime(parseTimestampMs(u.voiceCloneUpdatedAt));
          const avatarHtml = u.photoURL
            ? `<img src="${escapeHtml(u.photoURL)}" alt="${escapeHtml(name)}" referrerpolicy="no-referrer" />`
            : escapeHtml(getInitials(name, email));

          return `
            <article class="clone-user-card">
              <div class="clone-user-top">
                <span class="admin-avatar">${avatarHtml}</span>
                <div class="clone-user-identity">
                  <h4 class="clone-user-name" title="${escapeHtml(name)}">${escapeHtml(name)}</h4>
                  <p class="clone-user-email" title="${escapeHtml(email)}">${escapeHtml(email)}</p>
                </div>
              </div>

              <div class="clone-meta-grid">
                <div class="clone-meta-item">
                  <span>Voice ID</span>
                  <strong title="${escapeHtml(voiceId)}">${escapeHtml(voiceId)}</strong>
                </div>
                <div class="clone-meta-item">
                  <span>Language · Updated</span>
                  <strong>${escapeHtml(lang)} · ${escapeHtml(updated)}</strong>
                </div>
              </div>

              <div class="clone-card-footer">
                <span class="clone-ready-tag">● Active Clone</span>
                <button
                  type="button"
                  class="btn-danger-sm"
                  data-action="revoke-user-clone"
                  data-doc-id="${escapeHtml(u._docId)}"
                  data-voice-id="${escapeHtml(voiceId)}"
                  data-user-name="${escapeHtml(name)}"
                >
                  Delete Clone
                </button>
              </div>
            </article>
          `;
        })
        .join("");
    }
  }
}

async function addEligibleEmail(rawEmail) {
  const email = String(rawEmail || "").trim().toLowerCase();
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailPattern.test(email)) {
    eligibleEmailFeedback.textContent = "Please enter a valid email address.";
    eligibleEmailFeedback.classList.add("is-error");
    return;
  }

  if (allowedCloneEmails.includes(email)) {
    eligibleEmailFeedback.textContent = `${email} is already eligible for Voice Cloning.`;
    eligibleEmailFeedback.classList.add("is-error");
    return;
  }

  addEligibleEmailBtn.disabled = true;
  try {
    await setDoc(
      doc(db, "appConfig", "voiceCloneAccess"),
      {
        allowedEmails: arrayUnion(email),
        updatedAt: Date.now(),
        updatedBy: currentAdminEmail || auth.currentUser?.email || "admin",
      },
      { merge: true }
    );
    eligibleEmailInput.value = "";
    eligibleEmailFeedback.textContent = `Enabled Voice Clone access for ${email}.`;
    eligibleEmailFeedback.classList.remove("is-error");
    showToast(`Added ${email} to Premium Voice Clone list.`);
  } catch (err) {
    console.error("Add eligible email error:", err);
    eligibleEmailFeedback.textContent = "Failed to add email. Check Firestore rules.";
    eligibleEmailFeedback.classList.add("is-error");
  } finally {
    addEligibleEmailBtn.disabled = false;
  }
}

async function removeEligibleEmail(email) {
  if (!email) return;
  try {
    await setDoc(
      doc(db, "appConfig", "voiceCloneAccess"),
      {
        allowedEmails: arrayRemove(email),
        updatedAt: Date.now(),
        updatedBy: currentAdminEmail || auth.currentUser?.email || "admin",
      },
      { merge: true }
    );
    showToast(`Removed ${email} from Voice Clone eligibility.`);
  } catch (err) {
    console.error("Remove eligible email error:", err);
    showToast("Unable to remove email right now.");
  }
}

async function revokeUserVoiceClone(docId, voiceId, userName) {
  const confirmed = window.confirm(
    `Permanently delete the voice clone for "${userName}" from Sarvam AI and Firestore?`
  );
  if (!confirmed) return;

  try {
    // Delete from Sarvam AI via Cloudflare proxy if configured
    const proxyBase = String(runtimeKeysData?.sarvamVoiceProxyUrl || "").trim().replace(/\/$/, "");
    const sarvamKey = String(runtimeKeysData?.sarvamApiKey || "").trim();
    if (proxyBase && voiceId) {
      const headers = {};
      if (sarvamKey) headers["api-subscription-key"] = sarvamKey;
      await fetch(`${proxyBase}/voices/delete/${encodeURIComponent(voiceId)}`, {
        method: "DELETE",
        headers,
      }).catch(() => {});
    }

    await updateDoc(doc(db, "users", docId), {
      sarvamVoiceId: "",
      voiceCloneUpdatedAt: null,
    });
    showToast(`Deleted voice clone for ${userName}.`);
  } catch (err) {
    console.error("Revoke user voice clone error:", err);
    showToast("Failed to delete voice clone.");
  }
}

// ============================================================================
// 4. Event Listeners & Real-Time Firestore Subscriptions
// ============================================================================
function handleListenerError(label, err) {
  console.error(`[TF Admin] Listener error (${label}):`, err);
  if (err?.code === "permission-denied") {
    showToast(`Permission denied on ${label}. Verify /admin/${currentAdminEmail} & publish Firestore rules.`);
  }
}

function startRealtimeListeners() {
  unsubscribers.forEach((fn) => fn());
  unsubscribers = [];

  // Users collection (User count, growth chart, cloned user cards)
  unsubscribers.push(
    onSnapshot(
      collection(db, "users"),
      (snap) => {
        allUsers = snap.docs.map((d) => ({ _docId: d.id, ...d.data() }));
        renderUserMetricsAndChart();
        renderVoiceCloneSection();
      },
      (err) => handleListenerError("users", err)
    )
  );

  // Runtime keys metadata (masked display only)
  unsubscribers.push(
    onSnapshot(
      doc(db, "appConfig", "runtimeKeys"),
      (snap) => {
        runtimeKeysData = snap.exists() ? snap.data() || {} : {};
        renderApiUsageCards();
      },
      (err) => handleListenerError("appConfig/runtimeKeys", err)
    )
  );

  // Real-time API usage & limit completed tracker
  unsubscribers.push(
    onSnapshot(
      doc(db, "appConfig", "apiUsageStatus"),
      (snap) => {
        apiUsageData = snap.exists() ? snap.data() || {} : {};
        renderApiUsageCards();
      },
      (err) => handleListenerError("appConfig/apiUsageStatus", err)
    )
  );

  // Premium Voice Clone eligible email allowlist
  unsubscribers.push(
    onSnapshot(
      doc(db, "appConfig", "voiceCloneAccess"),
      (snap) => {
        const raw = snap.exists() ? snap.data()?.allowedEmails : [];
        allowedCloneEmails = Array.isArray(raw)
          ? Array.from(
              new Set(raw.map((e) => String(e || "").trim().toLowerCase()).filter(Boolean))
            ).sort()
          : [];
        renderVoiceCloneSection();
      },
      (err) => handleListenerError("appConfig/voiceCloneAccess", err)
    )
  );
}

// Profile Dropdown Controls
if (adminProfileBtn && adminProfileDropdown) {
  adminProfileBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = !adminProfileDropdown.classList.contains("is-open");
    adminProfileDropdown.classList.toggle("is-open", open);
    adminProfileBtn.setAttribute("aria-expanded", String(open));
  });

  document.addEventListener("click", (e) => {
    if (adminProfileWrap && !adminProfileWrap.contains(e.target)) {
      adminProfileDropdown.classList.remove("is-open");
      adminProfileBtn.setAttribute("aria-expanded", "false");
    }
  });
}

if (adminLogoutBtn) {
  adminLogoutBtn.addEventListener("click", async () => {
    unsubscribers.forEach((fn) => fn());
    await signOut(auth);
    localStorage.removeItem("tfUserProfile");
    window.location.replace("index.html");
  });
}

// Chart timeframe switcher
rangeButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    activeChartRange = btn.dataset.range || "7d";
    rangeButtons.forEach((b) => b.classList.toggle("is-active", b === btn));
    renderUserMetricsAndChart();
  });
});

// Delegated clicks for API cards
if (apiCardsGrid) {
  apiCardsGrid.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    const provider = btn.dataset.provider;
    if (action === "change-key") openChangeApiKeyModal(provider);
    if (action === "reset-provider") clearProviderLimitFlag(provider);
  });
}

if (resetAllLimitsBtn) {
  resetAllLimitsBtn.addEventListener("click", async () => {
    const providersReset = {};
    API_PROVIDER_DEFS.forEach((def) => {
      providersReset[def.key] = {
        limitReached: false,
        lastErrorCode: "",
        lastErrorMsg: "",
        resetAt: Date.now(),
      };
    });
    try {
      await setDoc(
        doc(db, "appConfig", "apiUsageStatus"),
        { providers: providersReset, updatedAt: Date.now() },
        { merge: true }
      );
      showToast("All API status flags reset to Active.");
    } catch (err) {
      console.error("Reset all limits error:", err);
      showToast("Failed to reset API flags.");
    }
  });
}

if (closeChangeKeyModal) closeChangeKeyModal.addEventListener("click", closeChangeApiKeyModal);
if (cancelChangeKeyBtn) cancelChangeKeyBtn.addEventListener("click", closeChangeApiKeyModal);

if (toggleKeyVisibilityBtn && newApiKeyInput) {
  toggleKeyVisibilityBtn.addEventListener("click", () => {
    const reveal = newApiKeyInput.type === "password";
    newApiKeyInput.type = reveal ? "text" : "password";
    toggleKeyVisibilityBtn.textContent = reveal ? "Hide" : "Show";
  });
}

if (changeApiKeyForm) {
  changeApiKeyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const providerKey = changeKeyProvider.value;
    const def = API_PROVIDER_DEFS.find((d) => d.key === providerKey);
    const rawValue = String(newApiKeyInput?.value || "").trim();

    if (!def) return;
    if (!rawValue || rawValue.length < 8) {
      if (changeKeyError) changeKeyError.textContent = "Please enter a valid API key.";
      return;
    }

    const signedInEmail = String(auth.currentUser?.email || "").trim().toLowerCase();
    if (!signedInEmail || signedInEmail !== currentAdminEmail) {
      if (changeKeyError) changeKeyError.textContent = "Unauthorized: Admin verification required.";
      return;
    }

    if (changeKeyError) changeKeyError.textContent = "";
    if (saveNewApiKeyBtn) {
      saveNewApiKeyBtn.disabled = true;
      saveNewApiKeyBtn.textContent = "Saving...";
    }

    try {
      // Re-verify active admin record in Firestore /admin/{email} before writing key
      const adminSnap = await getDoc(doc(db, "admin", signedInEmail));
      const rawActive = adminSnap.exists() ? adminSnap.data()?.active : false;
      const stillAdmin =
        adminSnap.exists() &&
        rawActive !== false &&
        String(rawActive ?? "true").trim().toLowerCase() !== "false";

      if (!stillAdmin) {
        throw new Error("Admin access revoked. Unable to update API key.");
      }

      const keyUpdate = {
        updatedAt: Date.now(),
        updatedBy: signedInEmail,
      };

      if (def.supportsMultiple) {
        const parsedKeys = rawValue
          .split(/[\n,]+/)
          .map((k) => k.trim())
          .filter(Boolean);
        if (parsedKeys.length === 0) {
          throw new Error("Enter at least one valid Groq API key.");
        }
        keyUpdate.groqApiKey = parsedKeys[0];
        keyUpdate.groqApiKeys = parsedKeys;
      } else {
        keyUpdate[def.firestoreField] = rawValue;
      }

      // 1. Update Firestore appConfig/runtimeKeys (enforced server-side by isAdmin())
      await setDoc(doc(db, "appConfig", "runtimeKeys"), keyUpdate, { merge: true });

      // 2. Automatically clear Limit Completed flag for the rotated provider
      await setDoc(
        doc(db, "appConfig", "apiUsageStatus"),
        {
          providers: {
            [providerKey]: {
              limitReached: false,
              lastErrorCode: "",
              lastErrorMsg: "",
              keyRotatedAt: Date.now(),
            },
          },
          updatedAt: Date.now(),
        },
        { merge: true }
      );

      closeChangeApiKeyModal();
      showToast(`${def.name} API key updated & status set to Active.`);
    } catch (err) {
      console.error("Change API key error:", err);
      if (changeKeyError) {
        changeKeyError.textContent =
          err?.code === "permission-denied"
            ? "Permission denied. Publish the updated firestore.rules for appConfig/runtimeKeys."
            : err?.message || "Unable to update API key right now.";
      }
      if (saveNewApiKeyBtn) {
        saveNewApiKeyBtn.disabled = false;
        saveNewApiKeyBtn.textContent = "Save API Key";
      }
    }
  });
}

// Voice Clone Allowlist Form & Actions
if (addEligibleEmailForm) {
  addEligibleEmailForm.addEventListener("submit", (e) => {
    e.preventDefault();
    addEligibleEmail(eligibleEmailInput.value);
  });
}

if (eligibleEmailList) {
  eligibleEmailList.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action='remove-eligible-email']");
    if (!btn) return;
    removeEligibleEmail(btn.dataset.email);
  });
}

if (clonedUsersGrid) {
  clonedUsersGrid.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action='revoke-user-clone']");
    if (!btn) return;
    revokeUserVoiceClone(
      btn.dataset.docId,
      btn.dataset.voiceId,
      btn.dataset.userName
    );
  });
}

// ============================================================================
// 5. Database-Backed RBAC Auth Guard (Verified via Firestore `admin/{email}`)
// ============================================================================
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.replace("index.html");
    return;
  }

  const signedInEmail = String(user.email || "").trim().toLowerCase();
  let isAuthorizedAdmin = false;

  if (signedInEmail) {
    try {
      const adminSnap = await getDoc(doc(db, "admin", signedInEmail));
      const rawActive = adminSnap.exists() ? adminSnap.data()?.active : false;
      const isActive =
        rawActive !== false &&
        String(rawActive ?? "true").trim().toLowerCase() !== "false";
      isAuthorizedAdmin = adminSnap.exists() && isActive;
      if (!isAuthorizedAdmin) {
        console.warn("[TF Admin] RBAC rejected:", {
          expectedDocPath: `admin/${signedInEmail}`,
          docExists: adminSnap.exists(),
          activeValue: rawActive,
        });
      }
    } catch (err) {
      console.error("[TF Admin] RBAC verification error:", err?.code, err?.message);
      isAuthorizedAdmin = false;
    }
  }

  if (!isAuthorizedAdmin) {
    currentAdminEmail = "";
    if (adminGateText) {
      adminGateText.textContent = "Access denied. Redirecting to TF Studio Home...";
    }
    setTimeout(() => window.location.replace("home.html"), 700);
    return;
  }

  currentAdminEmail = signedInEmail;
  const displayName = user.displayName || signedInEmail.split("@")[0] || "Admin";
  const photoURL = user.photoURL || "";
  if (adminNavName) adminNavName.textContent = displayName;
  if (adminDropName) adminDropName.textContent = displayName;
  if (adminDropEmail) adminDropEmail.textContent = signedInEmail;
  renderAvatar(adminNavAvatar, photoURL, displayName, signedInEmail);
  renderAvatar(adminDropAvatar, photoURL, displayName, signedInEmail);

  if (adminAuthGate) adminAuthGate.classList.add("is-hidden");
  if (adminAppShell) adminAppShell.classList.remove("is-hidden");

  startRealtimeListeners();
});