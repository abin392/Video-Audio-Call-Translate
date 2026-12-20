import { auth, db } from "./firebase-config.js";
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
    showToast(`New passcode generated: ${getPinValue()}`);
  });

  // Passcode toggle
  requirePasscodeToggle.addEventListener("change", () => {
    syncPassPinDisplay();
  });

  // Create room & generate link submit
  roomForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const roomName = roomNameInput.value.trim();
    if (!roomName) {
      roomNameInput.focus();
      showToast("Please enter a room name first.");
      return;
    }

    if (requirePasscodeToggle.checked && getPinValue().length < 4) {
      const emptyPin = pinInputs.find((input) => !input.value.trim());
      if (emptyPin) emptyPin.focus();
      showToast("Please enter all 4 digits for the room passcode.");
      return;
    }

    updateRoomLink(true);
    syncPassPinDisplay();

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

    showToast("Encrypted room link generated!");
  });

  // Copy link
  copyLinkBtn.addEventListener("click", () => {
    copyToClipboard(currentRoomUrl, "Room link copied to clipboard");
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

    copyToClipboard(shareText, "Invite details copied to clipboard");
  });

  // Copy PIN
  copyPinBtn.addEventListener("click", () => {
    if (!requirePasscodeToggle.checked) return;
    const pin = getPinValue();
    if (pin.length < 4) {
      showToast("Complete the 4-digit PIN first.");
      return;
    }
    copyToClipboard(pin, `PIN ${pin} copied to clipboard`);
  });

  const lobbyWrapper = document.querySelector(".page-wrapper");

  // Enter room now -> mount React Room view
  enterRoomBtn.addEventListener("click", () => {
    const roomPayload = {
      roomName: passRoomTitle.textContent.trim() || "Product Design Sync · Q4 Launch",
      mode: selectedMode,
      roomUrl: currentRoomUrl,
      pin: requirePasscodeToggle.checked ? getPinValue() : "",
      requirePasscode: requirePasscodeToggle.checked,
    };

    if (lobbyWrapper) {
      lobbyWrapper.style.display = "none";
    }

    window.dispatchEvent(new CustomEvent("tf:enter-room", { detail: roomPayload }));
  });

  // Restore home lobby when leaving the React Room
  window.addEventListener("tf:leave-room", () => {
    if (lobbyWrapper) {
      lobbyWrapper.style.display = "";
    }
    showToast("You left the call.");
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
          showToast("Google photo sync cancelled.");
        } else {
          console.error("Google photo sync error:", error);
          showToast("Could not sync Google photo. Try again.");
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
        showToast("Could not log out. Please try again.");
      }
    });
  }

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      localStorage.removeItem("tfUserProfile");
      window.location.replace("index.html");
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
  });

  // Initialize state
  syncPassPinDisplay();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initHomePage);
} else {
  initHomePage();
}