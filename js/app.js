/**
 * Habit Engine v2 — Wave 3 integration.
 *
 * Router / keyboard-bus / bootstrap. Imports Wave 2 workers and claims
 * reserved hashes. Does not paint over legacy play views in #view.
 * Google OAuth + bindCloudAuth stay in index.html.
 */
import {
  initFirebaseStore,
  onAuthStateChanged,
  FIRESTORE_PATHS,
  DEFAULT_HABIT_CONFIG,
  cacheGet,
  setHabitConfig
} from "./firebase-store.js";
import {
  listFsrsSeeds,
  getItemById,
  rebuildInventory,
  toDrillCard,
  listCloze,
  listStarScrambles,
  listVocab
} from "./content-adapter.js";
import {
  registerInventory,
  startRun,
  gradeCard,
  completeRun,
  getTodaySummary,
  initScheduler
} from "./fsrs-scheduler.js";
import { mountDrill, startSession } from "./drill-engine.js";
import { setSoundEnabled, isSoundEnabled } from "./audio-feedback.js";
import { initTutorCompanion, onFullRunComplete } from "./tutor-companion.js";

const HABIT_VERSION = "2.0.5";

/** DOM ids reserved for the habit shell. */
export const HABIT_MOUNT_IDS = Object.freeze({
  root: "habit-root",
  nav: "habit-nav",
  today: "habit-today",
  lessons: "habit-lessons",
  nao: "habit-nao",
  reference: "habit-reference",
  drill: "habit-drill",
  companion: "habit-companion",
  comboModal: "habit-combo-modal"
});

/** Hashes this module claims. `#/lessons` stays the legacy directory. */
export const HABIT_HASHES = Object.freeze([
  "#/",
  "#/today",
  "#/mastery",
  "#/nao",
  "#/reference",
  "#/run",
  "#/run/shield"
]);

const HASH_TAB = Object.freeze({
  "#/": "today",
  "#/today": "today",
  "#/mastery": "lessons",
  "#/nao": "nao",
  "#/reference": "reference",
  "#/run": "drill",
  "#/run/shield": "drill"
});

const keySubscribers = [];
let bootstrapped = false;
let inventorySeeded = 0;
let runBusy = false;
let runKind = "full_run";
let runStartedAt = 0;
let ctasBound = false;

function $(id) {
  return document.getElementById(id);
}

function readOnlyLessons() {
  const b = window.MNN_LEGACY;
  return (b && typeof b.getLessons === "function") ? b.getLessons() : [];
}

function readOnlyVocab() {
  const b = window.MNN_LEGACY;
  return (b && typeof b.getVocab === "function") ? b.getVocab() : {};
}

function readOnlyKanji() {
  const b = window.MNN_LEGACY;
  return (b && typeof b.getKanji === "function") ? b.getKanji() : [];
}

function readOnlyVerbForms() {
  const b = window.MNN_LEGACY;
  return (b && typeof b.getVerbForms === "function") ? b.getVerbForms() : [];
}

function readOnlyContent() {
  const b = window.MNN_LEGACY;
  return (b && typeof b.getContent === "function") ? b.getContent() : {};
}

function derivedCurrentLesson() {
  const b = window.MNN_LEGACY;
  if (b && typeof b.currentLesson === "function") {
    try { return b.currentLesson(); } catch (e) { return null; }
  }
  return null;
}

/**
 * Keyboard bus. Handlers return true to consume. Skipped while a control
 * is focused or #habit-root is still hidden (legacy 1–4 / Space stay first).
 */
export function onShortcut(handler) {
  if (typeof handler !== "function") return () => {};
  keySubscribers.push(handler);
  return () => {
    const i = keySubscribers.indexOf(handler);
    if (i >= 0) keySubscribers.splice(i, 1);
  };
}

function habitShellActive() {
  const root = $(HABIT_MOUNT_IDS.root);
  if (!root || root.hidden || root.getAttribute("hidden") !== null) return false;
  return true;
}

