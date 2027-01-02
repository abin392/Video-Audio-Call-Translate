const { useState, useEffect, useRef } = React;

const TRANSLATIONS = {
  en: {
    encrypted: "HD Encrypted",
    inRoom: "in room",
    invitePeople: "Invite people",
    chat: "Chat",
    people: "People",
    lowLatency: "High speed",
    moderateLatency: "Medium speed",
    highLatency: "Offline",
    offlineLatency: "Offline",
    audioHigh: "Audio High",
    audioMedium: "Audio Medium",
    audioLow: "Audio Low",
    slowNetwork: "Slow network",
    networkOffline: "Offline",
    fullScreen: "Full screen",
    exitFullScreen: "Exit full screen",
    messageToRoom: "Message to room",
    writeMessage: "Write a message...",
    leaveCall: "Leave call",
    cameraOff: "Camera off",
    handRaised: "Hand raised",
    sharingScreen: "You are sharing your screen",
    host: "Host",
    you: "You",
    noMessages: "No messages yet. Start the conversation.",
    noHostMessages: "No messages from the host yet.",
    hostOnlyBadge: "Host only",
    hostOnlyChatNotice:
      "Only the host can send messages in this room. You can view host messages here.",
    videoLockedVoice: "Camera is off for voice calls",
    sharingScreenRemote: "Sharing screen",
    screenShareUnsupported: "Screen sharing is not supported on this device or browser.",
    screenShareCancelled: "Screen sharing was cancelled.",
    screenShareFailed: "Unable to start screen sharing. Please try again.",
  },
  ta: {
    encrypted: "HD மறைகுறியாக்கம்",
    inRoom: "அறையில் உள்ளனர்",
    invitePeople: "அழைக்கவும்",
    chat: "அரட்டை",
    people: "பங்கேற்பாளர்கள்",
    lowLatency: "அதிக வேகம்",
    moderateLatency: "மிதமான வேகம்",
    highLatency: "ஆஃப்லைன்",
    offlineLatency: "ஆஃப்லைன்",
    audioHigh: "ஒலி: அதிகம்",
    audioMedium: "ஒலி: மிதமானது",
    audioLow: "ஒலி: குறைவு",
    slowNetwork: "மெதுவான இணையம்",
    networkOffline: "ஆஃப்லைன்",
    fullScreen: "முழுத் திரை",
    exitFullScreen: "முழுத் திரையை மூடு",
    messageToRoom: "அறைக்கு செய்தி",
    writeMessage: "செய்தி எழுதவும்...",
    leaveCall: "அழைப்பை முடிக்கவும்",
    cameraOff: "கேமரா அணைப்பு",
    handRaised: "கை உயர்த்தப்பட்டது",
    sharingScreen: "திரையைப் பகிர்கிறீர்கள்",
    host: "நிகழ்ச்சியாளர்",
    you: "நீங்கள்",
    noMessages: "இன்னும் செய்திகள் இல்லை. உரையாடலைத் தொடங்கவும்.",
    noHostMessages: "இன்னும் நிகழ்ச்சியாளரின் செய்திகள் இல்லை.",
    hostOnlyBadge: "நிகழ்ச்சியாளர் மட்டும்",
    hostOnlyChatNotice:
      "இந்த அறையில் நிகழ்ச்சியாளர் மட்டுமே செய்தி அனுப்ப முடியும். நீங்கள் செய்திகளை மட்டும் பார்க்கலாம்.",
    videoLockedVoice: "குரல் அழைப்பில் கேமரா முடக்கப்பட்டுள்ளது",
    sharingScreenRemote: "திரையைப் பகிர்கிறார்",
    screenShareUnsupported: "இந்த சாதனம் அல்லது உலாவியில் திரைப் பகிர்வு ஆதரிக்கப்படவில்லை.",
    screenShareCancelled: "திரைப் பகிர்வு ரத்து செய்யப்பட்டது.",
    screenShareFailed: "திரைப் பகிர்வைத் தொடங்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.",
  },
};

const INITIAL_MESSAGES = [];

const CALL_LANGUAGES = [
  { code: "en", label: "English", badge: "English AI" },
  { code: "ta", label: "தமிழ்", badge: "தமிழ் AI" },
  { code: "hi", label: "हिन्दी", badge: "हिन्दी AI" },
  { code: "ml", label: "മലയാളം", badge: "മലയാളം AI" },
  { code: "ja", label: "日本語", badge: "日本語 AI" },
];

function getCallLanguageMeta(code) {
  return CALL_LANGUAGES.find((item) => item.code === code) || CALL_LANGUAGES[0];
}



function getCurrentTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function formatCallDuration(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function triggerGlobalToast(message) {
  const toastEl = document.getElementById("toast");
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.add("is-visible");
  clearTimeout(window.__tfRoomToastTimer);
  window.__tfRoomToastTimer = setTimeout(() => {
    toastEl.classList.remove("is-visible");
  }, 2400);
}

function MicIcon({ muted }) {
  if (muted) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="2" y1="2" x2="22" y2="22" />
        <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" />
        <path d="M5 10v2a7 7 0 0 0 12 5" />
        <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
        <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
        <line x1="12" y1="19" x2="12" y2="22" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="22" />
    </svg>
  );
}

function getInitialsFromName(name) {
  const parts = String(name || "TF")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (parts[0] || "TF").slice(0, 2).toUpperCase();
}

function VideoStream({
  stream,
  muted = false,
  duckAudio = false,
  hiddenVideo = false,
  mirrored = false,
  fit = "cover",
  className = "",
}) {
  const videoRef = useRef(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !stream) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    el.muted = Boolean(muted);
    el.play?.().catch(() => {});
  }, [stream, hiddenVideo]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = Boolean(muted);
    el.volume = muted ? 0 : duckAudio ? 0.15 : 1;
  }, [muted, duckAudio, stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      className={className}
      style={
        hiddenVideo
          ? {
              position: "absolute",
              width: "1px",
              height: "1px",
              opacity: 0,
              pointerEvents: "none",
            }
          : {
              width: "100%",
              height: "100%",
              objectFit: fit,
              backgroundColor: fit === "contain" ? "#050608" : "transparent",
              display: "block",
              transform: mirrored ? "scaleX(-1)" : "none",
            }
      }
    />
  );
}

