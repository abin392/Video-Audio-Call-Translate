import { auth, db } from "./firebase-config.js";
import {
  createSecureRoom,
  getSecureRoomInfo,
  joinSecureRoom,
  submitCallRating,
  watchRoomActiveStatus,
} from "./webrtc-room.js";
import {
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  signOut,
  updateProfile,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection,
  getDocs,
  query,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

function extractGooglePhotoUrl(user) {
  if (!user) return "";
  const googleProvider = user.providerData?.find((p) => p.providerId === "google.com");
  return googleProvider?.photoURL || user.photoURL || "";
}

function getUserInitials(name, email) {
  const source = (name || email || "TF").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function renderAvatarContent(container, photoURL, name, email) {
  if (!container) return;
  container.innerHTML = "";

  const fallback = () => {
    container.innerHTML = "";
    const span = document.createElement("span");
    span.className = "user-avatar-initials";
    span.textContent = getUserInitials(name, email);
    container.appendChild(span);
  };

  if (photoURL) {
    const img = document.createElement("img");
    img.src = photoURL;
    img.alt = `${name || "User"} profile`;
    img.referrerPolicy = "no-referrer";
    img.onerror = fallback;
    container.appendChild(img);
  } else {
    fallback();
  }
}

function initHomePage() {
  const mainGrid = document.querySelector(".main-grid");
  const passCard = document.querySelector(".card-pass");
  const roomForm = document.getElementById("createRoomForm");
  const roomNameInput = document.getElementById("roomNameInput");

  if (passCard) {
    passCard.setAttribute("aria-hidden", "true");
  }
  const modeButtons = document.querySelectorAll(".mode-btn");
  const pinInputs = Array.from(document.querySelectorAll(".pin-input"));
  const generatePinBtn = document.getElementById("generatePinBtn");
  const pinFormGroup = document.getElementById("pinFormGroup");
  const pinHelperText = document.getElementById("pinHelperText");
  const requirePasscodeToggle = document.getElementById("requirePasscodeToggle");
  const allowMemberChatToggle = document.getElementById("allowMemberChatToggle");
  const chatToggleSubtext = document.getElementById("chatToggleSubtext");

  function syncChatToggleText() {
    if (!allowMemberChatToggle || !chatToggleSubtext) return;
    chatToggleSubtext.textContent = allowMemberChatToggle.checked
      ? "Host and joined members can both chat in the room"
      : "Host-only chat. Joined members can only view host messages";
  }

  if (allowMemberChatToggle) {
    allowMemberChatToggle.addEventListener("change", syncChatToggleText);
    syncChatToggleText();
  }

  // Schedule Room UI, 5-Minute Host Browser Reminder & Entry Gate
  const scheduleRoomToggle = document.getElementById("scheduleRoomToggle");
  const schedulePickerWrap = document.getElementById("schedulePickerWrap");
  const scheduleDateTimeInput = document.getElementById("scheduleDateTimeInput");
  const scheduleToggleSubtext = document.getElementById("scheduleToggleSubtext");

  const scheduleWaitModal = document.getElementById("scheduleWaitModal");
  const closeScheduleModalBtn = document.getElementById("closeScheduleModalBtn");
  const scheduleModalDismissBtn = document.getElementById("scheduleModalDismissBtn");
  const scheduleModalEnterBtn = document.getElementById("scheduleModalEnterBtn");
  const scheduleModalBadge = document.getElementById("scheduleModalBadge");
  const scheduleModalTitle = document.getElementById("scheduleModalTitle");
  const scheduleModalMessage = document.getElementById("scheduleModalMessage");
  const scheduleModalDateTime = document.getElementById("scheduleModalDateTime");
  const scheduleModalCountdown = document.getElementById("scheduleModalCountdown");

  const hostReminderBanner = document.getElementById("hostReminderBanner");
  const hostReminderTitle = document.getElementById("hostReminderTitle");
  const hostReminderText = document.getElementById("hostReminderText");
  const closeHostReminderBtn = document.getElementById("closeHostReminderBtn");

  const TF_HOST_SCHEDULES_KEY = "tfHostScheduledRooms";
  const hostReminderTimers = new Map();
  let scheduleCountdownTimer = null;
  let scheduleOnReadyAction = null;
  let hostReminderBannerTimer = null;

  function toLocalDateTimeInputValue(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function formatScheduleDateTime(timestamp) {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(timestamp));
  }

  function formatCountdown(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }

  function requestHostNotificationPermission() {
    if (!("Notification" in window)) return;
    if (Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
  }

  function showInPageHostReminder(title, body) {
    if (!hostReminderBanner) return;
    if (hostReminderTitle) hostReminderTitle.textContent = title;
    if (hostReminderText) hostReminderText.textContent = body;
    hostReminderBanner.classList.add("is-visible");
    hostReminderBanner.setAttribute("aria-hidden", "false");
    clearTimeout(hostReminderBannerTimer);
    hostReminderBannerTimer = setTimeout(() => {
      hostReminderBanner.classList.remove("is-visible");
      hostReminderBanner.setAttribute("aria-hidden", "true");
    }, 12000);
  }

  if (closeHostReminderBtn && hostReminderBanner) {
    closeHostReminderBtn.addEventListener("click", () => {
      hostReminderBanner.classList.remove("is-visible");
      hostReminderBanner.setAttribute("aria-hidden", "true");
    });
  }

  function sendHostReminderNotification(title, body, tag) {
    showInPageHostReminder(title, body);
    if (!("Notification" in window) || Notification.permission !== "granted") {
      return;
    }
    try {
      const iconUrl = new URL("img/TF logo.png", window.location.href).href;
      const notification = new Notification(title, {
        body,
        icon: iconUrl,
        badge: iconUrl,
        tag,
        requireInteraction: true,
      });
      notification.onclick = () => {
        window.focus();
        notification.close();
      };
    } catch (err) {
        if (err.message === "ROOM_NOT_FOUND") {
          keepButtonLocked = true;
          pendingInviteRoom = null;
          if (joinModalCapacity) joinModalCapacity.textContent = "Room ended";
          joinModalRoomName.textContent = "Room unavailable";
          joinModalMeta.textContent = "This room link is invalid or the call has already ended.";
          joinPinSection.classList.add("is-hidden");
          setJoinModalError("");
          setJoinButtonLocked(true, "Join room");
          return;
        }
      console.error("Browser reminder notification error:", err);
    }
  }

  function readSavedHostSchedules() {
    try {
      const parsed = JSON.parse(localStorage.getItem(TF_HOST_SCHEDULES_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeSavedHostSchedules(list) {
    try {
      const now = Date.now();
      const upcoming = list.filter((item) => item && item.scheduledAt > now - 60000);
      localStorage.setItem(TF_HOST_SCHEDULES_KEY, JSON.stringify(upcoming));
    } catch {
      // Ignore storage quota errors
    }
  }

  function registerHostReminderTimers(item) {
    if (!item?.roomId || !item?.scheduledAt) return;
    const prevTimers = hostReminderTimers.get(item.roomId);
    if (prevTimers) {
      prevTimers.forEach((t) => clearTimeout(t));
    }

    const now = Date.now();
    const fiveMinMs = 5 * 60 * 1000;
    const msUntilFiveMin = item.scheduledAt - fiveMinMs - now;
    const msUntilStart = item.scheduledAt - now;
    const timers = [];

    if (msUntilFiveMin > 0) {
      timers.push(
        setTimeout(() => {
          sendHostReminderNotification(
            "TF Reminder · Room Starts in 5 Minutes",
            `Your scheduled room "${item.roomName}" begins at ${formatScheduleDateTime(item.scheduledAt)}. Get ready to host your call.`,
            `tf-5min-${item.roomId}`
          );
        }, msUntilFiveMin)
      );
    }

    if (msUntilStart > 0) {
      timers.push(
        setTimeout(() => {
          sendHostReminderNotification(
            "TF · Your Scheduled Room Is Live Now",
            `"${item.roomName}" is ready to start. Open TF to enter your room now.`,
            `tf-live-${item.roomId}`
          );
        }, msUntilStart)
      );
    }

    if (timers.length > 0) {
      hostReminderTimers.set(item.roomId, timers);
    }
  }

  function saveAndScheduleHostReminder({ uid, roomId, roomName, scheduledAt }) {
    if (!uid || !roomId || !scheduledAt) return;
    const existing = readSavedHostSchedules().filter((item) => item.roomId !== roomId);
    const record = { uid, roomId, roomName, scheduledAt: Number(scheduledAt) };
    existing.push(record);
    writeSavedHostSchedules(existing);
    registerHostReminderTimers(record);
  }

  function restoreSavedHostReminders(uid) {
    if (!uid) return;
    const list = readSavedHostSchedules();
    writeSavedHostSchedules(list);
    list
      .filter((item) => item.uid === uid && item.scheduledAt > Date.now())
      .forEach((item) => registerHostReminderTimers(item));
  }

  function syncScheduleToggleUI() {
    if (!scheduleRoomToggle || !schedulePickerWrap) return;
    const enabled = scheduleRoomToggle.checked;
    schedulePickerWrap.classList.toggle("is-open", enabled);
    schedulePickerWrap.setAttribute("aria-hidden", String(!enabled));

    if (scheduleToggleSubtext) {
      scheduleToggleSubtext.textContent = enabled
        ? "Entry unlocks at the scheduled time · 5-minute host reminder enabled"
        : "Start instantly, or turn on to set a scheduled date & time";
    }

    if (enabled && scheduleDateTimeInput) {
      const now = new Date();
      scheduleDateTimeInput.min = toLocalDateTimeInputValue(now);
      if (!scheduleDateTimeInput.value) {
        const defaultStart = new Date(now.getTime() + 15 * 60 * 1000);
        scheduleDateTimeInput.value = toLocalDateTimeInputValue(defaultStart);
      }
      requestHostNotificationPermission();
    }
  }

  if (scheduleRoomToggle) {
    scheduleRoomToggle.addEventListener("change", syncScheduleToggleUI);
    syncScheduleToggleUI();
  }

  function closeScheduleWaitModal() {
    clearInterval(scheduleCountdownTimer);
    scheduleCountdownTimer = null;
    scheduleOnReadyAction = null;
    if (!scheduleWaitModal) return;
    scheduleWaitModal.classList.remove("is-visible");
    scheduleWaitModal.setAttribute("aria-hidden", "true");
  }

  function openScheduleWaitModal({
    roomName,
    scheduledAt,
    isHost = false,
    onReady = null,
  }) {
    if (!scheduleWaitModal) return;
    clearInterval(scheduleCountdownTimer);
    scheduleOnReadyAction = onReady;

    const targetMs = Number(scheduledAt);
    if (scheduleModalTitle) scheduleModalTitle.textContent = roomName || "Scheduled room";
    if (scheduleModalDateTime) {
      scheduleModalDateTime.textContent = formatScheduleDateTime(targetMs);
    }

    const updateCountdown = () => {
      const remaining = targetMs - Date.now();
      if (remaining <= 0) {
        clearInterval(scheduleCountdownTimer);
        scheduleCountdownTimer = null;
        if (scheduleModalBadge) scheduleModalBadge.textContent = "Room is live now";
        if (scheduleModalMessage) {
          scheduleModalMessage.textContent =
            "The scheduled time has arrived. You can enter the room now.";
        }
        if (scheduleModalCountdown) scheduleModalCountdown.textContent = "Ready to enter";
        if (scheduleModalEnterBtn) {
          scheduleModalEnterBtn.disabled = false;
          scheduleModalEnterBtn.textContent = isHost ? "Enter room now" : "Join room now";
        }
      } else {
        if (scheduleModalBadge) scheduleModalBadge.textContent = "Scheduled room";
        if (scheduleModalMessage) {
          scheduleModalMessage.textContent = isHost
            ? "This room is scheduled for later. You will receive a browser reminder 5 minutes before it starts."
            : "This room has not started yet. Please return at the scheduled time to join.";
        }
        if (scheduleModalCountdown) {
          scheduleModalCountdown.textContent = `Starts in ${formatCountdown(remaining)}`;
        }
        if (scheduleModalEnterBtn) {
          scheduleModalEnterBtn.disabled = true;
          scheduleModalEnterBtn.textContent = "Not started yet";
        }
      }
    };

    updateCountdown();
    scheduleCountdownTimer = setInterval(updateCountdown, 1000);
    scheduleWaitModal.classList.add("is-visible");
    scheduleWaitModal.setAttribute("aria-hidden", "false");
  }

  if (closeScheduleModalBtn) {
    closeScheduleModalBtn.addEventListener("click", closeScheduleWaitModal);
  }
  if (scheduleModalDismissBtn) {
    scheduleModalDismissBtn.addEventListener("click", closeScheduleWaitModal);
  }
  if (scheduleModalEnterBtn) {
    scheduleModalEnterBtn.addEventListener("click", () => {
      if (scheduleModalEnterBtn.disabled) return;
      const action = scheduleOnReadyAction;
      closeScheduleWaitModal();
      if (typeof action === "function") {
        action();
      }
    });
  }

  const roomReadyBadge = document.getElementById("roomReadyBadge");
  const qualityMeta = document.getElementById("qualityMeta");
  const passRoomTitle = document.getElementById("passRoomTitle");
  const generatedLinkText = document.getElementById("generatedLinkText");
  const copyLinkBtn = document.getElementById("copyLinkBtn");
  const shareLinkBtn = document.getElementById("shareLinkBtn");
  const copyPinBtn = document.getElementById("copyPinBtn");
  const passPinSection = document.getElementById("passPinSection");
  const passPinBoxes = Array.from(document.querySelectorAll(".pin-display-box"));
  const enterRoomBtn = document.getElementById("enterRoomBtn");
  const toastEl = document.getElementById("toast");

  let selectedMode = "video";
  let currentRoomUrl = "https://tf.studio/room/design-sync-q4";
  let toastTimer = null;

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove("is-visible");
    }, 2400);
  }

  function slugifyRoomName(name) {
    const cleaned = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24);
    return cleaned || "instant-room";
  }

  function randomCode(length = 4) {
    const chars = "abcdefghjkmnpqrstuvwxyz23456789";
    let result = "";
    for (let i = 0; i < length; i += 1) {
      result += chars[Math.floor(Math.random() * chars.length)];
    }
    return result;
  }

  function getPinValue() {
    return pinInputs.map((input) => input.value.trim()).join("");
  }

  function syncPassPinDisplay() {
    const isRequired = requirePasscodeToggle.checked;

    pinFormGroup.classList.toggle("is-disabled", !isRequired);
    passPinSection.classList.toggle("is-disabled", !isRequired);
    copyPinBtn.disabled = !isRequired;

    pinHelperText.textContent = isRequired
      ? "Participants must enter this 4-digit passcode to join the room."
      : "Passcode disabled. Anyone with the invite link can join directly.";

    passPinBoxes.forEach((box, index) => {
      if (!isRequired) {
        box.textContent = "—";
      } else {
        box.textContent = pinInputs[index].value || "•";
      }
    });
  }

  function updateRoomLink(withRandomSuffix = false) {
    const rawName = roomNameInput.value.trim() || "Untitled Room";
    const slug = slugifyRoomName(rawName);
    const suffix = withRandomSuffix ? `-${randomCode(4)}` : "";

    currentRoomUrl = `https://tf.studio/room/${slug}${suffix}`;
    passRoomTitle.textContent = rawName;
    generatedLinkText.textContent = currentRoomUrl;
    generatedLinkText.title = currentRoomUrl;
  }

  function generateRandomPin() {
    pinInputs.forEach((input) => {
      input.value = String(Math.floor(Math.random() * 10));
    });
    syncPassPinDisplay();

    generatePinBtn.classList.remove("is-spinning");
    void generatePinBtn.offsetWidth;
    generatePinBtn.classList.add("is-spinning");
  }

  async function copyToClipboard(text, successMessage) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMessage);
    } catch {
      const tempInput = document.createElement("textarea");
      tempInput.value = text;
      tempInput.setAttribute("readonly", "");
      tempInput.style.position = "fixed";
      tempInput.style.opacity = "0";
      document.body.appendChild(tempInput);
      tempInput.select();
      document.execCommand("copy");
      document.body.removeChild(tempInput);
      showToast(successMessage);
    }
  }

  // Live room title update
  roomNameInput.addEventListener("input", () => {
    const value = roomNameInput.value.trim();
    passRoomTitle.textContent = value || "Untitled Room";
  });

  // Call mode switcher
  modeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      selectedMode = button.dataset.mode;

      modeButtons.forEach((btn) => {
        const active = btn === button;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-checked", String(active));
      });

      qualityMeta.innerHTML =
        selectedMode === "video"
          ? "1080p60 &nbsp;&middot;&nbsp; HD"
          : "48kHz &nbsp;&middot;&nbsp; Voice HD";
    });
  });

  // 4-digit PIN behavior (digits only, auto-advance, backspace, paste)
  pinInputs.forEach((input, index) => {
    input.addEventListener("input", (event) => {
      const digit = event.target.value.replace(/\D/g, "").slice(-1);
      event.target.value = digit;
      syncPassPinDisplay();

      if (digit && index < pinInputs.length - 1) {
        pinInputs[index + 1].focus();
        pinInputs[index + 1].select();
      }
    });

    input.addEventListener("keydown", (event) => {
      if (event.key === "Backspace" && !input.value && index > 0) {
        pinInputs[index - 1].focus();
        pinInputs[index - 1].select();
      } else if (event.key === "ArrowLeft" && index > 0) {
        pinInputs[index - 1].focus();
      } else if (event.key === "ArrowRight" && index < pinInputs.length - 1) {
        pinInputs[index + 1].focus();
      }
    });

    input.addEventListener("paste", (event) => {
      event.preventDefault();
      const pasted = (event.clipboardData || window.clipboardData)
        .getData("text")
        .replace(/\D/g, "")
        .slice(0, 4);

      if (!pasted) return;

      pasted.split("").forEach((char, idx) => {
        if (pinInputs[idx]) {
          pinInputs[idx].value = char;
        }
      });

      const nextFocus = Math.min(pasted.length, pinInputs.length - 1);
      pinInputs[nextFocus].focus();
      syncPassPinDisplay();
    });
  });

  // Generate PIN button
  generatePinBtn.addEventListener("click", () => {
    generateRandomPin();
    showToast(`New room password ready: ${getPinValue()}`);
  });

  // Passcode toggle
  requirePasscodeToggle.addEventListener("change", () => {
    syncPassPinDisplay();
  });

  // Create room & generate link submit
  roomForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const roomName = roomNameInput.value.trim();
    if (!roomName) {
      roomNameInput.focus();
      showToast("Please enter a room name first.");
      return;
    }

    const requirePin = requirePasscodeToggle.checked;
    const enteredPin = getPinValue();

    if (requirePin && enteredPin.length < 4) {
      const emptyPin = pinInputs.find((input) => !input.value.trim());
      if (emptyPin) emptyPin.focus();
      showToast("Please enter a 4-digit room password or click Generate PIN.");
      return;
    }

    const submitBtn = roomForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    const isScheduled = Boolean(scheduleRoomToggle && scheduleRoomToggle.checked);
    let scheduledAtMs = null;

    if (isScheduled) {
      const rawDateTime = scheduleDateTimeInput ? scheduleDateTimeInput.value : "";
      const parsedTime = rawDateTime ? new Date(rawDateTime).getTime() : NaN;
      if (!rawDateTime || Number.isNaN(parsedTime) || parsedTime <= Date.now() + 30000) {
        if (submitBtn) submitBtn.disabled = false;
        if (scheduleDateTimeInput) scheduleDateTimeInput.focus();
        showToast("Please select a future date and time for your scheduled room.");
        return;
      }
      scheduledAtMs = parsedTime;
      requestHostNotificationPermission();
    }

    try {
      const allowMemberChat = allowMemberChatToggle
        ? allowMemberChatToggle.checked
        : true;

      const created = await createSecureRoom({
        roomName,
        callMode: selectedMode,
        requirePasscode: requirePin,
        allowMemberChat,
        isScheduled,
        scheduledAt: scheduledAtMs,
        pin: enteredPin,
        hostName: activeUserProfile.username,
      });

      window.__tfActiveCreatedRoom = created;
      currentRoomUrl = created.roomUrl;
      passRoomTitle.textContent = created.roomName;
      generatedLinkText.textContent = created.roomUrl;
      generatedLinkText.title = created.roomUrl;
      syncPassPinDisplay();

      if (created.isScheduled && created.scheduledAt && auth.currentUser) {
        saveAndScheduleHostReminder({
          uid: auth.currentUser.uid,
          roomId: created.roomId,
          roomName: created.roomName,
          scheduledAt: created.scheduledAt,
        });
      }
    } catch (err) {
        if (err.message === "ROOM_NOT_FOUND") {
          keepButtonLocked = true;
          pendingInviteRoom = null;
          if (joinModalCapacity) joinModalCapacity.textContent = "Room ended";
          joinModalRoomName.textContent = "Room unavailable";
          joinModalMeta.textContent = "This room link is invalid or the call has already ended.";
          joinPinSection.classList.add("is-hidden");
          setJoinModalError("");
          setJoinButtonLocked(true, "Join room");
          return;
        }
      console.error("Secure room creation error:", err);
      showToast("Unable to create the room right now. Please try again.");
      return;
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }

    const isFirstReveal = mainGrid && !mainGrid.classList.contains("is-room-created");
    if (mainGrid) {
      mainGrid.classList.add("is-room-created");
    }
    if (passCard) {
      passCard.setAttribute("aria-hidden", "false");
      if (isFirstReveal && window.innerWidth <= 860) {
        setTimeout(() => {
          passCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 120);
      }
    }

    roomReadyBadge.classList.remove("is-pulsing");
    void roomReadyBadge.offsetWidth;
    roomReadyBadge.classList.add("is-pulsing");

    if (window.__tfActiveCreatedRoom?.isScheduled && window.__tfActiveCreatedRoom?.scheduledAt) {
      showToast(
        `Room scheduled for ${formatScheduleDateTime(window.__tfActiveCreatedRoom.scheduledAt)}. Reminder set!`
      );
    } else {
      showToast("Room link is ready to share!");
    }
  });

  // Copy link
  copyLinkBtn.addEventListener("click", () => {
    copyToClipboard(currentRoomUrl, "Room link copied.");
  });

  // Share link
  shareLinkBtn.addEventListener("click", async () => {
    const pinInfo = requirePasscodeToggle.checked
      ? ` (PIN: ${getPinValue()})`
      : "";
    const createdRoom = window.__tfActiveCreatedRoom;
    const scheduleInfo =
      createdRoom?.isScheduled && createdRoom?.scheduledAt
        ? ` · Scheduled for ${formatScheduleDateTime(createdRoom.scheduledAt)}`
        : "";
    const shareText = `Join "${passRoomTitle.textContent}" on TF${scheduleInfo}${pinInfo}: ${currentRoomUrl}`;

    if (navigator.share) {
      try {
        await navigator.share({
          title: passRoomTitle.textContent,
          text: shareText,
          url: currentRoomUrl,
        });
        return;
      } catch {
        // Fallback to copy if user dismisses native share sheet
      }
    }

    copyToClipboard(shareText, "Room invite copied.");
  });

  // Copy PIN
  copyPinBtn.addEventListener("click", () => {
    if (!requirePasscodeToggle.checked) return;
    const pin = getPinValue();
    if (pin.length < 4) {
      showToast("Complete the 4-digit PIN first.");
      return;
    }
    copyToClipboard(pin, `Password ${pin} copied.`);
  });

  const lobbyWrapper = document.querySelector(".page-wrapper");

  // Secure tab-scoped room session storage (for reload auto-rejoin & member rejoin card)
  const TF_ACTIVE_ROOM_KEY = "tfActiveRoomSession";
  const TF_LEFT_ROOM_KEY = "tfLeftRoomSession";
  let unsubRejoinWatcher = null;
  let currentLeftRoomSession = null;

  function readRoomSession(key, expectedUid) {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.roomId || !parsed.uid) return null;
      if (expectedUid && parsed.uid !== expectedUid) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function saveActiveRoomSession(data) {
    if (!data?.roomId || !data?.uid) return;
    try {
      sessionStorage.setItem(TF_ACTIVE_ROOM_KEY, JSON.stringify(data));
      sessionStorage.removeItem(TF_LEFT_ROOM_KEY);
    } catch {
      // Ignore storage quota errors
    }
  }

  function clearActiveRoomSession() {
    sessionStorage.removeItem(TF_ACTIVE_ROOM_KEY);
  }

  function saveLeftRoomSession(data) {
    if (!data?.roomId || !data?.uid) return;
    try {
      sessionStorage.setItem(TF_LEFT_ROOM_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors
    }
  }

  function clearLeftRoomSession() {
    sessionStorage.removeItem(TF_LEFT_ROOM_KEY);
    currentLeftRoomSession = null;
  }

  function hideRejoinRoomBanner(clearSaved = false) {
    if (unsubRejoinWatcher) {
      unsubRejoinWatcher();
      unsubRejoinWatcher = null;
    }
    const banner = document.getElementById("rejoinRoomBanner");
    if (banner) {
      banner.classList.remove("is-visible");
      banner.setAttribute("aria-hidden", "true");
    }
    if (clearSaved) {
      clearLeftRoomSession();
    }
  }

  async function showRejoinRoomBanner(savedSession) {
    const user = auth.currentUser;
    if (!user || !savedSession || savedSession.uid !== user.uid || savedSession.isHost) {
      hideRejoinRoomBanner(true);
      return;
    }

    const banner = document.getElementById("rejoinRoomBanner");
    const titleEl = document.getElementById("rejoinBannerTitle");
    const metaEl = document.getElementById("rejoinBannerMeta");
    const capEl = document.getElementById("rejoinBannerCapacity");
    const rejoinBtn = document.getElementById("rejoinRoomBtn");
    if (!banner) return;

    try {
      const info = await getSecureRoomInfo(savedSession.roomId);
      if (!info.exists || info.room?.active === false) {
        hideRejoinRoomBanner(true);
        return;
      }

      currentLeftRoomSession = {
        ...savedSession,
        roomName: info.room.roomName || savedSession.roomName,
        hostName: info.room.hostName || savedSession.hostName || "Host",
        mode: info.room.callMode || savedSession.mode || "video",
        requirePasscode: Boolean(info.room.requirePasscode),
        allowMemberChat: info.room.allowMemberChat !== false,
      };
      saveLeftRoomSession(currentLeftRoomSession);

      if (titleEl) titleEl.textContent = currentLeftRoomSession.roomName;
      if (metaEl) {
        metaEl.textContent = `Host: ${currentLeftRoomSession.hostName} · ${
          currentLeftRoomSession.mode === "voice" ? "Voice only" : "Video & voice"
        }`;
      }
      if (capEl) {
        capEl.textContent = `· ${info.participantCount} / ${info.room.maxMembers || 16} in room`;
      }
      if (rejoinBtn) {
        rejoinBtn.disabled = Boolean(info.isFull);
      }

      banner.classList.add("is-visible");
      banner.setAttribute("aria-hidden", "false");

      if (unsubRejoinWatcher) unsubRejoinWatcher();
      unsubRejoinWatcher = watchRoomActiveStatus(savedSession.roomId, (status) => {
        if (!status.active) {
          hideRejoinRoomBanner(true);
          return;
        }
        if (capEl) {
          capEl.textContent = `· ${status.participantCount} / ${status.maxMembers} in room`;
        }
        if (rejoinBtn) {
          rejoinBtn.disabled = Boolean(status.isFull);
        }
      });
    } catch {
      hideRejoinRoomBanner(true);
    }
  }

  async function rejoinSavedRoom(savedSession, profile, { isReload = false } = {}) {
    const user = auth.currentUser;
    if (!user || !savedSession || savedSession.uid !== user.uid) {
      clearActiveRoomSession();
      hideRejoinRoomBanner(true);
      hideRoomJoinLoader();
      return;
    }

    showRoomJoinLoader(
      "Rejoining your room...",
      "Restoring your call connection, please wait."
    );

    try {
      const info = await getSecureRoomInfo(savedSession.roomId);
      if (!info.exists || info.room?.active === false) {
        clearActiveRoomSession();
        hideRejoinRoomBanner(true);
        hideRoomJoinLoader();
        showToast("This call has already ended.");
        return;
      }

      if (info.isFull) {
        clearActiveRoomSession();
        hideRoomJoinLoader();
        showToast("This room is full (maximum 16 people).");
        return;
      }

      if (info.room.requirePasscode && !savedSession.pinProof) {
        clearActiveRoomSession();
        hideRejoinRoomBanner(true);
        openSharedRoomInvite(savedSession.roomId, profile);
        return;
      }

      const rtcState = await joinSecureRoom({
        roomId: savedSession.roomId,
        pinProof: savedSession.pinProof || "",
        profile,
      });

      const resolvedIsHost = info.room.hostUid === user.uid;
      const verifiedSession = {
        uid: user.uid,
        roomId: savedSession.roomId,
        roomName: info.room.roomName,
        hostName: info.room.hostName || "Host",
        mode: info.room.callMode || "video",
        roomUrl:
          savedSession.roomUrl ||
          window.TFWebRTC?.buildDeployedRoomUrl(savedSession.roomId) ||
          window.location.href,
        requirePasscode: Boolean(info.room.requirePasscode),
        allowMemberChat: info.room.allowMemberChat !== false,
        isHost: resolvedIsHost,
        pinProof: rtcState.pinProof || savedSession.pinProof || "",
      };

      saveActiveRoomSession(verifiedSession);
      hideRejoinRoomBanner(true);
      hideRoomJoinLoader();

      if (lobbyWrapper) {
        lobbyWrapper.style.display = "none";
      }

      window.dispatchEvent(
        new CustomEvent("tf:enter-room", {
          detail: {
            roomId: verifiedSession.roomId,
            roomName: verifiedSession.roomName,
            mode: verifiedSession.mode,
            roomUrl: verifiedSession.roomUrl,
            pin: "",
            requirePasscode: verifiedSession.requirePasscode,
            allowMemberChat: verifiedSession.allowMemberChat,
            isHost: resolvedIsHost,
          },
        })
      );

      showToast(
        isReload
          ? `Reconnected to ${verifiedSession.roomName}`
          : `Rejoined ${verifiedSession.roomName}`
      );
    } catch (err) {
        if (err.message === "ROOM_NOT_FOUND") {
          keepButtonLocked = true;
          pendingInviteRoom = null;
          if (joinModalCapacity) joinModalCapacity.textContent = "Room ended";
          joinModalRoomName.textContent = "Room unavailable";
          joinModalMeta.textContent = "This room link is invalid or the call has already ended.";
          joinPinSection.classList.add("is-hidden");
          setJoinModalError("");
          setJoinButtonLocked(true, "Join room");
          return;
        }
      hideRoomJoinLoader();
      clearActiveRoomSession();
      if (err?.message === "INVALID_PIN") {
        hideRejoinRoomBanner(true);
        openSharedRoomInvite(savedSession.roomId, profile);
      } else if (err?.message === "ROOM_FULL") {
        showToast("This room is full (maximum 16 people).");
      } else {
        console.error("Rejoin room error:", err);
        showToast("Unable to rejoin the call right now. Please try again.");
      }
    }
  }

  const rejoinRoomBtnEl = document.getElementById("rejoinRoomBtn");
  const dismissRejoinBtnEl = document.getElementById("dismissRejoinBtn");

  if (rejoinRoomBtnEl) {
    rejoinRoomBtnEl.addEventListener("click", () => {
      const saved =
        currentLeftRoomSession ||
        readRoomSession(TF_LEFT_ROOM_KEY, auth.currentUser?.uid);
      if (!saved) {
        hideRejoinRoomBanner(true);
        return;
      }
      rejoinSavedRoom(saved, activeUserProfile, { isReload: false });
    });
  }

  if (dismissRejoinBtnEl) {
    dismissRejoinBtnEl.addEventListener("click", () => {
      hideRejoinRoomBanner(true);
    });
  }

  // Enter room now -> connect WebRTC, save active session & mount React Room view
  enterRoomBtn.addEventListener("click", () => {
    const created = window.__tfActiveCreatedRoom;
    if (created?.isScheduled && created?.scheduledAt && Date.now() < Number(created.scheduledAt)) {
      openScheduleWaitModal({
        roomName: created.roomName,
        scheduledAt: created.scheduledAt,
        isHost: true,
        onReady: () => enterRoomBtn.click(),
      });
      return;
    }

    hideRejoinRoomBanner(true);

    const roomPayload = {
      roomId: created?.roomId || "",
      roomName: passRoomTitle.textContent.trim() || "Untitled Room",
      mode: selectedMode,
      roomUrl: currentRoomUrl,
      pin: requirePasscodeToggle.checked ? getPinValue() : "",
      requirePasscode: requirePasscodeToggle.checked,
      allowMemberChat: created
        ? created.allowMemberChat
        : allowMemberChatToggle
          ? allowMemberChatToggle.checked
          : true,
      isHost: true,
    };

    if (created && !window.TFWebRTC?.getSessionState().connected) {
      joinSecureRoom({
        roomId: created.roomId,
        pin: created.pin,
        profile: activeUserProfile,
      })
        .then((rtcState) => {
          if (auth.currentUser) {
            saveActiveRoomSession({
              uid: auth.currentUser.uid,
              roomId: created.roomId,
              roomName: created.roomName,
              hostName: activeUserProfile.username || "Host",
              mode: created.callMode,
              roomUrl: created.roomUrl,
              requirePasscode: created.requirePasscode,
              allowMemberChat: created.allowMemberChat,
              isHost: true,
              pinProof: rtcState.pinProof || "",
            });
          }
        })
        .catch((err) => {
          console.error("Host WebRTC connect error:", err);
          showToast("Could not connect to the room.");
        });
    }

    if (lobbyWrapper) {
      lobbyWrapper.style.display = "none";
    }

    window.dispatchEvent(new CustomEvent("tf:enter-room", { detail: roomPayload }));
  });

  // Post-call 5-star rating popup controls
  const callRatingModal = document.getElementById("callRatingModal");
  const ratingModalBadge = document.getElementById("ratingModalBadge");
  const ratingModalSubtitle = document.getElementById("ratingModalSubtitle");
  const ratingStarBtns = Array.from(document.querySelectorAll(".rating-star-btn"));
  const ratingLabelText = document.getElementById("ratingLabelText");
  const ratingFeedbackInput = document.getElementById("ratingFeedbackInput");
  const closeRatingModalBtn = document.getElementById("closeRatingModalBtn");
  const skipRatingBtn = document.getElementById("skipRatingBtn");
  const submitRatingBtn = document.getElementById("submitRatingBtn");
  const ratingLabels = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];
  let selectedCallStars = 0;
  let activeRatingRoom = { roomId: "", roomName: "" };

  function renderStarStates(hoverValue = 0) {
    ratingStarBtns.forEach((btn) => {
      const value = Number(btn.dataset.star);
      btn.classList.toggle("is-active", value <= selectedCallStars);
      btn.classList.toggle("is-hovered", hoverValue > 0 && value <= hoverValue);
    });
    const activeScore = hoverValue || selectedCallStars;
    if (ratingLabelText) {
      ratingLabelText.textContent = activeScore
        ? `${activeScore} / 5 — ${ratingLabels[activeScore]}`
        : "Tap a star to rate";
    }
    if (submitRatingBtn) {
      submitRatingBtn.disabled = selectedCallStars === 0;
    }
  }

  function closeCallRatingModal() {
    if (!callRatingModal) return;
    callRatingModal.classList.remove("is-visible");
    callRatingModal.setAttribute("aria-hidden", "true");
    window.history.replaceState({}, "", window.location.pathname);
  }

  function openCallRatingModal(detail = {}) {
    if (!callRatingModal) return;
    activeRatingRoom = {
      roomId: detail.roomId || "",
      roomName: detail.roomName || "",
    };
    selectedCallStars = 0;
    if (ratingFeedbackInput) ratingFeedbackInput.value = "";
    if (submitRatingBtn) submitRatingBtn.textContent = "Submit rating";
    renderStarStates(0);

    if (ratingModalBadge) {
      if (detail.endedByHost && !detail.wasHost) {
        ratingModalBadge.textContent = "Host ended the call";
      } else if (detail.endedByHost && detail.wasHost) {
        ratingModalBadge.textContent = "Call ended for everyone";
      } else {
        ratingModalBadge.textContent = "Call ended";
      }
    }

    if (ratingModalSubtitle) {
      ratingModalSubtitle.textContent = detail.roomName
        ? `How was your call in "${detail.roomName}"?`
        : "How was your audio & video experience?";
    }

    callRatingModal.classList.add("is-visible");
    callRatingModal.setAttribute("aria-hidden", "false");
  }

  ratingStarBtns.forEach((btn) => {
    const starValue = Number(btn.dataset.star);
    btn.addEventListener("mouseenter", () => renderStarStates(starValue));
    btn.addEventListener("mouseleave", () => renderStarStates(0));
    btn.addEventListener("click", () => {
      selectedCallStars = starValue;
      renderStarStates(0);
    });
  });

  if (closeRatingModalBtn) {
    closeRatingModalBtn.addEventListener("click", closeCallRatingModal);
  }
  if (skipRatingBtn) {
    skipRatingBtn.addEventListener("click", closeCallRatingModal);
  }
  if (submitRatingBtn) {
    submitRatingBtn.addEventListener("click", async () => {
      if (selectedCallStars === 0) return;
      const ratedScore = selectedCallStars;
      const feedback = ratingFeedbackInput ? ratingFeedbackInput.value.trim() : "";

      if (!activeRatingRoom.roomId) {
        closeCallRatingModal();
        showToast("Thank you for your feedback!");
        return;
      }

      submitRatingBtn.disabled = true;
      submitRatingBtn.textContent = "Saving...";

      try {
        await submitCallRating({
          roomId: activeRatingRoom.roomId,
          roomName: activeRatingRoom.roomName,
          stars: ratedScore,
          feedback,
        });
        closeCallRatingModal();
        showToast("Thank you for rating your call!");
      } catch (err) {
        if (err.message === "ROOM_NOT_FOUND") {
          keepButtonLocked = true;
          pendingInviteRoom = null;
          if (joinModalCapacity) joinModalCapacity.textContent = "Room ended";
          joinModalRoomName.textContent = "Room unavailable";
          joinModalMeta.textContent = "This room link is invalid or the call has already ended.";
          joinPinSection.classList.add("is-hidden");
          setJoinModalError("");
          setJoinButtonLocked(true, "Join room");
          return;
        }
        if (err?.message === "ALREADY_RATED") {
          closeCallRatingModal();
          showToast("Your rating for this call was already saved.");
        } else {
          console.error("Save call rating error:", err);
          submitRatingBtn.disabled = false;
          submitRatingBtn.textContent = "Submit rating";
          showToast("Unable to save your rating right now. Please try again.");
        }
      }
    });
  }

  // Restore clean home.html create page, strip join URL, and show 5-star rating popup
  window.addEventListener("tf:leave-room", (event) => {
    const detail = event.detail || {};
    const currentUid = auth.currentUser?.uid;
    const previousActive = readRoomSession(TF_ACTIVE_ROOM_KEY, currentUid);
    clearActiveRoomSession();
    window.TFWebRTC?.leaveSecureRoom?.();

    // Ensure browser URL stays clean on home.html (never leaves ?room=... in the bar)
    window.history.replaceState({}, "", window.location.pathname);
    sessionStorage.removeItem("tfPendingRoomId");
    window.__tfInvitePrompted = false;
    window.__tfActiveCreatedRoom = null;

    // If a member left voluntarily while the host did not end the call, show Rejoin UI
    if (
      !detail.wasHost &&
      !detail.endedByHost &&
      previousActive &&
      (!detail.roomId || previousActive.roomId === detail.roomId)
    ) {
      saveLeftRoomSession(previousActive);
      showRejoinRoomBanner(previousActive);
    } else {
      hideRejoinRoomBanner(true);
    }

    if (joinRoomModal) {
      joinRoomModal.classList.remove("is-visible");
      joinRoomModal.setAttribute("aria-hidden", "true");
    }

    // Return to centered Create a new room view
    if (mainGrid) {
      mainGrid.classList.remove("is-room-created");
    }
    if (passCard) {
      passCard.setAttribute("aria-hidden", "true");
    }
    if (lobbyWrapper) {
      lobbyWrapper.style.display = "";
    }

    if (detail.endedByHost && !detail.wasHost) {
      showToast("The host ended the call.");
    } else if (detail.endedByHost && detail.wasHost) {
      showToast("Call ended for everyone.");
    } else {
      showToast("You left the call.");
    }

    openCallRatingModal(detail);
  });

  // User Profile Dropdown & Firebase Auth Session
  const userMenuWrapper = document.getElementById("userMenuWrapper");
  const userProfileBtn = document.getElementById("userProfileBtn");
  const userProfileDropdown = document.getElementById("userProfileDropdown");
  const navUserAvatar = document.getElementById("navUserAvatar");
  const navUserName = document.getElementById("navUserName");
  const dropdownUserAvatar = document.getElementById("dropdownUserAvatar");
  const dropdownUserName = document.getElementById("dropdownUserName");
  const dropdownUserEmail = document.getElementById("dropdownUserEmail");
  const hostNameLabel = document.getElementById("hostNameLabel");
  const syncGooglePhotoBtn = document.getElementById("syncGooglePhotoBtn");
  const logoutBtn = document.getElementById("logoutBtn");
  let activeUserProfile = { username: "TF User", email: "", photoURL: "" };

  function applyUserProfileUI(profile) {
    activeUserProfile = { ...activeUserProfile, ...profile };
    const displayName = activeUserProfile.username || "TF User";
    const email = activeUserProfile.email || "";
    const photoURL = activeUserProfile.photoURL || "";

    if (navUserName) navUserName.textContent = displayName;
    if (dropdownUserName) dropdownUserName.textContent = displayName;
    if (dropdownUserEmail) dropdownUserEmail.textContent = email;
    if (hostNameLabel) hostNameLabel.textContent = `Host: ${displayName}`;

    renderAvatarContent(navUserAvatar, photoURL, displayName, email);
    renderAvatarContent(dropdownUserAvatar, photoURL, displayName, email);

    if (syncGooglePhotoBtn) {
      syncGooglePhotoBtn.classList.toggle("is-hidden", Boolean(photoURL));
    }
  }

  async function savePhotoUrlToFirestore(uid, photoURL) {
    if (!uid || !photoURL) return;
    const userQuery = query(collection(db, "users"), where("uid", "==", uid));
    const snapshot = await getDocs(userQuery);
    if (!snapshot.empty) {
      await updateDoc(snapshot.docs[0].ref, { photoURL });
    }
  }

  if (syncGooglePhotoBtn) {
    syncGooglePhotoBtn.addEventListener("click", async () => {
      const currentUser = auth.currentUser;
      if (!currentUser) return;

      syncGooglePhotoBtn.disabled = true;

      try {
        const provider = new GoogleAuthProvider();
        if (currentUser.email) {
          provider.setCustomParameters({ login_hint: currentUser.email });
        }

        const result = await linkWithPopup(currentUser, provider);
        const photoURL = extractGooglePhotoUrl(result.user);

        if (!photoURL) {
          showToast("No Google profile photo found on this account.");
          return;
        }

        await updateProfile(result.user, { photoURL });
        await savePhotoUrlToFirestore(result.user.uid, photoURL);

        const updatedProfile = { ...activeUserProfile, photoURL };
        localStorage.setItem("tfUserProfile", JSON.stringify(updatedProfile));
        applyUserProfileUI(updatedProfile);
        setDropdownOpen(false);
        showToast("Google profile photo synced!");
      } catch (error) {
        if (error?.code === "auth/provider-already-linked") {
          const existingPhoto = extractGooglePhotoUrl(currentUser);
          if (existingPhoto) {
            await updateProfile(currentUser, { photoURL: existingPhoto });
            await savePhotoUrlToFirestore(currentUser.uid, existingPhoto);
            const updatedProfile = { ...activeUserProfile, photoURL: existingPhoto };
            localStorage.setItem("tfUserProfile", JSON.stringify(updatedProfile));
            applyUserProfileUI(updatedProfile);
            setDropdownOpen(false);
            showToast("Google profile photo synced!");
            return;
          }
        }
        if (error?.code === "auth/credential-already-in-use") {
          showToast("That Google account is already linked to another user.");
        } else if (error?.code === "auth/popup-closed-by-user") {
          showToast("Profile photo update cancelled.");
        } else {
          console.error("Google photo sync error:", error);
          showToast("Unable to update profile photo. Please try again.");
        }
      } finally {
        syncGooglePhotoBtn.disabled = false;
      }
    });
  }

  function showRoomJoinLoader(
    title = "Preparing your room...",
    subtitle = "Checking room details, please wait."
  ) {
    const loader = document.getElementById("roomJoinLoader");
    if (!loader) return;
    const titleEl = loader.querySelector(".room-join-loader-title");
    const subEl = loader.querySelector(".room-join-loader-sub");
    if (titleEl) titleEl.textContent = title;
    if (subEl) subEl.textContent = subtitle;
    loader.classList.add("is-visible");
    loader.setAttribute("aria-hidden", "false");
  }

  function hideRoomJoinLoader() {
    const loader = document.getElementById("roomJoinLoader");
    if (!loader) return;
    loader.classList.remove("is-visible");
    loader.setAttribute("aria-hidden", "true");
  }

  // Instant paint from cached profile while Firebase verifies session
  try {
    const cached = JSON.parse(localStorage.getItem("tfUserProfile") || "null");
    if (cached) {
      applyUserProfileUI(cached);
      if (new URLSearchParams(window.location.search).get("room")) {
        showRoomJoinLoader();
      } else if (sessionStorage.getItem(TF_ACTIVE_ROOM_KEY)) {
        showRoomJoinLoader(
          "Rejoining your room...",
          "Restoring your call connection, please wait."
        );
      }
    }
  } catch {
    // Ignore invalid cache
  }

  function setDropdownOpen(open) {
    if (!userProfileDropdown || !userProfileBtn) return;
    userProfileDropdown.classList.toggle("is-open", open);
    userProfileBtn.setAttribute("aria-expanded", String(open));
  }

  if (userProfileBtn) {
    userProfileBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      const isOpen = userProfileDropdown.classList.contains("is-open");
      setDropdownOpen(!isOpen);
    });
  }

  document.addEventListener("click", (event) => {
    if (userMenuWrapper && !userMenuWrapper.contains(event.target)) {
      setDropdownOpen(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setDropdownOpen(false);
    }
  });

  if (logoutBtn) {
    logoutBtn.addEventListener("click", async () => {
      try {
        if (activeUserProfile.email || activeUserProfile.photoURL) {
          localStorage.setItem("tfLastUserProfile", JSON.stringify(activeUserProfile));
        }
        clearActiveRoomSession();
        hideRejoinRoomBanner(true);
        await signOut(auth);
        localStorage.removeItem("tfUserProfile");
        showToast("Logged out successfully.");
        setTimeout(() => {
          window.location.replace("index.html");
        }, 500);
      } catch (error) {
        console.error("Logout error:", error);
        showToast("Unable to sign out right now. Please try again.");
      }
    });
  }

  onAuthStateChanged(auth, async (user) => {
    const invitedRoomId = new URLSearchParams(window.location.search).get("room");
    if (!user) {
      hideRoomJoinLoader();
      if (invitedRoomId) {
        sessionStorage.setItem("tfPendingRoomId", invitedRoomId);
      }
      localStorage.removeItem("tfUserProfile");
      window.location.replace(
        invitedRoomId
          ? `index.html?room=${encodeURIComponent(invitedRoomId)}`
          : "index.html"
      );
      return;
    }

    const authPhotoURL = extractGooglePhotoUrl(user);
    let profile = {
      username: user.displayName || (user.email ? user.email.split("@")[0] : "TF User"),
      email: user.email || "",
      photoURL: authPhotoURL,
    };

    try {
      const userQuery = query(collection(db, "users"), where("uid", "==", user.uid));
      const snapshot = await getDocs(userQuery);
      if (!snapshot.empty) {
        const userDocRef = snapshot.docs[0].ref;
        const data = snapshot.docs[0].data();
        const resolvedPhoto = authPhotoURL || data.photoURL || "";

        if (authPhotoURL && data.photoURL !== authPhotoURL) {
          await updateDoc(userDocRef, { photoURL: authPhotoURL });
        }

        profile = {
          username: data.username || data.fullName || profile.username,
          email: data.email || profile.email,
          photoURL: resolvedPhoto,
        };
      }
    } catch (error) {
      console.error("Profile fetch error:", error);
    }

    localStorage.setItem("tfUserProfile", JSON.stringify(profile));
    localStorage.setItem("tfLastUserProfile", JSON.stringify(profile));
    applyUserProfileUI(profile);
    restoreSavedHostReminders(user.uid);

    if (invitedRoomId && !window.__tfInvitePrompted) {
      window.__tfInvitePrompted = true;
      openSharedRoomInvite(invitedRoomId, profile);
      return;
    }

    const savedActiveRoom = readRoomSession(TF_ACTIVE_ROOM_KEY, user.uid);
    if (savedActiveRoom && !window.__tfReloadRejoinAttempted) {
      window.__tfReloadRejoinAttempted = true;
      rejoinSavedRoom(savedActiveRoom, profile, { isReload: true });
      return;
    }

    hideRoomJoinLoader();
    const savedLeftRoom = readRoomSession(TF_LEFT_ROOM_KEY, user.uid);
    if (savedLeftRoom) {
      showRejoinRoomBanner(savedLeftRoom);
    }
  });

  // Shared Room Link Join Flow (up to 16 WebRTC members)
  const joinRoomModal = document.getElementById("joinRoomModal");
  const closeJoinModalBtn = document.getElementById("closeJoinModalBtn");
  const joinModalCapacity = document.getElementById("joinModalCapacity");
  const joinModalRoomName = document.getElementById("joinModalRoomName");
  const joinModalMeta = document.getElementById("joinModalMeta");
  const joinRoomForm = document.getElementById("joinRoomForm");
  const joinPinSection = document.getElementById("joinPinSection");
  const joinPinInput = document.getElementById("joinPinInput");
  const joinModalError = document.getElementById("joinModalError");
  const confirmJoinRoomBtn = document.getElementById("confirmJoinRoomBtn");
  let pendingInviteRoom = null;

  function setJoinModalError(msg) {
    if (!joinModalError) return;
    joinModalError.textContent = msg || "";
    joinModalError.classList.toggle("is-visible", Boolean(msg));
  }

  function setJoinButtonLocked(locked, label = "Join room") {
    if (!confirmJoinRoomBtn) return;
    const isLocked = Boolean(locked);
    confirmJoinRoomBtn.disabled = isLocked;
    confirmJoinRoomBtn.classList.toggle("is-disabled", isLocked);
    confirmJoinRoomBtn.setAttribute("aria-disabled", String(isLocked));
    confirmJoinRoomBtn.textContent = label;
  }

  function closeJoinModal() {
    if (!joinRoomModal) return;
    joinRoomModal.classList.remove("is-visible");
    joinRoomModal.setAttribute("aria-hidden", "true");
    window.history.replaceState({}, "", window.location.pathname);
  }

  if (closeJoinModalBtn) {
    closeJoinModalBtn.addEventListener("click", closeJoinModal);
  }

  async function openSharedRoomInvite(roomId, profile) {
    if (!joinRoomModal) return;
    setJoinModalError("");
    showRoomJoinLoader();

    try {
      const [info] = await Promise.all([
        getSecureRoomInfo(roomId),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);

      if (!info.exists) {
        pendingInviteRoom = null;
        if (joinModalCapacity) joinModalCapacity.textContent = "Room ended";
        joinModalRoomName.textContent = "Room unavailable";
        joinModalMeta.textContent = "This room link is invalid or the call has already ended.";
        joinPinSection.classList.add("is-hidden");
        setJoinButtonLocked(true, "Join room");
      } else if (
        info.room.isScheduled &&
        info.room.scheduledAt &&
        Date.now() < Number(info.room.scheduledAt)
      ) {
        hideRoomJoinLoader();
        openScheduleWaitModal({
          roomName: info.room.roomName,
          scheduledAt: info.room.scheduledAt,
          isHost: info.room.hostUid === auth.currentUser?.uid,
          onReady: () => openSharedRoomInvite(roomId, profile),
        });
        return;
      } else {
        pendingInviteRoom = { roomId, ...info.room, profile };
        joinModalRoomName.textContent = info.room.roomName;
        joinModalCapacity.textContent = `${info.participantCount} / ${info.room.maxMembers || 16} members`;
        const chatModeLabel =
          info.room.allowMemberChat === false ? " · Host-only chat" : "";
        joinModalMeta.textContent = `Host: ${info.room.hostName} · ${
          info.room.callMode === "voice" ? "Voice only" : "Video & voice"
        }${chatModeLabel}`;
        joinPinSection.classList.toggle("is-hidden", !info.room.requirePasscode);

        if (info.isFull) {
          setJoinModalError("This room is full (maximum 16 people).");
          setJoinButtonLocked(true, "Join room");
        } else {
          setJoinButtonLocked(false, "Join room");
        }
      }

      hideRoomJoinLoader();
      joinRoomModal.classList.add("is-visible");
      joinRoomModal.setAttribute("aria-hidden", "false");

      if (info.exists && !info.isFull && info.room.requirePasscode && joinPinInput) {
        setTimeout(() => joinPinInput.focus(), 80);
      }
    } catch (err) {
        if (err.message === "ROOM_NOT_FOUND") {
          keepButtonLocked = true;
          pendingInviteRoom = null;
          if (joinModalCapacity) joinModalCapacity.textContent = "Room ended";
          joinModalRoomName.textContent = "Room unavailable";
          joinModalMeta.textContent = "This room link is invalid or the call has already ended.";
          joinPinSection.classList.add("is-hidden");
          setJoinModalError("");
          setJoinButtonLocked(true, "Join room");
          return;
        }
      console.error("Load invite room error:", err);
      hideRoomJoinLoader();
      pendingInviteRoom = null;
      if (joinModalCapacity) joinModalCapacity.textContent = "Unavailable";
      joinModalRoomName.textContent = "Room unavailable";
      joinModalMeta.textContent = "Unable to load room details right now.";
      joinPinSection.classList.add("is-hidden");
      setJoinButtonLocked(true, "Join room");
      setJoinModalError("Unable to open this room right now. Please try again.");
      joinRoomModal.classList.add("is-visible");
      joinRoomModal.setAttribute("aria-hidden", "false");
    }
  }

  if (joinRoomForm) {
    joinRoomForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!pendingInviteRoom || confirmJoinRoomBtn?.disabled) return;

      const enteredPin = joinPinInput ? joinPinInput.value.trim() : "";
      if (pendingInviteRoom.requirePasscode && enteredPin.length !== 4) {
        setJoinModalError("Enter the 4-digit room password to join.");
        if (joinPinInput) joinPinInput.focus();
        return;
      }

      let keepButtonLocked = false;
      setJoinModalError("");
      setJoinButtonLocked(true, "Joining room...");

      try {
        const rtcState = await joinSecureRoom({
          roomId: pendingInviteRoom.roomId,
          pin: enteredPin,
          profile: pendingInviteRoom.profile,
        });

        const inviteUrlForRoom = window.location.href;
        if (auth.currentUser) {
          saveActiveRoomSession({
            uid: auth.currentUser.uid,
            roomId: pendingInviteRoom.roomId,
            roomName: pendingInviteRoom.roomName,
            hostName: pendingInviteRoom.hostName || "Host",
            mode: pendingInviteRoom.callMode || "video",
            roomUrl: inviteUrlForRoom,
            requirePasscode: Boolean(pendingInviteRoom.requirePasscode),
            allowMemberChat: pendingInviteRoom.allowMemberChat !== false,
            isHost: pendingInviteRoom.hostUid === auth.currentUser.uid,
            pinProof: rtcState.pinProof || "",
          });
        }
        hideRejoinRoomBanner(true);

        joinRoomModal.classList.remove("is-visible");
        joinRoomModal.setAttribute("aria-hidden", "true");
        showToast(`Joined ${pendingInviteRoom.roomName}`);

        if (lobbyWrapper) {
          lobbyWrapper.style.display = "none";
        }

        window.history.replaceState({}, "", window.location.pathname);
        sessionStorage.removeItem("tfPendingRoomId");

        window.dispatchEvent(
          new CustomEvent("tf:enter-room", {
            detail: {
              roomId: pendingInviteRoom.roomId,
              roomName: pendingInviteRoom.roomName,
              mode: pendingInviteRoom.callMode || "video",
              roomUrl: inviteUrlForRoom,
              pin: enteredPin,
              requirePasscode: Boolean(pendingInviteRoom.requirePasscode),
              allowMemberChat: pendingInviteRoom.allowMemberChat !== false,
              isHost: false,
            },
          })
        );
      } catch (err) {
        if (err.message === "ROOM_NOT_FOUND") {
          keepButtonLocked = true;
          pendingInviteRoom = null;
          if (joinModalCapacity) joinModalCapacity.textContent = "Room ended";
          joinModalRoomName.textContent = "Room unavailable";
          joinModalMeta.textContent = "This room link is invalid or the call has already ended.";
          joinPinSection.classList.add("is-hidden");
          setJoinModalError("");
          setJoinButtonLocked(true, "Join room");
          return;
        }
        if (err.message === "ROOM_NOT_STARTED") {
          joinRoomModal.classList.remove("is-visible");
          joinRoomModal.setAttribute("aria-hidden", "true");
          openScheduleWaitModal({
            roomName: pendingInviteRoom.roomName,
            scheduledAt: pendingInviteRoom.scheduledAt,
            isHost: pendingInviteRoom.hostUid === auth.currentUser?.uid,
            onReady: () => openSharedRoomInvite(pendingInviteRoom.roomId, pendingInviteRoom.profile),
          });
        } else if (err.message === "INVALID_PIN") {
          setJoinModalError("Wrong 4-digit password. Please try again.");
        } else if (err.message === "ROOM_FULL") {
          setJoinModalError("This room is full (maximum 16 people).");
        } else {
          console.error("Join WebRTC room error:", err);
          setJoinModalError("Unable to join the call. Please allow camera and microphone access.");
        }
      } finally {
        if (!keepButtonLocked) {
          setJoinButtonLocked(false, "Join room");
        }
      }
    });
  }

  // Initialize state
  syncPassPinDisplay();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initHomePage);
} else {
  initHomePage();
}