function typingTarget(el) {
  if (!el) return false;
  const tag = (el.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (el.isContentEditable) return true;
  return false;
}

function onKeydown(e) {
  if (!habitShellActive()) return;
  if (typingTarget(e.target)) return;
  if (e.code === "Space") e.preventDefault();
  if (!keySubscribers.length) return;
  for (const fn of keySubscribers) {
    try {
      if (fn(e) === true) {
        e.preventDefault();
        return;
      }
    } catch (err) {
      console.warn("[habit] shortcut handler", err);
    }
  }
}

function normalizeHash(hash) {
  const h = String(hash || location.hash || "#/");
  if (h === "#" || h === "") return "#/";
  return h;
}

function setHabitTab(tab) {
  if (typeof window.washiSetTab === "function") {
    window.washiSetTab(tab);
    return;
  }
  const root = $(HABIT_MOUNT_IDS.root);
  if (root) root.setAttribute("data-habit-tab", tab);
}

/**
 * Unhide #habit-root on habit tabs, hide #view; reverse for Reference
 * (legacy #view) and leave play/welcome to the Washi shell.
 */
function applyHabitChrome(tab) {
  const root = $(HABIT_MOUNT_IDS.root);
  const view = $("view");
  if (!root) return;
  const isRef = tab === "reference";
  root.hidden = false;
  root.removeAttribute("hidden");
  root.setAttribute("aria-hidden", "false");
  document.body.classList.add("washi-shell");
  document.body.classList.toggle("washi-habit-page", !isRef);
  document.body.classList.toggle("washi-reference-page", isRef);
  document.body.classList.remove("washi-play");
  if (view) {
    if (isRef) {
      view.removeAttribute("hidden");
      view.removeAttribute("aria-hidden");
      view.style.removeProperty("display");
    } else {
      /* CSS also hides #view on washi-habit-page. */
      view.setAttribute("aria-hidden", "true");
    }
  }
  if (typeof window.syncWashiShell === "function") {
    try { window.syncWashiShell(); } catch (e) { /* shell not ready */ }
  }
}

function paintDrillEmpty(kind, message) {
  const drill = $(HABIT_MOUNT_IDS.drill);
  if (!drill) return;
  const label = kind === "shield_run" ? "Shield run" : "Full run";
  drill.innerHTML = `<p class="washi-kicker">${label}</p>
    <p class="jp-drill">${message}</p>
    <p><button type="button" class="washi-btn ghost" data-habit-back-today>Back to Today</button></p>`;
  const back = drill.querySelector("[data-habit-back-today]");
  if (back) back.addEventListener("click", () => goHabit("#/today"));
}

function cardHasRuby(card) {
  if (!card) return false;
  const bits = [card.sentence, card.answerJp, card.targetJp];
  if (Array.isArray(card.fragments)) bits.push(...card.fragments);
  return bits.some(s => typeof s === "string" && /\{[^}]+\}/.test(s));
}

/** Cold Full Run opener: L1–42 cloze/star with ruby so Smart Furigana is visible. */
function pinSmartFuriOpener(cards, currentLesson) {
  if (!Array.isArray(cards) || !cards.length) return cards;
  const cur = Number(currentLesson) || 43;
  const isOpener = c =>
    Number(c.lessonId) >= 1 && Number(c.lessonId) < cur
    && (c.itemType === "cloze" || c.itemType === "star_scramble")
    && cardHasRuby(c);
  const i = cards.findIndex(isOpener);
  if (i === 0) return cards;
  if (i > 0) {
    const [hit] = cards.splice(i, 1);
    cards.unshift(hit);
    return cards;
  }
  let spare = null;
  try {
    spare = (listCloze() || []).find(isOpener) || (listStarScrambles() || []).find(isOpener);
  } catch (e) {}
  if (!spare) return cards;
  const drill = toDrillCard(spare) || spare;
  const cid = drill.cardId || drill.id;
  cards[0] = Object.assign({}, drill, { id: drill.id || cid, cardId: cid });
  return cards;
}

function queueItemToDrill(item) {
  if (!item) return null;
  const id = item.cardId || item.id;
  const full = (id && getItemById(id)) || item;
  let drill = toDrillCard(full) || full;
  if (!drill) return null;
  const type = drill.itemType;
  if (type === "vocab") drill = toDrillCard(drill) || drill;
  if (!drill.itemType || drill.itemType === "vocab") return null;
  const cid = drill.cardId || drill.id || id;
  return Object.assign({}, drill, { id: drill.id || cid, cardId: cid, lessonId: drill.lessonId || item.lessonId });
}

function drillHasRuby(card) {
  const bits = [card.answerJp, card.sentence, ...(card.fragments || [])];
  return bits.some(s => s && (/\{[^}]+\}/.test(String(s)) || /<rt>/i.test(String(s))));
}