function useLiveSpeakers(isOpen, rtcState, micOn) {
  const [speakerState, setSpeakerState] = useState({
    speakingIds: [],
    lastSpokeAt: {},
  });
  const audioCtxRef = useRef(null);
  const analysersRef = useRef(new Map());
  const holdUntilRef = useRef({});
  const lastSpokeRef = useRef({});

  useEffect(() => {
    if (!isOpen) {
      analysersRef.current.forEach((entry) => {
        try {
          entry.source.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      });
      analysersRef.current.clear();
      holdUntilRef.current = {};
      lastSpokeRef.current = {};
      setSpeakerState({ speakingIds: [], lastSpokeAt: {} });
      return undefined;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return undefined;

    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      try {
        audioCtxRef.current = new AudioCtx();
      } catch {
        return undefined;
      }
    }

    const audioCtx = audioCtxRef.current;
    const resumeAudio = () => {
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
    };
    resumeAudio();
    window.addEventListener("pointerdown", resumeAudio, { passive: true });
    window.addEventListener("keydown", resumeAudio, { passive: true });

    const localId = rtcState.myUid || "local";
    const candidates = [
      { id: localId, stream: rtcState.localStream, enabled: micOn },
      ...(rtcState.peers || []).map((peer) => ({
        id: peer.uid,
        stream: peer.stream,
        enabled: peer.audioEnabled !== false,
      })),
    ];

    const activeIds = new Set();
    candidates.forEach(({ id, stream, enabled }) => {
      const hasLiveAudio =
        enabled &&
        stream &&
        typeof stream.getAudioTracks === "function" &&
        stream.getAudioTracks().some((t) => t.readyState === "live" && t.enabled);

      if (!hasLiveAudio) {
        const old = analysersRef.current.get(id);
        if (old) {
          try {
            old.source.disconnect();
          } catch {
            // Ignore
          }
          analysersRef.current.delete(id);
        }
        delete holdUntilRef.current[id];
        return;
      }

      activeIds.add(id);
      const existing = analysersRef.current.get(id);
      if (existing && existing.stream === stream) return;

      if (existing) {
        try {
          existing.source.disconnect();
        } catch {
          // Ignore
        }
      }

      try {
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.5;
        source.connect(analyser);
        analysersRef.current.set(id, {
          stream,
          source,
          analyser,
          data: new Uint8Array(analyser.fftSize),
        });
      } catch {
        // Ignore streams without audio tracks
      }
    });

    for (const trackedId of Array.from(analysersRef.current.keys())) {
      if (!activeIds.has(trackedId)) {
        const old = analysersRef.current.get(trackedId);
        try {
          old.source.disconnect();
        } catch {
          // Ignore
        }
        analysersRef.current.delete(trackedId);
        delete holdUntilRef.current[trackedId];
      }
    }

    const SPEAK_THRESHOLD = 0.022;
    const HOLD_MS = 650;

    const timer = setInterval(() => {
      if (audioCtx.state === "suspended") return;
      const now = Date.now();
      const nextSpeaking = [];

      analysersRef.current.forEach((entry, id) => {
        entry.analyser.getByteTimeDomainData(entry.data);
        let sumSquares = 0;
        for (let i = 0; i < entry.data.length; i += 1) {
          const centered = (entry.data[i] - 128) / 128;
          sumSquares += centered * centered;
        }
        const rms = Math.sqrt(sumSquares / entry.data.length);

        if (rms >= SPEAK_THRESHOLD) {
          holdUntilRef.current[id] = now + HOLD_MS;
          lastSpokeRef.current[id] = now;
        }

        if ((holdUntilRef.current[id] || 0) > now) {
          nextSpeaking.push(id);
        }
      });

      setSpeakerState((prev) => {
        const sameLength = prev.speakingIds.length === nextSpeaking.length;
        const sameIds =
          sameLength && nextSpeaking.every((id) => prev.speakingIds.includes(id));
        if (sameIds) return prev;
        return {
          speakingIds: nextSpeaking,
          lastSpokeAt: { ...lastSpokeRef.current },
        };
      });
    }, 120);

    return () => {
      clearInterval(timer);
      window.removeEventListener("pointerdown", resumeAudio);
      window.removeEventListener("keydown", resumeAudio);
    };
  }, [isOpen, rtcState, micOn]);

  return speakerState;
}

function ParticipantAvatar({ photoURL, name, initials }) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [photoURL]);

  if (!photoURL || imgError) {
    return <div className="room-avatar-circle">{initials}</div>;
  }

  return (
    <>
      <div className="room-avatar-color-bg" aria-hidden="true">
        <img
          src={photoURL}
          alt=""
          referrerPolicy="no-referrer"
          className="room-avatar-color-img"
        />
      </div>
      <div className="room-avatar-circle has-photo">
        <img
          src={photoURL}
          alt={`${name || "Member"} profile`}
          referrerPolicy="no-referrer"
          className="room-avatar-photo"
          onError={() => setImgError(true)}
        />
      </div>
    </>
  );
}

function SmallPersonAvatar({ photoURL, name, initials }) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [photoURL]);

  if (!photoURL || imgError) {
    return <span className="room-person-avatar">{initials}</span>;
  }

  return (
    <span className="room-person-avatar has-photo">
      <img
        src={photoURL}
        alt={`${name || "Member"} profile`}
        referrerPolicy="no-referrer"
        className="room-person-avatar-img"
        onError={() => setImgError(true)}
      />
    </span>
  );
}

