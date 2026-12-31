import { auth, db } from "./firebase-config.js";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const MAX_ROOM_MEMBERS = 16;
const SUPPORTED_TRANSLATION_LANGS = new Set(["en", "ta", "hi", "ml", "ja"]);

function normalizeTranslationLang(lang) {
  const code = String(lang || "en").toLowerCase();
  return SUPPORTED_TRANSLATION_LANGS.has(code) ? code : "en";
}

const RTC_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
  ],
  iceCandidatePoolSize: 10,
};

function slugifyRoomName(roomName) {
  const slug = String(roomName || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return slug || "studio-room";
}

function generateSecureToken(byteLength = 6) {
  const bytes = new Uint8Array(byteLength);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashRoomPin(roomId, pin) {
  const payload = `${roomId}:${String(pin || "").trim()}`;
  const data = new TextEncoder().encode(payload);
  const hashBuffer = await window.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function buildDeployedRoomUrl(roomId) {
  const basePath = window.location.pathname.endsWith("home.html")
    ? window.location.pathname
    : `${window.location.pathname.replace(/\/[^/]*$/, "")}/home.html`;
  return `${window.location.origin}${basePath}?room=${encodeURIComponent(roomId)}`;
}

export async function createSecureRoom({
  roomName,
  callMode = "video",
  requirePasscode = true,
  allowMemberChat = true,
  isScheduled = false,
  scheduledAt = null,
  pin = "",
  hostName = "",
}) {
  const user = auth.currentUser;
  if (!user) throw new Error("AUTH_REQUIRED");

  const cleanName = String(roomName || "").trim();
  const slug = slugifyRoomName(cleanName);
  const roomId = `${slug}-${generateSecureToken(4)}`;
  const normalizedPin = String(pin || "").trim();
  const parsedSchedule =
    isScheduled && scheduledAt && Number.isFinite(Number(scheduledAt))
      ? Number(scheduledAt)
      : null;

  await setDoc(doc(db, "rooms", roomId), {
    roomId,
    roomName: cleanName,
    slug,
    callMode: callMode === "voice" ? "voice" : "video",
    requirePasscode: Boolean(requirePasscode),
    allowMemberChat: Boolean(allowMemberChat),
    isScheduled: Boolean(parsedSchedule),
    scheduledAt: parsedSchedule,
    maxMembers: MAX_ROOM_MEMBERS,
    hostUid: user.uid,
    hostName: hostName || user.displayName || user.email || "TF Host",
    active: true,
    createdAt: serverTimestamp(),
  });

  if (requirePasscode) {
    const pinHash = await hashRoomPin(roomId, normalizedPin);
    await setDoc(doc(db, "rooms", roomId, "private", "lock"), {
      pinHash,
      hostUid: user.uid,
      createdAt: serverTimestamp(),
    });
  }

  return {
    roomId,
    roomUrl: buildDeployedRoomUrl(roomId),
    roomName: cleanName,
    callMode: callMode === "voice" ? "voice" : "video",
    requirePasscode: Boolean(requirePasscode),
    allowMemberChat: Boolean(allowMemberChat),
    isScheduled: Boolean(parsedSchedule),
    scheduledAt: parsedSchedule,
    pin: normalizedPin,
    maxMembers: MAX_ROOM_MEMBERS,
  };
}

export async function getSecureRoomInfo(roomId) {
  const roomSnap = await getDoc(doc(db, "rooms", roomId));
  if (!roomSnap.exists() || roomSnap.data()?.active === false) {
    return { exists: false, room: null, participantCount: 0, isFull: false };
  }

  const room = roomSnap.data();
  const participantsSnap = await getDocs(collection(db, "rooms", roomId, "participants"));
  const currentUid = auth.currentUser?.uid;
  const activeCount = participantsSnap.docs.filter((d) => d.id !== currentUid).length;
  const maxMembers = room.maxMembers || MAX_ROOM_MEMBERS;

  return {
    exists: true,
    room,
    participantCount: participantsSnap.size,
    isFull: activeCount >= maxMembers,
  };
}

// Active WebRTC Session State
const session = {
  roomId: null,
  roomData: null,
  myUid: null,
  pinProof: "",
  callStartedAt: null,
  localStream: null,
  screenStream: null,
  screenSharing: false,
  handRaised: false,
  networkStatus: "good",
  networkMs: null,
  qualityTier: "high",
  translationEnabled: false,
  preferredLang: "en",
  langUpdatedAt: 0,
  appliedLocalVideoTier: null,
  streamQuality: {
    tier: "high",
    videoLabel: "1080p60",
    audioTier: "high",
    codecLabel: "Opus 48kHz",
    videoKbps: null,
    audioKbps: null,
  },
  audioEnabled: true,
  videoEnabled: true,
  chatMessages: [],
  peers: new Map(), // remoteUid -> { pc, stream, info, pendingCandidates, offerSent, dataChannel }
  unsubRoom: null,
  unsubParticipants: null,
  unsubSignals: null,
  endingInProgress: false,
  listeners: new Set(),
};

function notifyListeners() {
  const state = getSessionState();
  session.listeners.forEach((cb) => {
    try {
      cb(state);
    } catch (err) {
      console.error("TFWebRTC listener error:", err);
    }
  });
  window.dispatchEvent(new CustomEvent("tf-webrtc-state", { detail: state }));
}

export function getSessionState() {
  return {
    connected: Boolean(session.roomId),
    roomId: session.roomId,
    roomData: session.roomData,
    myUid: session.myUid,
    pinProof: session.pinProof,
    callStartedAt: session.callStartedAt,
    localStream: session.localStream,
    screenStream: session.screenStream,
    screenSharing: session.screenSharing,
    handRaised: session.handRaised,
    networkStatus: session.networkStatus,
    networkMs: session.networkMs,
    qualityTier: session.qualityTier,
    streamQuality: session.streamQuality,
    translationEnabled: session.translationEnabled,
    preferredLang: session.preferredLang,
    audioEnabled: session.audioEnabled,
    videoEnabled: session.videoEnabled,
    allowMemberChat: session.roomData?.allowMemberChat !== false,
    chatMessages: session.chatMessages,
    maxMembers: session.roomData?.maxMembers || MAX_ROOM_MEMBERS,
    peers: Array.from(session.peers.entries()).map(([uid, entry]) => {
      const connState = entry.pc?.connectionState || "connecting";
      const isPeerDisconnected =
        connState === "disconnected" || connState === "failed";
      return {
        uid,
        name: entry.info?.name || "Guest",
        photoURL: entry.info?.photoURL || "",
        gender: entry.info?.gender || "male",
        sarvamVoiceId: entry.info?.sarvamVoiceId || "",
        audioEnabled: entry.info?.audioEnabled !== false,
        videoEnabled: entry.info?.videoEnabled !== false,
        screenSharing: Boolean(entry.info?.screenSharing),
        handRaised: Boolean(entry.info?.handRaised),
        networkStatus: isPeerDisconnected
          ? "offline"
          : entry.info?.networkStatus || "good",
        networkMs:
          typeof entry.info?.networkMs === "number" ? entry.info.networkMs : null,
        streamQuality: entry.streamQuality || entry.info?.streamQuality || null,
        translationEnabled: (() => {
          const dcTs = Number(entry.langState?.updatedAt || 0);
          const dbTs = Number(entry.info?.langUpdatedAt || 0);
          if (typeof entry.langState?.translationEnabled === "boolean" && dcTs >= dbTs) {
            return entry.langState.translationEnabled;
          }
          return Boolean(entry.info?.translationEnabled);
        })(),
        preferredLang: (() => {
          const dcTs = Number(entry.langState?.updatedAt || 0);
          const dbTs = Number(entry.info?.langUpdatedAt || 0);
          if (entry.langState?.preferredLang && dcTs >= dbTs) {
            return normalizeTranslationLang(entry.langState.preferredLang);
          }
          return normalizeTranslationLang(entry.info?.preferredLang || "en");
        })(),
        stream: entry.stream || null,
        connectionState: connState,
      };
    }),
  };
}

export function subscribeWebRTC(callback) {
  session.listeners.add(callback);
  callback(getSessionState());
  return () => session.listeners.delete(callback);
}

async function sendSignal(roomId, toUid, type, payloadObj) {
  if (!session.myUid) return;
  await addDoc(collection(db, "rooms", roomId, "signals"), {
    from: session.myUid,
    to: toUid,
    type,
    payload: JSON.stringify(payloadObj),
    createdAt: serverTimestamp(),
  });
}

function closePeer(remoteUid) {
  const entry = session.peers.get(remoteUid);
  if (!entry) return;
  try {
    entry.pc.onicecandidate = null;
    entry.pc.ontrack = null;
    entry.pc.onconnectionstatechange = null;
    entry.pc.close();
  } catch {
    // Ignore close errors
  }
  session.peers.delete(remoteUid);
  notifyListeners();
}

function setupPeerDataChannel(remoteUid, entry, channel) {
  entry.dataChannel = channel;

  const syncOnChannelOpen = () => {
    const isLocalHost = Boolean(
      session.myUid && session.roomData?.hostUid === session.myUid
    );
    if (isLocalHost && session.chatMessages.length > 0) {
      try {
        channel.send(
          JSON.stringify({ type: "chat-history", messages: session.chatMessages })
        );
      } catch {
        // Ignore transient channel errors
      }
    }
    if (isLocalHost && session.callStartedAt) {
      try {
        channel.send(
          JSON.stringify({
            type: "call-timer",
            elapsedMs: Math.max(0, Date.now() - session.callStartedAt),
          })
        );
      } catch {
        // Ignore transient channel errors
      }
    }
    try {
      channel.send(
        JSON.stringify({
          type: "lang-pref",
          enabled: session.translationEnabled,
          lang: session.preferredLang,
          updatedAt: session.langUpdatedAt || Date.now(),
          replyRequested: true,
        })
      );
    } catch {
      // Ignore transient open errors
    }
  };

  channel.onopen = syncOnChannelOpen;

  channel.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      const allowMemberChat = session.roomData?.allowMemberChat !== false;
      const senderIsHost = remoteUid === session.roomData?.hostUid;

      if (data.type === "room-ended" && senderIsHost) {
        handleHostEndedRoom();
        return;
      }

      if (
        data.type === "call-timer" &&
        senderIsHost &&
        typeof data.elapsedMs === "number"
      ) {
        session.callStartedAt = Date.now() - Math.max(0, data.elapsedMs);
        notifyListeners();
        return;
      }

      if (data.type === "hand-raise") {
        const peerEntry = session.peers.get(remoteUid);
        if (peerEntry) {
          peerEntry.info = {
            ...(peerEntry.info || {}),
            handRaised: Boolean(data.raised),
          };
          notifyListeners();
        }
        return;
      }

      if (data.type === "network-status") {
        const peerEntry = session.peers.get(remoteUid);
        if (peerEntry) {
          const allowed = ["good", "slow", "offline"];
          const status = allowed.includes(data.status) ? data.status : "good";
          peerEntry.info = {
            ...(peerEntry.info || {}),
            networkStatus: status,
            networkMs: typeof data.ms === "number" ? data.ms : null,
            streamQuality:
              data.streamQuality && typeof data.streamQuality === "object"
                ? data.streamQuality
                : peerEntry.info?.streamQuality || null,
          };
          notifyListeners();
        }
        return;
      }

      if (data.type === "lang-pref") {
        const peerEntry = session.peers.get(remoteUid);
        if (peerEntry) {
          const enabled = Boolean(data.enabled);
          const preferredLang = normalizeTranslationLang(data.lang);
          const incomingTs = Number(data.updatedAt) || Date.now();
          const currentTs = Math.max(
            Number(peerEntry.langState?.updatedAt || 0),
            Number(peerEntry.info?.langUpdatedAt || 0)
          );
          if (incomingTs >= currentTs) {
            peerEntry.langState = {
              translationEnabled: enabled,
              preferredLang,
              updatedAt: incomingTs,
            };
            peerEntry.info = {
              ...(peerEntry.info || {}),
              translationEnabled: enabled,
              preferredLang,
              langUpdatedAt: incomingTs,
            };
          }
          // Reply with our current toggle state so both Host and Member stay 100% synced
          if (data.replyRequested && channel.readyState === "open") {
            try {
              channel.send(
                JSON.stringify({
                  type: "lang-pref",
                  enabled: session.translationEnabled,
                  lang: session.preferredLang,
                  updatedAt: session.langUpdatedAt || Date.now(),
                  replyRequested: false,
                })
              );
            } catch {
              // Ignore transient channel errors
            }
          }
          notifyListeners();
        }
        return;
      }

      if (data.type === "translated-speech" && data.payload) {
        window.dispatchEvent(
          new CustomEvent("tf-translated-speech", {
            detail: {
              ...data.payload,
              fromUid: remoteUid,
            },
          })
        );
        return;
      }

      if (data.type === "chat" && data.message) {
        if (!allowMemberChat && !senderIsHost) return;
        const alreadyExists = session.chatMessages.some(
          (m) => m.id === data.message.id
        );
        if (!alreadyExists) {
          session.chatMessages = [...session.chatMessages, data.message];
          notifyListeners();
        }
      } else if (
        data.type === "chat-history" &&
        senderIsHost &&
        Array.isArray(data.messages)
      ) {
        const seen = new Set(session.chatMessages.map((m) => m.id));
        const incoming = data.messages.filter((m) => m && !seen.has(m.id));
        if (incoming.length > 0) {
          session.chatMessages = [...session.chatMessages, ...incoming];
          notifyListeners();
        }
      }
    } catch {
      // Ignore malformed payloads
    }
  };

  if (channel.readyState === "open") {
    syncOnChannelOpen();
  }
}

function getOrCreatePeer(remoteUid, remoteInfo) {
  const existing = session.peers.get(remoteUid);
  if (existing) {
    if (remoteInfo) existing.info = { ...existing.info, ...remoteInfo };
    return existing;
  }

  const pc = new RTCPeerConnection(RTC_CONFIG);
  const remoteStream = new MediaStream();
  const entry = {
    pc,
    stream: remoteStream,
    info: remoteInfo || { name: "Guest" },
    pendingCandidates: [],
    offerSent: false,
    dataChannel: null,
  };

  pc.ondatachannel = (event) => {
    if (event.channel) {
      setupPeerDataChannel(remoteUid, entry, event.channel);
    }
  };

  const activeScreenTrack = session.screenStream?.getVideoTracks?.()[0] || null;

  if (session.localStream) {
    session.localStream.getTracks().forEach((track) => {
      if (activeScreenTrack && track.kind === "video") {
        entry.screenSender = pc.addTrack(activeScreenTrack, session.localStream);
      } else {
        pc.addTrack(track, session.localStream);
      }
    });
  }

  if (
    activeScreenTrack &&
    (!session.localStream || session.localStream.getVideoTracks().length === 0)
  ) {
    entry.screenSender = pc.addTrack(
      activeScreenTrack,
      session.localStream || session.screenStream
    );
  }

  pc.ontrack = (event) => {
    const incomingTrack = event.track;
    if (incomingTrack) {
      remoteStream
        .getTracks()
        .filter((t) => t.kind === incomingTrack.kind && t.id !== incomingTrack.id)
        .forEach((t) => remoteStream.removeTrack(t));
      if (!remoteStream.getTracks().some((t) => t.id === incomingTrack.id)) {
        remoteStream.addTrack(incomingTrack);
      }
      entry.stream = remoteStream;
    } else if (event.streams && event.streams[0]) {
      event.streams[0].getTracks().forEach((t) => {
        if (!remoteStream.getTracks().some((et) => et.id === t.id)) {
          remoteStream.addTrack(t);
        }
      });
      entry.stream = remoteStream;
    }
    notifyListeners();
  };

  pc.onicecandidate = (event) => {
    if (event.candidate && session.roomId) {
      sendSignal(session.roomId, remoteUid, "candidate", event.candidate.toJSON()).catch(
        (err) => console.error("ICE signal error:", err)
      );
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") {
      pc.restartIce?.();
    }
    notifyListeners();
  };

  session.peers.set(remoteUid, entry);
  return entry;
}

async function initiateOfferToPeer(remoteUid, entry) {
  if (entry.offerSent || !session.roomId) return;
  entry.offerSent = true;
  try {
    if (!entry.dataChannel) {
      const dc = entry.pc.createDataChannel("tf-chat", { ordered: true });
      setupPeerDataChannel(remoteUid, entry, dc);
    }
    const offer = await entry.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true,
    });
    await entry.pc.setLocalDescription(offer);
    await sendSignal(session.roomId, remoteUid, "offer", offer);
  } catch (err) {
    entry.offerSent = false;
    console.error("Create offer error:", err);
  }
}