function replaceDisposable(list, card) {
  if (!card) return;
  const lesson = Number(card.lessonId);
  let idx = list.findIndex((c, i) => {
    if (!(c.itemType === "spoken_8s" || c.itemType === "vocab")) return false;
    const prev = i ? Number(list[i - 1].lessonId) : null;
    const next = i + 1 < list.length ? Number(list[i + 1].lessonId) : null;
    return lesson !== prev && lesson !== next;
  });
  if (idx < 0) idx = list.findIndex(c => c.itemType === "spoken_8s" || c.itemType === "vocab");
  if (idx >= 0) list[idx] = card;
  else list.push(card);
}

function ensureHydratedMix(cards, currentLesson) {
  const out = (cards || []).filter(Boolean);
  const cur = Number(currentLesson) || 43;
  const used = new Set(out.map(c => c.cardId || c.id));
  const take = (fn, pred) => {
    const pool = (typeof fn === "function" ? fn() : []) || [];
    for (const raw of pool) {
      const drill = queueItemToDrill(raw);
      if (!drill) continue;
      const id = drill.cardId || drill.id;
      if (used.has(id)) continue;
      if (pred && !pred(drill)) continue;
      used.add(id);
      return drill;
    }
    return null;
  };
  if (!out.some(c => c.itemType === "cloze")) {
    replaceDisposable(out, take(listCloze, c => c.itemType === "cloze"));
  }
  if (!out.some(c => c.itemType === "star_scramble")) {
    replaceDisposable(out, take(listStarScrambles, c => c.itemType === "star_scramble"));
  }
  if (!out.some(drillHasRuby)) {
    replaceDisposable(out, take(
      () => listVocab().filter(v => Number(v.lessonId) >= 1 && Number(v.lessonId) < cur),
      drillHasRuby
    ));
  }
  const recallAt = out.findIndex(c => c.itemType === "cloze" || c.itemType === "star_scramble");
  if (recallAt > 0) {
    const tmp = out[0];
    out[0] = out[recallAt];
    out[recallAt] = tmp;
  }
  if (out[1] && Number(out[0].lessonId) === Number(out[1].lessonId)) {
    const swap = out.findIndex((c, i) => i > 1 && Number(c.lessonId) !== Number(out[0].lessonId));
    if (swap > 1) {
      const tmp = out[1];
      out[1] = out[swap];
      out[swap] = tmp;
    }
  }
  return out.slice(0, 22);
}

async function finishRun(summary) {
  const durationSeconds = Math.max(0, Math.round((Date.now() - (runStartedAt || Date.now())) / 1000));
  const tier = runKind === "shield_run" ? "shield_run" : "full_run";
  const cardsReviewed = (summary && Array.isArray(summary.results))
    ? summary.results.length
    : (summary && summary.total) || 0;
  try {
    await completeRun({
      completionTier: tier,
      cardsReviewed,
      durationSeconds
    });
  } catch (e) {
    console.warn("[habit] completeRun", e);
  }
  /* Shield skips the combo prompt (spec). */
  if (tier === "full_run") {
    try {
      await onFullRunComplete({ runTier: "full_run" });
    } catch (e) {
      console.warn("[habit] onFullRunComplete", e);
    }
  }
  try { await refreshTodayChrome(); } catch (e) {}
}

export async function beginHabitRun(kind) {
  if (runBusy) return null;
  runBusy = true;
  const shield = kind === "shield_run" || kind === "shield";
  runKind = shield ? "shield_run" : "full_run";
  runStartedAt = Date.now();
  setHabitTab("drill");
  applyHabitChrome("drill");
  try {
    await waitForLegacy(12000);
    seedInventory();
    const session = await startRun(runKind);
    const currentLesson = (session && session.currentLesson) || DEFAULT_HABIT_CONFIG.currentLesson;
    const cards = pinSmartFuriOpener(
      ensureHydratedMix(
        (session && session.items ? session.items : []).map(queueItemToDrill),
        currentLesson
      ),
      currentLesson
    );
    if (!cards.length) {
      paintDrillEmpty(
        runKind,
        shield
          ? "No overdue cards — Shield has nothing to catch. A Full Run still counts today."
          : "Queue is empty (new-card cap or inventory still loading). Try again in a moment."
      );
      return session;
    }
    mountDrill(HABIT_MOUNT_IDS.drill);
    startSession(cards, {
      currentLesson,
      onGrade(rec) {
        const id = rec && (rec.cardId || rec.id);
        if (!id) return;
        const rating = rec.rating;
        try {
          gradeCard(id, rating, { responseMs: rec.responseMs || 0 });
        } catch (e) {
          console.warn("[habit] gradeCard", e);
        }
      },
      onComplete(summary) {
        finishRun(summary);
      }
    });
    return session;
  } catch (e) {
    console.warn("[habit] beginHabitRun", e);
    paintDrillEmpty(runKind, "Could not start the run. Check the console.");
    return null;
  } finally {
    runBusy = false;
  }
}

