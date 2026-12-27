/**
 * Habit Engine v2 — active drill engine (Worker 3).
 *
 * Renders into `#habit-drill` only. Never writes `#view`.
 * Keyboard bus: `HabitEngine.onShortcut` (active only when `#habit-root`
 * is unhidden) plus a local listener on the mount when it is focused.
 *
 * Card contract (Worker 5 / Worker 2 feed this; DEMO_QUEUE is a fallback):
 *
 *   itemType: 'cloze' | 'star_scramble' | 'spoken_8s' | 'verb_sprint'
 *   id, lessonId, grammarFamilyTag?, confusableWithLessons?, stability?
 *   cloze:          sentence (漢字{かんじ} + ___ / ＿＿), choices[{text,correct,microNote}]
 *   star_scramble:  fragments[4], correctOrder[4], starSlot (default 2), anchors[]
 *   spoken_8s:      promptEn, register 'polite'|'plain', grammarHint?, answerJp, tts?
 *   verb_sprint:    items[{prompt, formLabel, answer, choices[4]}], durationMs?
 */

import {
  unlockAudio,
  speakJa,
  cancelSpeak,
  playChime,
  setSoundEnabled,
  isSoundEnabled
} from "./audio-feedback.js";
import { parseFuriganaParts, getContrastiveNote } from "./content-adapter.js";
import { SpokenTimer, RING_CIRCUMFERENCE } from "./spoken-timer.js";
import { TutorialEngine } from "./tutorial-engine.js";

export const DRILL_MOUNT_ID = "habit-drill";
export const SPOKEN_LIMIT_MS = 8000;
export const FURI_PEEK_MS = 2000;
export const MATURE_STABILITY = 21;
export const SPRINT_MS = 60000;

export const FSRS_GRADES = Object.freeze([
  { n: 1, id: "again", label: "Again" },
  { n: 2, id: "hard", label: "Hard" },
  { n: 3, id: "good", label: "Good" },
  { n: 4, id: "easy", label: "Easy" }
]);

const STYLE_ID = "habit-drill-css";

let mountEl = null;
let session = null;
let shortcutUnsub = null;
let furiTimer = null;
let ringRaf = 0;
let windowSpaceBound = false;

const raf = typeof requestAnimationFrame === "function"
  ? requestAnimationFrame
  : (fn) => setTimeout(fn, 16);
const caf = typeof cancelAnimationFrame === "function"
  ? cancelAnimationFrame
  : (id) => clearTimeout(id);

function $(id) {
  return document.getElementById(id);
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
  }[c]));
}

function currentLessonFallback() {
  const h = window.HabitEngine;
  if (h && typeof h.getContentAdapters === "function") {
    const a = h.getContentAdapters();
    return a.habitDefaultLesson || a.flaggedOrDerivedLesson || 43;
  }
  const b = window.MNN_LEGACY;
  if (b && typeof b.currentLesson === "function") {
    try { return b.currentLesson() || 43; } catch (e) {}
  }
  return 43;
}

export function parseFuriParts(jp) {
  return parseFuriganaParts(jp);
}

export function speakableFromFuri(jp) {
  return parseFuriParts(jp).map(p => p.y || p.t).join("")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, "");
}

function smartHide(card, opts) {
  const mode = (opts && opts.furiganaMode) || (card && card.furigana) || "smart_hide";
  if (mode === "visible") return false;
  if (session && session.furiForced) return false;
  if (card && card._revealed) return false;
  const cur = (opts && opts.currentLesson) || (session && session.currentLesson) || currentLessonFallback();
  const itemLesson = card && card.lessonId != null ? card.lessonId : cur;
  return itemLesson < cur;
}

export function renderSmartFurigana(jp, opts) {
  const hide = !!(opts && opts.hide);
  const peek = !!(opts && opts.peek);
  const parts = parseFuriParts(jp);
  return parts.map(p => {
    if (p.k) {
      const open = !hide || peek;
      const cls = open ? "smart-ruby is-unblurred hd-ruby" : "smart-ruby hd-ruby";
      const rtClass = hide && !peek ? "hd-rt hd-rt-hidden" : "hd-rt";
      return `<ruby class="${cls}" tabindex="0" role="button">${esc(p.k)}<rt class="${rtClass}">${esc(p.y)}</rt></ruby>`;
    }
    return esc(String(p.t || "").replace(/[{}]/g, "")).replace(/___+|＿＿+/g, '<span class="mnn-tc-cloze-slot hd-blank" aria-hidden="true">　</span>');
  }).join("");
}

export function drillTypeOf(card) {
  const t = card && card.itemType;
  if (t === "spoken_8s") return "spoken";
  if (t === "star_scramble") return "scramble";
  if (t === "furigana") return "furigana";
  if (t === "cloze") return "cloze";
  return t || "spoken";
}

function syncAppState() {
  if (typeof window === "undefined") return;
  const card = currentCard();
  const ui = session && session.ui;
  window.appState = window.appState || {};
  window.appState.run = session ? {
    revealed: !!(ui && (ui.revealed || ui.awaitingGrade || ui.checked || ui.locked)),
    currentCard: card ? { type: drillTypeOf(card), itemType: card.itemType, id: card.id } : null,
    index: session.index,
    total: session.cards.length,
    kind: session.runKind
  } : null;
}

export function gradeCloze(card, choiceIndex) {
  const choices = (card && card.choices) || [];
  const picked = choices[choiceIndex];
  if (!picked) return { correct: false, picked: null, microNote: "" };
  const correct = !!picked.correct || choices.findIndex(c => c.correct) === choiceIndex;
  let microNote = "";
  if (!correct) {
    const contrast = getContrastiveNote(card, picked.text);
    microNote = (contrast && contrast.note) || picked.microNote || "";
  }
  return {
    correct,
    picked,
    microNote,
    correctIndex: choices.findIndex(c => c.correct)
  };
}

export function gradeScramble(card, placed) {
  const order = (card && card.correctOrder) || [0, 1, 2, 3];
  const starSlot = card && card.starSlot != null ? card.starSlot : 2;
  const placedIds = (placed || []).map(p => (p == null ? -1 : p));
  const orderOk = order.length === placedIds.length && order.every((v, i) => v === placedIds[i]);
  const starOk = placedIds[starSlot] === order[starSlot];
  return { orderOk, starOk, correct: orderOk, starSlot };
}

export function spokenGuardrail(elapsedMs) {
  const ms = Number(elapsedMs) || 0;
  const late = ms >= SPOKEN_LIMIT_MS;
  return {
    elapsedMs: ms,
    spokenLatencyMs: ms,
    late,
    easyDisabled: late,
    recommend: late ? "hard" : null,
    allGradesEnabled: !late,
    ringToken: late ? "overtime" : "jade"
  };
}

/** Freeze color + FSRS buttons when revealCurrentCard() stops the 8s ring. */
export function freezeRingOnReveal(spokenLatencyMs) {
  const guard = spokenGuardrail(spokenLatencyMs);
  return {
    ...guard,
    ringClass: guard.late ? "hd-late" : "hd-fast",
    ringColor: guard.late
      ? "var(--washi-gold, var(--washi-crimson, #dc143c))"
      : "var(--accent-jade, var(--washi-jade, #10b981))",
    easyEnabled: !guard.late,
    recommendHard: !!guard.late
  };
}