async function handleIncomingSignal(signalDoc) {
  const data = signalDoc.data();
  const fromUid = data.from;
  if (!fromUid || fromUid === session.myUid) return;

  const entry = getOrCreatePeer(fromUid, null);
  const payload = JSON.parse(data.payload);

  try {
    if (data.type === "translated-speech") {
      window.dispatchEvent(
        new CustomEvent("tf-translated-speech", {
          detail: {
            ...payload,
            fromUid,
          },
        })
      );
      return;
    }

    if (data.type === "lang-pref") {
      const enabled = Boolean(payload?.enabled);
      const preferredLang = normalizeTranslationLang(payload?.lang);
      const incomingTs = Number(payload?.updatedAt) || Date.now();
      const currentTs = Math.max(
        Number(entry.langState?.updatedAt || 0),
        Number(entry.info?.langUpdatedAt || 0)
      );
      if (incomingTs >= currentTs) {
        entry.langState = {
          translationEnabled: enabled,
          preferredLang,
          updatedAt: incomingTs,
        };
        entry.info = {
          ...(entry.info || {}),
          translationEnabled: enabled,
          preferredLang,
          langUpdatedAt: incomingTs,
        };
        notifyListeners();
      }
      return;
    }

    if (data.type === "offer") {
      if (entry.pc.signalingState !== "stable") {
        await entry.pc.setLocalDescription({ type: "rollback" });
      }
      await entry.pc.setRemoteDescription(new RTCSessionDescription(payload));
      while (entry.pendingCandidates.length > 0) {
        const cand = entry.pendingCandidates.shift();
        await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
      }
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      await sendSignal(session.roomId, fromUid, "answer", answer);
    } else if (data.type === "answer") {
      if (entry.pc.signalingState === "have-local-offer") {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(payload));
        while (entry.pendingCandidates.length > 0) {
          const cand = entry.pendingCandidates.shift();
          await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
        }
      }
    } else if (data.type === "candidate") {
      if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
        await entry.pc.addIceCandidate(new RTCIceCandidate(payload));
      } else {
        entry.pendingCandidates.push(payload);
      }
    }
  } catch (err) {
    console.error(`WebRTC signal (${data.type}) error:`, err);
  } finally {
    deleteDoc(signalDoc.ref).catch(() => {});
  }
}