function goHabit(dest) {
  if (typeof window.goto === "function") {
    window.goto(dest);
    return;
  }
  if (location.hash === dest) {
    tryRoute(dest);
    return;
  }
  location.hash = dest;
}

/**
 * Claim reserved habit hashes. Returns true so legacy route() stops.
 * `#/` and `#/lessons` stay with the classic router.
 */
export function tryRoute(hash) {
  const h = normalizeHash(hash);
  const tab = HASH_TAB[h];
  if (!tab) return false;
  setHabitTab(tab);
  applyHabitChrome(tab);
  if (tab === "reference") {
    if (typeof window.renderHome === "function") {
      try { window.renderHome(); } catch (e) { /* guest home is enough */ }
    }
  }
  if (h === "#/run") {
    beginHabitRun("full_run");
  } else if (h === "#/run/shield") {
    beginHabitRun("shield_run");
  }
  return true;
}

export function getContentAdapters() {
  return {
    lessons: readOnlyLessons(),
    vocab: readOnlyVocab(),
    kanji: readOnlyKanji(),
    verbForms: readOnlyVerbForms(),
    content: readOnlyContent(),
    flaggedOrDerivedLesson: derivedCurrentLesson(),
    habitDefaultLesson: DEFAULT_HABIT_CONFIG.currentLesson
  };
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function waitForLegacy(ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const lessons = readOnlyLessons();
    if (Array.isArray(lessons) && lessons.length) return true;
    await sleep(50);
  }
  return false;
}

function seedInventory() {
  try { rebuildInventory(); } catch (e) { console.warn("[habit] rebuildInventory", e); }
  let seeds = [];
  try { seeds = listFsrsSeeds() || []; } catch (e) { console.warn("[habit] listFsrsSeeds", e); }
  if (seeds.length) {
    inventorySeeded = registerInventory(seeds);
  }
  return inventorySeeded;
}

function syncSfxToggle(enabled) {
  const on = enabled !== false;
  const btn = $("washi-sfx-toggle");
  if (!btn) return;
  btn.setAttribute("aria-pressed", on ? "false" : "true");
  btn.setAttribute("aria-label", on ? "Mute sound effects" : "Unmute sound effects");
  btn.title = on ? "SFX on" : "SFX off";
}

function applySoundPref() {
  const cfg = cacheGet("config", DEFAULT_HABIT_CONFIG) || DEFAULT_HABIT_CONFIG;
  if (typeof cfg.soundEffectsEnabled === "boolean") {
    try { setSoundEnabled(cfg.soundEffectsEnabled); } catch (e) {}
  }
  syncSfxToggle(isSoundEnabled());
}

async function persistSoundPref(enabled) {
  setSoundEnabled(enabled);
  syncSfxToggle(enabled);
  try {
    await setHabitConfig({ soundEffectsEnabled: enabled });
  } catch (e) {
    console.warn("[habit] soundEffectsEnabled", e);
  }
}

function paintHeatmap(heat) {
  const el = $("habit-heatmap");
  if (!el || !heat || !Array.isArray(heat.days)) return;
  const days = heat.days.slice(-7);
  el.innerHTML = days.map(d => {
    if (d.tier === "full_run") return '<i class="on"></i>';
    if (d.tier === "shield_run") return '<i class="shield"></i>';
    return "<i></i>";
  }).join("");
}

