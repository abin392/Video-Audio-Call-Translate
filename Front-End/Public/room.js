const { useState, useEffect, useRef } = React;

const TRANSLATIONS = {
  en: {
    encrypted: "HD Encrypted",
    inRoom: "in room",
    invitePeople: "Invite people",
    chat: "Chat",
    people: "People",
    lowLatency: "Low latency",
    gridActive: "Grid layout active",
    spotlightActive: "Spotlight view active",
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
  },
  ta: {
    encrypted: "HD மறைகுறியாக்கம்",
    inRoom: "அறையில் உள்ளனர்",
    invitePeople: "அழைக்கவும்",
    chat: "அரட்டை",
    people: "பங்கேற்பாளர்கள்",
    lowLatency: "குறைந்த தாமதம்",
    gridActive: "கட்டம் (Grid) செயலில்",
    spotlightActive: "முதன்மைக் காட்சி",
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
  },
};

const INITIAL_MESSAGES = [];

function formatTimer(totalSeconds) {
  const hrs = String(Math.floor(totalSeconds / 3600)).padStart(2, "0");
  const mins = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");
  return `${hrs}:${mins}:${secs}`;
}

function getCurrentTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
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

function VideoStream({ stream, muted = false, hiddenVideo = false, className = "" }) {
  const videoRef = useRef(null);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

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
              objectFit: "cover",
              display: "block",
            }
      }
    />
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
  const [isRecording, setIsRecording] = useState(true);
  const [recSeconds, setRecSeconds] = useState(42 * 60 + 18); // Starts at 00:42:18
  const [activeSpeakerId, setActiveSpeakerId] = useState("local");
  const [isSpotlight, setIsSpotlight] = useState(false);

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
    if (!window.TFWebRTC) return undefined;
    return window.TFWebRTC.subscribe((nextState) => {
      setRtcState(nextState);
      if (nextState.connected) {
        setMicOn(nextState.audioEnabled);
        setCamOn(nextState.videoEnabled);
        if (Array.isArray(nextState.chatMessages)) {
          setMessages(nextState.chatMessages);
        }
      }
    });
  }, []);

  const [messages, setMessages] = useState(INITIAL_MESSAGES);
  const [draftMessage, setDraftMessage] = useState("");
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const chatEndRef = useRef(null);

  const t = TRANSLATIONS[lang];

  // Listen for "Enter room now" event dispatched by home.js
  useEffect(() => {
    const handleEnterRoom = (event) => {
      if (event.detail) {
        setRoomInfo(event.detail);
        setCamOn(event.detail.mode !== "voice");
      }
      setMessages(window.TFWebRTC?.getSessionState().chatMessages || []);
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

  // Hide lobby automatically if loaded directly with #room
  useEffect(() => {
    if (isOpen) {
      const lobby = document.querySelector(".page-wrapper");
      if (lobby) lobby.style.display = "none";
    }
  }, [isOpen]);

  // Live recording timer
  useEffect(() => {
    if (!isOpen || !isRecording) return undefined;
    const timer = setInterval(() => {
      setRecSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen, isRecording]);

  // Auto-scroll chat on new message
  useEffect(() => {
    if (activeTab === "chat" && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, activeTab]);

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
  const tileBgClasses = [
    "room-tile-bg-elena",
    "room-tile-bg-marcus",
    "room-tile-bg-priya",
    "room-tile-bg-devon",
  ];

  const localParticipant = {
    id: rtcState.myUid || "local",
    isLocal: true,
    name: localName,
    initials: getInitialsFromName(localName),
    role: isLocalHost ? `${t.host} · ${t.you}` : t.you,
    roleAccent: true,
    bgClass: "room-tile-bg-devon",
    micState: micOn ? "active" : "muted",
    camEnabled: camOn,
    hand: handRaised,
    stream: rtcState.localStream || null,
  };

  const remoteParticipants = (rtcState.peers || []).slice(0, 15).map((peer, index) => {
    const peerIsHost = Boolean(hostUid && peer.uid === hostUid);
    return {
      id: peer.uid,
      isLocal: false,
      name: peer.name || "Guest",
      initials: getInitialsFromName(peer.name),
      role: peerIsHost ? t.host : "Member",
      roleAccent: peerIsHost,
      bgClass: tileBgClasses[index % tileBgClasses.length],
      micState: peer.audioEnabled ? "active" : "muted",
      camEnabled: peer.videoEnabled,
      hand: false,
      stream: peer.stream || null,
    };
  });

  const participants = [localParticipant, ...remoteParticipants];

  const spotlightPerson =
    participants.find((p) => p.id === activeSpeakerId) || participants[0];
  const visibleParticipants =
    isSpotlight && spotlightPerson ? [spotlightPerson] : participants;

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

  return (
    <div className="room-shell">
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

          <span className={`room-pill room-pill-rec ${isRecording ? "" : "is-paused"}`}>
            <span className="room-dot-red"></span>
            <span>REC {formatTimer(recSeconds)}</span>
          </span>
        </div>

        <div className="room-topbar-right">
          {/* English / தமிழ் Language Toggle */}
          <div className="room-lang-switch" role="group" aria-label="Language switch">
            <svg className="room-lang-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m5 8 6 6" />
              <path d="m4 14 6-6 2-3" />
              <path d="M2 5h12" />
              <path d="M7 2h1" />
              <path d="m22 22-5-10-5 10" />
              <path d="M14 18h6" />
            </svg>
            <button
              type="button"
              className={`room-lang-btn ${lang === "en" ? "is-active" : ""}`}
              onClick={() => setLang("en")}
            >
              English
            </button>
            <button
              type="button"
              className={`room-lang-btn ${lang === "ta" ? "is-active" : ""}`}
              onClick={() => setLang("ta")}
            >
              தமிழ்
            </button>
          </div>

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

      {/* Main Content Area */}
      <div className="room-main">
        {/* Left: Video Grid + Telemetry Footer */}
        <section className="room-stage-col" aria-label="Video participants">
          <div className={`room-video-grid ${isSpotlight ? "is-spotlight" : ""}`}>
            {visibleParticipants.map((person) => {
              const isSpeaking = activeSpeakerId === person.id;
              return (
                <article
                  key={person.id}
                  className={`room-video-tile ${isSpeaking ? "is-speaking" : ""}`}
                  onClick={() => setActiveSpeakerId(person.id)}
                >
                  <div className={`room-tile-backdrop ${person.bgClass}`}>
                    {person.stream && (
                      <VideoStream
                        stream={person.stream}
                        muted={person.isLocal}
                        hiddenVideo={!person.camEnabled}
                      />
                    )}
                    {(!person.stream || !person.camEnabled) && (
                      <div className="room-avatar-circle">{person.initials}</div>
                    )}
                  </div>

                  {!person.camEnabled && (
                    <span className="room-cam-off-tag">{t.cameraOff}</span>
                  )}

                  {person.isLocal && screenShareOn && (
                    <span className="room-screen-banner">{t.sharingScreen}</span>
                  )}

                  {person.hand && (
                    <span className="room-hand-tag">✋ {t.handRaised}</span>
                  )}

                  <div className="room-tile-gradient"></div>

                  <div className="room-tile-footer">
                    <div className="room-name-pill">
                      {isSpeaking && (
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

                    <span className={`room-mic-badge is-${person.micState}`}>
                      <MicIcon muted={person.micState === "muted"} />
                    </span>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Telemetry Footer */}
          <div className="room-telemetry-bar">
            <div className="room-telemetry-left">
              <span className="room-dot-green"></span>
              <span className="room-latency-strong">18 ms</span>
              <span className="room-telemetry-muted">{t.lowLatency}</span>
              <span className="room-telemetry-mono">
                Opus 48kHz &middot; {roomInfo.mode === "voice" ? "Voice HD" : "1080p60"}
              </span>
            </div>

            <button
              type="button"
              className="room-layout-btn"
              onClick={() => setIsSpotlight((prev) => !prev)}
            >
              <svg className="room-icon-sm room-icon-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="14" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
              </svg>
              <span>{isSpotlight ? t.spotlightActive : t.gridActive}</span>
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
                    <span className="room-person-avatar">{person.initials}</span>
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
            className={`room-ctrl-btn ${camOn ? "" : "is-red"}`}
            onClick={async () => {
              const nextCam = window.TFWebRTC?.getSessionState().connected
                ? await window.TFWebRTC.toggleLocalVideo()
                : !camOn;
              setCamOn(nextCam);
              triggerGlobalToast(nextCam ? "Camera turned on" : "Camera turned off");
            }}
            title={camOn ? "Turn off camera" : "Turn on camera"}
            aria-label="Toggle camera"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="6" width="14" height="12" rx="2" />
              <path d="m22 8-6 4 6 4V8Z" />
              {!camOn && <line x1="2" y1="2" x2="22" y2="22" />}
            </svg>
          </button>

          <button
            type="button"
            className={`room-ctrl-btn ${screenShareOn ? "is-green" : ""}`}
            onClick={() => {
              setScreenShareOn((prev) => !prev);
              triggerGlobalToast(screenShareOn ? "Stopped screen sharing" : "Screen sharing started");
            }}
            title="Toggle screen share"
            aria-label="Toggle screen share"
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
            className={`room-ctrl-btn ${isRecording ? "is-red" : ""}`}
            onClick={() => {
              setIsRecording((prev) => !prev);
              triggerGlobalToast(isRecording ? "Recording paused" : "Recording resumed");
            }}
            title="Toggle recording"
            aria-label="Toggle recording"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="8" />
              <circle cx="12" cy="12" r="3.5" fill="currentColor" />
            </svg>
          </button>

          <button
            type="button"
            className={`room-ctrl-btn ${handRaised ? "is-amber" : ""}`}
            onClick={() => {
              setHandRaised((prev) => !prev);
              triggerGlobalToast(handRaised ? "Hand lowered" : "Hand raised");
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