function RoomApp() {
  const [isOpen, setIsOpen] = useState(window.location.hash === "#room");
  const [roomInfo, setRoomInfo] = useState({
    roomName: "Product Design Sync · Q4 Launch",
    mode: "video",
    roomUrl: "https://tf.studio/room/design-sync-q4",
    pin: "8492",
    requirePasscode: true,
  });

  const [lang, setLang] = useState("en");
  const [activeTab, setActiveTab] = useState("chat");
  
  const [activeSpeakerId, setActiveSpeakerId] = useState("local");
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [isShellFullScreen, setIsShellFullScreen] = useState(false);
  const [fsNavVisible, setFsNavVisible] = useState(false);
  const [langSelectEnabled, setLangSelectEnabled] = useState(false);
  const [liveCaption, setLiveCaption] = useState(null);
  const [isTtsSpeaking, setIsTtsSpeaking] = useState(false);
  const [runtimeConfigVersion, setRuntimeConfigVersion] = useState(0);
  const captionTimerRef = useRef(null);
  const recentSpeechIdsRef = useRef(new Set());
  const [translatedSpeakerId, setTranslatedSpeakerId] = useState(null);
  const [translatedLastSpokeAt, setTranslatedLastSpokeAt] = useState({});
  const isTtsSpeakingRef = useRef(false);
  const translatedSpeakerQueueRef = useRef([]);
  const translatedSpeakerTimerRef = useRef(null);
  const [callElapsedSec, setCallElapsedSec] = useState(0);
  const [cloneVoiceEnabled, setCloneVoiceEnabled] = useState(false);
  const [cloneVoiceNotice, setCloneVoiceNotice] = useState("");
  const cloneVoiceEnabledRef = useRef(false);
  const cloneNoticeTimerRef = useRef(null);

  useEffect(() => {
    cloneVoiceEnabledRef.current = cloneVoiceEnabled;
  }, [cloneVoiceEnabled]);

  useEffect(() => {
    if (!isOpen) {
      setCloneVoiceEnabled(false);
      setCloneVoiceNotice("");
    }
  }, [isOpen]);

  const showCloneVoiceNotice = (msg) => {
    setCloneVoiceNotice(msg);
    clearTimeout(cloneNoticeTimerRef.current);
    cloneNoticeTimerRef.current = setTimeout(() => {
      setCloneVoiceNotice("");
    }, 5500);
  };

  const handleToggleCloneVoice = () => {
    if (cloneVoiceEnabled) {
      setCloneVoiceEnabled(false);
      showCloneVoiceNotice("Clone Voice off — using standard gender-matched voice.");
      return;
    }

    let savedVoiceId = "";
    let isEligible = false;
    try {
      const p = JSON.parse(localStorage.getItem("tfUserProfile") || "null");
      savedVoiceId = String(p?.sarvamVoiceId || "").trim();
      isEligible = Boolean(p?.voiceCloneEligible);
    } catch {
      savedVoiceId = "";
      isEligible = false;
    }

    if (!savedVoiceId && !isEligible) {
      setCloneVoiceEnabled(false);
      showCloneVoiceNotice(
        "Premium Voice Clone is not enabled for your email account. Standard gender-matched translation voice is active."
      );
      return;
    }

    if (!savedVoiceId) {
      setCloneVoiceEnabled(false);
      showCloneVoiceNotice(
        "Voice clone is not set up yet. Go to the Home page, click your Profile, and open Voice Clone to record your 5-second voice."
      );
      return;
    }

    setCloneVoiceEnabled(true);
    showCloneVoiceNotice("Clone Voice on — your translated speech will use your own voice.");
  };
  const [networkLatency, setNetworkLatency] = useState({
    ms: null,
    source: "measuring",
  });
  const hostTileRef = useRef(null);

  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [screenShareOn, setScreenShareOn] = useState(false);
  const [handRaised, setHandRaised] = useState(false);

  const [rtcState, setRtcState] = useState(() =>
    window.TFWebRTC
      ? window.TFWebRTC.getSessionState()
      : { connected: false, peers: [], localStream: null, myUid: null, roomData: null }
  );

  useEffect(() => {
    let unsubscribe = null;

    const applyRtcState = (nextState) => {
      if (!nextState) return;
      setRtcState(nextState);
      if (nextState.connected) {
        const voiceRoom = nextState.roomData?.callMode === "voice";
        setMicOn(nextState.audioEnabled);
        setCamOn(voiceRoom ? false : nextState.videoEnabled);
        setScreenShareOn(Boolean(nextState.screenSharing));
        setHandRaised(Boolean(nextState.handRaised));
        if (Array.isArray(nextState.chatMessages)) {
          setMessages(nextState.chatMessages);
        }
      }
    };

    const bindWebRTC = () => {
      if (unsubscribe || !window.TFWebRTC?.subscribe) return false;
      unsubscribe = window.TFWebRTC.subscribe(applyRtcState);
      return true;
    };

    const onWebRTCReady = () => {
      bindWebRTC();
    };

    const onWebRTCStateEvent = (event) => {
      if (!unsubscribe) {
        if (!bindWebRTC() && event?.detail) {
          applyRtcState(event.detail);
        }
      }
    };

    bindWebRTC();
    window.addEventListener("tf-webrtc-ready", onWebRTCReady);
    window.addEventListener("tf-webrtc-state", onWebRTCStateEvent);

    const retryTimer = !unsubscribe
      ? setInterval(() => {
          if (bindWebRTC()) {
            clearInterval(retryTimer);
          }
        }, 100)
      : null;

    return () => {
      if (retryTimer) clearInterval(retryTimer);
      window.removeEventListener("tf-webrtc-ready", onWebRTCReady);
      window.removeEventListener("tf-webrtc-state", onWebRTCStateEvent);
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, []);

  const [messages, setMessages] = useState(INITIAL_MESSAGES);
  const [draftMessage, setDraftMessage] = useState("");
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const chatEndRef = useRef(null);

  const t = TRANSLATIONS[lang] || TRANSLATIONS.en;

  // Listen for "Enter room now" event dispatched by home.js
  useEffect(() => {
    const handleEnterRoom = (event) => {
      if (event.detail) {
        setRoomInfo(event.detail);
        setCamOn(event.detail.mode !== "voice");
      }
      const currentRtc = window.TFWebRTC?.getSessionState?.();
      if (currentRtc) {
        setRtcState(currentRtc);
        setMessages(currentRtc.chatMessages || []);
        setScreenShareOn(Boolean(currentRtc.screenSharing));
        setHandRaised(Boolean(currentRtc.handRaised));
      } else {
        setMessages([]);
        setScreenShareOn(false);
        setHandRaised(false);
      }
      setDraftMessage("");
      setIsOpen(true);
      window.scrollTo({ top: 0, behavior: "instant" });
    };

    const handleHostEnded = (event) => {
      setIsOpen(false);
      window.history.replaceState({}, "", window.location.pathname);
      window.dispatchEvent(
        new CustomEvent("tf:leave-room", {
          detail: {
            roomName: event.detail?.roomName || "",
            endedByHost: true,
            wasHost: false,
          },
        })
      );
    };

    window.addEventListener("tf:enter-room", handleEnterRoom);
    window.addEventListener("tf:room-ended-by-host", handleHostEnded);
    return () => {
      window.removeEventListener("tf:enter-room", handleEnterRoom);
      window.removeEventListener("tf:room-ended-by-host", handleHostEnded);
    };
  }, []);

  // Hide lobby automatically if loaded directly with #room & exit fullscreen on call leave
  useEffect(() => {
    if (isOpen) {
      const lobby = document.querySelector(".page-wrapper");
      if (lobby) lobby.style.display = "none";
    } else {
      const fsElement =
        document.fullscreenElement || document.webkitFullscreenElement;
      if (fsElement) {
        if (document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        } else if (document.webkitExitFullscreen) {
          document.webkitExitFullscreen();
        }
      }
    }
  }, [isOpen]);

  // Keep Full Screen toggle synced when user presses Esc or exits fullscreen
  useEffect(() => {
    const syncFullScreen = () => {
      const fsEl =
        document.fullscreenElement || document.webkitFullscreenElement;
      const active = Boolean(fsEl);
      const shellFs = Boolean(
        fsEl && (!hostTileRef.current || fsEl !== hostTileRef.current)
      );
      setIsFullScreen(active);
      setIsShellFullScreen(shellFs);
      setFsNavVisible(false);
    };

    document.addEventListener("fullscreenchange", syncFullScreen);
    document.addEventListener("webkitfullscreenchange", syncFullScreen);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullScreen);
      document.removeEventListener("webkitfullscreenchange", syncFullScreen);
    };
  }, []);

  

  // Live call duration timer synced to when the Host enters until Host clicks Leave call
  const callStartedAt =
    rtcState.callStartedAt || rtcState.roomData?.callStartedAt || null;

  useEffect(() => {
    if (!isOpen || !callStartedAt) {
      setCallElapsedSec(0);
      return undefined;
    }

    const syncElapsed = () => {
      setCallElapsedSec(
        Math.max(0, Math.floor((Date.now() - callStartedAt) / 1000))
      );
    };

    syncElapsed();
    const timerId = setInterval(syncElapsed, 1000);
    return () => clearInterval(timerId);
  }, [isOpen, callStartedAt]);

  // Auto-scroll chat on new message
  useEffect(() => {
    if (activeTab === "chat" && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, activeTab]);

  // Poll live WebRTC channel / network RTT every 2.5 seconds while inside a room
  useEffect(() => {
    if (!isOpen) {
      setNetworkLatency({ ms: null, source: "measuring" });
      return undefined;
    }

    let cancelled = false;

    const measureLatency = async () => {
      if (!window.TFWebRTC?.getNetworkLatencyMs) return;
      try {
        const result = await window.TFWebRTC.getNetworkLatencyMs();
        if (!cancelled && result) {
          setNetworkLatency(result);
          window.TFWebRTC.syncNetworkQuality?.(
            result.ms,
            result.source === "offline"
          );
        }
      } catch {
        // Ignore transient measurement errors
      }
    };

    const handleOffline = () => {
      if (!cancelled) {
        setNetworkLatency({ ms: null, source: "offline" });
        window.TFWebRTC?.syncNetworkQuality?.(null, true);
      }
    };

    measureLatency();
    const intervalId = setInterval(measureLatency, 2500);
    window.addEventListener("online", measureLatency);
    window.addEventListener("offline", handleOffline);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
      window.removeEventListener("online", measureLatency);
      window.removeEventListener("offline", handleOffline);
    };
  }, [isOpen]);

  // Track active TTS playback to duck raw remote audio & drive translated speaker tile glow
  useEffect(() => {
    const onTtsState = (ev) => {
      const speaking = Boolean(ev.detail?.speaking);
      isTtsSpeakingRef.current = speaking;
      setIsTtsSpeaking(speaking);

      if (speaking) {
        clearTimeout(translatedSpeakerTimerRef.current);
        const explicitSpeaker = String(ev.detail?.speakerUid || "").trim();
        if (explicitSpeaker) {
          setTranslatedSpeakerId(explicitSpeaker);
        } else {
          setTranslatedSpeakerId((prev) => {
            if (prev) return prev;
            const next = translatedSpeakerQueueRef.current.shift();
            return next?.uid || null;
          });
        }
        translatedSpeakerTimerRef.current = setTimeout(() => {
          isTtsSpeakingRef.current = false;
          translatedSpeakerQueueRef.current = [];
          setTranslatedSpeakerId(null);
        }, 20000);
      } else {
        clearTimeout(translatedSpeakerTimerRef.current);
        const next = translatedSpeakerQueueRef.current.shift();
        if (next?.uid) {
          setTranslatedSpeakerId(next.uid);
          setTranslatedLastSpokeAt((prev) => ({ ...prev, [next.uid]: Date.now() }));
          translatedSpeakerTimerRef.current = setTimeout(() => {
            if (!isTtsSpeakingRef.current) setTranslatedSpeakerId(null);
          }, next.estMs || 5000);
        } else {
          translatedSpeakerTimerRef.current = setTimeout(() => {
            if (!isTtsSpeakingRef.current) setTranslatedSpeakerId(null);
          }, 350);
        }
      }
    };
    const onConfigReady = () => setRuntimeConfigVersion((v) => v + 1);
    window.addEventListener("tf-tts-speaking", onTtsState);
    window.addEventListener("tf-runtime-config-ready", onConfigReady);
    return () => {
      window.removeEventListener("tf-tts-speaking", onTtsState);
      window.removeEventListener("tf-runtime-config-ready", onConfigReady);
      clearTimeout(translatedSpeakerTimerRef.current);
    };
  }, []);

  // Sync local language toggle & selected language whenever room connects or new peers join
  const connectedPeerCount = rtcState.peers?.length || 0;
  useEffect(() => {
    if (!isOpen) {
      window.TFAITranslator?.cancelSpeech();
      setLiveCaption(null);
      setTranslatedSpeakerId(null);
      translatedSpeakerQueueRef.current = [];
      clearTimeout(translatedSpeakerTimerRef.current);
      recentSpeechIdsRef.current.clear();
      return;
    }
    window.TFWebRTC?.setTranslationPreference?.(langSelectEnabled, lang);
    if (!langSelectEnabled) {
      window.TFAITranslator?.cancelSpeech();
      setLiveCaption(null);
      setTranslatedSpeakerId(null);
      translatedSpeakerQueueRef.current = [];
      clearTimeout(translatedSpeakerTimerRef.current);
      return;
    }
    if (window.TFAITranslator && !window.TFAITranslator.hasValidCredentials()) {
      if (window.ensureTFRuntimeConfig) {
        window.ensureTFRuntimeConfig().then((ok) => {
          if (!ok && !window.TFAITranslator?.hasValidCredentials()) {
            triggerGlobalToast("AI keys not loaded from database. Check appConfig/runtimeKeys.");
          }
        });
      } else {
        triggerGlobalToast("AI keys not loaded from database.");
      }
    }
  }, [isOpen, langSelectEnabled, lang, rtcState.connected, connectedPeerCount, runtimeConfigVersion]);

  // Capture speech from ANY speaker (Host OR Member) -> Auto-routed STT -> Parallel Multi-Target Translation -> WebRTC Broadcast
  useEffect(() => {
    if (
      !isOpen ||
      !langSelectEnabled ||
      !micOn ||
      !rtcState.connected ||
      !rtcState.localStream ||
      !window.TFAITranslator?.hasValidCredentials()
    ) {
      return undefined;
    }

    let cancelled = false;
    let processing = false;
    let queuedBlob = null;

    const processSpeechClip = async (audioBlob) => {
      if (cancelled || !audioBlob) return;
      if (processing) {
        // Keep the latest spoken clip queued instead of dropping member speech
        queuedBlob = audioBlob;
        return;
      }

      processing = true;
      try {
        const sessionState = window.TFWebRTC?.getSessionState?.() || {};
        const currentPeers = sessionState.peers || [];
        if (currentPeers.length === 0) return;

        // Collect every distinct target language selected by all other room members (Host + Members)
        const neededTargetLangs = new Set();
        let anyPeerWantsTranslation = false;
        currentPeers.forEach((peer) => {
          if (peer.translationEnabled) {
            anyPeerWantsTranslation = true;
            const peerLang = getCallLanguageMeta(peer.preferredLang).code;
            if (peerLang !== lang) {
              neededTargetLangs.add(peerLang);
            }
          }
        });

        // Skip STT API quota completely if nobody else in the room needs translation
        if (!anyPeerWantsTranslation || neededTargetLangs.size === 0) {
          console.info(
            "[TF-AI] Skipped STT — peer language states:",
            currentPeers.map((p) => ({
              name: p.name,
              on: p.translationEnabled,
              lang: p.preferredLang,
            }))
          );
          return;
        }

        // 1. Existing auto-routed STT (ta/hi/ml -> Sarvam -> Google Flash -> Whisper; en/ja -> Google Flash -> Whisper)
        const sttResult = await window.TFAITranslator.transcribeSpeechWithRouting(
          audioBlob,
          lang
        );
        const sourceText = sttResult?.text || "";
        if (!sourceText || cancelled) return;
        console.info(`[TF-AI] STT [${sttResult.provider}] (${lang}):`, sourceText);

        // 2. Translate into ALL distinct room member target languages in parallel
        const translations = {};
        const targetList = Array.from(neededTargetLangs);
        await Promise.all(
          targetList.map(async (targetLang) => {
            try {
              const translated = await window.TFAITranslator.translateWithOpusMT(
                sourceText,
                lang,
                targetLang
              );
              if (translated) {
                translations[targetLang] = translated;
                console.info(`[TF-AI] Translated (${lang} -> ${targetLang}):`, translated);
              }
            } catch (trErr) {
              console.error(`[TF-AI] Translation error (${lang} -> ${targetLang}):`, trErr);
            }
          })
        );

        if (cancelled) return;

        let senderName = "Member";
        let senderGender = "male";
        let senderVoiceId = "";
        try {
          const p = JSON.parse(localStorage.getItem("tfUserProfile") || "null");
          senderName = p?.username || p?.email || "Member";
          senderGender = p?.gender === "female" ? "female" : "male";
          senderVoiceId = String(p?.sarvamVoiceId || "").trim();
        } catch {
          senderName = "Member";
          senderGender = "male";
          senderVoiceId = "";
        }

        const useCloneVoice = Boolean(cloneVoiceEnabledRef.current && senderVoiceId);

        // 3. Broadcast to all connected room peers (Host + all joined Members) over WebRTC DataChannels
        const sentCount = window.TFWebRTC?.broadcastTranslatedSpeech?.({
          id: `${sessionState.myUid || "user"}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          senderUid: sessionState.myUid || "",
          senderName,
          senderGender,
          useCloneVoice,
          senderVoiceId: useCloneVoice ? senderVoiceId : "",
          sourceLang: lang,
          sourceText,
          translations,
        });
        console.info(
          `[TF-AI] Broadcast (${lang} -> ${targetList.join(", ")}) to ${sentCount || 0} peer(s).`
        );
      } catch (err) {
        console.error("[TF-AI] Speech-to-text error:", err);
        if (String(err?.message || "").includes("401")) {
          triggerGlobalToast("AI API key expired or invalid. Update ai-config.js.");
        }
      } finally {
        processing = false;
        if (!cancelled && queuedBlob) {
          const nextBlob = queuedBlob;
          queuedBlob = null;
          processSpeechClip(nextBlob);
        }
      }
    };

    const pipeline = window.TFAITranslator.createVoiceCapturePipeline({
      stream: rtcState.localStream,
      onSpeechBlob: processSpeechClip,
    });

    return () => {
      cancelled = true;
      queuedBlob = null;
      pipeline?.stop();
    };
  }, [isOpen, langSelectEnabled, micOn, lang, rtcState.connected, rtcState.localStream, runtimeConfigVersion]);

  // Receive translated speech from ANY peer (Host OR Member) & speak via Web Speech API
  useEffect(() => {
    if (!isOpen) return undefined;

    const handleIncomingSpeech = async (event) => {
      const payload = event.detail;
      if (!payload || !langSelectEnabled) return;

      // Never replay own speech and ignore duplicate packet IDs
      const myUid = window.TFWebRTC?.getSessionState?.()?.myUid || "";
      if (payload.senderUid && myUid && payload.senderUid === myUid) return;
      if (payload.id) {
        if (recentSpeechIdsRef.current.has(payload.id)) return;
        recentSpeechIdsRef.current.add(payload.id);
        if (recentSpeechIdsRef.current.size > 60) {
          const firstKey = recentSpeechIdsRef.current.values().next().value;
          recentSpeechIdsRef.current.delete(firstKey);
        }
      }

      const myLang = getCallLanguageMeta(lang).code;
      const sourceLang = getCallLanguageMeta(payload.sourceLang).code;
      if (sourceLang === myLang) return;

      let spokenText = payload.translations?.[myLang] || "";

      // Receiver-side fallback if listener switched language right after sender spoke
      if (!spokenText && payload.sourceText && window.TFAITranslator?.hasValidCredentials()) {
        try {
          spokenText = await window.TFAITranslator.translateWithOpusMT(
            payload.sourceText,
            sourceLang,
            myLang
          );
        } catch (err) {
          console.error("[TF-AI] Receiver translation fallback error:", err);
        }
      }

      if (!spokenText) return;

      const peersNow = window.TFWebRTC?.getSessionState?.()?.peers || [];
      const matchedPeer = peersNow.find(
        (peer) => peer.uid === payload.senderUid || peer.uid === payload.fromUid
      );
      const speakerGender =
        payload.senderGender === "female" || payload.senderGender === "male"
          ? payload.senderGender
          : matchedPeer?.gender === "female"
            ? "female"
            : "male";

      const speakerCloneVoiceId = payload.useCloneVoice
        ? String(payload.senderVoiceId || matchedPeer?.sarvamVoiceId || "").trim()
        : "";

      console.info(
        `[TF-AI] Speaking (${myLang}, ${speakerCloneVoiceId ? "cloned-voice" : speakerGender}) from ${payload.senderName || "Member"}:`,
        spokenText
      );
      window.TFAITranslator?.speakTranslatedText(spokenText, myLang, speakerGender, {
        voiceId: speakerCloneVoiceId,
      });

      const translatedSpeakerUid =
        matchedPeer?.uid || payload.senderUid || payload.fromUid || "";
      if (translatedSpeakerUid) {
        const estMs = Math.max(2500, Math.min(12000, spokenText.length * 85 + 1500));
        setTranslatedLastSpokeAt((prev) => ({
          ...prev,
          [translatedSpeakerUid]: Date.now(),
        }));
        if (isTtsSpeakingRef.current) {
          translatedSpeakerQueueRef.current.push({
            uid: translatedSpeakerUid,
            estMs,
          });
        } else {
          clearTimeout(translatedSpeakerTimerRef.current);
          setTranslatedSpeakerId(translatedSpeakerUid);
          translatedSpeakerTimerRef.current = setTimeout(() => {
            if (!isTtsSpeakingRef.current) setTranslatedSpeakerId(null);
          }, estMs);
        }
      }

      setLiveCaption({
        senderName: payload.senderName || "Member",
        text: spokenText,
        lang: myLang,
      });
      clearTimeout(captionTimerRef.current);
      captionTimerRef.current = setTimeout(() => {
        setLiveCaption(null);
      }, 6500);
    };

    window.addEventListener("tf-translated-speech", handleIncomingSpeech);
    return () => {
      window.removeEventListener("tf-translated-speech", handleIncomingSpeech);
      clearTimeout(captionTimerRef.current);
    };
  }, [isOpen, langSelectEnabled, lang, runtimeConfigVersion]);

  const { speakingIds, lastSpokeAt } = useLiveSpeakers(isOpen, rtcState, micOn);

  if (!isOpen) return null;

  let cachedProfile = null;
  try {
    cachedProfile = JSON.parse(localStorage.getItem("tfUserProfile") || "null");
  } catch {
    cachedProfile = null;
  }

  const localName = cachedProfile?.username || cachedProfile?.email || t.you;
  const hostUid = rtcState.roomData?.hostUid || null;
  const isLocalHost = hostUid
    ? Boolean(rtcState.myUid && hostUid === rtcState.myUid)
    : roomInfo.isHost !== false;
  const allowMemberChat =
    rtcState.roomData && typeof rtcState.roomData.allowMemberChat === "boolean"
      ? rtcState.roomData.allowMemberChat
      : roomInfo.allowMemberChat !== false;
  const canSendChat = allowMemberChat || isLocalHost;
  const isVoiceOnly = (rtcState.roomData?.callMode || roomInfo.mode) === "voice";
  const effectiveCamOn = isVoiceOnly ? false : camOn;
  const tileBgClasses = [
    "room-tile-bg-elena",
    "room-tile-bg-marcus",
    "room-tile-bg-priya",
    "room-tile-bg-devon",
  ];

  const isLocalScreenSharing = Boolean(
    rtcState.connected ? rtcState.screenSharing : screenShareOn
  );

  const localPhotoURL = cachedProfile?.photoURL || "";

  const localParticipant = {
    id: rtcState.myUid || "local",
    isLocal: true,
    isHost: isLocalHost,
    name: localName,
    initials: getInitialsFromName(localName),
    photoURL: localPhotoURL,
    role: isLocalHost ? `${t.host} · ${t.you}` : t.you,
    roleAccent: true,
    bgClass: "room-tile-bg-devon",
    micState: micOn ? "active" : "muted",
    camEnabled: effectiveCamOn,
    screenSharing: isLocalScreenSharing,
    hand: handRaised,
    streamQuality: rtcState.streamQuality || null,
    stream:
      isLocalScreenSharing && rtcState.screenStream
        ? rtcState.screenStream
        : rtcState.localStream || null,
  };

  const remoteParticipants = (rtcState.peers || []).slice(0, 15).map((peer, index) => {
    const peerIsHost = Boolean(hostUid && peer.uid === hostUid);
    return {
      id: peer.uid,
      isLocal: false,
      isHost: peerIsHost,
      name: peer.name || "Guest",
      initials: getInitialsFromName(peer.name),
      photoURL: peer.photoURL || "",
      role: peerIsHost ? t.host : "Member",
      roleAccent: peerIsHost,
      bgClass: tileBgClasses[index % tileBgClasses.length],
      micState: peer.audioEnabled ? "active" : "muted",
      camEnabled: isVoiceOnly ? false : peer.videoEnabled,
      screenSharing: Boolean(peer.screenSharing),
      hand: Boolean(peer.handRaised),
      networkStatus: peer.networkStatus || "good",
      streamQuality: peer.streamQuality || null,
      translationEnabled: Boolean(peer.translationEnabled),
      preferredLang: peer.preferredLang || "en",
      stream: peer.stream || null,
    };
  });

  const isTranslatingPeer = (person) =>
    Boolean(
      !person.isLocal &&
        langSelectEnabled &&
        person.translationEnabled &&
        person.preferredLang !== lang
    );

  const isPersonTranslatedSpeaking = (person) =>
    Boolean(
      langSelectEnabled &&
        translatedSpeakerId &&
        person.id === translatedSpeakerId
    );

  const isPersonLiveSpeaking = (person) => {
    const translatedActive = isPersonTranslatedSpeaking(person);
    if (isTranslatingPeer(person)) {
      return translatedActive;
    }
    return (
      (person.micState !== "muted" && speakingIds.includes(person.id)) ||
      translatedActive
    );
  };

  // Always keep Host at #1 top position and place speaking / most-recent speaker right next to Host
  const participants = [localParticipant, ...remoteParticipants]
    .map((person, index) => ({ ...person, _orderIndex: index }))
    .sort((a, b) => {
      if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;

      const aSpeaking = isPersonLiveSpeaking(a);
      const bSpeaking = isPersonLiveSpeaking(b);
      if (aSpeaking !== bSpeaking) return aSpeaking ? -1 : 1;

      const aLast = Math.max(
        lastSpokeAt[a.id] || 0,
        translatedLastSpokeAt[a.id] || 0
      );
      const bLast = Math.max(
        lastSpokeAt[b.id] || 0,
        translatedLastSpokeAt[b.id] || 0
      );
      if (aLast !== bLast) return bLast - aLast;

      return a._orderIndex - b._orderIndex;
    });

  const visibleParticipants = participants;

  const gridCount = visibleParticipants.length;
  const gridLayoutClass =
    gridCount <= 1
      ? "grid-count-1"
      : gridCount === 2
        ? "grid-count-2"
        : gridCount === 3
          ? "grid-count-3"
          : gridCount <= 4
            ? "grid-count-4"
            : gridCount <= 6
              ? "grid-count-6"
              : gridCount <= 9
                ? "grid-count-9"
                : "grid-count-16";

  const handleSendMessage = (event) => {
    event.preventDefault();
    if (!canSendChat) {
      triggerGlobalToast(t.hostOnlyChatNotice);
      return;
    }

    const cleaned = draftMessage.trim();
    if (!cleaned) return;

    if (
      window.TFWebRTC?.getSessionState().connected &&
      window.TFWebRTC?.sendRoomChatMessage
    ) {
      const result = window.TFWebRTC.sendRoomChatMessage(cleaned);
      if (!result?.ok) {
        if (result?.reason === "HOST_ONLY") {
          triggerGlobalToast(t.hostOnlyChatNotice);
        }
        return;
      }
    } else {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now(),
          author: localName,
          isHost: isLocalHost,
          time: getCurrentTime(),
          text: cleaned,
        },
      ]);
    }
    setDraftMessage("");
  };

  const latencyMs = networkLatency.ms;
  const isOffline =
    networkLatency.source === "offline" ||
    (typeof navigator !== "undefined" && navigator.onLine === false);
  const isOver500 = latencyMs !== null && latencyMs > 500;
  const latencyToneClass =
    isOffline || isOver500
      ? "is-poor"
      : latencyMs === null
        ? ""
        : latencyMs <= 100
          ? "is-good"
          : "is-medium";

  const latencyDisplay = isOffline
    ? t.offlineLatency
    : latencyMs === null
      ? "-- ms"
      : `${latencyMs} ms`;

  const latencyStatusLabel = isOffline
    ? ""
    : isOver500
      ? t.offlineLatency
      : latencyMs === null
        ? ""
        : latencyMs <= 100
          ? t.lowLatency
          : t.moderateLatency;

  const liveLocalStream = rtcState.streamQuality || null;
  const fallbackQuality =
    isOffline || isOver500
      ? { video: "360p", codec: "Opus 16kHz" }
      : latencyMs !== null && latencyMs > 100
        ? { video: "460p", codec: "Opus 32kHz" }
        : { video: "1080p60", codec: "Opus 48kHz" };

  const qualityProfile = liveLocalStream
    ? {
        video: liveLocalStream.videoLabel || fallbackQuality.video,
        codec: liveLocalStream.codecLabel || fallbackQuality.codec,
      }
    : fallbackQuality;

  const handleToggleFullScreen = async () => {
    const fsElement =
      document.fullscreenElement || document.webkitFullscreenElement;

    try {
      if (!fsElement) {
        const target = !isLocalHost
          ? hostTileRef.current
          : document.documentElement;

        if (!target) {
          triggerGlobalToast("Host screen is not available right now.");
          return;
        }

        if (target.requestFullscreen) {
          await target.requestFullscreen();
        } else if (target.webkitRequestFullscreen) {
          await target.webkitRequestFullscreen();
        } else {
          triggerGlobalToast("Full screen is not supported on this browser.");
        }
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitExitFullscreen) {
        await document.webkitExitFullscreen();
      }
    } catch (err) {
      console.error("Fullscreen toggle error:", err);
      triggerGlobalToast("Unable to switch full screen mode.");
    }
  };

  const handleInviteCopy = async () => {
    const pinSuffix = roomInfo.requirePasscode && roomInfo.pin ? ` | PIN: ${roomInfo.pin}` : "";
    const inviteText = `${roomInfo.roomName} — ${roomInfo.roomUrl}${pinSuffix}`;
    try {
      await navigator.clipboard.writeText(inviteText);
    } catch {
      const area = document.createElement("textarea");
      area.value = inviteText;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      document.body.removeChild(area);
    }
    triggerGlobalToast("Room link copied.");
  };

  const handleLeaveCall = async () => {
    const activeRoomId = rtcState.roomId || roomInfo.roomId || "";

    if (isLocalHost && window.TFWebRTC?.endRoomForAll) {
      await window.TFWebRTC.endRoomForAll();
    } else if (window.TFWebRTC?.leaveSecureRoom) {
      await window.TFWebRTC.leaveSecureRoom();
    }

    setIsOpen(false);
    window.history.replaceState({}, "", window.location.pathname);
    window.dispatchEvent(
      new CustomEvent("tf:leave-room", {
        detail: {
          roomId: activeRoomId,
          roomName: roomInfo.roomName,
          endedByHost: isLocalHost,
          wasHost: isLocalHost,
        },
      })
    );
  };

  const handleFullscreenShellClick = (event) => {
    if (!isShellFullScreen) return;
    const target = event.target;
    if (
      target?.closest?.(
        "button, select, option, input, textarea, a, label, .room-topbar, .room-telemetry-bar, .room-dock, .room-sidebar, .room-mobile-backdrop"
      )
    ) {
      return;
    }
    setFsNavVisible((prev) => !prev);
  };

  return (
    <div
      className={`room-shell ${
        isShellFullScreen ? "is-fullscreen-mode" : ""
      } ${isShellFullScreen && fsNavVisible ? "is-fs-nav-visible" : ""}`}
      onClick={handleFullscreenShellClick}
    >
      {/* Top Bar */}
      <header className="room-topbar">
        <div className="room-topbar-left">
          <img src="img/TF logo.png" alt="TF Logo" className="room-brand-logo" />
          <h1 className="room-title" title={roomInfo.roomName}>
            {roomInfo.roomName}
          </h1>

          <span className="room-pill room-pill-encrypted">
            <span className="room-dot-green"></span>
            <span>{t.encrypted}</span>
          </span>

          <span
            className={`room-pill room-pill-timer ${callStartedAt ? "is-running" : "is-waiting"}`}
            title="Live call duration"
            aria-label={`Call duration ${formatCallDuration(callElapsedSec)}`}
          >
            <span className="room-timer-dot" aria-hidden="true"></span>
            <span className="room-timer-value">
              {formatCallDuration(callElapsedSec)}
            </span>
          </span>

          
        </div>

        <div className="room-topbar-right">
          {/* English / தமிழ் Language Toggle */}
          <div className={`room-lang-switch ${langSelectEnabled ? "is-unlocked" : "is-locked"}`}>
            <button
              type="button"
              role="switch"
              aria-checked={langSelectEnabled}
              className={`room-lang-toggle-btn ${langSelectEnabled ? "is-on" : ""}`}
              onClick={() => {
                setLangSelectEnabled((prev) => {
                  const next = !prev;
                  if (next) window.TFAITranslator?.unlockSpeech?.();
                  return next;
                });
              }}
              title={langSelectEnabled ? "Turn off language selection" : "Turn on language selection"}
              aria-label={langSelectEnabled ? "Turn off language selection" : "Turn on language selection"}
            >
              <svg
                className="room-lang-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m5 8 6 6" />
                <path d="m4 14 6-6 2-3" />
                <path d="M2 5h12" />
                <path d="M7 2h1" />
                <path d="m22 22-5-10-5 10" />
                <path d="M14 18h6" />
              </svg>
              <span className="room-lang-toggle-track" aria-hidden="true">
                <span className="room-lang-toggle-thumb"></span>
              </span>
            </button>

            <span className="room-lang-divider" aria-hidden="true"></span>

            <select
              className="room-lang-select"
              value={lang}
              disabled={!langSelectEnabled}
              aria-disabled={!langSelectEnabled}
              aria-label="Select call translation language"
              onChange={(e) => {
                if (!langSelectEnabled) return;
                window.TFAITranslator?.unlockSpeech?.();
                setLang(e.target.value);
              }}
            >
              {CALL_LANGUAGES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className={`room-clone-toggle ${cloneVoiceEnabled ? "is-on" : ""}`}
            onClick={handleToggleCloneVoice}
            aria-pressed={cloneVoiceEnabled}
            title="Speak translations in your cloned voice"
          >
            <span className="room-clone-label">Clone Voice</span>
            <span className="room-clone-switch" aria-hidden="true">
              <span className="room-clone-knob"></span>
            </span>
          </button>

          <button
            type="button"
            className="room-pill room-pill-count"
            onClick={() => {
              setActiveTab("people");
              setMobilePanelOpen(true);
            }}
          >
            <svg className="room-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
            <span>
              {participants.length} {t.inRoom}
            </span>
          </button>

          <button type="button" className="room-pill room-pill-invite" onClick={handleInviteCopy}>
            <svg className="room-icon-sm room-icon-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="8.5" cy="7" r="4" />
              <line x1="20" y1="8" x2="20" y2="14" />
              <line x1="23" y1="11" x2="17" y2="11" />
            </svg>
            <span>{t.invitePeople}</span>
          </button>
        </div>
      </header>

      {cloneVoiceNotice && (
        <div className="room-clone-notice" role="status" aria-live="polite">
          <span className="room-clone-notice-dot" aria-hidden="true"></span>
          <span>{cloneVoiceNotice}</span>
          <button
            type="button"
            className="room-clone-notice-close"
            onClick={() => setCloneVoiceNotice("")}
            aria-label="Dismiss notice"
          >
            &times;
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="room-main">
        {/* Left: Video Grid + Telemetry Footer */}
        <section className="room-stage-col" aria-label="Video participants">
          <div className={`room-video-grid ${gridLayoutClass}`}>
            {visibleParticipants.map((person) => {
              const isTranslatedSpeaking = isPersonTranslatedSpeaking(person);
              const isLiveSpeaking = isPersonLiveSpeaking(person);
              const showMicBadge =
                person.micState === "muted" || isLiveSpeaking;
              const showMutedMic =
                person.micState === "muted" && !isTranslatedSpeaking;
              const hasVisibleVideo = Boolean(
                person.screenSharing || person.camEnabled
              );
              const muteRawForTranslation = isTranslatingPeer(person);
              return (
                <article
                  key={person.id}
                  ref={person.isHost ? hostTileRef : null}
                  className={`room-video-tile ${isLiveSpeaking ? "is-speaking is-live-speaking" : ""} ${person.screenSharing ? "is-screen-sharing" : ""}`}
                  onClick={() => setActiveSpeakerId(person.id)}
                >
                  {person.isHost && !isLocalHost && isFullScreen && (
                    <button
                      type="button"
                      className="room-host-fs-exit-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleFullScreen();
                      }}
                      title={t.exitFullScreen}
                      aria-label={t.exitFullScreen}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                        <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                        <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                        <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
                      </svg>
                      <span>{t.exitFullScreen}</span>
                    </button>
                  )}
                  <div className={`room-tile-backdrop ${person.bgClass}`}>
                    {person.stream && (
                      <VideoStream
                        stream={person.stream}
                        muted={person.isLocal || muteRawForTranslation}
                        duckAudio={
                          !person.isLocal &&
                          !muteRawForTranslation &&
                          langSelectEnabled &&
                          isTtsSpeaking
                        }
                        hiddenVideo={!hasVisibleVideo}
                        mirrored={Boolean(
                          person.isLocal &&
                            !person.screenSharing &&
                            person.stream.getVideoTracks?.()?.[0]?.getSettings?.()
                              ?.facingMode !== "environment"
                        )}
                        fit={person.screenSharing ? "contain" : "cover"}
                      />
                    )}
                    {(!person.stream || !hasVisibleVideo) && (
                      <ParticipantAvatar
                        photoURL={person.photoURL}
                        name={person.name}
                        initials={person.initials}
                      />
                    )}
                  </div>

                  {!person.camEnabled && !person.screenSharing && (
                    <span className="room-cam-off-tag">{t.cameraOff}</span>
                  )}

                  {person.screenSharing && (
                    <span className="room-screen-banner">
                      {person.isLocal
                        ? t.sharingScreen
                        : `${person.name} · ${t.sharingScreenRemote}`}
                    </span>
                  )}

                  {person.hand && (
                    <span className="room-hand-tag">✋ {t.handRaised}</span>
                  )}

                  <div className="room-tile-gradient"></div>

                  <div className="room-tile-footer">
                    <div className="room-name-pill">
                      {isLiveSpeaking && (
                        <svg className="room-icon-sm room-icon-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                          <line x1="4" y1="10" x2="4" y2="14" />
                          <line x1="9" y1="6" x2="9" y2="18" />
                          <line x1="14" y1="8" x2="14" y2="16" />
                          <line x1="19" y1="10" x2="19" y2="14" />
                        </svg>
                      )}
                      <span>{person.name}</span>
                      <span className={`room-role-tag ${person.roleAccent ? "is-accent" : ""}`}>
                        {person.role}
                      </span>
                    </div>

                    <div className="room-tile-footer-right">
                      {!person.isLocal &&
                        (person.networkStatus === "slow" ||
                          person.networkStatus === "offline") && (
                          <span
                            className={`room-net-tag ${
                              person.networkStatus === "offline"
                                ? "is-offline"
                                : "is-slow"
                            }`}
                          >
                            <span className="room-net-tag-dot" aria-hidden="true"></span>
                            <span>
                              {person.networkStatus === "offline"
                                ? t.networkOffline
                                : t.slowNetwork}
                            </span>
                          </span>
                        )}

                      {showMicBadge && (
                        <span
                          className={`room-mic-badge ${
                            showMutedMic
                              ? "is-muted"
                              : "is-active is-speaking-mic"
                          }`}
                        >
                          <MicIcon muted={showMutedMic} />
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Telemetry Footer */}
          {liveCaption && langSelectEnabled && (
            <div className="room-translation-caption" role="status" aria-live="polite">
              <span className="room-translation-badge">
                {getCallLanguageMeta(liveCaption.lang).badge}
              </span>
              <span className="room-translation-speaker">{liveCaption.senderName}:</span>
              <span className="room-translation-text">{liveCaption.text}</span>
            </div>
          )}

          <div className="room-telemetry-bar">
            <div className="room-telemetry-left">
              <span className={`room-dot-green room-latency-dot ${latencyToneClass}`}></span>
              <span className={`room-latency-strong ${latencyToneClass}`}>
                {latencyDisplay}
              </span>
              {latencyStatusLabel && (
                <span className={`room-telemetry-muted ${latencyToneClass}`}>
                  {latencyStatusLabel}
                </span>
              )}
              <span className="room-telemetry-mono">
                {isVoiceOnly
                  ? `${qualityProfile.codec} · Voice HD`
                  : `${qualityProfile.codec} · ${qualityProfile.video}`}
              </span>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={isFullScreen}
              className={`room-layout-btn room-fullscreen-btn ${isFullScreen ? "is-on" : ""}`}
              onClick={handleToggleFullScreen}
              title={isFullScreen ? t.exitFullScreen : t.fullScreen}
            >
              {isFullScreen ? (
                <svg className="room-icon-sm room-icon-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                  <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                  <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                  <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
                </svg>
              ) : (
                <svg className="room-icon-sm room-icon-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                  <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                  <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                  <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
                </svg>
              )}
              <span>{isFullScreen ? t.exitFullScreen : t.fullScreen}</span>
              <span className="room-fs-switch" aria-hidden="true">
                <span className="room-fs-thumb"></span>
              </span>
            </button>
          </div>
        </section>

        {/* Mobile Backdrop for Chat/People Sheet */}
        <div
          className={`room-mobile-backdrop ${mobilePanelOpen ? "is-open" : ""}`}
          onClick={() => setMobilePanelOpen(false)}
          aria-hidden="true"
        />

        {/* Right: Chat & People Sidebar (Slide-up Sheet on Mobile) */}
        <aside
          className={`room-sidebar ${mobilePanelOpen ? "is-mobile-open" : ""}`}
          aria-label="Room chat and participants"
        >
          <div className="room-sheet-header">
            <span className="room-sheet-handle" aria-hidden="true"></span>
            <button
              type="button"
              className="room-sheet-close"
              onClick={() => setMobilePanelOpen(false)}
              aria-label="Close panel"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          <div className="room-sidebar-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "chat"}
              className={`room-tab-btn ${activeTab === "chat" ? "is-active" : ""}`}
              onClick={() => setActiveTab("chat")}
            >
              <span>{t.chat}</span>
              <span className="room-tab-badge">{messages.length}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "people"}
              className={`room-tab-btn ${activeTab === "people" ? "is-active" : ""}`}
              onClick={() => setActiveTab("people")}
            >
              <span>{t.people}</span>
              <span className="room-tab-count">{participants.length}</span>
            </button>
          </div>

          {activeTab === "chat" ? (
            <>
              <div className="room-chat-list">
                {messages.length === 0 ? (
                  <div className="room-chat-empty">
                    {canSendChat ? t.noMessages : t.noHostMessages}
                  </div>
                ) : (
                  messages.map((msg) => (
                    <div key={msg.id} className="room-chat-item">
                      <div className="room-chat-meta">
                        <span className={`room-chat-author ${msg.isHost ? "is-host" : ""}`}>
                          {msg.author}
                        </span>
                        <span className="room-chat-time">{msg.time}</span>
                      </div>
                      <p className="room-chat-text">{msg.text}</p>
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>

              {canSendChat ? (
                <form className="room-composer" onSubmit={handleSendMessage}>
                  <label htmlFor="roomChatInput" className="room-composer-label">
                    {t.messageToRoom}
                    {!allowMemberChat && isLocalHost && (
                      <span className="room-chat-mode-tag">{t.hostOnlyBadge}</span>
                    )}
                  </label>
                  <div className="room-composer-row">
                    <input
                      id="roomChatInput"
                      type="text"
                      className="room-composer-input"
                      placeholder={t.writeMessage}
                      value={draftMessage}
                      onChange={(e) => setDraftMessage(e.target.value)}
                      autoComplete="off"
                    />
                    <button type="submit" className="room-send-btn" aria-label="Send message">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="5 3 19 12 5 21 5 3" />
                      </svg>
                    </button>
                  </div>
                </form>
              ) : (
                <div className="room-chat-locked" role="status">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                  <span>{t.hostOnlyChatNotice}</span>
                </div>
              )}
            </>
          ) : (
            <div className="room-people-list">
              {participants.map((person) => (
                <div key={person.id} className="room-person-row">
                  <div className="room-person-info">
                    <SmallPersonAvatar
                      photoURL={person.photoURL}
                      name={person.name}
                      initials={person.initials}
                    />
                    <div>
                      <div className="room-person-name">{person.name}</div>
                      <div className="room-person-role">{person.role}</div>
                    </div>
                  </div>
                  <span className={`room-mic-badge is-${person.micState}`}>
                    <MicIcon muted={person.micState === "muted"} />
                  </span>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* Bottom Floating Call Controls */}
      <footer className="room-dock-wrap">
        <div className="room-dock">
          <button
            type="button"
            className={`room-ctrl-btn ${micOn ? "is-green" : "is-red"}`}
            onClick={async () => {
              const nextMic = window.TFWebRTC?.getSessionState().connected
                ? await window.TFWebRTC.toggleLocalAudio()
                : !micOn;
              setMicOn(nextMic);
              triggerGlobalToast(nextMic ? "Microphone unmuted" : "Microphone muted");
            }}
            title={micOn ? "Mute microphone" : "Unmute microphone"}
            aria-label="Toggle microphone"
          >
            <MicIcon muted={!micOn} />
          </button>

          <button
            type="button"
            className={`room-ctrl-btn ${effectiveCamOn ? "" : "is-red"} ${isVoiceOnly ? "is-voice-locked" : ""}`}
            disabled={isVoiceOnly}
            aria-disabled={isVoiceOnly}
            onClick={async () => {
              if (isVoiceOnly) return;
              const nextCam = window.TFWebRTC?.getSessionState().connected
                ? await window.TFWebRTC.toggleLocalVideo()
                : !camOn;
              setCamOn(nextCam);
              triggerGlobalToast(nextCam ? "Camera turned on" : "Camera turned off");
            }}
            title={
              isVoiceOnly
                ? t.videoLockedVoice
                : effectiveCamOn
                  ? "Turn off camera"
                  : "Turn on camera"
            }
            aria-label={isVoiceOnly ? t.videoLockedVoice : "Toggle camera"}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="6" width="14" height="12" rx="2" />
              <path d="m22 8-6 4 6 4V8Z" />
              {!effectiveCamOn && <line x1="2" y1="2" x2="22" y2="22" />}
            </svg>
          </button>

          <button
            type="button"
            className={`room-ctrl-btn ${screenShareOn ? "is-green" : ""}`}
            onClick={async () => {
              if (!window.TFWebRTC?.getSessionState().connected) {
                triggerGlobalToast("Join an active room to share your screen.");
                return;
              }
              try {
                const isSharing = await window.TFWebRTC.toggleScreenShare();
                setScreenShareOn(isSharing);
                triggerGlobalToast(
                  isSharing ? "Screen sharing started." : "Stopped screen sharing."
                );
              } catch (err) {
                if (err?.message === "SCREEN_SHARE_UNSUPPORTED") {
                  triggerGlobalToast(t.screenShareUnsupported);
                } else if (err?.message === "SCREEN_SHARE_CANCELLED") {
                  triggerGlobalToast(t.screenShareCancelled);
                } else {
                  console.error("Screen share error:", err);
                  triggerGlobalToast(t.screenShareFailed);
                }
              }
            }}
            title={screenShareOn ? "Stop sharing screen" : "Share screen"}
            aria-label={screenShareOn ? "Stop sharing screen" : "Share screen"}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="3" width="20" height="14" rx="2" />
              <path d="M12 13V7" />
              <path d="m9 10 3-3 3 3" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
          </button>

          

          <button
            type="button"
            className={`room-ctrl-btn ${handRaised ? "is-amber" : ""}`}
            onClick={async () => {
              const nextHand = window.TFWebRTC?.getSessionState().connected
                ? await window.TFWebRTC.toggleHandRaise()
                : !handRaised;
              setHandRaised(nextHand);
              triggerGlobalToast(nextHand ? "Hand raised" : "Hand lowered");
            }}
            title="Raise hand"
            aria-label="Raise hand"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 11V6a2 2 0 0 0-4 0v4" />
              <path d="M14 10V4a2 2 0 0 0-4 0v6" />
              <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
              <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
            </svg>
          </button>

          <button
            type="button"
            className={`room-ctrl-btn room-mobile-chat-btn ${mobilePanelOpen ? "is-green" : ""}`}
            onClick={() => setMobilePanelOpen((prev) => !prev)}
            title="Toggle chat and participants"
            aria-label="Toggle chat and participants"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            {messages.length > 0 && (
              <span className="room-mobile-chat-badge">{messages.length}</span>
            )}
          </button>

          <span className="room-dock-divider" aria-hidden="true"></span>

          <button type="button" className="room-leave-btn" onClick={handleLeaveCall}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91" />
            </svg>
            <span>{t.leaveCall}</span>
          </button>
        </div>
      </footer>
    </div>
  );
}

const roomMountNode = document.getElementById("roomRoot");
if (roomMountNode) {
  ReactDOM.createRoot(roomMountNode).render(<RoomApp />);
}