async function refreshTodayChrome() {
  let summary = null;
  try { summary = await getTodaySummary(); } catch (e) { return; }
  if (!summary) return;
  const lead = document.querySelector("#habit-today-hero .lead");
  if (lead) {
    const n = summary.fullRunCount;
    const s = summary.shieldRunCount;
    const noun = n === 1 ? "card" : "cards";
    lead.textContent = n
      ? `Today’s Full Run is ${n} ${noun} (60% L1–${Math.max(1, (summary.currentLesson || 43) - 1)} + 40% L${summary.currentLesson || 43}). Shield is ${s} overdue.`
      : "Twenty minutes of interleaved recall, or keep the streak with a three-minute shield.";
  }
  const chips = document.querySelector("#habit-today-hero .washi-meta-row");
  if (chips) {
    const streak = summary.currentStreak || 0;
    const paused = summary.newCardPaused ? " · new cards paused" : "";
    chips.innerHTML = `
      <span class="washi-chip">L${summary.currentLesson || 43} current</span>
      <span class="washi-chip matcha">Full run ${summary.fullRunCount}</span>
      <span class="washi-chip shield">Shield ${summary.shieldRunCount}${paused}</span>
      <span class="washi-chip hanko">Streak ${streak}</span>`;
  }
  const shieldBtn = $("habit-run-shield");
  if (shieldBtn) {
    shieldBtn.disabled = false;
    shieldBtn.title = summary.canShield
      ? "3-minute overdue catch-up"
      : "No overdue cards right now — Shield will say so if you tap it.";
  }
  paintHeatmap(summary.heatmap);
}

function bindRunCtas() {
  if (ctasBound) return;
  ctasBound = true;
  const full = $("habit-run-full");
  const shield = $("habit-run-shield");
  if (full) {
    full.addEventListener("click", e => {
      e.preventDefault();
      e.stopImmediatePropagation();
      goHabit("#/run");
    });
  }
  if (shield) {
    shield.addEventListener("click", e => {
      e.preventDefault();
      e.stopImmediatePropagation();
      goHabit("#/run/shield");
    });
  }
  const nav = $(HABIT_MOUNT_IDS.nav);
  if (nav) {
    nav.addEventListener("click", e => {
      const btn = e.target.closest("[data-habit-tab]");
      if (!btn) return;
      const tab = btn.getAttribute("data-habit-tab");
      const dest = tab === "lessons" ? "#/mastery"
        : tab === "nao" ? "#/nao"
        : tab === "reference" ? "#/reference"
        : "#/today";
      /* Reference on a live legacy hash keeps that address; tryRoute not needed. */
      if (tab === "reference" && /^#\/(lessons|lesson|cards|drill|sweep|resume|verbs|kanji)\b/.test(location.hash || "")) {
        setHabitTab("reference");
        applyHabitChrome("reference");
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      goHabit(dest);
    }, true);
  }
}

function recoverHabitHash() {
  const h = normalizeHash(location.hash);
  if (h === "#/" || h === "#" || h === "") {
    tryRoute("#/today");
    return;
  }
  if (HASH_TAB[h]) tryRoute(h);
}

export async function bootstrap() {
  if (bootstrapped) return window.HabitEngine;
  bootstrapped = true;
  window.addEventListener("keydown", onKeydown);
  onAuthStateChanged(() => {
    refreshTodayChrome();
  });
  try {
    await initFirebaseStore();
  } catch (e) {
    console.warn("[habit] firebase-store init", e);
  }
  applySoundPref();
  window.addEventListener("mnn:habit-sfx", ev => {
    const on = !!(ev && ev.detail && ev.detail.enabled);
    persistSoundPref(on);
  });
  const sfxBtn = $("washi-sfx-toggle");
  if (sfxBtn) {
    sfxBtn.addEventListener("click", () => {
      persistSoundPref(!isSoundEnabled());
    });
  }
  bindRunCtas();
  await waitForLegacy(15000);
  seedInventory();
  try { await initScheduler(); } catch (e) { console.warn("[habit] initScheduler", e); }
  try { await initTutorCompanion(); } catch (e) { console.warn("[habit] initTutorCompanion", e); }
  try { await refreshTodayChrome(); } catch (e) {}
  recoverHabitHash();
  return window.HabitEngine;
}

const api = {
  version: HABIT_VERSION,
  mounts: HABIT_MOUNT_IDS,
  hashes: HABIT_HASHES,
  paths: FIRESTORE_PATHS,
  defaults: DEFAULT_HABIT_CONFIG,
  tryRoute,
  onShortcut,
  getContentAdapters,
  bootstrap,
  beginHabitRun,
  seedInventory
};

window.HabitEngine = api;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { bootstrap(); });
} else {
  bootstrap();
}
