/**
 * Procedural Web Audio BGM/SFX + speechSynthesis ja-JP fallback.
 * No VOICEVOX pack.
 */
import { isSoundEnabled } from "../audio-feedback.js";

let ctx = null;
let bgmNodes = [];
let bgmTimer = null;
let muted = false;

function silenced() {
  if (muted) return true;
  try {
    return typeof isSoundEnabled === "function" && !isSoundEnabled();
  } catch (e) {
    return false;
  }
}

function audioCtx() {
  if (ctx) return ctx;
  const AC = typeof AudioContext !== "undefined" ? AudioContext : (typeof window !== "undefined" && window.webkitAudioContext);
  if (!AC) return null;
  ctx = new AC();
  return ctx;
}

export function setQuestMuted(on) {
  muted = !!on;
  if (muted) stopBgm();
}

export function isQuestMuted() {
  return muted;
}

export async function resumeAudio() {
  const c = audioCtx();
  if (c && c.state === "suspended") {
    try { await c.resume(); } catch (e) { /* autoplay */ }
  }
  return c;
}

function beep(freq, dur, type, gain) {
  const c = audioCtx();
  if (!c || silenced()) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type || "square";
  o.frequency.value = freq;
  g.gain.value = gain == null ? 0.04 : gain;
  g.gain.setValueAtTime(g.gain.value, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
  o.connect(g);
  g.connect(c.destination);
  o.start();
  o.stop(c.currentTime + dur);
}

export function sfx(name) {
  if (silenced()) return;
  resumeAudio();
  if (name === "hit") beep(520, 0.12, "square", 0.05);
  else if (name === "crit") { beep(660, 0.1, "square", 0.05); beep(990, 0.16, "square", 0.04); }
  else if (name === "miss") beep(180, 0.2, "sawtooth", 0.05);
  else if (name === "menu") beep(390, 0.05, "square", 0.03);
  else if (name === "ok") beep(440, 0.08, "triangle", 0.04);
  else if (name === "wipe") beep(110, 0.4, "sawtooth", 0.06);
  else if (name === "save") beep(523, 0.1, "triangle", 0.03);
  else if (name === "step") beep(220, 0.03, "square", 0.015);
  else beep(330, 0.06, "square", 0.03);
}

const THEMES = {
  overworld: [262, 330, 392, 330, 294, 330, 392, 523],
  battle: [196, 247, 294, 247, 185, 220, 247, 196],
  shrine: [349, 392, 440, 523, 440, 392, 349, 330],
  town43: [330, 392, 494, 392, 370, 330, 294, 330]
};

export function startBgm(theme) {
  stopBgm();
  if (silenced()) return;
  const c = audioCtx();
  if (!c) return;
  const notes = THEMES[theme] || THEMES.overworld;
  let i = 0;
  const tick = () => {
    if (silenced()) return;
    beep(notes[i % notes.length], 0.18, "square", 0.018);
    i += 1;
  };
  tick();
  bgmTimer = setInterval(tick, 280);
  bgmNodes = [bgmTimer];
}

export function stopBgm() {
  if (bgmTimer) {
    clearInterval(bgmTimer);
    bgmTimer = null;
  }
  bgmNodes = [];
}

export function speakJa(text) {
  if (silenced() || !text) return;
  try {
    if (typeof speechSynthesis === "undefined") return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text));
    u.lang = "ja-JP";
    u.rate = 0.95;
    const voices = speechSynthesis.getVoices() || [];
    const ja = voices.find(v => (v.lang || "").toLowerCase().startsWith("ja"));
    if (ja) u.voice = ja;
    speechSynthesis.speak(u);
  } catch (e) { /* no speech */ }
}

export default { sfx, startBgm, stopBgm, speakJa, resumeAudio, setQuestMuted };
