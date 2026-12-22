import { auth, db } from "./firebase-config.js";
import {
  createSecureRoom,
  getSecureRoomInfo,
  joinSecureRoom,
  submitCallRating,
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

    try {
      const allowMemberChat = allowMemberChatToggle
        ? allowMemberChatToggle.checked
        : true;

      const created = await createSecureRoom({
        roomName,
        callMode: selectedMode,
        requirePasscode: requirePin,
        allowMemberChat,
        pin: enteredPin,
        hostName: activeUserProfile.username,
      });

      window.__tfActiveCreatedRoom = created;
      currentRoomUrl = created.roomUrl;
      passRoomTitle.textContent = created.roomName;
      generatedLinkText.textContent = created.roomUrl;
      generatedLinkText.title = created.roomUrl;
      syncPassPinDisplay();
    } catch (err) {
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

    showToast("Room link is ready to share!");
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
    const shareText = `Join "${passRoomTitle.textContent}" on TF${pinInfo}: ${currentRoomUrl}`;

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

  // Enter room now -> connect WebRTC & mount React Room view
  enterRoomBtn.addEventListener("click", () => {
    const created = window.__tfActiveCreatedRoom;
    if (created && !window.TFWebRTC?.getSessionState().connected) {
      joinSecureRoom({
        roomId: created.roomId,
        pin: created.pin,
        profile: activeUserProfile,
      }).catch((err) => {
        console.error("Host WebRTC connect error:", err);
        showToast("Could not connect to the room.");
      });
    }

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
    window.TFWebRTC?.leaveSecureRoom?.();

    // Ensure browser URL stays clean on home.html (never leaves ?room=... in the bar)
    window.history.replaceState({}, "", window.location.pathname);
    sessionStorage.removeItem("tfPendingRoomId");
    window.__tfInvitePrompted = false;
    window.__tfActiveCreatedRoom = null;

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

  // Instant paint from cached profile while Firebase verifies session
  try {
    const cached = JSON.parse(localStorage.getItem("tfUserProfile") || "null");
    if (cached) applyUserProfileUI(cached);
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

    if (invitedRoomId && !window.__tfInvitePrompted) {
      window.__tfInvitePrompted = true;
      openSharedRoomInvite(invitedRoomId, profile);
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
    joinRoomModal.classList.add("is-visible");
    joinRoomModal.setAttribute("aria-hidden", "false");

    try {
      const info = await getSecureRoomInfo(roomId);
      if (!info.exists) {
        joinModalRoomName.textContent = "Room unavailable";
        joinModalMeta.textContent = "This room link is invalid or the call has already ended.";
        joinPinSection.classList.add("is-hidden");
        confirmJoinRoomBtn.disabled = true;
        return;
      }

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
        confirmJoinRoomBtn.disabled = true;
      } else {
        confirmJoinRoomBtn.disabled = false;
        if (info.room.requirePasscode && joinPinInput) joinPinInput.focus();
      }
    } catch (err) {
      console.error("Load invite room error:", err);
      setJoinModalError("Unable to open this room right now. Please try again.");
    }
  }

  if (joinRoomForm) {
    joinRoomForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!pendingInviteRoom) return;

      const enteredPin = joinPinInput ? joinPinInput.value.trim() : "";
      if (pendingInviteRoom.requirePasscode && enteredPin.length !== 4) {
        setJoinModalError("Enter the 4-digit room password to join.");
        if (joinPinInput) joinPinInput.focus();
        return;
      }

      setJoinModalError("");
      confirmJoinRoomBtn.disabled = true;
      confirmJoinRoomBtn.textContent = "Joining room...";

      try {
        await joinSecureRoom({
          roomId: pendingInviteRoom.roomId,
          pin: enteredPin,
          profile: pendingInviteRoom.profile,
        });

        joinRoomModal.classList.remove("is-visible");
        joinRoomModal.setAttribute("aria-hidden", "true");
       showToast(`Joined ${pendingInviteRoom.roomName}`);

        if (lobbyWrapper) {
          lobbyWrapper.style.display = "none";
        }

        const inviteUrlForRoom = window.location.href;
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
        if (err.message === "INVALID_PIN") {
          setJoinModalError("Wrong 4-digit password. Please try again.");
        } else if (err.message === "ROOM_FULL") {
          setJoinModalError("This room is full (maximum 16 people).");
        } else {
          console.error("Join WebRTC room error:", err);
          setJoinModalError("Unable to join the call. Please allow camera and microphone access.");
        }
      } finally {
        confirmJoinRoomBtn.disabled = false;
        confirmJoinRoomBtn.textContent = "Join room";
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