function injectCss() {
  if ($(STYLE_ID)) return;
  const css = document.createElement("style");
  css.id = STYLE_ID;
  css.textContent = `
#habit-drill { font-family: var(--washi-ui, Outfit, sans-serif); color: var(--washi-ink, #1c1917); }
#habit-drill .hd-card { position: relative; background: var(--washi-card, rgba(255,248,236,.62)); border: 1px solid var(--washi-glass-edge, rgba(255,255,255,.55)); border-left: 5px solid var(--hd-accent, var(--washi-cyan, #06b6d4)); border-radius: 16px; padding: 20px 18px 16px; box-shadow: var(--washi-shadow, 0 8px 24px rgba(28,25,23,.06)); backdrop-filter: blur(16px) saturate(1.25); -webkit-backdrop-filter: blur(16px) saturate(1.25); animation: hd-slide-in 200ms ease-out both; overflow: hidden; }
#habit-drill .hd-card[data-hd-type="cloze"] { --hd-accent: var(--washi-cyan, #06b6d4); }
#habit-drill .hd-card[data-hd-type="star_scramble"] { --hd-accent: var(--washi-gold, #e8b84a); }
#habit-drill .hd-card[data-hd-type="spoken_8s"] { --hd-accent: var(--washi-crimson, #dc143c); }
#habit-drill .hd-card[data-hd-type="verb_sprint"] { --hd-accent: var(--washi-jade, #10b981); }
#habit-drill .hd-card[data-hd-type="done"] { --hd-accent: var(--washi-gold, #e8b84a); }
@keyframes hd-slide-in { from { transform: translateX(-18px); opacity: 0; } to { transform: none; opacity: 1; } }
#habit-drill .hd-kicker { font-size: 11px; letter-spacing: .16em; text-transform: uppercase; color: var(--washi-muted, #78716c); margin: 0 0 8px; font-family: var(--washi-ui, Outfit, sans-serif); font-weight: 700; }
#habit-drill .hd-prompt { font-family: var(--washi-jp, "Zen Maru Gothic", sans-serif); font-size: clamp(1.8rem, 4.2vw, 2.35rem); line-height: 1.7; margin: 0 0 14px; word-break: keep-all; }
#habit-drill .hd-en { font-size: 18px; line-height: 1.5; margin: 0 0 12px; }
#habit-drill .hd-blank { display: inline-block; min-width: 3.2em; border-bottom: 2px solid var(--washi-accent, #d97706); margin: 0 .12em; }
#habit-drill ruby.hd-ruby { ruby-position: over; }
#habit-drill .hd-ruby rt, #habit-drill rt { font-size: 9.5px; }
#habit-drill .hd-rt-hidden { filter: blur(7px); opacity: .55; user-select: none; transition: filter 160ms, opacity 160ms; }
#habit-drill.hd-furi-peek .hd-rt-hidden,
#habit-drill .hd-rt-hidden.hd-rt-show { filter: none; opacity: 1; }
#habit-drill .hd-choices, #habit-drill .hd-pool, #habit-drill .hd-grades { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
#habit-drill .hd-btn { appearance: none; font: inherit; font-size: 16px; line-height: 1.4; padding: 12px 12px; border-radius: 12px; border: 1px solid var(--washi-hairline, #e7e5e4); background: color-mix(in srgb, var(--washi-card-solid, #fff8ec) 78%, transparent); color: var(--washi-ink, #1c1917); cursor: pointer; text-align: left; min-height: 48px; }
#habit-drill .hd-btn:hover { border-color: var(--washi-accent, #d97706); }
#habit-drill .hd-btn[aria-pressed="true"] { outline: 2px solid var(--washi-accent, #d97706); background: var(--washi-accent-soft, rgba(217,119,6,.14)); }
#habit-drill .hd-btn.hd-correct { background: var(--washi-jade-soft, rgba(16,185,129,.18)); border-color: var(--washi-jade, #10b981); color: var(--washi-jade, #047857); }
#habit-drill .hd-btn.hd-wrong { background: var(--washi-hanko-soft, #fff1f2); border-color: var(--washi-hanko, #e11d48); }
#habit-drill .hd-btn.hd-recommend { box-shadow: 0 0 0 2px var(--washi-shield, #d97706); background: var(--washi-shield-soft, #fffbeb); }
#habit-drill .hd-btn:disabled { opacity: .45; cursor: default; }
#habit-drill .hd-btn.hd-correct:disabled { opacity: 1; background: var(--accent-jade-soft, rgba(16,185,129,.18)); border-color: var(--accent-jade, #10b981); color: var(--accent-jade, #10b981); }
#habit-drill .hd-btn.hd-wrong:disabled { opacity: 1; background: var(--accent-crimson-soft, rgba(220,20,60,.16)); border-color: var(--accent-crimson, #dc143c); }
#habit-drill .hd-note { margin: 12px 0 0; padding: 10px 12px; border-radius: 10px; background: var(--washi-shield-soft, #fff7ed); border: 1px solid color-mix(in srgb, var(--washi-shield, #d97706) 28%, var(--washi-hairline, #e7e5e4)); font-size: 14px; line-height: 1.55; }
#habit-drill .hd-note.hd-ok { background: var(--washi-jade-soft, rgba(16,185,129,.16)); border-color: var(--washi-jade, #10b981); color: var(--washi-jade, #047857); }
#habit-drill .hd-slots { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 0 0 14px; }
#habit-drill .hd-slot { min-height: 56px; border: 1px dashed var(--washi-hairline, #d6d3d1); border-radius: 12px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 6px; background: color-mix(in srgb, var(--washi-card-solid, #fff8ec) 70%, transparent); color: var(--washi-ink, #1c1917); }
#habit-drill .hd-slot.hd-star { border-color: var(--washi-accent, #d97706); background: var(--washi-accent-soft, rgba(217,119,6,.14)); }
#habit-drill .hd-slot.hd-anchor { border-color: var(--washi-jade, #10b981); }
#habit-drill .hd-slot.hd-ok { border-color: var(--washi-jade, #10b981); background: var(--washi-jade-soft, rgba(16,185,129,.16)); border-style: solid; }
#habit-drill .hd-slot.hd-filled { border-style: solid; }
#habit-drill .hd-slot-lab { font-size: 11px; letter-spacing: .12em; color: var(--washi-muted, #78716c); }
#habit-drill .hd-ring-wrap { position: relative; width: 132px; height: 132px; margin: 8px auto 16px; }
#habit-drill .hd-ring { width: 132px; height: 132px; transform: rotate(-90deg); }
#habit-drill .hd-ring-bg { fill: none; stroke: var(--washi-track, rgba(42,24,16,.14)); stroke-width: 8; }
#habit-drill .hd-ring-fg { fill: none; stroke: var(--washi-cyan, #06b6d4); stroke-width: 8; stroke-linecap: round; }
#habit-drill .hd-ring.hd-late .hd-ring-fg { stroke: var(--washi-gold, var(--washi-crimson, #dc143c)); }
#habit-drill .hd-ring.hd-fast .hd-ring-fg { stroke: var(--accent-jade, var(--washi-jade, #10b981)); }
#habit-drill .hd-ring-time { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-variant-numeric: tabular-nums; font-size: 22px; font-weight: 700; pointer-events: none; color: var(--washi-numeral, var(--washi-ink, #1c1917)); font-family: var(--washi-ui, Outfit, sans-serif); }
#habit-drill .hd-fast-tag { position: absolute; left: 50%; bottom: -6px; transform: translateX(-50%) skewX(-12deg); font-family: var(--washi-ui, Outfit, sans-serif); font-size: 12px; font-weight: 800; letter-spacing: .12em; color: var(--washi-card-solid, #fff); background: var(--washi-jade, #10b981); padding: 3px 10px; border-radius: 3px; }
#habit-drill .hd-badges { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 10px; }
#habit-drill .hd-badge { font-size: 12px; padding: 4px 10px; border-radius: 4px; background: var(--washi-accent-soft, rgba(217,119,6,.14)); color: var(--washi-accent, #d97706); transform: skewX(-12deg); font-weight: 700; letter-spacing: .04em; }
#habit-drill .hd-badge.hd-plain { background: var(--washi-hanko-soft, #fff1f2); color: var(--washi-hanko, #9f1239); }
#habit-drill .hd-wide { grid-column: 1 / -1; text-align: center; }
#habit-drill .hd-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 8px; }
#habit-drill .hd-progress { font-size: 12px; color: var(--washi-numeral, var(--washi-muted, #78716c)); margin: 0; font-variant-numeric: tabular-nums; font-weight: 700; }
#habit-drill .hd-mute { appearance: none; font: inherit; font-size: 12px; font-weight: 650; padding: 6px 10px; border-radius: 4px; border: 1px solid var(--washi-hairline, #e7e5e4); background: var(--washi-card, #fff); color: var(--washi-ink, #1c1917); cursor: pointer; transform: skewX(-12deg); }
#habit-drill .hd-mute[aria-pressed="true"] { background: var(--washi-accent-soft, rgba(217,119,6,.14)); color: var(--washi-accent, #d97706); }
#habit-drill .hd-sprint-bar { height: 6px; background: var(--washi-track, rgba(42,24,16,.14)); border-radius: 99px; overflow: hidden; margin: 0 0 12px; }
#habit-drill .hd-sprint-bar > i { display: block; height: 100%; background: var(--washi-accent, #d97706); width: 100%; transform-origin: left; }
#habit-drill .hd-done { text-align: center; padding: 28px 12px; display: grid; gap: 14px; justify-items: center; position: relative; }
#habit-drill .hd-stage-clear { width: 100%; }
#habit-drill .hd-stage-kicker { font-family: var(--washi-ui, Outfit, sans-serif); font-size: 13px; font-weight: 800; letter-spacing: .28em; color: var(--washi-gold, #e8b84a); margin: 0; transform: skewX(-12deg); }
#habit-drill .hd-stage-title { font-family: var(--washi-mincho, "Shippori Mincho", serif); font-size: clamp(1.8rem, 4vw, 2.35rem); font-weight: 700; margin: 0; letter-spacing: .04em; word-break: keep-all; }
#habit-drill .hd-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; width: min(100%, 420px); }
#habit-drill .hd-stat { background: color-mix(in srgb, var(--washi-card-solid, #fff8ec) 55%, transparent); border: 1px solid var(--washi-glass-edge, rgba(255,255,255,.4)); border-radius: 12px; padding: 10px 6px; }
#habit-drill .hd-stat-n { display: block; font-family: var(--washi-ui, Outfit, sans-serif); font-size: 22px; font-weight: 800; font-variant-numeric: tabular-nums; color: var(--washi-numeral, var(--washi-ink)); }
#habit-drill .hd-stat-l { display: block; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: var(--washi-muted); margin-top: 2px; }
#habit-drill .hd-done-heat { margin-top: 4px; }
@media (prefers-reduced-motion: reduce) {
  #habit-drill .hd-rt-hidden { transition: none; }
  #habit-drill .hd-card { animation: none; }
}
`;
  document.head.appendChild(css);
}

