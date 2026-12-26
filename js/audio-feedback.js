/**
 * Habit Engine v2 — ja-JP TTS + mutable Web Audio chimes (Worker 3).
 *
 * Primary TTS is the Web Speech API (`ja-JP`). `#tts-el` is referenced only
 * as an iOS unlock target; this module never rewrites its `src`, so legacy
 * `speakJapanese()` in index.html is not interrupted.
 *
 * Mute via `setSoundEnabled(false)` or habit_meta `soundEffectsEnabled`.
 */

export const TTS_EL_ID = "tts-el";
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

const CHIME_PRESETS = Object.freeze({
  ok: { freqs: [523.25, 784.0], type: "sine", dur: 0.14, gain: 0.07 },
  miss: { freqs: [196.0], type: "triangle", dur: 0.18, gain: 0.06 },
  reveal: { freqs: [392.0, 523.25], type: "sine", dur: 0.12, gain: 0.05 },
  hanko: { freqs: [180.0, 90.0], type: "square", dur: 0.07, gain: 0.045 },
  tick: { freqs: [880.0], type: "sine", dur: 0.04, gain: 0.03 }
});

let audioCtx = null;
let masterGain = null;
let soundEnabled = true;
let chimeGain = 1;
let jaVoice = null;
let speakGen = 0;

function ttsEl() {
  return document.getElementById(TTS_EL_ID);
}

function readStoredSoundFlag() {
  try {
    const raw = localStorage.getItem("mnn-habit-v1:config");
    if (!raw) return true;
    const cfg = JSON.parse(raw);
    if (cfg && typeof cfg.soundEffectsEnabled === "boolean") return cfg.soundEffectsEnabled;
  } catch (e) {}
  return true;
}

soundEnabled = readStoredSoundFlag();

function pickJaVoice() {
  if (typeof speechSynthesis === "undefined") return null;
  const voices = speechSynthesis.getVoices() || [];
  const ja = voices.filter(v => /^ja([-_]|$)/i.test(v.lang) || /japanese/i.test(v.name));
  jaVoice = ja.find(v => /google/i.test(v.name)) || ja[0] || null;
  return jaVoice;
}

if (typeof speechSynthesis !== "undefined") {
  pickJaVoice();
  speechSynthesis.addEventListener("voiceschanged", pickJaVoice);
}

function ensureCtx() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx) {
    audioCtx = new AC();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = chimeGain;
    masterGain.connect(audioCtx.destination);
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Call from a tap/keydown so iOS unlocks Web Audio + Speech.
 * Plays silence on `#tts-el` without changing its src if one is already set
 * (legacy Google-TTS playback in flight).
 */
export function unlockAudio() {
  ensureCtx();
  try {
    if (typeof speechSynthesis !== "undefined") speechSynthesis.getVoices();
  } catch (e) {}
  const el = ttsEl();
  if (!el) return;
  const view = (document.body && document.body.dataset.view) || "";
  const legacyPlay = /^(cards-play|drill-play|kanji-play)$/.test(view);
  if (legacyPlay) return;
  try {
    if (!el.getAttribute("src") && !el.src) {
      el.src = SILENT_WAV;
    }
    const p = el.play();
    if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}

export function setSoundEnabled(on) {
  soundEnabled = !!on;
}

export function isSoundEnabled() {
  return soundEnabled;
}

/** 0–1 multiplier on chime amplitude. */
export function setChimeGain(value) {
  chimeGain = Math.max(0, Math.min(1, Number(value) || 0));
  if (masterGain && audioCtx) {
    masterGain.gain.setTargetAtTime(chimeGain, audioCtx.currentTime, 0.02);
  }
}

export function getChimeGain() {
  return chimeGain;
}

export function cancelSpeak() {
  speakGen += 1;
  try {
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  } catch (e) {}
}

/**
 * Speak Japanese via Web Speech (`ja-JP`). Returns a promise that settles
 * when utterance ends or after a timeout. Empty text no-ops.
 */
export function speakJa(text, opts) {
  const o = opts || {};
  const raw = String(text || "").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
  if (!raw) return Promise.resolve({ ok: false, reason: "empty" });
  unlockAudio();
  cancelSpeak();
  if (typeof speechSynthesis === "undefined") {
    return Promise.resolve({ ok: false, reason: "no-speech" });
  }
  const gen = speakGen;
  pickJaVoice();
  return new Promise(resolve => {
    const u = new SpeechSynthesisUtterance(raw);
    u.lang = "ja-JP";
    u.rate = o.rate != null ? o.rate : 0.92;
    u.pitch = o.pitch != null ? o.pitch : 1;
    if (jaVoice) u.voice = jaVoice;
    const done = reason => {
      if (gen !== speakGen) return;
      resolve({ ok: reason === "end", reason });
    };
    u.onend = () => done("end");
    u.onerror = () => done("error");
    try {
      speechSynthesis.speak(u);
    } catch (e) {
      resolve({ ok: false, reason: "speak-failed" });
      return;
    }
    setTimeout(() => {
      if (gen !== speakGen) return;
      resolve({ ok: true, reason: "timeout" });
    }, o.timeoutMs || 8000);
  });
}

/**
 * Mutable micro-chime. `kind`: ok | miss | reveal | hanko | tick.
 * No-ops when muted, gain 0, or AudioContext unavailable.
 */
export function playChime(kind) {
  if (!soundEnabled || chimeGain <= 0) return false;
  const preset = CHIME_PRESETS[kind] || CHIME_PRESETS.ok;
  const ctx = ensureCtx();
  if (!ctx || !masterGain) return false;
  const now = ctx.currentTime;
  preset.freqs.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = preset.type;
    osc.frequency.value = freq;
    const start = now + i * 0.04;
    const amp = preset.gain * chimeGain;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + preset.dur);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(start);
    osc.stop(start + preset.dur + 0.02);
  });
  return true;
}

export const CHIME_KINDS = Object.freeze(Object.keys(CHIME_PRESETS));

const audioApi = {
  unlockAudio,
  speakJa,
  cancelSpeak,
  playChime,
  setSoundEnabled,
  isSoundEnabled,
  setChimeGain,
  getChimeGain,
  CHIME_KINDS,
  TTS_EL_ID
};

if (typeof window !== "undefined") window.HabitAudio = audioApi;
export default audioApi;
