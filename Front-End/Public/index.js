import { auth, db, loadPublicEmailConfig } from "./firebase-config.js";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  GoogleAuthProvider,
  signInWithPopup,
  updateProfile,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const EMAILJS_CONFIG = {
  publicKey: "",
  serviceId: "",
  templateId: "",
};

function formatOtpCountdown(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

async function hashEmail(email) {
  const normalized = email.trim().toLowerCase();
  const data = new TextEncoder().encode(normalized);
  const hashBuffer = await window.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function isEmailRegisteredInDb(email) {
  const emailHash = await hashEmail(email);
  const lookupSnap = await getDoc(doc(db, "emailLookup", emailHash));
  return lookupSnap.exists();
}

async function registerEmailInDb(email, uid) {
  if (!email) return;
  const emailHash = await hashEmail(email);
  const lookupRef = doc(db, "emailLookup", emailHash);
  const existing = await getDoc(lookupRef);
  if (!existing.exists()) {
    await setDoc(lookupRef, {
      exists: true,
      uid,
      createdAt: serverTimestamp(),
    });
  }
}

function formatUsernameDocId(name, fallbackUid) {
  const cleaned = (name || "")
    .trim()
    .replace(/\//g, "-")
    .replace(/^\.+$/, "");
  return cleaned || fallbackUid;
}

function getFormattedSignUpDate() {
  return new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

async function saveUserDocByUsername(name, uid, userData) {
  const baseDocId = formatUsernameDocId(name, uid);
  try {
    await setDoc(doc(db, "users", baseDocId), userData);
    return baseDocId;
  } catch (error) {
    // Prevent overwriting if another user already has the exact same username
    if (error?.code === "permission-denied") {
      const uniqueDocId = `${baseDocId}_${uid.slice(0, 4)}`;
      await setDoc(doc(db, "users", uniqueDocId), userData);
      return uniqueDocId;
    }
    throw error;
  }
}

async function updateLastLoginByUid(uid, extraFields = {}) {
  const userQuery = query(collection(db, "users"), where("uid", "==", uid));
  const snapshot = await getDocs(userQuery);
  if (!snapshot.empty) {
    const existingData = snapshot.docs[0].data() || {};
    await updateDoc(snapshot.docs[0].ref, {
      lastLoginAt: serverTimestamp(),
      ...extraFields,
    });
    return existingData;
  }
  return null;
}

// Client-side AES-GCM-256 encryption with PBKDF2-SHA256 key derivation
async function encryptUserPayload(payload, passphrase) {
  const encoder = new TextEncoder();
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  const aesKey = await window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );

  const encryptedBuffer = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aesKey,
    encoder.encode(JSON.stringify(payload))
  );

  const toBase64 = (buffer) =>
    btoa(String.fromCharCode(...new Uint8Array(buffer)));

  return {
    cipherText: toBase64(encryptedBuffer),
    iv: toBase64(iv),
    salt: toBase64(salt),
    algorithm: "AES-GCM-256/PBKDF2-SHA256",
  };
}

function getFirebaseErrorMessage(error) {
  const errorMap = {
    "auth/email-already-in-use": "This email is already registered. Try signing in.",
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/weak-password": "Password is too weak. Use at least 8 characters.",
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/user-not-found": "No account found with this email.",
    "auth/wrong-password": "Incorrect password.",
    "auth/too-many-requests": "Too many attempts. Please wait and try again.",
    "auth/popup-closed-by-user": "Google sign-in popup was closed.",
    "auth/network-request-failed": "Network error. Check your internet connection.",
  };
  return errorMap[error?.code] || "Authentication failed. Please try again.";
}

function initAuthPage() {
  const authCard = document.getElementById("authCard");
  const showSignUpBtn = document.getElementById("showSignUpBtn");
  const showSignInBtn = document.getElementById("showSignInBtn");

  const signInForm = document.getElementById("signInForm");
  const signInEmail = document.getElementById("signInEmail");
  const signInPassword = document.getElementById("signInPassword");
  const forgotPasswordBtn = document.getElementById("forgotPasswordBtn");
  const quickSsoBtn = document.getElementById("quickSsoBtn");
  const linkedUserAvatar = document.getElementById("linkedUserAvatar");

  const signUpForm = document.getElementById("signUpForm");
  const fullNameInput = document.getElementById("fullNameInput");

  function getSelectedSignUpGender() {
    const checked = document.querySelector('input[name="signUpGender"]:checked');
    const val = String(checked?.value || "").trim().toLowerCase();
    return val === "male" || val === "female" ? val : "";
  }
  const signUpEmail = document.getElementById("signUpEmail");
  const sendEmailOtpBtn = document.getElementById("sendEmailOtpBtn");
  const emailSpamNotice = document.getElementById("emailSpamNotice");
  const emailOtpStatusText = document.getElementById("emailOtpStatusText");
  const emailOtpInputs = Array.from(document.querySelectorAll("#emailOtpGrid .otp-input"));
  const signUpPassword = document.getElementById("signUpPassword");
  const googleAuthBtn = document.getElementById("googleAuthBtn");

  const passwordToggleButtons = document.querySelectorAll(".toggle-password-btn");
  const toastEl = document.getElementById("toast");
  const authLoaderOverlay = document.getElementById("authLoaderOverlay");
  const authLoaderBadgeText = document.getElementById("authLoaderBadgeText");
  const authLoaderTitle = document.getElementById("authLoaderTitle");
  const authLoaderSubtitle = document.getElementById("authLoaderSubtitle");

  function showAuthLoader(mode, customTitle, customSubtitle) {
    if (!authLoaderOverlay) return;
    const isSignUp = mode === "signup";
    authLoaderOverlay.dataset.mode = isSignUp ? "signup" : "signin";
    authLoaderOverlay.classList.remove("is-success");
    authLoaderOverlay.classList.add("is-visible");
    authLoaderOverlay.setAttribute("aria-hidden", "false");

    if (authLoaderBadgeText) {
      authLoaderBadgeText.textContent = isSignUp ? "Encrypted onboarding" : "Secure sign in";
    }
    if (authLoaderTitle) {
      authLoaderTitle.textContent =
        customTitle || (isSignUp ? "Creating your TF account..." : "Signing you in...");
    }
    if (authLoaderSubtitle) {
      authLoaderSubtitle.textContent =
        customSubtitle ||
        (isSignUp
          ? "Encrypting your profile and setting up your TF Studio workspace."
          : "Verifying your credentials and opening an encrypted session.");
    }
  }

  function updateAuthLoaderText(title, subtitle) {
    if (title && authLoaderTitle) authLoaderTitle.textContent = title;
    if (subtitle && authLoaderSubtitle) authLoaderSubtitle.textContent = subtitle;
  }

  function setAuthLoaderSuccess(title, subtitle) {
    if (!authLoaderOverlay) return;
    authLoaderOverlay.classList.add("is-success");
    if (authLoaderBadgeText) authLoaderBadgeText.textContent = "Verified";
    updateAuthLoaderText(title, subtitle);
  }

  function hideAuthLoader() {
    if (!authLoaderOverlay) return;
    authLoaderOverlay.classList.remove("is-visible", "is-success");
    authLoaderOverlay.setAttribute("aria-hidden", "true");
  }

  let toastTimer = null;
  let emailOtpCooldownTimer = null;
  let generatedEmailOtp = "";
  let emailOtpTarget = "";
  let emailOtpExpiresAt = 0;
  let isEmailOtpVerified = false;
  let isAuthActionInProgress = false;

  loadPublicEmailConfig().catch(() => {});

  function getLastUserProfile() {
    try {
      return JSON.parse(localStorage.getItem("tfLastUserProfile") || "null");
    } catch {
      return null;
    }
  }

  function cacheUserProfile(profile) {
    try {
      const serialized = JSON.stringify(profile);
      localStorage.setItem("tfUserProfile", serialized);
      localStorage.setItem("tfLastUserProfile", serialized);
    } catch {
      // Ignore storage errors
    }
  }

  function renderLastUserQuickAvatar() {
    if (!linkedUserAvatar) return;
    const lastProfile = getLastUserProfile();
    if (!lastProfile) return;

    const displayName = lastProfile.username || lastProfile.email || "TF User";
    const initials = displayName
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "TF";

    const renderInitials = () => {
      linkedUserAvatar.innerHTML = "";
      const span = document.createElement("span");
      span.className = "linked-avatar-initials";
      span.textContent = initials;
      linkedUserAvatar.appendChild(span);
    };

    if (lastProfile.photoURL) {
      linkedUserAvatar.innerHTML = "";
      const img = document.createElement("img");
      img.src = lastProfile.photoURL;
      img.alt = `${displayName} profile`;
      img.referrerPolicy = "no-referrer";
      img.onerror = renderInitials;
      linkedUserAvatar.appendChild(img);
    } else {
      renderInitials();
    }

    if (quickSsoBtn) {
      const hintLabel = lastProfile.email
        ? `Continue as ${displayName} (${lastProfile.email})`
        : `Continue as ${displayName}`;
      quickSsoBtn.title = hintLabel;
      quickSsoBtn.setAttribute("aria-label", hintLabel);
    }
  }

  renderLastUserQuickAvatar();

  function getPostAuthHomeUrl() {
    const urlRoom = new URLSearchParams(window.location.search).get("room");
    const pendingRoom = urlRoom || sessionStorage.getItem("tfPendingRoomId");
    if (pendingRoom) {
      sessionStorage.removeItem("tfPendingRoomId");
      return `home.html?room=${encodeURIComponent(pendingRoom)}`;
    }
    return "home.html";
  }

  // One-time sign up / sign in: skip auth screen if already logged in
  onAuthStateChanged(auth, (user) => {
    if (user && !isAuthActionInProgress) {
      window.location.replace(getPostAuthHomeUrl());
    }
  });

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove("is-visible");
    }, 2800);
  }

  function setAuthMode(mode) {
    const isSignUp = mode === "signup";
    authCard.classList.toggle("is-signup", isSignUp);

    if (window.innerWidth <= 860) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  // Slide Panel Switching
  showSignUpBtn.addEventListener("click", () => setAuthMode("signup"));
  showSignInBtn.addEventListener("click", () => setAuthMode("signin"));

  // Allow deep-linking via #signup
  if (window.location.hash === "#signup") {
    setAuthMode("signup");
  }

  // Password Visibility Toggles
  passwordToggleButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const targetInput = document.getElementById(button.dataset.target);
      if (!targetInput) return;

      const isHidden = targetInput.type === "password";
      targetInput.type = isHidden ? "text" : "password";
      button.classList.toggle("is-visible", isHidden);
      button.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
    });
  });

  function verifyEnteredEmailOtp() {
    if (!generatedEmailOtp || isEmailOtpVerified) return;

    const enteredCode = getOtpValue(emailOtpInputs);
    if (enteredCode.length < 6) {
      emailOtpStatusText.classList.remove("is-error");
      if (Date.now() <= emailOtpExpiresAt) {
        emailOtpStatusText.textContent = "OTP sent";
      }
      return;
    }

    clearInterval(emailOtpCooldownTimer);

    if (Date.now() > emailOtpExpiresAt) {
      sendEmailOtpBtn.disabled = false;
      sendEmailOtpBtn.textContent = "Try again";
      sendEmailOtpBtn.classList.remove("is-verified");
      sendEmailOtpBtn.classList.add("is-error");
      emailOtpStatusText.textContent = "OTP expired";
      emailOtpStatusText.classList.add("is-error");
      showToast("OTP expired (1 minute limit). Click Try again.");
      return;
    }

    if (enteredCode === generatedEmailOtp) {
      isEmailOtpVerified = true;
      sendEmailOtpBtn.disabled = true;
      sendEmailOtpBtn.textContent = "✓ Verified";
      sendEmailOtpBtn.classList.remove("is-error");
      sendEmailOtpBtn.classList.add("is-verified");
      emailOtpStatusText.textContent = "Verified";
      emailOtpStatusText.classList.remove("is-error");
      if (emailSpamNotice) emailSpamNotice.classList.remove("is-visible");
      emailOtpInputs.forEach((input) => {
        input.disabled = true;
      });
      showToast("Email OTP verified!");
    } else {
      sendEmailOtpBtn.disabled = false;
      sendEmailOtpBtn.textContent = "Try again";
      sendEmailOtpBtn.classList.remove("is-verified");
      sendEmailOtpBtn.classList.add("is-error");
      emailOtpStatusText.textContent = "Invalid OTP";
      emailOtpStatusText.classList.add("is-error");
      showToast("Incorrect OTP. Check the code or click Try again.");
    }
  }

  // 6-Digit OTP Input Behavior
  function bindOtpInputs(inputs, onChange) {
    inputs.forEach((input, index) => {
      input.addEventListener("input", (event) => {
        const digit = event.target.value.replace(/\D/g, "").slice(-1);
        event.target.value = digit;

        if (digit && index < inputs.length - 1) {
          inputs[index + 1].focus();
          inputs[index + 1].select();
        }
        if (onChange) onChange();
      });

      input.addEventListener("keydown", (event) => {
        if (event.key === "Backspace" && !input.value && index > 0) {
          inputs[index - 1].focus();
          inputs[index - 1].select();
        } else if (event.key === "ArrowLeft" && index > 0) {
          inputs[index - 1].focus();
        } else if (event.key === "ArrowRight" && index < inputs.length - 1) {
          inputs[index + 1].focus();
        }
      });

      input.addEventListener("paste", (event) => {
        event.preventDefault();
        const pasted = (event.clipboardData || window.clipboardData)
          .getData("text")
          .replace(/\D/g, "")
          .slice(0, 6);

        if (!pasted) return;

        pasted.split("").forEach((char, idx) => {
          if (inputs[idx]) {
            inputs[idx].value = char;
          }
        });

        const nextFocus = Math.min(pasted.length, inputs.length - 1);
        inputs[nextFocus].focus();
        if (onChange) onChange();
      });
    });
  }

  bindOtpInputs(emailOtpInputs, verifyEnteredEmailOtp);

  function getOtpValue(inputs) {
    return inputs.map((input) => input.value.trim()).join("");
  }

  // Reset OTP state if the user edits their email address
  signUpEmail.addEventListener("input", () => {
    const currentEmail = signUpEmail.value.trim().toLowerCase();
    if (emailOtpTarget && currentEmail !== emailOtpTarget) {
      clearInterval(emailOtpCooldownTimer);
      generatedEmailOtp = "";
      emailOtpTarget = "";
      emailOtpExpiresAt = 0;
      isEmailOtpVerified = false;
      sendEmailOtpBtn.disabled = false;
      sendEmailOtpBtn.textContent = "Send OTP";
      sendEmailOtpBtn.classList.remove("is-verified", "is-error");
      emailOtpInputs.forEach((input) => {
        input.value = "";
        input.disabled = false;
      });
      if (emailSpamNotice) emailSpamNotice.classList.remove("is-visible");
      emailOtpStatusText.textContent = "6-digit code";
      emailOtpStatusText.classList.remove("is-error");
    } else if (emailOtpStatusText.textContent === "Already registered") {
      emailOtpStatusText.textContent = "6-digit code";
      emailOtpStatusText.classList.remove("is-error");
    }
  });

  // Send Email OTP via EmailJS with Firebase duplicate check & 01:00 timer
  sendEmailOtpBtn.addEventListener("click", async () => {
    const emailValue = signUpEmail.value.trim();

    if (!emailValue || !emailValue.includes("@")) {
      signUpEmail.focus();
      showToast("Please enter a valid work email first.");
      return;
    }

    if (!window.emailjs) {
      showToast("Email service is still loading. Please try again.");
      return;
    }

    const originalLabel = sendEmailOtpBtn.textContent;
    sendEmailOtpBtn.disabled = true;
    sendEmailOtpBtn.textContent = "Checking...";

    try {
      const emailCfg = await loadPublicEmailConfig();
      if (!emailCfg.publicKey || !emailCfg.serviceId || !emailCfg.templateId) {
        sendEmailOtpBtn.disabled = false;
        sendEmailOtpBtn.textContent = originalLabel === "Checking..." ? "Send OTP" : originalLabel;
        showToast("EmailJS config missing in Firestore (appConfig/publicEmail).");
        return;
      }

      const alreadyRegistered = await isEmailRegisteredInDb(emailValue);
      if (alreadyRegistered) {
        sendEmailOtpBtn.disabled = false;
        sendEmailOtpBtn.textContent = originalLabel;
        emailOtpStatusText.textContent = "Already registered";
        if (emailSpamNotice) emailSpamNotice.classList.remove("is-visible");
        signUpEmail.focus();
        showToast("This email is already registered. Please sign in instead.");
        return;
      }

      sendEmailOtpBtn.textContent = "Sending...";

      const otpCode = String(Math.floor(100000 + Math.random() * 900000));
      const recipientName = fullNameInput.value.trim() || emailValue.split("@")[0];
      const logoUrl =
        emailCfg.logoUrl || new URL("img/TF logo.png", window.location.href).href;

      await window.emailjs.send(
        emailCfg.serviceId,
        emailCfg.templateId,
        {
          to_email: emailValue,
          to_name: recipientName,
          otp_code: otpCode,
          logo_url: logoUrl,
          expiry_minutes: "1",
        },
        { publicKey: emailCfg.publicKey }
      );

      generatedEmailOtp = otpCode;
      emailOtpTarget = emailValue.toLowerCase();
      emailOtpExpiresAt = Date.now() + 60 * 1000;
      isEmailOtpVerified = false;

      sendEmailOtpBtn.classList.remove("is-verified", "is-error");
      emailOtpStatusText.classList.remove("is-error");
      emailOtpStatusText.textContent = "OTP sent";
      emailOtpInputs.forEach((input) => {
        input.value = "";
        input.disabled = false;
      });

      if (emailSpamNotice) emailSpamNotice.classList.add("is-visible");
      showToast("OTP sent! Valid for 1 minute — check Inbox or Spam.");
      emailOtpInputs[0].focus();

      // 01:00 countdown & 1-minute expiry timer
      let secondsLeft = 60;
      sendEmailOtpBtn.disabled = true;
      sendEmailOtpBtn.textContent = formatOtpCountdown(secondsLeft);

      clearInterval(emailOtpCooldownTimer);
      emailOtpCooldownTimer = setInterval(() => {
        secondsLeft -= 1;
        if (secondsLeft <= 0) {
          clearInterval(emailOtpCooldownTimer);
          if (!isEmailOtpVerified) {
            sendEmailOtpBtn.disabled = false;
            sendEmailOtpBtn.textContent = "Try again";
            sendEmailOtpBtn.classList.add("is-error");
            emailOtpStatusText.textContent = "OTP expired";
            emailOtpStatusText.classList.add("is-error");
          }
        } else {
          sendEmailOtpBtn.textContent = formatOtpCountdown(secondsLeft);
        }
      }, 1000);
    } catch (error) {
      console.error("EmailJS OTP error:", error);
      sendEmailOtpBtn.disabled = false;
      sendEmailOtpBtn.textContent = originalLabel === "Checking..." ? "Send OTP" : originalLabel;
      if (emailSpamNotice) emailSpamNotice.classList.remove("is-visible");
      showToast("Failed to send OTP email. Check your EmailJS settings.");
    }
  });

  

  // Sign In Form Submission (Firebase Authentication)
  signInForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = signInEmail.value.trim();
    const password = signInPassword.value;
    const submitBtn = signInForm.querySelector('button[type="submit"]');

    if (!email || !email.includes("@")) {
      signInEmail.focus();
      showToast("Please enter a valid work email.");
      return;
    }

    if (!password) {
      signInPassword.focus();
      showToast("Please enter your password.");
      return;
    }

    try {
      isAuthActionInProgress = true;
      if (submitBtn) submitBtn.disabled = true;
      showAuthLoader("signin");

      const userCredential = await signInWithEmailAndPassword(auth, email, password);

      // Update last login timestamp and ensure email is indexed in emailLookup
      const existingUserData = await updateLastLoginByUid(userCredential.user.uid);
      await registerEmailInDb(userCredential.user.email || email, userCredential.user.uid);

      cacheUserProfile({
        username:
          existingUserData?.username ||
          userCredential.user.displayName ||
          email.split("@")[0],
        email: userCredential.user.email || email,
        photoURL: existingUserData?.photoURL || userCredential.user.photoURL || "",
        gender: existingUserData?.gender || "",
      });

      setAuthLoaderSuccess("Signed in!", "Opening your TF Studio workspace...");
      setTimeout(() => {
        window.location.href = getPostAuthHomeUrl();
      }, 900);
    } catch (error) {
      isAuthActionInProgress = false;
      hideAuthLoader();
      console.error("Sign in error:", error);
      showToast(getFirebaseErrorMessage(error));
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  // Create Account Form Submission (Firebase Auth + Encrypted Firestore Profile)
  signUpForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const fullName = fullNameInput.value.trim();
    const email = signUpEmail.value.trim();
    const emailOtpCode = getOtpValue(emailOtpInputs);
    const password = signUpPassword.value;
    const submitBtn = signUpForm.querySelector('button[type="submit"]');

    const selectedGender = getSelectedSignUpGender();

    if (!fullName) {
      fullNameInput.focus();
      showToast("Please enter your full name.");
      return;
    }

    if (!selectedGender) {
      showToast("Please select your gender (Male or Female).");
      return;
    }

    if (!email || !email.includes("@")) {
      signUpEmail.focus();
      showToast("Please enter a valid work email.");
      return;
    }

    if (!isEmailOtpVerified || emailOtpTarget !== email.toLowerCase()) {
      if (!generatedEmailOtp || emailOtpTarget !== email.toLowerCase()) {
        sendEmailOtpBtn.focus();
        showToast("Please click Send OTP to verify your email first.");
        return;
      }

      if (Date.now() > emailOtpExpiresAt) {
        generatedEmailOtp = "";
        sendEmailOtpBtn.disabled = false;
        sendEmailOtpBtn.textContent = "Try again";
        sendEmailOtpBtn.classList.add("is-error");
        showToast("OTP expired. Please click Try again for a new code.");
        return;
      }

      if (emailOtpCode.length < 6) {
        const emptyEmailBox = emailOtpInputs.find((input) => !input.value.trim());
        if (emptyEmailBox) emptyEmailBox.focus();
        showToast("Please enter the 6-digit email OTP verification code.");
        return;
      }

      if (emailOtpCode !== generatedEmailOtp) {
        showToast("Invalid email OTP code. Check the code or click Try again.");
        return;
      }
    }

    

    if (password.length < 8) {
      signUpPassword.focus();
      showToast("Password must be at least 8 characters.");
      return;
    }

    try {
      isAuthActionInProgress = true;
      if (submitBtn) submitBtn.disabled = true;
      showAuthLoader(
        "signup",
        "Creating your TF account...",
        "Checking email availability and preparing encrypted keys."
      );

      // 0. Check Firebase Firestore database before creating account
      const alreadyRegistered = await isEmailRegisteredInDb(email);
      if (alreadyRegistered) {
        isAuthActionInProgress = false;
        hideAuthLoader();
        emailOtpStatusText.textContent = "Already registered";
        signUpEmail.focus();
        showToast("This email is already registered. Please sign in instead.");
        return;
      }

      updateAuthLoaderText(
        "Securing your profile...",
        "Encrypting credentials and saving to TF Studio database."
      );

      // 1. Create account in Firebase Auth (handles salted scrypt password hashing securely)
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      const { user } = userCredential;

      await updateProfile(user, { displayName: fullName });

      // 2. Encrypt sensitive profile fields with AES-GCM-256 before saving
      const encryptedProfile = await encryptUserPayload(
        {
          email,
        },
        `${user.uid}:${password}`
      );

      // 3. Store user record under their username in Cloud Firestore (never store plaintext password)
      await saveUserDocByUsername(fullName, user.uid, {
        uid: user.uid,
        username: fullName,
        email,
        gender: selectedGender,
        dateOfSignUp: getFormattedSignUpDate(),
        encryptedProfile,
        emailOtpVerified: true,
        authProvider: "password",
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      });

      // 4. Register hashed email lookup for future duplicate checks
      await registerEmailInDb(email, user.uid);

      cacheUserProfile({
        username: fullName,
        email,
        photoURL: user.photoURL || "",
        gender: selectedGender,
      });

      setAuthLoaderSuccess(
        `Welcome to TF, ${fullName}!`,
        "Account created and encrypted. Launching TF Studio..."
      );
      setTimeout(() => {
        window.location.href = getPostAuthHomeUrl();
      }, 950);
    } catch (error) {
      isAuthActionInProgress = false;
      hideAuthLoader();
      console.error("Sign up error:", error);
      showToast(getFirebaseErrorMessage(error));
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  // Secure Forgot Password Recovery Modal & Rate-Limited Firebase Reset Flow
  const resetPasswordOverlay = document.getElementById("resetPasswordOverlay");
  const closeResetModalBtn = document.getElementById("closeResetModalBtn");
  const backToSignInBtn = document.getElementById("backToSignInBtn");
  const resetPasswordForm = document.getElementById("resetPasswordForm");
  const resetEmailInput = document.getElementById("resetEmailInput");
  const resetModalFeedback = document.getElementById("resetModalFeedback");
  const sendResetLinkBtn = document.getElementById("sendResetLinkBtn");
  const sendResetLinkLabel = document.getElementById("sendResetLinkLabel");
  const resetSentBox = document.getElementById("resetSentBox");
  const resetSentText = document.getElementById("resetSentText");

  const RESET_COOLDOWN_KEY = "tfPasswordResetCooldownUntil";
  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  let resetCooldownTimer = null;

  function setResetFeedback(message) {
    if (!resetModalFeedback) return;
    resetModalFeedback.textContent = message || "";
    resetModalFeedback.classList.toggle("is-visible", Boolean(message));
  }

  function syncResetCooldownUI() {
    clearInterval(resetCooldownTimer);
    if (!sendResetLinkBtn || !sendResetLinkLabel) return;

    const until = Number(sessionStorage.getItem(RESET_COOLDOWN_KEY) || "0");
    const updateTick = () => {
      const remaining = Math.ceil((until - Date.now()) / 1000);
      if (remaining <= 0) {
        clearInterval(resetCooldownTimer);
        sessionStorage.removeItem(RESET_COOLDOWN_KEY);
        sendResetLinkBtn.disabled = false;
        sendResetLinkLabel.textContent = "Send secure reset link";
        return false;
      }
      sendResetLinkBtn.disabled = true;
      sendResetLinkLabel.textContent = `Resend available in ${formatOtpCountdown(remaining)}`;
      return true;
    };

    if (updateTick()) {
      resetCooldownTimer = setInterval(updateTick, 1000);
    }
  }

  function openResetModal() {
    if (!resetPasswordOverlay) return;
    const prefillEmail = signInEmail.value.trim();
    if (resetEmailInput && prefillEmail) {
      resetEmailInput.value = prefillEmail;
    }
    setResetFeedback("");
    syncResetCooldownUI();
    resetPasswordOverlay.classList.add("is-visible");
    resetPasswordOverlay.setAttribute("aria-hidden", "false");
    setTimeout(() => {
      if (resetEmailInput) resetEmailInput.focus();
    }, 120);
  }

  function closeResetModal() {
    if (!resetPasswordOverlay) return;
    resetPasswordOverlay.classList.remove("is-visible");
    resetPasswordOverlay.setAttribute("aria-hidden", "true");
  }

  forgotPasswordBtn.addEventListener("click", openResetModal);

  if (closeResetModalBtn) {
    closeResetModalBtn.addEventListener("click", closeResetModal);
  }

  if (backToSignInBtn) {
    backToSignInBtn.addEventListener("click", () => {
      if (resetEmailInput && resetEmailInput.value.trim()) {
        signInEmail.value = resetEmailInput.value.trim();
      }
      closeResetModal();
      signInPassword.focus();
    });
  }

  if (resetPasswordOverlay) {
    resetPasswordOverlay.addEventListener("click", (event) => {
      if (event.target === resetPasswordOverlay) {
        closeResetModal();
      }
    });
  }

  document.addEventListener("keydown", (event) => {
    if (
      event.key === "Escape" &&
      resetPasswordOverlay &&
      resetPasswordOverlay.classList.contains("is-visible")
    ) {
      closeResetModal();
    }
  });

  if (resetEmailInput) {
    resetEmailInput.addEventListener("input", () => {
      setResetFeedback("");
    });
  }

  async function sendSecureFirebaseReset(email) {
    const continueUrl = `${window.location.origin}${window.location.pathname}`;
    const actionCodeSettings = {
      url: continueUrl,
      handleCodeInApp: false,
    };

    try {
      await sendPasswordResetEmail(auth, email, actionCodeSettings);
    } catch (error) {
      // Fallback if testing on an unauthorized local IP (e.g., 127.0.0.1)
      if (
        error?.code === "auth/unauthorized-continue-uri" ||
        error?.code === "auth/invalid-continue-uri"
      ) {
        await sendPasswordResetEmail(auth, email);
      } else {
        throw error;
      }
    }
  }

  if (resetPasswordForm) {
    resetPasswordForm.addEventListener("submit", async (event) => {
      event.preventDefault();

      const email = resetEmailInput.value.trim();
      setResetFeedback("");

      if (!EMAIL_REGEX.test(email)) {
        setResetFeedback("Please enter a valid work email address.");
        resetEmailInput.focus();
        return;
      }

      const cooldownUntil = Number(sessionStorage.getItem(RESET_COOLDOWN_KEY) || "0");
      if (Date.now() < cooldownUntil) {
        syncResetCooldownUI();
        return;
      }

      sendResetLinkBtn.disabled = true;
      sendResetLinkLabel.textContent = "Sending secure link...";

      const showSafeResetSuccess = () => {
        if (resetSentText) {
          resetSentText.innerHTML = "";
          const prefix = document.createTextNode("If an account is registered for ");
          const emailStrong = document.createElement("strong");
          emailStrong.textContent = email;
          const middle = document.createTextNode(
            ", a single-use password reset link has been sent. Check your "
          );
          const folderStrong = document.createElement("strong");
          folderStrong.textContent = "Inbox or Spam / Junk";
          const suffix = document.createTextNode(
            " folder, then sign in with your new password."
          );
          resetSentText.append(prefix, emailStrong, middle, folderStrong, suffix);
        }
        if (resetSentBox) resetSentBox.classList.add("is-visible");
        signInEmail.value = email;
        sessionStorage.setItem(RESET_COOLDOWN_KEY, String(Date.now() + 60 * 1000));
        syncResetCooldownUI();
        showToast("Password reset instructions sent.");
      };

      try {
        await sendSecureFirebaseReset(email);
        showSafeResetSuccess();
      } catch (error) {
        // Prevent account enumeration while still surfacing real errors
        if (error?.code === "auth/user-not-found") {
          showSafeResetSuccess();
          return;
        }
        console.error("Password reset error:", error);
        sendResetLinkBtn.disabled = false;
        sendResetLinkLabel.textContent = "Send secure reset link";
        setResetFeedback(getFirebaseErrorMessage(error));
      }
    });
  }

  async function handleGoogleSignIn() {
    const provider = new GoogleAuthProvider();
    const lastProfile = getLastUserProfile();
    const hintEmail =
      signInEmail.value.trim() ||
      signUpEmail.value.trim() ||
      lastProfile?.email ||
      "";
    if (hintEmail && hintEmail.includes("@")) {
      provider.setCustomParameters({ login_hint: hintEmail });
    }

    try {
      isAuthActionInProgress = true;
      const result = await signInWithPopup(auth, provider);
      const { user } = result;
      const activeMode = authCard.classList.contains("is-signup") ? "signup" : "signin";
      showAuthLoader(
        activeMode,
        activeMode === "signup" ? "Setting up your Google account..." : "Signing in with Google...",
        "Syncing your Google profile and encrypting workspace session."
      );
      const googleProviderData = user.providerData?.find(
        (p) => p.providerId === "google.com"
      );
      const googlePhotoURL = googleProviderData?.photoURL || user.photoURL || "";

      if (googlePhotoURL && user.photoURL !== googlePhotoURL) {
        await updateProfile(user, { photoURL: googlePhotoURL });
      }

      const encryptedProfile = await encryptUserPayload(
        {
          email: user.email || "",
          mobile: user.phoneNumber || "",
        },
        user.uid
      );

      const selectedGender = getSelectedSignUpGender();
      const existingUserData = await updateLastLoginByUid(
        user.uid,
        googlePhotoURL ? { photoURL: googlePhotoURL } : {}
      );

      let resolvedGender = existingUserData?.gender || "";
      if (existingUserData && !resolvedGender && selectedGender) {
        await updateLastLoginByUid(user.uid, { gender: selectedGender });
        resolvedGender = selectedGender;
      }

      if (!existingUserData) {
        const googleName = user.displayName || "TF User";
        resolvedGender = selectedGender;
        await saveUserDocByUsername(googleName, user.uid, {
          uid: user.uid,
          username: googleName,
          email: user.email || "",
          phoneNo: user.phoneNumber || "",
          photoURL: googlePhotoURL,
          gender: resolvedGender,
          dateOfSignUp: getFormattedSignUpDate(),
          encryptedProfile,
          authProvider: "google",
          createdAt: serverTimestamp(),
          lastLoginAt: serverTimestamp(),
        });
      }

      await registerEmailInDb(user.email, user.uid);

      cacheUserProfile({
        username: existingUserData?.username || user.displayName || "TF User",
        email: user.email || "",
        photoURL: googlePhotoURL,
        gender: resolvedGender,
      });

      setAuthLoaderSuccess(
        `Welcome, ${user.displayName || "TF User"}!`,
        "Google profile synced. Opening TF Studio..."
      );
      setTimeout(() => {
        window.location.href = getPostAuthHomeUrl();
      }, 900);
    } catch (error) {
      isAuthActionInProgress = false;
      hideAuthLoader();
      console.error("Google sign-in error:", error);
      showToast(getFirebaseErrorMessage(error));
    }
  }

  quickSsoBtn.addEventListener("click", handleGoogleSignIn);
  googleAuthBtn.addEventListener("click", handleGoogleSignIn);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAuthPage);
} else {
  initAuthPage();
}