function habitRootVisible() {
  const root = $("habit-root");
  if (!root) return false;
  if (root.hidden) return false;
  if (root.hasAttribute("hidden")) return false;
  return true;
}

function onDocumentSpace(e) {
  if (e.code !== "Space") return;
  if (!session) return;
  if (!habitRootVisible()) return;
  if (typingTarget(e.target)) return;
  e.preventDefault();
  if (handleSpace()) e.stopPropagation();
}

function bindShortcuts() {
  unbindShortcuts();
  const sub = window.HabitEngine && window.HabitEngine.onShortcut;
  if (typeof sub === "function") shortcutUnsub = sub(onShortcutEvent);
  if (typeof document !== "undefined") {
    document.addEventListener("keydown", onDocumentSpace, true);
  }
  if (mountEl) {
    mountEl.tabIndex = 0;
    mountEl.addEventListener("keydown", onMountKey);
  }
  if (!windowSpaceBound && typeof window !== "undefined") {
    window.addEventListener("keydown", onWindowSpace, true);
    windowSpaceBound = true;
  }
}

function unbindShortcuts() {
  if (shortcutUnsub) {
    try { shortcutUnsub(); } catch (e) {}
    shortcutUnsub = null;
  }
  if (typeof document !== "undefined") {
    document.removeEventListener("keydown", onDocumentSpace, true);
  }
  if (mountEl) mountEl.removeEventListener("keydown", onMountKey);
}

function revealControl() {
  if (typeof document === "undefined") return null;
  const scoped = mountEl && (
    mountEl.querySelector("#run-btn-reveal")
    || mountEl.querySelector(".hd-btn.hd-wide[data-hd-reveal]")
  );
  if (scoped) return scoped;
  return $("run-btn-reveal") || (mountEl && mountEl.querySelector(".hd-btn.hd-wide"));
}

/** Space on an unrevealed 8s spoken / furigana card must Reveal, not skip to grade. */
export function spaceActionForCard(card, ui) {
  if (!card) return "none";
  const st = ui || {};
  if ((card.itemType === "spoken_8s" || card.itemType === "furigana") && !st.revealed) return "reveal";
  if (card.itemType === "star_scramble" && !st.checked) return "check";
  if (st.awaitingGrade) return "rate";
  return "none";
}

function onWindowSpace(e) {
  if (e.code !== "Space" && e.key !== " ") return;
  if (TutorialEngine.activeId) return;
  if (typingTarget(e.target)) return;
  if (!session) return;
  if (!habitRootVisible()) return;
  const root = $("habit-root");
  const tab = root && root.getAttribute("data-habit-tab");
  if (tab && tab !== "drill") return;
  e.preventDefault();
  if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
  else e.stopPropagation();
  if (session.done) return;
  if (spaceActionForCard(currentCard(), session.ui) === "reveal") {
    revealSpoken();
    return;
  }
  const rev = revealControl();
  if (rev && !rev.disabled && (rev.id === "run-btn-reveal" || rev.hasAttribute("data-hd-reveal"))) {
    rev.click();
    return;
  }
  handleSpace();
}

function onMountKey(e) {
  if (!session) return;
  if (typingTarget(e.target)) return;
  if (e.code === "Space") {
    e.preventDefault();
    e.stopPropagation();
    handleSpace();
    return;
  }
  if (session.done) return;
  if (handleHotkey(e)) {
    e.preventDefault();
    e.stopPropagation();
  }
}

function onShortcutEvent(e) {
  if (!session) return false;
  if (!habitRootVisible()) return false;
  if (typingTarget(e.target)) return false;
  if (e.code === "Space") {
    handleSpace();
    return true;
  }
  if (session.done) return false;
  return handleHotkey(e);
}