async function acquireLocalMedia(callMode) {
  const wantsVideo = callMode !== "voice";
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: wantsVideo ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
    });
  } catch {
    if (wantsVideo) {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      } catch {
        return new MediaStream();
      }
    }
    return new MediaStream();
  }
}

export async function joinSecureRoom({
  roomId,
  pin = "",
  pinProof: providedPinProof = "",
  profile = {},
}) {
  const user = auth.currentUser;
  if (!user) throw new Error("AUTH_REQUIRED");

  await leaveSecureRoom();

  const info = await getSecureRoomInfo(roomId);
  if (!info.exists || info.room?.active === false) {
    throw new Error("ROOM_NOT_FOUND");
  }
  if (info.isFull) {
    throw new Error("ROOM_FULL");
  }
  if (
    info.room?.isScheduled &&
    info.room?.scheduledAt &&
    Date.now() < Number(info.room.scheduledAt)
  ) {
    throw new Error("ROOM_NOT_STARTED");
  }

  const requirePasscode = Boolean(info.room.requirePasscode);
  const pinProof = requirePasscode
    ? providedPinProof || (await hashRoomPin(roomId, pin))
    : "";

  const isVoiceOnly = info.room.callMode === "voice";
  const localStream = await acquireLocalMedia(info.room.callMode);
  if (isVoiceOnly) {
    localStream.getVideoTracks().forEach((track) => {
      track.stop();
      localStream.removeTrack(track);
    });
  }
  const hasVideoTrack = !isVoiceOnly && localStream.getVideoTracks().length > 0;
  const hasAudioTrack = localStream.getAudioTracks().length > 0;

  try {
    await setDoc(doc(db, "rooms", roomId, "participants", user.uid), {
      uid: user.uid,
      name: profile.username || user.displayName || user.email || "TF Member",
      email: profile.email || user.email || "",
      photoURL: profile.photoURL || user.photoURL || "",
      gender:
        profile.gender === "female" || profile.gender === "male"
          ? profile.gender
          : "male",
      sarvamVoiceId: String(profile.sarvamVoiceId || "").trim(),
      pinProof,
      sessionNonce: generateSecureToken(4),
      audioEnabled: hasAudioTrack,
      videoEnabled: hasVideoTrack,
      screenSharing: false,
      handRaised: false,
      networkStatus: "good",
      translationEnabled: session.translationEnabled,
      preferredLang: session.preferredLang,
      langUpdatedAt: session.langUpdatedAt || Date.now(),
      joinedAt: serverTimestamp(),
    });
  } catch (err) {
    localStream.getTracks().forEach((t) => t.stop());
    if (err?.code === "permission-denied") {
      throw new Error("INVALID_PIN");
    }
    throw err;
  }

  const isHostJoining = info.room?.hostUid === user.uid;
  let initialCallStartedAt =
    typeof info.room?.callStartedAt === "number" && info.room.callStartedAt > 0
      ? info.room.callStartedAt
      : null;

  if (isHostJoining && !initialCallStartedAt) {
    initialCallStartedAt = Date.now();
    updateDoc(doc(db, "rooms", roomId), {
      callStartedAt: initialCallStartedAt,
    }).catch(() => {});
  }

  session.roomId = roomId;
  session.roomData = initialCallStartedAt
    ? { ...info.room, callStartedAt: initialCallStartedAt }
    : info.room;
  session.myUid = user.uid;
  session.pinProof = pinProof;
  session.callStartedAt = initialCallStartedAt;
  session.localStream = localStream;
  session.audioEnabled = hasAudioTrack;
  session.videoEnabled = hasVideoTrack;

  // Listen for host ending the room or starting the call timer
  session.unsubRoom = onSnapshot(doc(db, "rooms", roomId), (roomSnap) => {
    if (!session.roomId || session.endingInProgress) return;
    if (!roomSnap.exists() || roomSnap.data()?.active === false) {
      handleHostEndedRoom();
      return;
    }
    const latestRoom = roomSnap.data();
    session.roomData = latestRoom;
    if (
      !session.callStartedAt &&
      typeof latestRoom?.callStartedAt === "number" &&
      latestRoom.callStartedAt > 0
    ) {
      session.callStartedAt = latestRoom.callStartedAt;
      notifyListeners();
    }
  });

  // Listen for participants joining/leaving (up to 16 members)
  const participantsRef = collection(db, "rooms", roomId, "participants");
  session.unsubParticipants = onSnapshot(participantsRef, (snapshot) => {
    const activeIds = new Set();

    snapshot.docs.forEach((docSnap) => {
      const uid = docSnap.id;
      if (uid === session.myUid) return;
      activeIds.add(uid);

      const peerInfo = docSnap.data();
      const existingPeer = session.peers.get(uid);
      if (
        existingPeer &&
        existingPeer.info?.sessionNonce &&
        peerInfo.sessionNonce &&
        existingPeer.info.sessionNonce !== peerInfo.sessionNonce
      ) {
        closePeer(uid);
      }

      const entry = getOrCreatePeer(uid, peerInfo);
      const dbLangTs = Number(peerInfo.langUpdatedAt || 0);
      const dcLangTs = Number(entry.langState?.updatedAt || 0);
      if (typeof peerInfo.translationEnabled === "boolean" && dbLangTs >= dcLangTs) {
        entry.langState = {
          translationEnabled: peerInfo.translationEnabled,
          preferredLang: normalizeTranslationLang(peerInfo.preferredLang || "en"),
          updatedAt: dbLangTs || Date.now(),
        };
      }
      entry.info = {
        ...(entry.info || {}),
        ...peerInfo,
        ...(entry.langState && dcLangTs > dbLangTs
          ? {
              translationEnabled: entry.langState.translationEnabled,
              preferredLang: entry.langState.preferredLang,
              langUpdatedAt: dcLangTs,
            }
          : {}),
      };

      // Deterministic initiator rule prevents simultaneous offer collisions
      if (session.myUid.localeCompare(uid) > 0 && !entry.offerSent) {
        initiateOfferToPeer(uid, entry);
      }
    });

    for (const remoteUid of Array.from(session.peers.keys())) {
      if (!activeIds.has(remoteUid)) {
        closePeer(remoteUid);
      }
    }

    notifyListeners();
  });

  // Listen for WebRTC offers, answers, and ICE candidates addressed to this user
  const signalsQuery = query(
    collection(db, "rooms", roomId, "signals"),
    where("to", "==", user.uid)
  );
  session.unsubSignals = onSnapshot(signalsQuery, (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      if (change.type === "added") {
        handleIncomingSignal(change.doc);
      }
    });
  });

  notifyListeners();
  return getSessionState();
}