function typingTarget(el) {
  if (!el) return false;
  const tag = (el.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (el.isContentEditable) return true;
  return false;
}

function handleHotkey(e) {
  if (!session) return false;
  if (typingTarget(e.target)) return false;
  const key = e.key;
  const st = session.ui;
  if (key === "f" || key === "F") {
    peekFurigana();
    return true;
  }
  if (key === "r" || key === "R") {
    replayAudio();
    return true;
  }
  if (key === " " || e.code === "Space" || key === "Spacebar") {
    handleSpace();
    return true;
  }
  if (key >= "1" && key <= "4") {
    return handleDigit(+key);
  }
  void st;
  return false;
}

function handleSpace() {
  const card = currentCard();
  const ui = session && session.ui;
  if (spaceActionForCard(card, ui) === "reveal") {
    revealSpoken();
    return true;
  }
  const revealBtn = revealControl();
  if (revealBtn && !revealBtn.disabled && (revealBtn.id === "run-btn-reveal" || revealBtn.hasAttribute("data-hd-reveal"))) {
    revealBtn.click();
    return true;
  }
  const wide = mountEl && mountEl.querySelector(".hd-btn.hd-wide");
  if (!card) {
    if (wide) {
      wide.click();
      return true;
    }
    return false;
  }
  if (card.itemType === "star_scramble" && !ui.checked) {
    checkScramble();
    return true;
  }
  if (ui.awaitingGrade) {
    rateCard(ui.easyDisabled ? 2 : 3);
    return true;
  }
  if (wide) {
    wide.click();
    return true;
  }
  return true;
}

function handleDigit(n) {
  const card = currentCard();
  if (!card) return false;
  const ui = session.ui;
  if (ui.awaitingGrade) {
    if (n === 4 && ui.easyDisabled) return true;
    rateCard(n);
    return true;
  }
  if (card.itemType === "cloze" && !ui.locked) {
    selectCloze(n - 1);
    return true;
  }
  if (card.itemType === "star_scramble" && !ui.checked) {
    placeScrambleFromKey(n - 1);
    return true;
  }
  if (card.itemType === "verb_sprint" && !ui.sprintOver) {
    selectSprint(n - 1);
    return true;
  }
  return false;
}

export function mountDrill(elOrId) {
  injectCss();
  const el = typeof elOrId === "string" || elOrId == null
    ? $(elOrId || DRILL_MOUNT_ID)
    : elOrId;
  if (!el) throw new Error("Habit drill mount #" + DRILL_MOUNT_ID + " is missing.");
  mountEl = el;
  bindShortcuts();
  return mountEl;
}

function ensureMount() {
  if (mountEl && document.body.contains(mountEl)) return mountEl;
  return mountDrill(DRILL_MOUNT_ID);
}

function currentCard() {
  if (!session || session.done) return null;
  return session.cards[session.index] || null;
}

function defaultUi(card) {
  const type = card && card.itemType;
  if (type === "star_scramble") {
    const n = ((card && card.fragments) || []).length || 4;
    return { placed: Array(n).fill(null), selected: null, checked: false, awaitingGrade: false };
  }
  if (type === "spoken_8s" || type === "furigana") {
    return {
      revealed: false,
      startedAt: performance.now(),
      elapsedMs: 0,
      frozenMs: null,
      easyDisabled: false,
      awaitingGrade: false
    };
  }
  if (type === "verb_sprint") {
    return {
      sprintIndex: 0,
      sprintCorrect: 0,
      sprintStartedAt: performance.now(),
      durationMs: (card && card.durationMs) || SPRINT_MS,
      sprintOver: false,
      awaitingGrade: false
    };
  }
  return { locked: false, picked: null, awaitingGrade: false, easyDisabled: false };
}

export function startSession(cards, opts) {
  const list = (cards && cards.length) ? cards.slice() : DEMO_QUEUE.slice();
  const o = opts || {};
  SpokenTimer.cancel();
  session = {
    cards: list,
    index: 0,
    currentLesson: o.currentLesson || currentLessonFallback(),
    furiganaMode: o.furiganaMode || "smart_hide",
    furiForced: false,
    furiPeek: false,
    results: [],
    done: false,
    startedAt: performance.now(),
    runKind: o.runKind || "full_run",
    ui: defaultUi(list[0]),
    onGrade: typeof o.onGrade === "function" ? o.onGrade : null,
    onComplete: typeof o.onComplete === "function" ? o.onComplete : null
  };
  ensureMount();
  unlockAudio();
  paint();
  return getSession();
}

export function getSession() {
  if (!session) return null;
  return {
    index: session.index,
    total: session.cards.length,
    done: session.done,
    current: currentCard(),
    ui: session.ui,
    results: session.results.slice()
  };
}

export function endSession() {
  cancelSpeak();
  SpokenTimer.cancel();
  if (ringRaf) caf(ringRaf);
  ringRaf = 0;
  clearFuriPeek();
  const summary = session
    ? { results: session.results.slice(), total: session.cards.length }
    : null;
  session = null;
  if (mountEl) mountEl.innerHTML = "";
  return summary;
}

export function peekFurigana() {
  if (!session || !mountEl) return;
  const cardEl = mountEl.querySelector(".mnn-tc-card");
  if (cardEl) {
    cardEl.classList.toggle("furigana-all-open");
    session.furiForced = cardEl.classList.contains("furigana-all-open");
    return;
  }
  session.furiPeek = true;
  mountEl.classList.add("hd-furi-peek");
  clearTimeout(furiTimer);
  furiTimer = setTimeout(clearFuriPeek, FURI_PEEK_MS);
}

function clearFuriPeek() {
  if (furiTimer) clearTimeout(furiTimer);
  furiTimer = null;
  if (session) session.furiPeek = false;
  if (mountEl) mountEl.classList.remove("hd-furi-peek");
}

export function replayAudio() {
  const card = currentCard();
  if (!card) return false;
  unlockAudio();
  const tts = card.tts || speakableFromFuri(card.answerJp || card.sentence || "");
  if (!tts) return false;
  speakJa(tts);
  return true;
}

export function selectChoice(index) {
  const card = currentCard();
  if (!card) return null;
  if (card.itemType === "cloze") return selectCloze(index);
  if (card.itemType === "verb_sprint") return selectSprint(index);
  return null;
}

function selectCloze(index) {
  const card = currentCard();
  if (!card || session.ui.locked) return null;
  const result = gradeCloze(card, index);
  session.ui.locked = true;
  session.ui.picked = index;
  session.ui.result = result;
  session.ui.awaitingGrade = true;
  card._revealed = true;
  playChime(result.correct ? "ok" : "miss");
  paint();
  return result;
}

function placeScrambleFromKey(slotOrPill) {
  const card = currentCard();
  const ui = session.ui;
  if (!card || ui.checked) return;
  if (ui.selected == null) {
    const remaining = remainingPills(card, ui);
    const pill = remaining[slotOrPill];
    if (pill == null) return;
    const empty = ui.placed.findIndex(p => p == null);
    if (empty < 0) return;
    ui.placed[empty] = pill;
  } else {
    ui.placed[slotOrPill] = ui.selected;
    ui.selected = null;
  }
  if (ui.placed.every(p => p != null)) checkScramble();
  else paint();
}

function remainingPills(card, ui) {
  const used = new Set((ui.placed || []).filter(p => p != null));
  return (card.fragments || []).map((_, i) => i).filter(i => !used.has(i));
}

function tapScramblePill(fragIndex) {
  const ui = session.ui;
  if (ui.checked) return;
  const empty = ui.placed.findIndex(p => p == null);
  if (empty >= 0 && ui.selected == null) {
    ui.placed[empty] = fragIndex;
    if (ui.placed.every(p => p != null)) return checkScramble();
    paint();
    return;
  }
  ui.selected = ui.selected === fragIndex ? null : fragIndex;
  paint();
}

function tapScrambleSlot(slotIndex) {
  const ui = session.ui;
  if (ui.checked) return;
  if (ui.placed[slotIndex] != null) {
    ui.placed[slotIndex] = null;
    ui.selected = null;
    paint();
    return;
  }
  if (ui.selected == null) return;
  ui.placed[slotIndex] = ui.selected;
  ui.selected = null;
  if (ui.placed.every(p => p != null)) checkScramble();
  else paint();
}

function checkScramble() {
  const card = currentCard();
  const ui = session.ui;
  if (!card || ui.checked) return null;
  if (ui.placed.some(p => p == null)) return null;
  const result = gradeScramble(card, ui.placed);
  ui.checked = true;
  ui.result = result;
  ui.awaitingGrade = true;
  card._revealed = true;
  playChime(result.correct ? "ok" : "miss");
  paint();
  return result;
}

export function revealSpoken() {
  const card = currentCard();
  if (!card || session.ui.revealed) return null;
  const type = card.itemType;
  if (type !== "spoken_8s" && type !== "furigana") return null;
  const latency = SpokenTimer.freezeOnReveal();
  const elapsed = latency != null ? latency : Math.round(performance.now() - session.ui.startedAt);
  const frozen = freezeRingOnReveal(elapsed);
  session.ui.revealed = true;
  session.ui.elapsedMs = frozen.elapsedMs;
  session.ui.frozenMs = frozen.elapsedMs;
  session.ui.spokenLatencyMs = frozen.spokenLatencyMs;
  session.ui.easyDisabled = frozen.easyDisabled;
  session.ui.recommend = frozen.recommend;
  session.ui.awaitingGrade = true;
  card._revealed = true;
  if (ringRaf) caf(ringRaf);
  ringRaf = 0;
  playChime("reveal");
  if (type === "spoken_8s") speakJa(card.tts || speakableFromFuri(card.answerJp || ""));
  paint();
  requestAnimationFrame(() => TutorialEngine.maybeTrigger("tut_drill_fsrs"));
  return frozen;
}

export function revealCurrentCard() {
  return revealSpoken();
}

function selectSprint(choiceIndex) {
  const card = currentCard();
  const ui = session.ui;
  if (!card || ui.sprintOver) return null;
  const items = card.items || [];
  const item = items[ui.sprintIndex];
  if (!item) return null;
  const choices = item.choices || [];
  const picked = choices[choiceIndex];
  const correct = picked === item.answer || (item.correctIndex === choiceIndex);
  if (correct) ui.sprintCorrect += 1;
  playChime(correct ? "ok" : "miss");
  ui.sprintIndex += 1;
  if (ui.sprintIndex >= items.length) finishSprint();
  else paint();
  return { correct };
}

function finishSprint() {
  const ui = session.ui;
  ui.sprintOver = true;
  ui.awaitingGrade = true;
  const card = currentCard();
  if (card) card._revealed = true;
  paint();
}

export function rateCard(grade) {
  const card = currentCard();
  if (!card || !session.ui.awaitingGrade) return null;
  const g = Number(grade);
  if (session.ui.easyDisabled && g === 4) return null;
  const rec = {
    cardId: card.id,
    itemType: card.itemType,
    lessonId: card.lessonId,
    rating: g,
    correct: !!(session.ui.result && session.ui.result.correct),
    responseMs: session.ui.elapsedMs || 0,
    easyDisabled: !!session.ui.easyDisabled,
    starOk: session.ui.result ? session.ui.result.starOk : undefined,
    orderOk: session.ui.result ? session.ui.result.orderOk : undefined,
    sprintScore: card.itemType === "verb_sprint"
      ? { ok: session.ui.sprintCorrect, n: (card.items || []).length }
      : undefined
  };
  if (card.itemType === "spoken_8s") rec.responseMs = session.ui.elapsedMs;
  session.results.push(rec);
  if (session.onGrade) {
    try { session.onGrade(rec); } catch (e) { console.warn("[habit-drill] onGrade", e); }
  }
  playChime(g === 1 ? "miss" : "ok");
  SpokenTimer.cancel();
  session.index += 1;
  if (session.index >= session.cards.length) {
    session.done = true;
    session.ui = {};
    paint();
    const summary = { results: session.results.slice(), total: session.cards.length };
    if (session.onComplete) {
      try { session.onComplete(summary); } catch (e) {}
    }
    return rec;
  }
  session.ui = defaultUi(session.cards[session.index]);
  paint();
  return rec;
}

function furiOpts(card) {
  return {
    hide: smartHide(card, { currentLesson: session.currentLesson, furiganaMode: session.furiganaMode }),
    peek: !!(session && session.furiPeek),
    currentLesson: session.currentLesson
  };
}

function gradesHtml(ui) {
  const keys = { again: "Again [1]", hard: "Hard [2]", good: "Good [3]", easy: "Easy [4]" };
  return `<div class="hd-grades run-fsrs-grid" role="group" aria-label="FSRS rating">
    ${FSRS_GRADES.map(g => {
      const rec = ui.recommend === g.id;
      const dis = g.id === "easy" && ui.easyDisabled;
      return `<button type="button" class="hd-btn${rec ? " hd-recommend" : ""}" data-hd-rate="${g.n}"
        ${dis ? " disabled" : ""}>${esc(keys[g.id] || g.label)}${rec ? " · recommended" : ""}${dis ? " · locked" : ""}</button>`;
    }).join("")}
  </div>`;
}

function badgeFor(type) {
  if (type === "spoken") return "SPOKEN";
  if (type === "furigana") return "SMART FURIGANA";
  if (type === "cloze") return "JLPT CLOZE";
  if (type === "scramble") return "★ SCRAMBLE";
  return String(type || "").toUpperCase();
}

function tensionDockHtml(ui, extraBtns) {
  const frozen = !!(ui && ui.revealed);
  const sec = frozen && ui.frozenMs != null ? (Math.min(15, ui.frozenMs / 1000)).toFixed(1) + "s" : "0.0s";
  const state = frozen ? "frozen" : "calm";
  return `<div class="hud-glass" style="height:84px;display:flex;align-items:center;gap:8px;padding:8px 10px">
    <div class="tension-wrap" data-ring-state="${state}">
      <svg viewBox="0 0 68 68" width="66" height="66" aria-hidden="true">
        <circle cx="34" cy="34" r="28" fill="none" stroke="var(--ref-track-bg)" stroke-width="5.5"></circle>
        <circle class="hd-ring-fg" id="spoken-tension-ring" cx="34" cy="34" r="28" fill="none"
          stroke="var(--accent-indigo)" stroke-width="5.5" stroke-dasharray="${RING_CIRCUMFERENCE}"
          stroke-dashoffset="0"></circle>
      </svg>
      <div class="hd-ring-time" id="spoken-timer-label" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums;font-weight:800;font-size:12px">${sec}</div>
    </div>
    <button type="button" class="hd-btn" id="run-btn-furigana" data-hd-furi="1" style="width:56px;min-height:52px">F · かな</button>
    <button type="button" class="hd-btn" id="run-btn-reset" data-hd-reset="1" style="width:56px;min-height:52px">R · ↺/🔊</button>
    ${extraBtns || ""}
  </div>`;
}

function progressHtml() {
  const muted = !isSoundEnabled();
  return `<div class="hd-toolbar">
    <p class="hd-progress">${session.index + 1} / ${session.cards.length}</p>
    <button type="button" class="hd-mute" data-hd-mute="1" aria-pressed="${muted ? "true" : "false"}"
      aria-label="${muted ? "Unmute sound effects" : "Mute sound effects"}">${muted ? "SFX off" : "SFX on"}</button>
  </div>`;
}

function consoleGrid(stageHtml, dockHtml) {
  return `<div class="run-console-grid"><div class="run-stage">${stageHtml}</div><div class="run-thumb-dock">${dockHtml}</div></div>`;
}

function paintCloze(card, ui) {
  const f = furiOpts(card);
  const choices = (card.choices || []).map((c, i) => {
    let cls = "hd-btn";
    if (ui.locked) {
      if (c.correct) cls += " hd-correct is-correct";
      else if (i === ui.picked) cls += " hd-wrong is-wrong";
    }
    return `<button type="button" class="${cls}" data-hd-choice="${i}" ${ui.locked ? "disabled" : ""}>
      <span class="hd-kicker">${i + 1}</span> ${renderSmartFurigana(c.text, f)}
    </button>`;
  }).join("");
  const note = ui.result && ui.result.microNote
    ? `<p class="mnn-tc-note hd-note" role="status">${esc(ui.result.microNote)}</p>` : "";
  const revealed = !!(ui.locked || ui.awaitingGrade);
  return `${progressHtml()}
    ${consoleGrid(
      `<span class="mnn-tc-badge" style="color:var(--accent-gold)"><span>JLPT CLOZE</span></span>
    <span class="washi-chip">L${card.lessonId || ""}</span>
    ${ (card.stability || 0) > 21 ? `<span class="mnn-tc-hanko hanko-seal">済</span>` : "" }
    <p class="hd-prompt jp jp-text mnn-tc-prompt" lang="ja">${renderSmartFurigana(card.sentence, f)}</p>
    ${note}`,
      `<div class="run-thumb-dock">
        ${tensionDockHtml(ui)}
        <div class="mnn-tc-choices hd-choices">${choices}</div>
        ${revealed ? gradesHtml(ui) : ""}
      </div>`
    )}`;
}

function paintStar(card, ui) {
  const f = furiOpts(card);
  const starSlot = card.starSlot != null ? card.starSlot : 2;
  const anchors = new Set(card.anchors || []);
  const labels = ["1", "2", "★", "4"];
  const slots = (card.fragments || [0, 1, 2, 3]).map((_, i) => {
    const frag = ui.placed[i];
    const lab = i === starSlot ? "★" : labels[i] || String(i + 1);
    let cls = "hd-slot scramble-slot" + (i === starSlot ? " hd-star" : "") + (frag != null ? " hd-filled" : "");
    if (ui.checked && ui.result && ui.result.correct) cls += " hd-ok is-correct";
    else if (ui.checked && ui.result && !ui.result.correct && frag != null && (card.correctOrder || [])[i] !== frag) cls += " is-wrong";
    if (ui.checked && anchors.has(frag)) cls += " hd-anchor";
    const body = frag != null ? renderSmartFurigana(card.fragments[frag], f) : "";
    return `<button type="button" class="${cls}" data-hd-slot="${i}">
      <span class="hd-slot-lab">${lab}</span>
      <span lang="ja">${body}</span>
    </button>`;
  }).join("");
  const used = new Set(ui.placed.filter(p => p != null));
  const pills = (card.fragments || []).map((text, i) => {
    if (used.has(i)) return "";
    const press = ui.selected === i ? "true" : "false";
    return `<button type="button" class="hd-btn" data-hd-pill="${i}" aria-pressed="${press}">
      ${renderSmartFurigana(text, f)}
    </button>`;
  }).join("");
  const note = ui.checked
    ? `<p class="hd-note${ui.result && ui.result.correct ? " hd-ok" : ""}" role="status">${ui.result && ui.result.correct
      ? "Clause order and ★ token match."
      : `★ token ${ui.result && ui.result.starOk ? "is right" : "is wrong"}; particle-predicate anchors are outlined in jade.`}</p>`
    : "";
  return `${progressHtml()}
    ${consoleGrid(
      `<span class="mnn-tc-badge" style="color:var(--accent-crimson)"><span>★ SCRAMBLE</span></span>
    <span class="washi-chip">L${card.lessonId || ""}</span>
    <div class="hd-slots">${slots}</div>
    ${note}`,
      `<div class="run-thumb-dock">
        ${tensionDockHtml(ui)}
        <div class="mnn-tc-choices hd-pool">${pills}</div>
        ${ui.awaitingGrade ? gradesHtml(ui) : `<p class="hd-kicker">Keys 1–4 slot fragments · Space to check</p>`}
      </div>`
    )}`;
}

function cardNoun(n) {
  return Number(n) === 1 ? "card" : "cards";
}

function paintSpoken(card, ui) {
  const hideHint = (card.stability || 0) >= MATURE_STABILITY;
  const answer = ui.revealed
    ? `<p class="hd-prompt jp" lang="ja">${renderSmartFurigana(card.answerJp, { hide: false })}</p>`
    : "";
  return `${progressHtml()}
    ${consoleGrid(
      `<span class="mnn-tc-badge" style="color:var(--accent-indigo)"><span>SPOKEN</span></span>
    <span class="washi-chip">L${card.lessonId || ""}</span>
    ${(card.stability || 0) > 21 ? `<span class="mnn-tc-hanko hanko-seal">済</span>` : ""}
    <div class="hd-badges">
      <span class="hd-badge${card.register === "plain" ? " hd-plain" : ""}">${card.register === "plain" ? "普通形 Plain" : "丁寧形 Polite"}</span>
      ${hideHint || !card.grammarHint ? "" : `<span class="hd-badge">${esc(card.grammarHint)}</span>`}
    </div>
    <p class="hd-en">${esc(card.promptEn)}</p>
    ${answer}`,
      `<div class="run-thumb-dock">
        ${tensionDockHtml(ui)}
        <p class="hd-kicker" style="background:var(--bg-sunken);padding:10px;border-radius:12px">Say it out loud, then Reveal.</p>
        ${ui.revealed
          ? gradesHtml(ui)
          : `<button type="button" class="hd-btn hd-wide" id="run-btn-reveal" data-hd-reveal="1">REVEAL [Space]</button>`}
      </div>`
    )}`;
}

function paintFurigana(card, ui) {
  const jp = card.sentence || card.answerJp || "";
  const revealed = !!ui.revealed;
  const meaning = revealed && card.meaningEn
    ? `<p class="hd-en">${esc(card.meaningEn)}</p>`
    : "";
  return `${progressHtml()}
    ${consoleGrid(
      `<span class="mnn-tc-badge" style="color:var(--accent-cyan)"><span>SMART FURIGANA</span></span>
    <span class="washi-chip">L${card.lessonId || ""}</span>
    <p class="hd-prompt jp jp-text" lang="ja">${renderSmartFurigana(jp, { hide: !revealed, peek: !!session.furiForced })}</p>
    ${meaning}`,
      `<div class="run-thumb-dock">
        ${tensionDockHtml(ui)}
        <p class="hd-kicker" style="background:var(--bg-sunken);padding:10px;border-radius:12px">Tap a word or [F] to peek readings.</p>
        ${revealed
          ? gradesHtml(ui)
          : `<button type="button" class="hd-btn hd-wide" id="run-btn-reveal" data-hd-reveal="1">REVEAL [Space]</button>`}
      </div>`
    )}`;
}

function paintSprint(card, ui) {
  const items = card.items || [];
  const elapsed = performance.now() - ui.sprintStartedAt;
  const left = Math.max(0, ui.durationMs - elapsed);
  if (!ui.sprintOver && left <= 0) {
    ui.sprintOver = true;
    ui.awaitingGrade = true;
  }
  const pct = Math.max(0, Math.min(100, (left / ui.durationMs) * 100));
  if (ui.sprintOver) {
    return `${progressHtml()}
      <div class="hd-done">
        <p class="hd-kicker">60-second form sprint</p>
        <p class="hd-prompt">${ui.sprintCorrect} / ${items.length}</p>
        ${gradesHtml(ui)}
      </div>`;
  }
  const item = items[ui.sprintIndex] || items[0];
  const choices = (item.choices || []).map((t, i) =>
    `<button type="button" class="hd-btn" data-hd-choice="${i}"><span class="hd-kicker">${i + 1}</span> ${esc(t)}</button>`
  ).join("");
  return `${progressHtml()}
    ${consoleGrid(
      `<p class="hd-kicker">Verb / adjective attachment sprint · ${item.formLabel || ""}</p>
    <div class="hd-sprint-bar"><i style="width:${pct}%"></i></div>
    <p class="hd-prompt jp" lang="ja">${esc(item.prompt)}</p>`,
      `<div class="hd-choices">${choices}</div>`
    )}`;
}

function formatRunTime(ms) {
  const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m + ":" + String(s).padStart(2, "0");
}

function doneHeatmapHtml() {
  const src = $("habit-heatmap");
  const cls = [];
  if (src) src.querySelectorAll("i").forEach(i => cls.push(i.className || ""));
  while (cls.length < 7) cls.push("");
  const days = cls.slice(-7);
  days[days.length - 1] = "on";
  return `<div class="washi-heatmap hd-done-heat" aria-label="Week consistency">${
    days.map(c => `<i class="${esc(c)}"></i>`).join("")
  }</div>`;
}

function paintDone() {
  const n = session.results.length;
  const fast = session.results.filter(r =>
    r.itemType === "spoken_8s" && r.responseMs > 0 && r.responseMs < SPOKEN_LIMIT_MS
  ).length;
  const elapsed = session.startedAt ? performance.now() - session.startedAt : 0;
  const spoken = session.results.filter(r => r.itemType === "spoken_8s" && r.responseMs > 0);
  const mean = spoken.length
    ? (spoken.reduce((a, r) => a + r.responseMs, 0) / spoken.length / 1000).toFixed(1)
    : "—";
  const under = spoken.length ? Math.round((fast / spoken.length) * 100) + "%" : "—";
  return `<div class="hd-done hd-stage-clear hud-glass hud-halftone">
    <p class="hd-stage-kicker hud-badge" style="color:var(--accent-gold)"><span>STAGE CLEAR</span></p>
    <h2 class="hd-stage-title" lang="ja">本日の特訓 完了!</h2>
    <span class="hanko-seal is-slamming mnn-tc-hanko" style="width:76px;height:76px;font-size:28px">済</span>
    <div class="hd-stats" role="group" aria-label="Run stats">
      <div class="hd-stat"><span class="hd-stat-n">${n}</span><span class="hd-stat-l">Cleared Cards</span></div>
      <div class="hd-stat"><span class="hd-stat-n">${mean}</span><span class="hd-stat-l">Mean Spoken Speed</span></div>
      <div class="hd-stat"><span class="hd-stat-n">${under}</span><span class="hd-stat-l">Under-8s Rate</span></div>
    </div>
    ${doneHeatmapHtml()}
    <button type="button" class="hd-btn hd-wide" data-hd-back-today style="min-height:50px">Back to Today</button>
    <button type="button" class="hd-btn" data-hd-overtime="1" style="min-height:50px;width:100%">Extra 5-Card Overtime</button>
  </div>`;
}

function tickRing() {
  if (!session) return;
  const card = currentCard();
  if (!card || (card.itemType !== "spoken_8s" && card.itemType !== "furigana") || session.ui.revealed) return;
  session.ui.elapsedMs = SpokenTimer.elapsedMs();
  if (session.ui.elapsedMs >= SPOKEN_LIMIT_MS) session.ui.easyDisabled = true;
  if (!session.ui.revealed) ringRaf = raf(tickRing);
}

function tickSprint() {
  if (!session) return;
  const card = currentCard();
  if (!card || card.itemType !== "verb_sprint" || session.ui.sprintOver) return;
  const left = session.ui.durationMs - (performance.now() - session.ui.sprintStartedAt);
  const bar = mountEl && mountEl.querySelector(".hd-sprint-bar > i");
  if (bar) bar.style.width = Math.max(0, (left / session.ui.durationMs) * 100) + "%";
  if (left <= 0) {
    finishSprint();
    return;
  }
  ringRaf = raf(tickSprint);
}

function paint() {
  const el = ensureMount();
  if (!session) {
    el.innerHTML = "";
    syncAppState();
    return;
  }
  if (ringRaf) caf(ringRaf);
  ringRaf = 0;
  if (session.done) {
    el.innerHTML = `<article class="hd-card mnn-tc-card" data-hd-type="done">${paintDone()}</article>`;
    wire();
    syncAppState();
    return;
  }
  const card = currentCard();
  let body = "";
  if (card.itemType === "cloze") body = paintCloze(card, session.ui);
  else if (card.itemType === "star_scramble") body = paintStar(card, session.ui);
  else if (card.itemType === "spoken_8s") body = paintSpoken(card, session.ui);
  else if (card.itemType === "furigana") body = paintFurigana(card, session.ui);
  else if (card.itemType === "verb_sprint") body = paintSprint(card, session.ui);
  else body = `<p>Unknown itemType ${esc(card.itemType)}</p>`;
  const dtype = drillTypeOf(card);
  const revealedCls = session.ui && (session.ui.revealed || session.ui.locked) ? " is-revealed" : "";
  el.innerHTML = `<article class="hd-card mnn-tc-card is-entering${revealedCls}" data-hd-type="${esc(card.itemType)}" data-drill-type="${esc(dtype)}">${body}</article>`;
  wire();
  syncAppState();
  const count = $("hud-run-count");
  const fill = $("hud-run-bar-fill");
  const prog = $("hud-run-progress");
  if (prog) { prog.hidden = false; prog.removeAttribute("hidden"); }
  if (count) {
    const i = String(session.index + 1).padStart(2, "0");
    const t = String(session.cards.length).padStart(2, "0");
    count.textContent = `${i} / ${t}`;
  }
  if (fill) {
    const pct = session.cards.length ? ((session.index) / session.cards.length) * 100 : 0;
    fill.style.width = pct + "%";
  }
  if ((card.itemType === "spoken_8s" || card.itemType === "furigana") && !session.ui.revealed) {
    SpokenTimer.start();
    tickRing();
  }
  if (card.itemType === "verb_sprint" && !session.ui.sprintOver) tickSprint();
  requestAnimationFrame(() => {
    const kind = session && session.runKind;
    if (kind === "shield_run" && session.index === 0 && !session.ui.revealed) {
      TutorialEngine.maybeTrigger("tut_drill_shield");
    } else {
      TutorialEngine.maybeTrigger("tut_drill_" + dtype);
    }
  });
}

function wire() {
  if (!mountEl) return;
  mountEl.querySelectorAll("[data-hd-choice]").forEach(btn => {
    btn.addEventListener("click", () => {
      unlockAudio();
      selectChoice(+btn.getAttribute("data-hd-choice"));
    });
  });
  mountEl.querySelectorAll("[data-hd-pill]").forEach(btn => {
    btn.addEventListener("click", () => {
      unlockAudio();
      tapScramblePill(+btn.getAttribute("data-hd-pill"));
    });
  });
  mountEl.querySelectorAll("[data-hd-slot]").forEach(btn => {
    btn.addEventListener("click", () => {
      unlockAudio();
      tapScrambleSlot(+btn.getAttribute("data-hd-slot"));
    });
  });
  const rev = mountEl.querySelector("[data-hd-reveal]");
  if (rev) rev.addEventListener("click", () => { unlockAudio(); revealSpoken(); });
  mountEl.querySelectorAll("[data-hd-rate]").forEach(btn => {
    btn.addEventListener("click", () => {
      unlockAudio();
      rateCard(+btn.getAttribute("data-hd-rate"));
    });
  });
  mountEl.querySelectorAll("ruby.hd-ruby, ruby.smart-ruby").forEach(ruby => {
    ruby.addEventListener("click", (ev) => {
      ev.preventDefault();
      ruby.classList.toggle("is-unblurred");
    });
  });
  const furiBtn = mountEl.querySelector("[data-hd-furi], #run-btn-furigana");
  if (furiBtn) furiBtn.addEventListener("click", () => { unlockAudio(); peekFurigana(); });
  const resetBtn = mountEl.querySelector("[data-hd-reset], #run-btn-reset");
  if (resetBtn) resetBtn.addEventListener("click", () => {
    unlockAudio();
    const card = currentCard();
    if (card && card.itemType === "star_scramble" && session.ui && !session.ui.checked) {
      const last = session.ui.placed.lastIndexOf(session.ui.placed.filter(p => p != null).pop());
      const idx = session.ui.placed.reduce((acc, v, i) => (v != null ? i : acc), -1);
      if (idx >= 0) {
        session.ui.placed[idx] = null;
        paint();
        return;
      }
    }
    replayAudio();
  });
  const muteBtn = mountEl.querySelector("[data-hd-mute]");
  if (muteBtn) muteBtn.addEventListener("click", () => toggleDrillMute());
  const back = mountEl.querySelector("[data-hd-back-today]");
  if (back) back.addEventListener("click", () => goBackToToday());
  const ot = mountEl.querySelector("[data-hd-overtime]");
  if (ot) ot.addEventListener("click", () => {
    if (typeof window.goto === "function") window.goto("#/run");
    else location.hash = "#/run";
  });
}

function toggleDrillMute() {
  const next = !isSoundEnabled();
  setSoundEnabled(next);
  try {
    window.dispatchEvent(new CustomEvent("mnn:habit-sfx", { detail: { enabled: next } }));
  } catch (e) {}
  const btn = mountEl && mountEl.querySelector("[data-hd-mute]");
  if (btn) {
    btn.setAttribute("aria-pressed", next ? "false" : "true");
    btn.setAttribute("aria-label", next ? "Mute sound effects" : "Unmute sound effects");
    btn.textContent = next ? "SFX on" : "SFX off";
  }
  const top = document.getElementById("washi-sfx-toggle");
  if (top) {
    top.setAttribute("aria-pressed", next ? "false" : "true");
    top.setAttribute("aria-label", next ? "Mute sound effects" : "Unmute sound effects");
    top.title = next ? "SFX on" : "SFX off";
  }
}

function goBackToToday() {
  if (typeof window.goto === "function") {
    window.goto("#/today");
    return;
  }
  location.hash = "#/today";
}

export const DEMO_QUEUE = Object.freeze([
  {
    id: "L43_gram_01_cloze",
    itemType: "cloze",
    lessonId: 43,
    grammarFamilyTag: "conjecture",
    confusableWithLessons: [47],
    sentence: "空{そら}が 暗{くら}く なって きました。雨{あめ}が 降{ふ}り___。",
    choices: [
      { text: "そうです", correct: true },
      {
        text: "そうです（伝聞）",
        microNote: "雨が降りそうです drops い before そう, whereas plain dictionary form + そうです changes meaning to hearsay."
      },
      {
        text: "らしいです",
        microNote: "らしい reports an inference from hearsay or general knowledge, not a visual guess about rain forming now."
      },
      {
        text: "ようです",
        microNote: "ようです is a softer inference from evidence; visual conjecture of weather uses い-adj/verb stem + そうです."
      }
    ]
  },
  {
    id: "L36_gram_01_cloze",
    itemType: "cloze",
    lessonId: 36,
    grammarFamilyTag: "purpose",
    confusableWithLessons: [42],
    sentence: "日本語{にほんご}が 話{はな}せる ___、毎日{まいにち} 練習{れんしゅう}して います。",
    choices: [
      { text: "ように", correct: true },
      {
        text: "ために",
        microNote: "ために needs a volitional action as the goal; 話せる is potential/non-volitional, so ように is the purpose linker."
      },
      {
        text: "のに",
        microNote: "のに marks an unexpected contrast (although), not a purpose you train toward."
      },
      {
        text: "ので",
        microNote: "ので gives a reason; it does not mark the unrealized ability you are practising toward."
      }
    ]
  },
  {
    id: "L41_gram_02_star",
    itemType: "star_scramble",
    lessonId: 41,
    grammarFamilyTag: "giving_receiving",
    confusableWithLessons: [24],
    fragments: [
      "部長{ぶちょう}が",
      "資料{しりょう}を",
      "送{おく}って くださいました",
      "メールで"
    ],
    correctOrder: [0, 3, 1, 2],
    starSlot: 2,
    anchors: [2]
  },
  {
    id: "L43_spoken_01",
    itemType: "spoken_8s",
    lessonId: 43,
    grammarFamilyTag: "conjecture",
    register: "polite",
    grammarHint: "〜そうです (visual)",
    stability: 3,
    promptEn: "Looking at the dark sky, say it looks like rain — polite.",
    answerJp: "雨{あめ}が 降{ふ}りそうです。",
    tts: "あめがふりそうです"
  },
  {
    id: "L38_sprint_01",
    itemType: "verb_sprint",
    lessonId: 38,
    durationMs: SPRINT_MS,
    items: [
      { prompt: "食べる", formLabel: "た-form", answer: "食べた", choices: ["食べた", "食べって", "食べった", "食べて"] },
      { prompt: "行く", formLabel: "ない-form", answer: "行かない", choices: ["行かない", "行かないです", "行かなく", "行かないた"] },
      { prompt: "書く", formLabel: "potential", answer: "書ける", choices: ["書ける", "書かれる", "書かせる", "書いて"] },
      { prompt: "飲む", formLabel: "volitional", answer: "飲もう", choices: ["飲もう", "飲みましょう", "飲まれる", "飲まない"] },
      { prompt: "待つ", formLabel: "passive", answer: "待たれる", choices: ["待たれる", "待てる", "待たせる", "待とう"] }
    ]
  }
]);

export function startDemo(opts) {
  return startSession(DEMO_QUEUE.slice(), opts);
}

const drillApi = {
  mountDrill,
  startSession,
  startDemo,
  getSession,
  endSession,
  selectChoice,
  revealSpoken,
  revealCurrentCard,
  freezeRingOnReveal,
  rateCard,
  peekFurigana,
  replayAudio,
  parseFuriParts,
  renderSmartFurigana,
  gradeCloze,
  gradeScramble,
  spokenGuardrail,
  DEMO_QUEUE,
  FSRS_GRADES,
  DRILL_MOUNT_ID,
  SPOKEN_LIMIT_MS,
  spaceActionForCard,
  setSoundEnabled,
  isSoundEnabled
};

if (typeof window !== "undefined") window.HabitDrill = drillApi;
export default drillApi;