export async function toggleLocalAudio(forceState) {
  if (!session.localStream) return false;
  const tracks = session.localStream.getAudioTracks();
  const next = typeof forceState === "boolean" ? forceState : !session.audioEnabled;
  tracks.forEach((track) => {
    track.enabled = next;
  });
  session.audioEnabled = next;
  if (session.roomId && session.myUid) {
    updateDoc(doc(db, "rooms", session.roomId, "participants", session.myUid), {
      audioEnabled: next,
    }).catch(() => {});
  }
  notifyListeners();
  return next;
}

export async function toggleLocalVideo(forceState) {
  if (session.roomData?.callMode === "voice") {
    session.videoEnabled = false;
    notifyListeners();
    return false;
  }
  if (!session.localStream) return false;
  const tracks = session.localStream.getVideoTracks();
  const next = typeof forceState === "boolean" ? forceState : !session.videoEnabled;
  tracks.forEach((track) => {
    track.enabled = next;
  });
  session.videoEnabled = next;
  if (session.roomId && session.myUid) {
    updateDoc(doc(db, "rooms", session.roomId, "participants", session.myUid), {
      videoEnabled: next,
    }).catch(() => {});
  }
  notifyListeners();
  return next;
}

export async function leaveSecureRoom() {
  const prevRoomId = session.roomId;
  const prevUid = session.myUid;

  if (session.unsubRoom) {
    session.unsubRoom();
    session.unsubRoom = null;
  }
  if (session.unsubParticipants) {
    session.unsubParticipants();
    session.unsubParticipants = null;
  }
  if (session.unsubSignals) {
    session.unsubSignals();
    session.unsubSignals = null;
  }

  for (const remoteUid of Array.from(session.peers.keys())) {
    closePeer(remoteUid);
  }

  if (session.screenStream) {
    session.screenStream.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    session.screenStream = null;
  }
  session.screenSharing = false;

  if (session.localStream) {
    session.localStream.getTracks().forEach((track) => track.stop());
    session.localStream = null;
  }

  session.roomId = null;
  session.roomData = null;
  session.myUid = null;
  session.pinProof = "";
  session.callStartedAt = null;
  session.handRaised = false;
  session.networkStatus = "good";
  session.networkMs = null;
  session.appliedLocalVideoTier = null;
  session.chatMessages = [];

  if (prevRoomId && prevUid) {
    await deleteDoc(doc(db, "rooms", prevRoomId, "participants", prevUid)).catch(() => {});
  }

  notifyListeners();
}

window.addEventListener("pagehide", () => {
  if (session.roomId && session.myUid) {
    deleteDoc(doc(db, "rooms", session.roomId, "participants", session.myUid)).catch(() => {});
  }
});

export function sendRoomChatMessage(text) {
  const cleaned = String(text || "").trim();
  if (!cleaned) return { ok: false, reason: "EMPTY" };

  const isHost = Boolean(
    session.myUid && session.roomData?.hostUid === session.myUid
  );
  const allowMemberChat = session.roomData?.allowMemberChat !== false;

  if (!allowMemberChat && !isHost) {
    return { ok: false, reason: "HOST_ONLY" };
  }

  let cachedProfile = null;
  try {
    cachedProfile = JSON.parse(localStorage.getItem("tfUserProfile") || "null");
  } catch {
    cachedProfile = null;
  }

  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(
    now.getMinutes()
  ).padStart(2, "0")}`;

  const message = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    author:
      cachedProfile?.username ||
      auth.currentUser?.displayName ||
      auth.currentUser?.email ||
      "Member",
    isHost,
    time,
    text: cleaned,
  };

  session.chatMessages = [...session.chatMessages, message];

  const payload = JSON.stringify({ type: "chat", message });
  session.peers.forEach((entry) => {
    if (entry.dataChannel && entry.dataChannel.readyState === "open") {
      try {
        entry.dataChannel.send(payload);
      } catch {
        // Ignore closed channel errors
      }
    }
  });

  notifyListeners();
  return { ok: true, message };
}

async function handleHostEndedRoom() {
  if (!session.roomId || session.endingInProgress) return;
  session.endingInProgress = true;
  const endedRoomId = session.roomId;
  const endedRoomName = session.roomData?.roomName || "Call";
  try {
    await leaveSecureRoom();
  } finally {
    session.endingInProgress = false;
  }
  window.dispatchEvent(
    new CustomEvent("tf:room-ended-by-host", {
      detail: { roomId: endedRoomId, roomName: endedRoomName },
    })
  );
}

export async function submitCallRating({
  roomId,
  roomName = "",
  stars,
  feedback = "",
}) {
  const user = auth.currentUser;
  if (!user) throw new Error("AUTH_REQUIRED");

  const numericStars = Math.round(Number(stars));
  if (!Number.isInteger(numericStars) || numericStars < 1 || numericStars > 5) {
    throw new Error("INVALID_STARS");
  }

  const cleanRoomId = String(roomId || "").trim();
  if (!cleanRoomId) throw new Error("ROOM_ID_REQUIRED");

  const cleanFeedback = String(feedback || "").trim().slice(0, 240);
  const userRatingRef = doc(db, "rooms", cleanRoomId, "ratings", user.uid);
  const roomSummaryRef = doc(db, "rooms", cleanRoomId, "ratingSummary", "stats");
  const overallSummaryRef = doc(db, "callRatingSummary", "overall");

  return runTransaction(db, async (transaction) => {
    const [userRatingSnap, roomSummarySnap, overallSummarySnap] = await Promise.all([
      transaction.get(userRatingRef),
      transaction.get(roomSummaryRef),
      transaction.get(overallSummaryRef),
    ]);

    if (userRatingSnap.exists()) {
      throw new Error("ALREADY_RATED");
    }

    const prevRoomCount = roomSummarySnap.exists()
      ? Number(roomSummarySnap.data().totalRatings || 0)
      : 0;
    const prevRoomStars = roomSummarySnap.exists()
      ? Number(roomSummarySnap.data().totalStars || 0)
      : 0;
    const nextRoomCount = prevRoomCount + 1;
    const nextRoomStars = prevRoomStars + numericStars;
    const nextRoomAverage = Number((nextRoomStars / nextRoomCount).toFixed(2));

    const prevOverallCount = overallSummarySnap.exists()
      ? Number(overallSummarySnap.data().totalRatings || 0)
      : 0;
    const prevOverallStars = overallSummarySnap.exists()
      ? Number(overallSummarySnap.data().totalStars || 0)
      : 0;
    const nextOverallCount = prevOverallCount + 1;
    const nextOverallStars = prevOverallStars + numericStars;
    const nextOverallAverage = Number((nextOverallStars / nextOverallCount).toFixed(2));

    transaction.set(userRatingRef, {
      uid: user.uid,
      roomId: cleanRoomId,
      roomName: String(roomName || "").trim(),
      stars: numericStars,
      feedback: cleanFeedback,
      createdAt: serverTimestamp(),
    });

    transaction.set(roomSummaryRef, {
      totalRatings: nextRoomCount,
      totalStars: nextRoomStars,
      averageRating: nextRoomAverage,
      updatedAt: serverTimestamp(),
    });

    transaction.set(overallSummaryRef, {
      totalRatings: nextOverallCount,
      totalStars: nextOverallStars,
      averageRating: nextOverallAverage,
      lastRoomId: cleanRoomId,
      updatedAt: serverTimestamp(),
    });

    return {
      roomAverageRating: nextRoomAverage,
      roomTotalRatings: nextRoomCount,
      overallAverageRating: nextOverallAverage,
      overallTotalRatings: nextOverallCount,
    };
  });
}

export async function endRoomForAll() {
  const roomId = session.roomId;
  const myUid = session.myUid;
  const isHost = Boolean(myUid && session.roomData?.hostUid === myUid);
  const endedRoomName = session.roomData?.roomName || "Call";

  if (!roomId) {
    return { endedForAll: false, roomName: endedRoomName };
  }

  if (!isHost) {
    await leaveSecureRoom();
    return { endedForAll: false, roomName: endedRoomName };
  }

  session.endingInProgress = true;
  try {
    const endPayload = JSON.stringify({ type: "room-ended" });
    session.peers.forEach((entry) => {
      if (entry.dataChannel && entry.dataChannel.readyState === "open") {
        try {
          entry.dataChannel.send(endPayload);
        } catch {
          // Ignore closed channel errors
        }
      }
    });

    await updateDoc(doc(db, "rooms", roomId), {
      active: false,
      endedAt: serverTimestamp(),
    }).catch((err) => console.error("Mark room ended error:", err));

    await leaveSecureRoom();
    return { endedForAll: true, roomName: endedRoomName };
  } finally {
    session.endingInProgress = false;
  }
}

export function watchRoomActiveStatus(roomId, onChange) {
  if (!roomId || typeof onChange !== "function") return () => {};

  let latestRoom = null;
  let latestActive = true;
  let participantCount = 0;

  const emit = () => {
    const maxMembers = latestRoom?.maxMembers || MAX_ROOM_MEMBERS;
    onChange({
      active: latestActive,
      room: latestRoom,
      participantCount,
      maxMembers,
      isFull: participantCount >= maxMembers,
    });
  };

  const unsubRoom = onSnapshot(
    doc(db, "rooms", roomId),
    (snap) => {
      if (!snap.exists() || snap.data()?.active === false) {
        latestActive = false;
        latestRoom = null;
      } else {
        latestActive = true;
        latestRoom = snap.data();
      }
      emit();
    },
    () => {
      latestActive = false;
      emit();
    }
  );

  const unsubParticipants = onSnapshot(
    collection(db, "rooms", roomId, "participants"),
    (snap) => {
      participantCount = snap.size;
      emit();
    },
    () => {}
  );

  return () => {
    unsubRoom();
    unsubParticipants();
  };
}

async function renegotiateWithPeer(remoteUid, entry) {
  if (!session.roomId || !entry?.pc) return;
  try {
    const offer = await entry.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true,
    });
    await entry.pc.setLocalDescription(offer);
    await sendSignal(session.roomId, remoteUid, "offer", offer);
  } catch (err) {
    console.error("Screen share renegotiation error:", err);
  }
}

function findVideoSenderAndTransceiver(pc, entry) {
  const transceivers = pc.getTransceivers ? pc.getTransceivers() : [];
  const videoTransceiver = transceivers.find(
    (tr) =>
      tr.sender?.track?.kind === "video" ||
      tr.receiver?.track?.kind === "video" ||
      (entry.screenSender && tr.sender === entry.screenSender)
  );
  const videoSender =
    entry.screenSender ||
    videoTransceiver?.sender ||
    pc.getSenders().find((s) => s.track?.kind === "video") ||
    null;

  return { videoSender, videoTransceiver };
}

export async function startScreenShare() {
  if (!session.roomId || !session.myUid) {
    throw new Error("NOT_IN_ROOM");
  }
  if (
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getDisplayMedia !== "function"
  ) {
    throw new Error("SCREEN_SHARE_UNSUPPORTED");
  }
  if (session.screenSharing && session.screenStream) {
    return true;
  }

  let screenStream;
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        cursor: "always",
        frameRate: { ideal: 30, max: 60 },
      },
      audio: false,
    });
  } catch (err) {
    if (err?.name === "NotAllowedError" || err?.name === "AbortError") {
      throw new Error("SCREEN_SHARE_CANCELLED");
    }
    throw err;
  }

  const screenTrack = screenStream.getVideoTracks()[0];
  if (!screenTrack) {
    screenStream.getTracks().forEach((t) => t.stop());
    throw new Error("SCREEN_SHARE_FAILED");
  }

  screenTrack.onended = () => {
    stopScreenShare().catch(() => {});
  };

  session.screenStream = screenStream;
  session.screenSharing = true;

  for (const [remoteUid, entry] of session.peers.entries()) {
    try {
      const { videoSender, videoTransceiver } = findVideoSenderAndTransceiver(
        entry.pc,
        entry
      );

      if (videoSender) {
        await videoSender.replaceTrack(screenTrack);
        entry.screenSender = videoSender;

        if (
          videoTransceiver &&
          videoTransceiver.direction !== "sendrecv" &&
          videoTransceiver.direction !== "sendonly"
        ) {
          videoTransceiver.direction = "sendrecv";
          await renegotiateWithPeer(remoteUid, entry);
        }
      } else {
        entry.screenSender = entry.pc.addTrack(
          screenTrack,
          session.localStream || screenStream
        );
        await renegotiateWithPeer(remoteUid, entry);
      }
    } catch (err) {
      console.error("Attach screen track to peer error:", err);
    }
  }

  updateDoc(doc(db, "rooms", session.roomId, "participants", session.myUid), {
    screenSharing: true,
  }).catch(() => {});

  notifyListeners();
  return true;
}

export async function stopScreenShare() {
  if (!session.screenSharing && !session.screenStream) {
    return false;
  }

  if (session.screenStream) {
    session.screenStream.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    session.screenStream = null;
  }
  session.screenSharing = false;

  const isVoiceOnly = session.roomData?.callMode === "voice";
  const cameraTrack = !isVoiceOnly
    ? session.localStream?.getVideoTracks?.()[0] || null
    : null;

  if (cameraTrack) {
    cameraTrack.enabled = session.videoEnabled;
  }

  for (const [, entry] of session.peers.entries()) {
    try {
      const { videoSender } = findVideoSenderAndTransceiver(entry.pc, entry);
      if (videoSender) {
        await videoSender.replaceTrack(cameraTrack);
      }
    } catch (err) {
      console.error("Restore camera track error:", err);
    }
  }

  if (session.roomId && session.myUid) {
    updateDoc(doc(db, "rooms", session.roomId, "participants", session.myUid), {
      screenSharing: false,
    }).catch(() => {});
  }

  notifyListeners();
  return false;
}

export async function toggleScreenShare() {
  if (session.screenSharing) {
    return stopScreenShare();
  }
  return startScreenShare();
}

export async function toggleHandRaise(forceState) {
  const next =
    typeof forceState === "boolean" ? forceState : !session.handRaised;
  session.handRaised = next;

  const payload = JSON.stringify({ type: "hand-raise", raised: next });
  session.peers.forEach((entry) => {
    if (entry.dataChannel && entry.dataChannel.readyState === "open") {
      try {
        entry.dataChannel.send(payload);
      } catch {
        // Ignore closed channel errors
      }
    }
  });

  if (session.roomId && session.myUid) {
    updateDoc(doc(db, "rooms", session.roomId, "participants", session.myUid), {
      handRaised: next,
    }).catch(() => {});
  }

  notifyListeners();
  return next;
}

export async function getNetworkLatencyMs() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ms: null, source: "offline" };
  }

  // 1. Primary: Read real WebRTC audio/video transport RTT from active peer connections
  const peerRtts = [];
  for (const entry of session.peers.values()) {
    const pc = entry?.pc;
    if (!pc || pc.connectionState === "closed" || pc.connectionState === "failed") {
      continue;
    }

    try {
      const stats = await pc.getStats();
      let rttSeconds = null;

      // Prefer the active transport's selected candidate pair
      stats.forEach((report) => {
        if (rttSeconds !== null) return;
        if (report.type === "transport" && report.selectedCandidatePairId) {
          const pair = stats.get(report.selectedCandidatePairId);
          if (
            pair &&
            typeof pair.currentRoundTripTime === "number" &&
            pair.currentRoundTripTime > 0
          ) {
            rttSeconds = pair.currentRoundTripTime;
          }
        }
      });

      // Fallback to nominated/succeeded candidate pair
      if (rttSeconds === null) {
        stats.forEach((report) => {
          if (rttSeconds !== null) return;
          if (
            report.type === "candidate-pair" &&
            report.state === "succeeded" &&
            (report.nominated || report.selected) &&
            typeof report.currentRoundTripTime === "number" &&
            report.currentRoundTripTime > 0
          ) {
            rttSeconds = report.currentRoundTripTime;
          }
        });
      }

      // Fallback to RTCP audio/video remote-inbound-rtp roundTripTime
      if (rttSeconds === null) {
        stats.forEach((report) => {
          if (rttSeconds !== null) return;
          if (
            report.type === "remote-inbound-rtp" &&
            typeof report.roundTripTime === "number" &&
            report.roundTripTime > 0
          ) {
            rttSeconds = report.roundTripTime;
          }
        });
      }

      if (rttSeconds !== null) {
        peerRtts.push(rttSeconds * 1000);
      }
    } catch {
      // Ignore transient getStats errors during renegotiation
    }
  }

  if (peerRtts.length > 0) {
    const avgMs = peerRtts.reduce((sum, val) => sum + val, 0) / peerRtts.length;
    return { ms: Math.max(1, Math.round(avgMs)), source: "webrtc" };
  }

  // 2. Fallback when solo in room: Measure live network/Wi-Fi RTT via lightweight HEAD ping
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3500);
  const start = performance.now();

  try {
    await fetch(`${window.location.pathname}?_ping=${Date.now()}`, {
      method: "HEAD",
      cache: "no-store",
      signal: controller.signal,
    });
    const elapsedMs = Math.max(1, Math.round(performance.now() - start));
    return { ms: elapsedMs, source: "network" };
  } catch {
    const connRtt = navigator.connection?.rtt;
    if (typeof connRtt === "number" && connRtt > 0) {
      return { ms: Math.round(connRtt), source: "connection" };
    }
    return { ms: null, source: "offline" };
  } finally {
    clearTimeout(timeoutId);
  }
}

const NETWORK_QUALITY_PROFILES = {
  high: {
    tier: "high",
    status: "good",
    targetHeight: 1080,
    maxFramerate: 60,
    videoLabel: "1080p60",
    codecLabel: "Opus 48kHz",
    videoMaxBitrate: 2500000,
    audioMaxBitrate: 128000,
  },
  medium: {
    tier: "medium",
    status: "slow",
    targetHeight: 460,
    maxFramerate: 24,
    videoLabel: "460p",
    codecLabel: "Opus 32kHz",
    videoMaxBitrate: 600000,
    audioMaxBitrate: 48000,
  },
  low: {
    tier: "low",
    status: "offline",
    targetHeight: 360,
    maxFramerate: 15,
    videoLabel: "360p",
    codecLabel: "Opus 16kHz",
    videoMaxBitrate: 250000,
    audioMaxBitrate: 24000,
  },
};

function resolveNetworkProfile(ms, isOffline = false) {
  if (isOffline || (typeof ms === "number" && ms > 500)) {
    return NETWORK_QUALITY_PROFILES.low;
  }
  if (typeof ms === "number" && ms > 100) {
    return NETWORK_QUALITY_PROFILES.medium;
  }
  return NETWORK_QUALITY_PROFILES.high;
}

function formatMeasuredVideoLabel(height, fps, fallbackTier = "high") {
  if (!height || height <= 0) {
    return NETWORK_QUALITY_PROFILES[fallbackTier]?.videoLabel || "1080p60";
  }

  let normalizedHeight = Math.round(height);
  if (normalizedHeight >= 1000) normalizedHeight = 1080;
  else if (normalizedHeight >= 680 && normalizedHeight <= 760) normalizedHeight = 720;
  else if (normalizedHeight >= 440 && normalizedHeight <= 490) {
    normalizedHeight = fallbackTier === "medium" ? 460 : 480;
  } else if (normalizedHeight >= 340 && normalizedHeight <= 380) {
    normalizedHeight = 360;
  }

  const roundedFps = typeof fps === "number" && fps > 0 ? Math.round(fps) : 0;
  if (roundedFps >= 45) return `${normalizedHeight}p60`;
  if (roundedFps > 0 && normalizedHeight >= 720) {
    return `${normalizedHeight}p${roundedFps}`;
  }
  return `${normalizedHeight}p`;
}

function resolveTierFromMetrics({ height, audioKbps, fallbackTier = "high" }) {
  if (height > 0) {
    if (height <= 380) return "low";
    if (height <= 500) return "medium";
    return "high";
  }
  if (typeof audioKbps === "number" && audioKbps > 0) {
    if (audioKbps < 32) return "low";
    if (audioKbps < 64) return "medium";
    return "high";
  }
  return fallbackTier;
}

function computeDeltaKbps(prevMap, key, bytes, timestamp) {
  if (typeof bytes !== "number" || typeof timestamp !== "number") return null;
  const prev = prevMap.get(key);
  prevMap.set(key, { bytes, timestamp });
  if (!prev || timestamp <= prev.timestamp || bytes < prev.bytes) return null;
  return Math.max(0, Math.round(((bytes - prev.bytes) * 8) / (timestamp - prev.timestamp)));
}

async function applyLocalTrackQuality(profile) {
  if (!session.localStream) return;
  const isVoiceOnly = session.roomData?.callMode === "voice";

  // Match camera capture constraints to target quality (skip screen shares & voice rooms)
  if (!isVoiceOnly && !session.screenSharing) {
    const videoTrack = session.localStream.getVideoTracks()[0];
    if (
      videoTrack &&
      videoTrack.readyState === "live" &&
      typeof videoTrack.applyConstraints === "function" &&
      session.appliedLocalVideoTier !== profile.tier
    ) {
      try {
        await videoTrack.applyConstraints({
          height: { ideal: profile.targetHeight },
          frameRate: { ideal: profile.maxFramerate, max: profile.maxFramerate },
        });
        session.appliedLocalVideoTier = profile.tier;
      } catch {
        // Device camera does not support exact constraint; browser keeps closest supported mode
        session.appliedLocalVideoTier = profile.tier;
      }
    }
  }
}

async function applyPeerQualityParameters(entry, profile) {
  const pc = entry?.pc;
  if (!pc || pc.connectionState === "closed" || pc.connectionState === "failed") {
    return;
  }

  const senders = pc.getSenders ? pc.getSenders() : [];
  let appliedAny = false;

  for (const sender of senders) {
    if (!sender.track || typeof sender.getParameters !== "function") continue;

    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }

      if (sender.track.kind === "video") {
        // Keep shared screen text crisp; scale camera streams to match network tier
        if (!session.screenSharing) {
          const trackHeight = sender.track.getSettings?.().height || profile.targetHeight;
          const scaleFactor =
            profile.tier === "high"
              ? 1
              : Math.max(1, Number((trackHeight / profile.targetHeight).toFixed(2)));
          params.encodings[0].scaleResolutionDownBy = scaleFactor;
          params.encodings[0].maxFramerate = profile.maxFramerate;
        } else {
          params.encodings[0].scaleResolutionDownBy = 1;
        }
        params.encodings[0].maxBitrate = profile.videoMaxBitrate;
        params.degradationPreference =
          profile.tier === "high" ? "balanced" : "maintain-framerate";
      } else if (sender.track.kind === "audio") {
        params.encodings[0].maxBitrate = profile.audioMaxBitrate;
      }

      await sender.setParameters(params);
      appliedAny = true;
    } catch {
      // Ignore unsupported parameter fields on specific browsers
    }
  }

  if (appliedAny && pc.connectionState === "connected") {
    entry.appliedQualityTier = profile.tier;
  }
}

async function measureIndividualChannelStats(profile) {
  let localOutHeight = 0;
  let localOutFps = 0;
  let localVideoKbps = null;
  let localAudioKbps = null;
  let localCodecLabel = profile.codecLabel;
  let anyPeerQualityChanged = false;

  for (const entry of session.peers.values()) {
    const pc = entry?.pc;
    if (!pc || pc.connectionState === "closed" || pc.connectionState === "failed") {
      continue;
    }

    if (!entry.prevStats) entry.prevStats = new Map();

    try {
      const stats = await pc.getStats();
      let inHeight = 0;
      let inFps = 0;
      let inVideoKbps = null;
      let inAudioKbps = null;
      let inCodecLabel = null;

      stats.forEach((report) => {
        // Local outbound stream stats (what this user is streaming over WebRTC)
        if (report.type === "outbound-rtp" && !report.isRemote) {
          if (report.kind === "video") {
            if (report.frameHeight > localOutHeight) {
              localOutHeight = report.frameHeight;
              localOutFps = report.framesPerSecond || localOutFps;
            }
            const kbps = computeDeltaKbps(
              entry.prevStats,
              `out-v-${report.id}`,
              report.bytesSent,
              report.timestamp
            );
            if (kbps !== null) localVideoKbps = Math.max(localVideoKbps || 0, kbps);
          } else if (report.kind === "audio") {
            const kbps = computeDeltaKbps(
              entry.prevStats,
              `out-a-${report.id}`,
              report.bytesSent,
              report.timestamp
            );
            if (kbps !== null) localAudioKbps = Math.max(localAudioKbps || 0, kbps);
            if (report.codecId) {
              const codec = stats.get(report.codecId);
              if (codec?.clockRate) {
                const khz = Math.round(codec.clockRate / 1000);
                const name = (codec.mimeType || "audio/Opus").split("/")[1] || "Opus";
                localCodecLabel = `${name.charAt(0).toUpperCase()}${name.slice(1)} ${khz}kHz`;
              }
            }
          }
        }

        // Individual remote peer's inbound stream stats (what we receive from that peer)
        if (report.type === "inbound-rtp" && !report.isRemote) {
          if (report.kind === "video") {
            if (report.frameHeight > inHeight) {
              inHeight = report.frameHeight;
              inFps = report.framesPerSecond || inFps;
            }
            const kbps = computeDeltaKbps(
              entry.prevStats,
              `in-v-${report.id}`,
              report.bytesReceived,
              report.timestamp
            );
            if (kbps !== null) inVideoKbps = kbps;
          } else if (report.kind === "audio") {
            const kbps = computeDeltaKbps(
              entry.prevStats,
              `in-a-${report.id}`,
              report.bytesReceived,
              report.timestamp
            );
            if (kbps !== null) inAudioKbps = kbps;
            if (report.codecId) {
              const codec = stats.get(report.codecId);
              if (codec?.clockRate) {
                const khz = Math.round(codec.clockRate / 1000);
                const name = (codec.mimeType || "audio/Opus").split("/")[1] || "Opus";
                inCodecLabel = `${name.charAt(0).toUpperCase()}${name.slice(1)} ${khz}kHz`;
              }
            }
          }
        }
      });

      const peerFallbackTier =
        entry.info?.networkStatus === "offline"
          ? "low"
          : entry.info?.networkStatus === "slow"
            ? "medium"
            : entry.info?.streamQuality?.tier || "high";

      const peerTier = resolveTierFromMetrics({
        height: inHeight,
        audioKbps: inAudioKbps,
        fallbackTier: peerFallbackTier,
      });

      const nextPeerQuality = {
        tier: peerTier,
        videoLabel:
          inHeight > 0
            ? formatMeasuredVideoLabel(inHeight, inFps, peerTier)
            : entry.info?.streamQuality?.videoLabel ||
              NETWORK_QUALITY_PROFILES[peerTier].videoLabel,
        audioTier:
          typeof inAudioKbps === "number" && inAudioKbps > 0
            ? inAudioKbps < 32
              ? "low"
              : inAudioKbps < 64
                ? "medium"
                : "high"
            : peerTier,
        codecLabel:
          inCodecLabel ||
          entry.info?.streamQuality?.codecLabel ||
          NETWORK_QUALITY_PROFILES[peerTier].codecLabel,
        videoKbps: inVideoKbps,
        audioKbps: inAudioKbps,
      };

      const prevPeerQ = entry.streamQuality;
      if (
        !prevPeerQ ||
        prevPeerQ.tier !== nextPeerQuality.tier ||
        prevPeerQ.videoLabel !== nextPeerQuality.videoLabel ||
        prevPeerQ.audioTier !== nextPeerQuality.audioTier
      ) {
        entry.streamQuality = nextPeerQuality;
        anyPeerQualityChanged = true;
      }
    } catch {
      // Ignore transient getStats errors during renegotiation
    }
  }

  // Fallback to actual local track settings when solo in room
  if (localOutHeight === 0 && session.localStream && session.videoEnabled) {
    const activeVideoTrack = session.screenSharing
      ? session.screenStream?.getVideoTracks?.()[0]
      : session.localStream.getVideoTracks()[0];
    const settings = activeVideoTrack?.getSettings?.();
    if (settings?.height) {
      localOutHeight = settings.height;
      localOutFps = settings.frameRate || 0;
    }
  }

  const localQuality = {
    tier: profile.tier,
    videoLabel:
      localOutHeight > 0
        ? formatMeasuredVideoLabel(localOutHeight, localOutFps, profile.tier)
        : profile.videoLabel,
    audioTier: profile.tier,
    codecLabel: profile.tier === "high" ? localCodecLabel : profile.codecLabel,
    videoKbps: localVideoKbps,
    audioKbps: localAudioKbps,
  };

  return { localQuality, anyPeerQualityChanged };
}

export async function syncNetworkQuality(ms, isOffline = false) {
  const profile = resolveNetworkProfile(ms, isOffline);
  const statusChanged = session.networkStatus !== profile.status;
  const tierChanged = session.qualityTier !== profile.tier;

  session.networkMs = typeof ms === "number" ? ms : null;
  session.networkStatus = profile.status;
  session.qualityTier = profile.tier;

  // 1. Match local camera track constraints & per-peer WebRTC senders to active quality tier
  await applyLocalTrackQuality(profile);
  for (const entry of session.peers.values()) {
    if (tierChanged || entry.appliedQualityTier !== profile.tier) {
      await applyPeerQualityParameters(entry, profile);
    }
  }

  // 2. Measure real outbound & per-peer inbound WebRTC stream quality
  const { localQuality, anyPeerQualityChanged } =
    await measureIndividualChannelStats(profile);

  const prevLocal = session.streamQuality;
  const localQualityChanged =
    !prevLocal ||
    prevLocal.tier !== localQuality.tier ||
    prevLocal.videoLabel !== localQuality.videoLabel ||
    prevLocal.audioTier !== localQuality.audioTier ||
    prevLocal.codecLabel !== localQuality.codecLabel;

  session.streamQuality = localQuality;

  // 3. Broadcast status & live stream quality over WebRTC DataChannels when changed
  if (statusChanged || localQualityChanged) {
    const payload = JSON.stringify({
      type: "network-status",
      status: profile.status,
      ms: session.networkMs,
      streamQuality: localQuality,
    });

    session.peers.forEach((entry) => {
      if (entry.dataChannel && entry.dataChannel.readyState === "open") {
        try {
          entry.dataChannel.send(payload);
        } catch {
          // Ignore closed channel errors
        }
      }
    });

    if (statusChanged && session.roomId && session.myUid && !isOffline) {
      updateDoc(doc(db, "rooms", session.roomId, "participants", session.myUid), {
        networkStatus: profile.status,
      }).catch(() => {});
    }
  }

  if (statusChanged || localQualityChanged || anyPeerQualityChanged) {
    notifyListeners();
  }

  return profile;
}

export function setTranslationPreference(enabled, lang = "en") {
  session.translationEnabled = Boolean(enabled);
  session.preferredLang = normalizeTranslationLang(lang);
  session.langUpdatedAt = Date.now();

  const dcPayload = JSON.stringify({
    type: "lang-pref",
    enabled: session.translationEnabled,
    lang: session.preferredLang,
    updatedAt: session.langUpdatedAt,
    replyRequested: true,
  });

  session.peers.forEach((entry, uid) => {
    if (entry.dataChannel && entry.dataChannel.readyState === "open") {
      try {
        entry.dataChannel.send(dcPayload);
      } catch {
        if (session.roomId) {
          sendSignal(session.roomId, uid, "lang-pref", {
            enabled: session.translationEnabled,
            lang: session.preferredLang,
            updatedAt: session.langUpdatedAt,
          }).catch(() => {});
        }
      }
    } else if (session.roomId) {
      sendSignal(session.roomId, uid, "lang-pref", {
        enabled: session.translationEnabled,
        lang: session.preferredLang,
        updatedAt: session.langUpdatedAt,
      }).catch(() => {});
    }
  });

  if (session.roomId && session.myUid) {
    updateDoc(doc(db, "rooms", session.roomId, "participants", session.myUid), {
      translationEnabled: session.translationEnabled,
      preferredLang: session.preferredLang,
      langUpdatedAt: session.langUpdatedAt,
    }).catch(() => {});
  }

  notifyListeners();
}

export function broadcastTranslatedSpeech(payload) {
  if (!payload || !session.roomId) return 0;
  const serialized = JSON.stringify({
    type: "translated-speech",
    payload,
  });

  let sentCount = 0;
  session.peers.forEach((entry, uid) => {
    let deliveredViaDC = false;
    if (entry.dataChannel && entry.dataChannel.readyState === "open") {
      try {
        entry.dataChannel.send(serialized);
        deliveredViaDC = true;
        sentCount += 1;
      } catch (err) {
        console.warn(`[TF-AI] DataChannel send failed for peer ${uid}, falling back to Firestore:`, err);
      }
    }

    if (!deliveredViaDC) {
      sentCount += 1;
      sendSignal(session.roomId, uid, "translated-speech", payload).catch((err) => {
        console.warn(`[TF-AI] Firestore speech fallback failed for peer ${uid}:`, err);
      });
    }
  });

  return sentCount;
}

// Expose globally so both home.js and Babel/React room.js can use it seamlessly
window.TFWebRTC = {
  MAX_ROOM_MEMBERS,
  buildDeployedRoomUrl,
  createSecureRoom,
  getSecureRoomInfo,
  joinSecureRoom,
  leaveSecureRoom,
  endRoomForAll,
  submitCallRating,
  watchRoomActiveStatus,
  toggleLocalAudio,
  toggleLocalVideo,
  startScreenShare,
  stopScreenShare,
  toggleScreenShare,
  toggleHandRaise,
  getNetworkLatencyMs,
  syncNetworkQuality,
  setTranslationPreference,
  broadcastTranslatedSpeech,
  sendRoomChatMessage,
  getSessionState,
  subscribe: subscribeWebRTC,
};

window.dispatchEvent(
  new CustomEvent("tf-webrtc-ready", { detail: getSessionState() })
);