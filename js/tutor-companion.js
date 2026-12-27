/**
 * Habit Engine v2 — Dual Mastery rings, Gap Radar, 14-day Nao-san cycle,
 * 90-second End-of-Run Combo Prompt, 5 Combo Sentences scratchpad,
 * Copy Preply Prep Note, Consolidation Sprint.
 *
 * Exclusive file: this module. Imports Wave 1 `app.js` / `firebase-store.js`
 * only. Does not mutate `users/{uid}` parent fields or `S.lessons.overall`.
 *
 * Wave 3: `import { initTutorCompanion } from "./tutor-companion.js"`.
 */
import {
  DEFAULT_HABIT_CONFIG,
  FIRESTORE_PATHS,
  cacheGet,
  cacheSet,
  enqueueWrite,
  flushPendingWrites,
  getHabitConfig,
  getUid,
  onAuthStateChanged,
  setHabitConfig,
  waitForFirebase
} from "./firebase-store.js";
import { toRuby, formatJapaneseNoOrphan } from "./content-adapter.js";
import {
  computeScheduleState,
  configPatchFromSnapshot,
  formatHudLine,
  lessonRoadmap,
  persistFields,
  formatShortDate,
  addDaysKey,
  SCHEDULE_ANCHOR_KEY,
  parseScheduleAnchor,
  resolvePhase as resolvePhaseDef
} from "./schedule-engine.js";

/** Contract mounts — duplicated so this module never circular-imports app.js. */
const HABIT_MOUNT_IDS = Object.freeze({
  root: "habit-root",
  today: "habit-today",
  lessons: "habit-lessons",
  nao: "habit-nao",
  companion: "habit-companion",
  comboModal: "habit-combo-modal"
});

export const TUTOR_VERSION = "2.2.0";
export const DEFAULT_CURRENT_LESSON = DEFAULT_HABIT_CONFIG.currentLesson; // 43
export const COMBO_TARGET = 5;
export const COMBO_SECONDS = 90;
export const CYCLE_DAYS = 14;
export const DECAY_WINDOW = Object.freeze({ min: 25, max: 42 });

export const CYCLE_PHASES = Object.freeze({
  P1: "p1_mechanics",
  S1: "s1_live",
  P2: "p2_synthesis",
  S2: "s2_live"
});

export const JLPT_THRESHOLDS = Object.freeze({
  reviewFraction: 0.8,
  meanStabilityDays: 14,
  rollingAccuracy: 0.85,
  minSpacedIntervals: 3
});

const COL = FIRESTORE_PATHS.collections;
const STYLE_ID = "mnn-tc-styles";
const EVENT = "mnn:tutor";
const MATCHA = "#059669";
const VERMILION = "#E11D48";
const INDIGO = "#4338CA";
const AMBER = "#D97706";
const RING_R = 18;
const RING_C = 2 * Math.PI * RING_R;

const PHASE_META = {
  [CYCLE_PHASES.P1]: {
    dayStart: 1,
    dayEnd: 6,
    label: "Phase 1 · Mechanics Prep",
    short: "Mechanics",
    hint: "Vocabulary readings, conjugation attachments, Bunkei examples."
  },
  [CYCLE_PHASES.S1]: {
    dayStart: 7,
    dayEnd: 7,
    label: "Phase 2 · Session 1 Live",
    short: "Session 1",
    hint: "10-minute cold-open: two Gap Radar lessons + this week's leeches."
  },
  [CYCLE_PHASES.P2]: {
    dayStart: 8,
    dayEnd: 13,
    label: "Phase 3 · Synthesis & Traps",
    short: "Synthesis",
    hint: "★ Star scrambles, contrastive cloze, End-of-Run Combo Prompt."
  },
  [CYCLE_PHASES.S2]: {
    dayStart: 14,
    dayEnd: 14,
    label: "Phase 4 · Session 2 Live",
    short: "Session 2",
    hint: "5 Combo Sentences + spoken toggles + advance to the next lesson."
  }
};

let inited = false;
let gapRadarOnly = false;
let comboTimer = null;
let comboDeadline = 0;
let comboDraft = null;
let lastFocus = null;
let lessonsRetry = 0;
const boundRoots = new WeakSet();
const masteryMemory = new Map();
const cycleMemory = new Map();

/* ------------------------------------------------------------------ */
/* Tiny DOM / string helpers                                          */
/* ------------------------------------------------------------------ */

function $(id) {
  return document.getElementById(id);
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));
}

function furigana(src) {
  return formatJapaneseNoOrphan(toRuby(src));
}

function nowIso() {
  return new Date().toISOString();
}

function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDaysIso(days, from = new Date()) {
  const d = new Date(from.getTime());
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function lessonKey(lessonId) {
  const n = Number(lessonId);
  return Number.isFinite(n) && n > 0 ? String(n) : "43";
}

function emit(type, detail) {
  const payload = { type, ...(detail || {}) };
  try {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: payload }));
  } catch (e) { /* ignore */ }
  return payload;
}

function uidOrLocal() {
  return getUid() || "local";
}

/* ------------------------------------------------------------------ */
/* Inventory (read-only via MNN_LEGACY / HabitEngine)                 */
/* ------------------------------------------------------------------ */

function adapters() {
  const engine = window.HabitEngine;
  if (engine && typeof engine.getContentAdapters === "function") {
    try { return engine.getContentAdapters() || {}; } catch (e) { /* fall through */ }
  }
  const b = window.MNN_LEGACY;
  return {
    lessons: b && typeof b.getLessons === "function" ? b.getLessons() : [],
    vocab: b && typeof b.getVocab === "function" ? b.getVocab() : {},
    content: b && typeof b.getContent === "function" ? b.getContent() : {},
    habitDefaultLesson: DEFAULT_CURRENT_LESSON
  };
}

export function listLessons() {
  const rows = adapters().lessons || [];
  return Array.isArray(rows) ? rows.slice() : [];
}

export function getLesson(lessonId) {
  const n = Number(lessonId);
  return listLessons().find(row => Number(row.n) === n) || null;
}

function contentPoints(lessonId) {
  const content = adapters().content || {};
  const block = content[lessonId] || content[String(lessonId)];
  return (block && Array.isArray(block.points)) ? block.points : [];
}

function vocabCount(lessonId) {
  const vocab = adapters().vocab || {};
  const block = vocab[lessonId] || vocab[String(lessonId)] || {};
  const v = Array.isArray(block.v) ? block.v.length : 0;
  const p = Array.isArray(block.p) ? block.p.length : 0;
  return v + p;
}

export function expectedItemCount(lessonId) {
  const grammar = Math.max(contentPoints(lessonId).length, (getLesson(lessonId)?.points || []).length);
  return Math.max(1, grammar + vocabCount(lessonId));
}

export function defaultSpokenPatterns(lessonId) {
  const n = Number(lessonId);
  const points = contentPoints(n);
  if (points.length) {
    return points.map((pt, i) => ({
      patternId: `L${n}_gram_${String(i + 1).padStart(2, "0")}`,
      label: pt.short ? `${pt.pattern} (${pt.short})` : String(pt.pattern || `Pattern ${i + 1}`),
      verifiedWithTutor: false,
      verifiedAtIso: null
    }));
  }
  const lesson = getLesson(n);
  const legacy = (lesson && Array.isArray(lesson.points)) ? lesson.points : [];
  if (!legacy.length) {
    return [{
      patternId: `L${n}_gram_01`,
      label: lesson ? lesson.title : `Lesson ${n}`,
      verifiedWithTutor: false,
      verifiedAtIso: null
    }];
  }
  return legacy.map((pair, i) => ({
    patternId: `L${n}_gram_${String(i + 1).padStart(2, "0")}`,
    label: pair[1] ? `${pair[0]} — ${pair[1]}` : String(pair[0] || `Pattern ${i + 1}`),
    verifiedWithTutor: false,
    verifiedAtIso: null
  }));
}

export function patternLabel(lessonId, patternId) {
  const patterns = defaultSpokenPatterns(lessonId);
  const hit = patterns.find(p => p.patternId === patternId);
  if (hit) return hit.label;
  const mastery = masteryMemory.get(lessonKey(lessonId));
  const fromDoc = (mastery?.spokenPatterns || []).find(p => p.patternId === patternId);
  return fromDoc?.label || patternId || "";
}

/* ------------------------------------------------------------------ */
/* Cycle math (pure)                                                  */
/* ------------------------------------------------------------------ */

export function clampCycleDay(day) {
  const n = Math.round(Number(day) || 1);
  if (n < 1) return 1;
  if (n > CYCLE_DAYS) return CYCLE_DAYS;
  return n;
}

export function phaseFromDay(day) {
  const d = clampCycleDay(day);
  if (d <= 6) return CYCLE_PHASES.P1;
  if (d === 7) return CYCLE_PHASES.S1;
  if (d <= 13) return CYCLE_PHASES.P2;
  return CYCLE_PHASES.S2;
}

/** Exact 4-phase names for a cycle day. Display via PHASE_META / PHASE_DEFS. */
export function resolvePhase(cycleDay) {
  return resolvePhaseDef(cycleDay);
}

export function cyclePacingHalf(phaseOrDay) {
  const phase = typeof phaseOrDay === "number" ? phaseFromDay(phaseOrDay) : phaseOrDay;
  return (phase === CYCLE_PHASES.P2 || phase === CYCLE_PHASES.S2) ? "synthesis" : "mechanics";
}

export function isComboPhase(phase) {
  return phase === CYCLE_PHASES.P2 || phase === CYCLE_PHASES.S2;
}

function daysBetweenKeys(fromKey, toKey) {
  if (!fromKey || !toKey || fromKey === toKey) return 0;
  const a = Date.parse(fromKey + "T00:00:00");
  const b = Date.parse(toKey + "T00:00:00");
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86400000));
}

/* ------------------------------------------------------------------ */
/* JLPT readiness (pure over card snapshots)                          */
/* ------------------------------------------------------------------ */

function cardLessonId(card) {
  if (!card) return 0;
  if (Number.isFinite(Number(card.lessonId))) return Number(card.lessonId);
  const id = String(card.cardId || card.id || "");
  const m = id.match(/^L(\d+)/i);
  return m ? Number(m[1]) : 0;
}

function inReviewState(card) {
  const state = String(card?.state || "");
  if (state === "Review" || state === "Relearning") return true;
  return Number(card?.reps || 0) >= JLPT_THRESHOLDS.minSpacedIntervals;
}

export function computeJlptFromCards(lessonId, cards, itemCount) {
  const n = Number(lessonId);
  const pool = (cards || []).filter(c => cardLessonId(c) === n);
  const catalog = Math.max(1, Number(itemCount) || expectedItemCount(n) || 1);
  /* Once FSRS cards exist for a lesson, score against that inventory so
     Worker 5's templates (not every vocab row) gate JLPT readiness. */
  const expected = pool.length > 0 ? pool.length : catalog;
  const reviewed = pool.filter(inReviewState);
  const reviewFraction = Math.min(1, reviewed.length / expected);
  const meanStability = reviewed.length
    ? reviewed.reduce((sum, c) => sum + Number(c.stability || 0), 0) / reviewed.length
    : 0;
  const accuracySamples = pool
    .map(c => {
      if (typeof c.rollingAccuracy === "number") return c.rollingAccuracy;
      const reps = Number(c.reps || 0);
      const lapses = Number(c.lapses || 0);
      const denom = reps + lapses;
      return denom > 0 ? reps / denom : null;
    })
    .filter(v => typeof v === "number");
  const rollingAccuracy = accuracySamples.length
    ? accuracySamples.reduce((a, b) => a + b, 0) / accuracySamples.length
    : 0;
  const matureIntervals = reviewed.filter(c => Number(c.reps || 0) >= JLPT_THRESHOLDS.minSpacedIntervals).length;
  const unlocked = reviewFraction >= JLPT_THRESHOLDS.reviewFraction
    && meanStability >= JLPT_THRESHOLDS.meanStabilityDays
    && rollingAccuracy >= JLPT_THRESHOLDS.rollingAccuracy
    && matureIntervals >= 1;
  return {
    lessonId: n,
    itemCount: expected,
    reviewedCount: reviewed.length,
    reviewFraction,
    jlptMeanStability: meanStability,
    jlptAccuracyRolling: rollingAccuracy,
    jlptReadyUnlocked: unlocked
  };
}

export function spokenProgress(patterns) {
  const list = Array.isArray(patterns) ? patterns : [];
  const verified = list.filter(p => p && p.verifiedWithTutor).length;
  return {
    total: list.length,
    verified,
    fraction: list.length ? verified / list.length : 0,
    allVerified: list.length > 0 && verified === list.length
  };
}

export function isGapRadarLesson(mastery) {
  if (!mastery) return false;
  const spoken = spokenProgress(mastery.spokenPatterns);
  return !!mastery.jlptReadyUnlocked && !spoken.allVerified;
}

export function hankoUnlocked(mastery) {
  if (!mastery) return false;
  return !!mastery.jlptReadyUnlocked && spokenProgress(mastery.spokenPatterns).allVerified;
}

/* ------------------------------------------------------------------ */
/* Persistence (cache + additive subcollections only)                 */
/* ------------------------------------------------------------------ */

function cacheMasteryKey(lessonId) {
  return `mastery:${lessonKey(lessonId)}`;
}

function cacheCycleKey(lessonId) {
  return `tutor:${lessonKey(lessonId)}`;
}

function rememberMastery(doc) {
  if (!doc) return doc;
  const id = lessonKey(doc.lessonId);
  masteryMemory.set(id, doc);
  cacheSet(cacheMasteryKey(id), doc);
  const index = new Set(cacheGet("masteryIndex", []) || []);
  index.add(Number(id));
  cacheSet("masteryIndex", [...index].sort((a, b) => a - b));
  return doc;
}

function rememberCycle(doc) {
  if (!doc) return doc;
  const id = lessonKey(doc.lessonId);
  cycleMemory.set(id, doc);
  cacheSet(cacheCycleKey(id), doc);
  return doc;
}

async function persistSubdoc(collection, id, data) {
  enqueueWrite({ collection, id: String(id), data, merge: true });
  const flushed = await flushPendingWrites();
  return flushed;
}

function blankMastery(lessonId) {
  const n = Number(lessonId);
  return {
    lessonId: n,
    jlptAccuracyRolling: 0,
    jlptMeanStability: 0,
    jlptReadyUnlocked: false,
    spokenPatterns: defaultSpokenPatterns(n),
    hankoSealUnlocked: false
  };
}

function mergeSpoken(existing, generated) {
  const prev = new Map((existing || []).map(p => [p.patternId, p]));
  const byLabel = new Map((existing || []).map(p => [p.label, p]));
  return generated.map(g => {
    const hit = prev.get(g.patternId) || byLabel.get(g.label);
    if (!hit) return g;
    return {
      patternId: g.patternId,
      label: g.label || hit.label,
      verifiedWithTutor: !!hit.verifiedWithTutor,
      verifiedAtIso: hit.verifiedAtIso || null
    };
  });
}

export function normalizeMastery(lessonId, raw) {
  const base = blankMastery(lessonId);
  const src = raw && typeof raw === "object" ? raw : {};
  const spoken = mergeSpoken(src.spokenPatterns, base.spokenPatterns);
  const doc = {
    lessonId: Number(lessonId),
    jlptAccuracyRolling: Number(src.jlptAccuracyRolling || 0),
    jlptMeanStability: Number(src.jlptMeanStability || 0),
    jlptReadyUnlocked: !!src.jlptReadyUnlocked,
    spokenPatterns: spoken,
    hankoSealUnlocked: false
  };
  doc.hankoSealUnlocked = hankoUnlocked(doc);
  return doc;
}

export function blankTutorCycle(lessonId) {
  return {
    lessonId: Number(lessonId),
    comboSentences: [],
    coldOpenOldLessons: []
  };
}

export function normalizeTutorCycle(lessonId, raw) {
  const base = blankTutorCycle(lessonId);
  const src = raw && typeof raw === "object" ? raw : {};
  const combos = Array.isArray(src.comboSentences) ? src.comboSentences : [];
  return {
    lessonId: Number(lessonId),
    comboSentences: combos.slice(0, COMBO_TARGET).map(normalizeCombo),
    coldOpenOldLessons: (src.coldOpenOldLessons || []).map(Number).filter(n => n > 0)
  };
}

export function normalizeCombo(row) {
  const src = row && typeof row === "object" ? row : {};
  return {
    id: String(src.id || newComboId()),
    targetPattern: String(src.targetPattern || ""),
    interleavedOldLesson: Number(src.interleavedOldLesson || 0),
    interleavedOldPattern: String(src.interleavedOldPattern || ""),
    japaneseText: String(src.japaneseText || ""),
    englishText: String(src.englishText || ""),
    tutorCorrectionNote: String(src.tutorCorrectionNote || ""),
    testedLive: !!src.testedLive
  };
}

export function newComboId() {
  return `combo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function readFirestoreDoc(collection, id) {
  const uid = getUid();
  if (!uid) return null;
  const ready = await waitForFirebase(4000);
  if (!ready || !ready.db) return null;
  try {
    const snap = await ready.db.collection("users").doc(uid)
      .collection(collection).doc(String(id)).get();
    return snap && snap.exists ? snap.data() : null;
  } catch (err) {
    return null;
  }
}

async function readFirestoreCollection(collection) {
  const uid = getUid();
  if (!uid) return [];
  const ready = await waitForFirebase(4000);
  if (!ready || !ready.db) return [];
  try {
    const snap = await ready.db.collection("users").doc(uid).collection(collection).get();
    return snap.docs.map(d => d.data());
  } catch (err) {
    return [];
  }
}

export async function loadLessonMastery(lessonId) {
  const id = lessonKey(lessonId);
  const cached = masteryMemory.get(id) || cacheGet(cacheMasteryKey(id), null);
  const remote = await readFirestoreDoc(COL.lessonMastery, id);
  const doc = normalizeMastery(id, remote || cached);
  rememberMastery(doc);
  return doc;
}

export async function saveLessonMastery(doc) {
  const next = normalizeMastery(doc.lessonId, doc);
  next.hankoSealUnlocked = hankoUnlocked(next);
  rememberMastery(next);
  await persistSubdoc(COL.lessonMastery, lessonKey(next.lessonId), next);
  return next;
}

export async function loadTutorCycle(lessonId) {
  const id = lessonKey(lessonId);
  const cached = cycleMemory.get(id) || cacheGet(cacheCycleKey(id), null);
  const remote = await readFirestoreDoc(COL.tutorCycles, id);
  const doc = normalizeTutorCycle(id, remote || cached);
  rememberCycle(doc);
  return doc;
}

export async function saveTutorCycle(doc) {
  const next = normalizeTutorCycle(doc.lessonId, doc);
  rememberCycle(next);
  await persistSubdoc(COL.tutorCycles, lessonKey(next.lessonId), next);
  return next;
}

export async function loadAllMastery() {
  const remote = await readFirestoreCollection(COL.lessonMastery);
  remote.forEach(row => {
    if (row && row.lessonId) rememberMastery(normalizeMastery(row.lessonId, row));
  });
  const index = cacheGet("masteryIndex", []) || [];
  index.forEach(n => {
    const cached = cacheGet(cacheMasteryKey(n), null);
    if (cached) rememberMastery(normalizeMastery(n, cached));
  });
  listLessons().forEach(row => {
    const id = lessonKey(row.n);
    if (!masteryMemory.has(id)) rememberMastery(normalizeMastery(id, cacheGet(cacheMasteryKey(id), null)));
  });
  if (!listLessons().length) {
    for (let n = 1; n <= 50; n++) {
      const id = String(n);
      if (!masteryMemory.has(id)) {
        const cached = cacheGet(cacheMasteryKey(id), null);
        if (cached) rememberMastery(normalizeMastery(id, cached));
      }
    }
  }
  return [...masteryMemory.values()].sort((a, b) => a.lessonId - b.lessonId);
}

function listCachedFsrsCards() {
  const out = [];
  const prefix = "mnn-habit-v1:card:";
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      try {
        const row = JSON.parse(localStorage.getItem(key));
        if (row) out.push(row);
      } catch (e) { /* skip bad json */ }
    }
  } catch (e) { /* private mode */ }
  return out;
}

/* ------------------------------------------------------------------ */
/* Config / cycle state                                               */
/* ------------------------------------------------------------------ */

function defaultCycleFields() {
  const today = localDateKey();
  return {
    currentLesson: DEFAULT_CURRENT_LESSON,
    cycleDay: 1,
    cyclePhase: CYCLE_PHASES.P1,
    cycleAnchorDate: today,
    lastCycleTickDate: today,
    nextSessionIso: addDaysIso(6),
    consolidationMode: false,
    consolidationStartedIso: "",
    consolidationEndsIso: "",
    dailyNewCardCap: DEFAULT_HABIT_CONFIG.dailyNewCardCap,
    anchorLesson: DEFAULT_CURRENT_LESSON,
    anchorStartDate: today,
    sprintOffsetDays: 0,
    sprintLessons: [],
    frozenLesson: null,
    frozenCycleDay: null
  };
}

function readScheduleAnchorV1() {
  try {
    return parseScheduleAnchor(localStorage.getItem(SCHEDULE_ANCHOR_KEY));
  } catch (e) {
    return parseScheduleAnchor(null);
  }
}

function writeScheduleAnchorV1(fields) {
  try {
    localStorage.setItem(SCHEDULE_ANCHOR_KEY, JSON.stringify(persistFields(fields)));
  } catch (e) { /* private mode */ }
}

export async function loadCycleConfig() {
  const stored = await getHabitConfig();
  const raw = cacheGet("config", null);
  const localAnchor = readScheduleAnchorV1();
  const rawAnchor = Number(raw && raw.anchorLesson);
  const hasRawAnchor = Number.isFinite(rawAnchor) && rawAnchor >= 1;
  const base = {
    ...defaultCycleFields(),
    ...localAnchor,
    ...(stored || {}),
    ...(hasRawAnchor ? {} : { anchorLesson: localAnchor.anchorLesson || DEFAULT_CURRENT_LESSON })
  };
  const snap = computeScheduleState(base);
  const patch = configPatchFromSnapshot(snap);
  const next = { ...base, ...patch, schedule: snap };
  const keys = [
    "currentLesson", "cycleDay", "cyclePhase", "anchorLesson",
    "anchorStartDate", "sprintOffsetDays", "sprintLessons", "nextSessionIso", "lastCycleTickDate"
  ];
  const changed = keys.some(k => String(next[k] ?? "") !== String(base[k] ?? ""));
  if (changed) {
    await setHabitConfig(patch);
  }
  writeScheduleAnchorV1(snap);
  return next;
}

export async function getCurrentLessonNumber() {
  const cfg = await getHabitConfig();
  return Number(cfg?.currentLesson) || DEFAULT_CURRENT_LESSON;
}

export async function setCycleDay(day, extra = {}) {
  const cfg = await loadCycleConfig();
  const nextDay = clampCycleDay(day);
  const today = localDateKey();
  const cycleStart = addDaysKey(today, 1 - nextDay);
  const lessonGap = (Number(cfg.currentLesson) - Number(cfg.anchorLesson)) * CYCLE_DAYS;
  const anchorStartDate = addDaysKey(cycleStart, -(lessonGap + (Number(cfg.sprintOffsetDays) || 0)));
  await setHabitConfig({
    anchorStartDate,
    lastCycleTickDate: today,
    ...extra
  });
  const synced = await loadCycleConfig();
  emit("cycle-changed", {
    cycleDay: synced.cycleDay,
    cyclePhase: synced.cyclePhase,
    config: synced
  });
  return synced;
}

export async function saveScheduleAnchor({ anchorLesson, anchorStartDate, sprintOffsetDays, sprintLessons } = {}) {
  const cfg = await getHabitConfig();
  const persist = persistFields({
    anchorLesson: anchorLesson ?? cfg.anchorLesson,
    anchorStartDate: anchorStartDate ?? cfg.anchorStartDate,
    sprintOffsetDays: sprintOffsetDays ?? cfg.sprintOffsetDays ?? 0,
    sprintLessons: sprintLessons ?? cfg.sprintLessons ?? []
  });
  await setHabitConfig({
    ...persist,
    consolidationMode: (persist.sprintLessons || []).length > 0,
    frozenLesson: null,
    frozenCycleDay: null
  });
  writeScheduleAnchorV1(persist);
  const synced = await loadCycleConfig();
  emit("cycle-changed", {
    cycleDay: synced.cycleDay,
    cyclePhase: synced.cyclePhase,
    config: synced
  });
  await refreshAll();
  return synced;
}

export async function toggleConsolidationSprint(force) {
  const cfg = await loadCycleConfig();
  const snap = computeScheduleState(cfg);
  const lesson = snap.currentLesson;
  const set = new Set((cfg.sprintLessons || []).map(Number));
  const on = typeof force === "boolean" ? force : !set.has(lesson);
  if (on) set.add(lesson);
  else set.delete(lesson);
  const sprintLessons = [...set].filter((n) => n >= 1 && n <= 50);
  const patch = on
    ? {
      consolidationMode: true,
      consolidationStartedIso: nowIso(),
      consolidationEndsIso: addDaysIso(CYCLE_DAYS),
      dailyNewCardCap: 0,
      sprintLessons,
      sprintOffsetDays: CYCLE_DAYS,
      frozenLesson: snap.currentLesson,
      frozenCycleDay: snap.cycleDay
    }
    : {
      consolidationMode: sprintLessons.length > 0,
      consolidationStartedIso: "",
      consolidationEndsIso: "",
      dailyNewCardCap: DEFAULT_HABIT_CONFIG.dailyNewCardCap,
      sprintLessons,
      sprintOffsetDays: sprintLessons.length ? CYCLE_DAYS : 0,
      frozenLesson: null,
      frozenCycleDay: null
    };
  await setHabitConfig(patch);
  const next = await loadCycleConfig();
  emit("consolidation-changed", { consolidationMode: on, config: next });
  await refreshNaoAndCompanion();
  try {
    window.dispatchEvent(new CustomEvent("mnn:schedule", { detail: { config: next } }));
  } catch (e) { /* ignore */ }
  return next;
}

export async function advanceToNextLesson() {
  const cfg = await loadCycleConfig();
  if (cfg.consolidationMode) {
    return { ok: false, reason: "consolidation", config: cfg };
  }
  const current = Number(cfg.currentLesson) || DEFAULT_CURRENT_LESSON;
  if (current >= 50) {
    return { ok: false, reason: "complete", config: cfg };
  }
  const nextLesson = current + 1;
  await setHabitConfig({
    anchorLesson: nextLesson,
    anchorStartDate: localDateKey(),
    sprintOffsetDays: Number(cfg.sprintOffsetDays) || 0,
    currentLesson: nextLesson,
    cycleDay: 1,
    cyclePhase: CYCLE_PHASES.P1,
    cycleAnchorDate: localDateKey(),
    lastCycleTickDate: localDateKey(),
    frozenLesson: null,
    frozenCycleDay: null
  });
  const next = await loadCycleConfig();
  await loadLessonMastery(nextLesson);
  await loadTutorCycle(nextLesson);
  emit("lesson-advanced", { from: current, to: nextLesson, config: next });
  await refreshAll();
  return { ok: true, from: current, to: nextLesson, config: next };
}

/* ------------------------------------------------------------------ */
/* Gap Radar / spoken / hanko                                         */
/* ------------------------------------------------------------------ */

function schedulerInventory() {
  const sched = window.HabitScheduler;
  if (!sched) return [];
  try {
    if (typeof sched.getInventory === "function") return sched.getInventory() || [];
  } catch (e) { /* Worker 2 not mounted */ }
  return [];
}

function schedulerLessonStats(lessonId) {
  const fn = window.HabitScheduler && window.HabitScheduler.lessonFsrsStats;
  if (typeof fn !== "function") return null;
  try { return fn(lessonId); } catch (e) { return null; }
}

export async function applyFsrsSnapshot(cards) {
  const list = (Array.isArray(cards) && cards.length)
    ? cards
    : (listCachedFsrsCards().length ? listCachedFsrsCards() : schedulerInventory());
  const byLesson = new Map();
  list.forEach(card => {
    const n = cardLessonId(card);
    if (!n) return;
    if (!byLesson.has(n)) byLesson.set(n, []);
    byLesson.get(n).push(card);
  });
  const updated = [];
  for (const [n, group] of byLesson) {
    const mastery = await loadLessonMastery(n);
    const stats = computeJlptFromCards(n, group, expectedItemCount(n));
    const hint = schedulerLessonStats(n);
    const next = {
      ...mastery,
      jlptAccuracyRolling: stats.jlptAccuracyRolling,
      jlptMeanStability: hint?.meanStability || stats.jlptMeanStability,
      jlptReadyUnlocked: stats.jlptReadyUnlocked || !!(hint && hint.jlptReadyHint && (stats.jlptAccuracyRolling >= JLPT_THRESHOLDS.rollingAccuracy || stats.jlptAccuracyRolling === 0))
    };
    if (hint && hint.jlptReadyHint && !stats.jlptAccuracyRolling) {
      next.jlptAccuracyRolling = JLPT_THRESHOLDS.rollingAccuracy;
    }
    const wasHanko = !!mastery.hankoSealUnlocked;
    next.hankoSealUnlocked = hankoUnlocked(next);
    await saveLessonMastery(next);
    if (next.hankoSealUnlocked && !wasHanko) emit("hanko-unlocked", { lessonId: n });
    updated.push(next);
  }
  if (window.HabitScheduler && typeof window.HabitScheduler.lessonFsrsStats === "function") {
    const seen = new Set(updated.map(u => u.lessonId));
    for (let n = 1; n <= 50; n++) {
      if (seen.has(n)) continue;
      const hint = schedulerLessonStats(n);
      if (!hint || !hint.total) continue;
      const mastery = await loadLessonMastery(n);
      const wasHanko = !!mastery.hankoSealUnlocked;
      mastery.jlptMeanStability = hint.meanStability || 0;
      mastery.jlptReadyUnlocked = !!hint.jlptReadyHint;
      if (hint.jlptReadyHint && !mastery.jlptAccuracyRolling) {
        mastery.jlptAccuracyRolling = JLPT_THRESHOLDS.rollingAccuracy;
      }
      mastery.hankoSealUnlocked = hankoUnlocked(mastery);
      await saveLessonMastery(mastery);
      if (mastery.hankoSealUnlocked && !wasHanko) emit("hanko-unlocked", { lessonId: n });
      updated.push(mastery);
    }
  }
  return updated;
}

export async function setSpokenVerified(lessonId, patternId, verified) {
  const mastery = await loadLessonMastery(lessonId);
  const wasHanko = !!mastery.hankoSealUnlocked;
  mastery.spokenPatterns = (mastery.spokenPatterns || []).map(p => {
    if (p.patternId !== patternId) return p;
    return {
      ...p,
      verifiedWithTutor: !!verified,
      verifiedAtIso: verified ? nowIso() : null
    };
  });
  mastery.hankoSealUnlocked = hankoUnlocked(mastery);
  await saveLessonMastery(mastery);
  if (mastery.hankoSealUnlocked && !wasHanko) {
    emit("hanko-unlocked", { lessonId: Number(lessonId) });
  }
  emit("spoken-toggled", { lessonId: Number(lessonId), patternId, verified: !!verified });
  await paintLessons();
  await refreshNaoAndCompanion();
  return mastery;
}

export function getGapRadarLessons(all) {
  const rows = all || [...masteryMemory.values()];
  return rows.filter(isGapRadarLesson).sort((a, b) => a.lessonId - b.lessonId);
}

export function setGapRadarFilter(on) {
  gapRadarOnly = !!on;
  emit("gap-radar-filter", { on: gapRadarOnly });
  paintLessons();
  return gapRadarOnly;
}

export function getGapRadarFilter() {
  return gapRadarOnly;
}

export function pickDecayingLesson(currentLesson, masteryRows) {
  const current = Number(currentLesson) || DEFAULT_CURRENT_LESSON;
  const lo = current > DECAY_WINDOW.min ? DECAY_WINDOW.min : 1;
  const hi = Math.min(DECAY_WINDOW.max, current - 1);
  const rows = (masteryRows || [...masteryMemory.values()])
    .filter(m => m.lessonId >= lo && m.lessonId <= hi);
  const radar = rows.filter(isGapRadarLesson);
  const pool = radar.length ? radar : rows.slice().sort((a, b) =>
    Number(a.jlptMeanStability || 0) - Number(b.jlptMeanStability || 0));
  if (pool.length) return pool[0].lessonId;
  if (hi >= lo) return hi;
  return Math.max(1, current - 1);
}

export function pickColdOpenLessons(currentLesson, masteryRows) {
  const radar = getGapRadarLessons(masteryRows)
    .filter(m => m.lessonId < Number(currentLesson));
  const ids = radar.slice(0, 2).map(m => m.lessonId);
  if (ids.length >= 2) return ids;
  const extra = pickDecayingLesson(currentLesson, masteryRows);
  if (extra && !ids.includes(extra)) ids.push(extra);
  if (ids.length < 2) {
    const fallback = Math.max(1, Number(currentLesson) - 2);
    if (!ids.includes(fallback)) ids.push(fallback);
  }
  return ids.slice(0, 2);
}

function listLeeches() {
  return listCachedFsrsCards().filter(c => c && c.isLeech);
}

/* ------------------------------------------------------------------ */
/* Combo sentences / Preply note                                      */
/* ------------------------------------------------------------------ */

export function formatPreplyNote(cycle, lessonId, cfg) {
  const n = Number(lessonId);
  const lesson = getLesson(n);
  const title = lesson ? `L${String(n).padStart(2, "0")} ${lesson.title}` : `Lesson ${n}`;
  const phase = PHASE_META[cfg?.cyclePhase] || PHASE_META[CYCLE_PHASES.P1];
  const lines = [
    `直人先生へ — Preply Prep Note`,
    title,
    `Cycle: ${phase.label} (Day ${clampCycleDay(cfg?.cycleDay || 1)}/14)`,
    ""
  ];
  const combos = (cycle?.comboSentences || []);
  if (!combos.length) {
    lines.push("(No combo sentences saved yet.)");
  } else {
    combos.forEach((row, i) => {
      lines.push(`${i + 1}. ${row.japaneseText || "(no Japanese yet)"}`);
      if (row.englishText) lines.push(`   EN: ${row.englishText}`);
      lines.push(`   Patterns: ${row.targetPattern || "—"} + L${row.interleavedOldLesson || "?"} ${row.interleavedOldPattern || ""}`.trim());
      if (row.tutorCorrectionNote) lines.push(`   Note: ${row.tutorCorrectionNote}`);
      lines.push(`   Live: ${row.testedLive ? "済" : "☐"}`);
      lines.push("");
    });
  }
  if (cfg?.consolidationMode) {
    lines.push("Consolidation sprint — no new lesson; interleaved N4 + spoken prompts.");
    lines.push(buildConsolidationBrief(cfg, getGapRadarLessons()));
  }
  return lines.join("\n").trim() + "\n";
}

export function buildConsolidationBrief(cfg, radar) {
  const current = Number(cfg?.currentLesson) || DEFAULT_CURRENT_LESSON;
  const missing = (radar || []).map(m => `L${m.lessonId}`).join(", ") || "none";
  return [
    `Free-conversation target brief for 直人先生`,
    `Keep to Lessons 1–${current}. No new grammar.`,
    `Spoken gaps (JLPT ready / needs live speech): ${missing}.`,
    `Daily new FSRS intake is 0 for 14 days.`
  ].join("\n");
}

export async function addComboSentence(partial) {
  const cfg = await loadCycleConfig();
  const lessonId = Number(partial?.lessonId || cfg.currentLesson);
  const cycle = await loadTutorCycle(lessonId);
  if (cycle.comboSentences.length >= COMBO_TARGET && !partial?.replaceId) {
    return { ok: false, reason: "full", cycle };
  }
  const row = normalizeCombo({
    id: partial?.replaceId || newComboId(),
    targetPattern: partial?.targetPattern,
    interleavedOldLesson: partial?.interleavedOldLesson,
    interleavedOldPattern: partial?.interleavedOldPattern,
    japaneseText: partial?.japaneseText,
    englishText: partial?.englishText,
    tutorCorrectionNote: partial?.tutorCorrectionNote,
    testedLive: partial?.testedLive
  });
  if (partial?.replaceId) {
    cycle.comboSentences = cycle.comboSentences.map(c => c.id === partial.replaceId ? row : c);
  } else {
    cycle.comboSentences = [...cycle.comboSentences, row].slice(0, COMBO_TARGET);
  }
  await saveTutorCycle(cycle);
  emit("combo-saved", { lessonId, combo: row });
  await refreshNaoAndCompanion();
  return { ok: true, cycle, combo: row };
}

export async function updateComboSentence(lessonId, comboId, patch) {
  const cycle = await loadTutorCycle(lessonId);
  cycle.comboSentences = cycle.comboSentences.map(row =>
    row.id === comboId ? normalizeCombo({ ...row, ...patch, id: row.id }) : row);
  await saveTutorCycle(cycle);
  await refreshNaoAndCompanion();
  return cycle;
}

export async function removeComboSentence(lessonId, comboId) {
  const cycle = await loadTutorCycle(lessonId);
  cycle.comboSentences = cycle.comboSentences.filter(row => row.id !== comboId);
  await saveTutorCycle(cycle);
  await refreshNaoAndCompanion();
  return cycle;
}

export async function copyPreplyPrepNote(lessonId) {
  const cfg = await loadCycleConfig();
  const n = Number(lessonId || cfg.currentLesson);
  const cycle = await loadTutorCycle(n);
  const note = formatPreplyNote(cycle, n, cfg);
  const ok = await copyText(note);
  emit("preply-copied", { ok, lessonId: n });
  return { ok, note };
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* fall through */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Combo prompt modal                                                 */
/* ------------------------------------------------------------------ */

export function pickComboPair(currentLesson, masteryRows) {
  const n = Number(currentLesson) || DEFAULT_CURRENT_LESSON;
  const currentPatterns = defaultSpokenPatterns(n);
  const oldId = pickDecayingLesson(n, masteryRows);
  const oldPatterns = defaultSpokenPatterns(oldId);
  return {
    currentLesson: n,
    targetPattern: currentPatterns[0]?.label || `L${n}`,
    targetPatternId: currentPatterns[0]?.patternId || `L${n}_gram_01`,
    interleavedOldLesson: oldId,
    interleavedOldPattern: oldPatterns[0]?.label || `L${oldId}`,
    interleavedOldPatternId: oldPatterns[0]?.patternId || `L${oldId}_gram_01`
  };
}

export function shouldOpenComboPrompt({ runTier, cyclePhase } = {}) {
  if (runTier && runTier !== "full_run") return false;
  return isComboPhase(cyclePhase);
}

export async function onFullRunComplete({ runTier = "full_run" } = {}) {
  const cfg = await loadCycleConfig();
  if (!shouldOpenComboPrompt({ runTier, cyclePhase: cfg.cyclePhase })) {
    return { opened: false, reason: cfg.cyclePhase };
  }
  return openComboPrompt();
}

export async function openComboPrompt(opts = {}) {
  const cfg = await loadCycleConfig();
  const pair = { ...pickComboPair(cfg.currentLesson), ...(opts.pair || opts) };
  comboDraft = {
    ...pair,
    japaneseText: opts.japaneseText || "",
    englishText: opts.englishText || "",
    seconds: Number(opts.seconds) > 0 ? Number(opts.seconds) : COMBO_SECONDS
  };
  paintComboModal(comboDraft);
  const modal = $(HABIT_MOUNT_IDS.comboModal);
  if (modal) {
    lastFocus = document.activeElement;
    modal.hidden = false;
    modal.removeAttribute("hidden");
    const input = modal.querySelector("[data-combo-jp]");
    if (input) input.focus();
  }
  startComboTimer(comboDraft.seconds);
  emit("combo-opened", { draft: comboDraft });
  return { opened: true, draft: comboDraft };
}

export function closeComboPrompt() {
  stopComboTimer();
  const modal = $(HABIT_MOUNT_IDS.comboModal);
  if (modal) {
    modal.hidden = true;
    modal.setAttribute("hidden", "");
  }
  comboDraft = null;
  if (lastFocus && typeof lastFocus.focus === "function") {
    try { lastFocus.focus(); } catch (e) { /* ignore */ }
  }
  emit("combo-closed", {});
}

function startComboTimer(seconds) {
  stopComboTimer();
  comboDeadline = Date.now() + seconds * 1000;
  tickComboTimer();
  comboTimer = setInterval(tickComboTimer, 200);
}

function stopComboTimer() {
  if (comboTimer) {
    clearInterval(comboTimer);
    comboTimer = null;
  }
}

function tickComboTimer() {
  const modal = $(HABIT_MOUNT_IDS.comboModal);
  if (!modal || modal.hidden) {
    stopComboTimer();
    return;
  }
  const remain = Math.max(0, comboDeadline - Date.now());
  const total = (comboDraft?.seconds || COMBO_SECONDS) * 1000;
  const frac = total ? remain / total : 0;
  const label = modal.querySelector("[data-combo-time]");
  const ring = modal.querySelector("[data-combo-ring]");
  if (label) label.textContent = (remain / 1000).toFixed(1) + "s";
  if (ring) ring.setAttribute("stroke-dashoffset", String((1 - frac) * RING_C));
  if (remain <= 0) {
    stopComboTimer();
    modal.classList.add("mnn-tc-timeout");
    const hint = modal.querySelector("[data-combo-timeout]");
    if (hint) hint.hidden = false;
  }
}

async function submitComboFromModal() {
  const modal = $(HABIT_MOUNT_IDS.comboModal);
  if (!modal || !comboDraft) return;
  const jp = modal.querySelector("[data-combo-jp]");
  const en = modal.querySelector("[data-combo-en]");
  const japaneseText = (jp && jp.value || "").trim();
  if (!japaneseText) {
    if (jp) jp.focus();
    return;
  }
  const result = await addComboSentence({
    lessonId: comboDraft.currentLesson,
    targetPattern: comboDraft.targetPattern,
    interleavedOldLesson: comboDraft.interleavedOldLesson,
    interleavedOldPattern: comboDraft.interleavedOldPattern,
    japaneseText,
    englishText: (en && en.value || "").trim()
  });
  if (!result.ok && result.reason === "full") {
    const warn = modal.querySelector("[data-combo-full]");
    if (warn) warn.hidden = false;
    return;
  }
  closeComboPrompt();
}

function startDictation(textarea) {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor || !textarea) return false;
  try {
    const rec = new Ctor();
    rec.lang = "ja-JP";
    rec.interimResults = false;
    rec.onresult = ev => {
      const said = ev.results?.[0]?.[0]?.transcript || "";
      if (said) textarea.value = (textarea.value ? textarea.value + " " : "") + said;
    };
    rec.start();
    return true;
  } catch (e) {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Markup                                                             */
/* ------------------------------------------------------------------ */

function ringSvg(fraction, color, label) {
  const pct = Math.max(0, Math.min(1, Number(fraction) || 0));
  const offset = RING_C * (1 - pct);
  return `<svg class="mnn-tc-ring" viewBox="0 0 48 48" role="img" aria-label="${esc(label)} ${Math.round(pct * 100)}%">
    <circle class="mnn-tc-ring-track" cx="24" cy="24" r="${RING_R}" fill="none" stroke-width="4"></circle>
    <circle class="mnn-tc-ring-arc hd-ring-fg" cx="24" cy="24" r="${RING_R}" fill="none" stroke="${esc(color)}"
      stroke-width="4" stroke-linecap="round" stroke-dasharray="${RING_C.toFixed(3)}"
      stroke-dashoffset="${offset.toFixed(3)}" transform="rotate(-90 24 24)"></circle>
  </svg>`;
}

export function dualMasteryMarkup(mastery) {
  const m = mastery || blankMastery(DEFAULT_CURRENT_LESSON);
  const spoken = spokenProgress(m.spokenPatterns);
  const jlptFrac = m.jlptReadyUnlocked ? 1 : Math.max(0, Math.min(0.92, Number(m.jlptMeanStability || 0) / JLPT_THRESHOLDS.meanStabilityDays));
  const hanko = hankoUnlocked(m);
  return `<div class="mnn-tc-rings" data-lesson-id="${m.lessonId}" data-hanko="${hanko ? "1" : "0"}">
    <div class="mnn-tc-ring-wrap" data-ready="${m.jlptReadyUnlocked ? "1" : "0"}">
      ${ringSvg(jlptFrac, MATCHA, "JLPT Readiness")}
      <span class="mnn-tc-ring-label">JLPT</span>
    </div>
    <div class="mnn-tc-ring-wrap" data-spoken="${spoken.allVerified ? "1" : "0"}">
      ${ringSvg(spoken.fraction, VERMILION, "Spoken Deployment")}
      <span class="mnn-tc-ring-label">Spoken</span>
    </div>
    <div class="mnn-tc-hanko${hanko ? " is-on" : ""}" aria-hidden="${hanko ? "false" : "true"}">済</div>
  </div>`;
}

function cycleBarMarkup(cfg) {
  const day = clampCycleDay(cfg?.cycleDay || 1);
  const phase = phaseFromDay(day);
  const meta = PHASE_META[phase];
  const ticks = Array.from({ length: CYCLE_DAYS }, (_, i) => {
    const d = i + 1;
    const ph = phaseFromDay(d);
    const current = d === day ? " is-current" : "";
    const done = d < day ? " is-done" : "";
    return `<li class="mnn-tc-tick mnn-tc-tick-${ph}${current}${done}" data-day="${d}" title="Day ${d}"></li>`;
  }).join("");
  return `<div class="mnn-tc-cycle" data-phase="${esc(phase)}" data-day="${day}">
    <div class="mnn-tc-cycle-head">
      <p class="mnn-tc-kicker">14-day Nao-san cycle</p>
      <h3>${esc(meta.label)}</h3>
      <p class="mnn-tc-hint">${esc(meta.hint)}</p>
    </div>
    <ol class="mnn-tc-ticks" aria-label="Cycle day ${day} of 14">${ticks}</ol>
    <p class="mnn-tc-day">Day ${day} / ${CYCLE_DAYS}</p>
  </div>`;
}

function spokenListMarkup(mastery) {
  const rows = (mastery?.spokenPatterns || []).map(p => {
    const on = p.verifiedWithTutor;
    return `<label class="mnn-tc-check">
      <input type="checkbox" data-spoken-toggle="${esc(p.patternId)}" ${on ? "checked" : ""}>
      <span>${furigana(p.label)}</span>
      ${on ? `<time datetime="${esc(p.verifiedAtIso || "")}">済</time>` : ""}
    </label>`;
  }).join("");
  return `<div class="mnn-tc-spoken" data-lesson-id="${mastery.lessonId}">
    <h4>Tutor-verified spoken deployment</h4>
    <p class="mnn-tc-hint">Drills fill the matcha JLPT ring only. Vermilion 済 is Nao-san’s live checkoff.</p>
    ${rows || "<p class='mnn-tc-empty'>No patterns found for this lesson.</p>"}
  </div>`;
}

function comboListMarkup(cycle) {
  const rows = (cycle?.comboSentences || []).map((row, i) => `<article class="mnn-tc-combo" data-combo-id="${esc(row.id)}">
    <header><span>${i + 1} / ${COMBO_TARGET}</span>
      <label class="mnn-tc-mini"><input type="checkbox" data-combo-live="${esc(row.id)}" ${row.testedLive ? "checked" : ""}> Live</label>
    </header>
    <p class="mnn-tc-jp">${furigana(row.japaneseText)}</p>
    ${row.englishText ? `<p class="mnn-tc-en">${esc(row.englishText)}</p>` : ""}
    <p class="mnn-tc-meta">L${cycle.lessonId} ${esc(row.targetPattern)} · L${row.interleavedOldLesson} ${esc(row.interleavedOldPattern)}</p>
  </article>`).join("");
  return `<div class="mnn-tc-combos">
    <div class="mnn-tc-combos-head">
      <h4>5 Combo Sentences</h4>
      <button type="button" class="mnn-tc-btn" data-action="copy-preply">Copy Preply Prep Note</button>
    </div>
    ${rows || `<p class="mnn-tc-empty">None yet. Finish a Full Run in Phase 3 · Synthesis & Traps to capture one in 90 seconds.</p>`}
  </div>`;
}

function coldOpenMarkup(cfg, cycle, radar) {
  if (cfg.cyclePhase !== CYCLE_PHASES.S1) return "";
  const ids = (cycle.coldOpenOldLessons && cycle.coldOpenOldLessons.length)
    ? cycle.coldOpenOldLessons
    : pickColdOpenLessons(cfg.currentLesson, radar);
  const leeches = listLeeches().slice(0, 6);
  const lessonBits = ids.map(id => {
    const lesson = getLesson(id);
    return `<li>L${id} ${esc(lesson?.title || "")}</li>`;
  }).join("");
  const leechBits = leeches.length
    ? leeches.map(c => `<li>${esc(c.cardId || c.id || "leech")} (L${cardLessonId(c)})</li>`).join("")
    : "<li>No FSRS leeches cached this week.</li>";
  return `<section class="mnn-tc-card mnn-tc-cold">
    <h4>10-minute Cold-Open Card</h4>
    <p>Bring two decaying Gap Radar lessons plus this week’s leeches.</p>
    <ul>${lessonBits}</ul>
    <h5>Leeches</h5>
    <ul>${leechBits}</ul>
  </section>`;
}

function sessionTwoMarkup(cfg) {
  if (cfg.cyclePhase !== CYCLE_PHASES.S2) return "";
  const snap = cfg.schedule || computeScheduleState(cfg);
  const next = Math.min(50, (Number(cfg.currentLesson) || DEFAULT_CURRENT_LESSON) + 1);
  const blocked = cfg.consolidationMode || Number(cfg.currentLesson) >= 50;
  const nextStart = blocked ? "" : addDaysKey(snap.cycleStartDate, CYCLE_DAYS);
  return `<section class="mnn-tc-card">
    <h4>Session 2 live</h4>
    <p>Walk the combo list with 直人先生, then stamp spoken patterns that landed unprompted.</p>
    ${nextStart ? `<p class="mnn-tc-hint">L${next} starts ${esc(formatShortDate(nextStart))} unless you re-anchor today.</p>` : ""}
    <button type="button" class="mnn-tc-btn mnn-tc-btn-primary" data-action="advance-lesson" ${blocked ? "disabled" : ""}>
      Re-anchor at Lesson ${next} today
    </button>
    ${cfg.consolidationMode ? "<p class='mnn-tc-hint'>Consolidation sprint pauses new-lesson advancement.</p>" : ""}
  </section>`;
}

function consolidationMarkup(cfg, radar) {
  const recommended = Number(cfg.currentLesson) >= 46;
  const on = !!cfg.consolidationMode;
  return `<section class="mnn-tc-card mnn-tc-consol">
    <div class="mnn-tc-consol-head">
      <h4>Consolidation Sprint</h4>
      <label class="mnn-tc-switch">
        <input type="checkbox" class="nao-sprint-btn" data-action="toggle-consolidation-check" ${on ? "checked" : ""}>
        <span>${on ? "On · 14-day review" : "Off"}</span>
      </label>
      <button type="button" class="mnn-tc-btn nao-sprint-btn" data-action="toggle-consolidation">${on ? "End +14d Sprint" : "Pause Current Lesson (+14d Consolidation Sprint)"}</button>
    </div>
    <p class="mnn-tc-hint">${recommended ? "Recommended after Lesson 46 and Lesson 50." : "Locks new-lesson intake (daily new cap 0) and builds a Nao-san free-talk brief."}</p>
    ${on ? `<pre class="mnn-tc-brief">${esc(buildConsolidationBrief(cfg, radar))}</pre>` : ""}
  </section>`;
}

function lessonsToolbarMarkup() {
  return `<div class="mnn-tc-toolbar">
    <h3>Lessons · Dual Mastery</h3>
    <div class="mnn-tc-pills" role="group" aria-label="Gap Radar">
      <button type="button" class="mnn-tc-pill${!gapRadarOnly ? " is-on" : ""}" data-radar="off">All</button>
      <button type="button" class="mnn-tc-pill${gapRadarOnly ? " is-on" : ""}" data-radar="on">JLPT Ready / Needs Live Speech</button>
    </div>
  </div>`;
}

function lessonCardMarkup(lesson, mastery) {
  const m = mastery || blankMastery(lesson.n);
  const radar = isGapRadarLesson(m);
  const hide = gapRadarOnly && !radar;
  return `<article class="mnn-tc-lesson${hide ? " is-hidden" : ""}" data-lesson-id="${lesson.n}" data-gap="${radar ? "1" : "0"}">
    <header>
      <span class="mnn-tc-ln">L${String(lesson.n).padStart(2, "0")}</span>
      <h4>${esc(lesson.title)}</h4>
    </header>
    <p class="mnn-tc-jp mastery-example-jp">${furigana(lesson.jp || "")}</p>
    ${dualMasteryMarkup(m)}
    ${m.hankoSealUnlocked ? `<p class="mnn-tc-seal">Hanko 済 unlocked</p>` : radar ? `<p class="mnn-tc-gap">Needs live speech</p>` : ""}
  </article>`;
}

function companionMarkup(cfg, mastery, cycle) {
  return `<div class="mnn-tc-companion mnn-tc-dialogue" data-lesson-id="${cfg.currentLesson}">
    ${cycleBarMarkup(cfg)}
    ${dualMasteryMarkup(mastery)}
    ${spokenListMarkup(mastery)}
    ${comboListMarkup(cycle)}
    <button type="button" class="mnn-tc-btn" data-action="open-combo">Open Combo Prompt</button>
  </div>`;
}

function phaseSwitcherMarkup(cfg) {
  const snap = cfg.schedule || computeScheduleState(cfg);
  const ranges = snap.phaseRanges || [];
  return `<div class="mnn-tc-phases" role="tablist" aria-label="14-day cycle phase">
    ${ranges.map(it => {
      const on = it.id === snap.cyclePhase;
      return `<div class="mnn-tc-phase${on ? " is-on" : ""}" role="tab" aria-selected="${on ? "true" : "false"}">
        <span class="mnn-tc-phase-code">${esc(it.code)}</span>
        <span class="mnn-tc-phase-label">${esc(it.label)}</span>
        <span class="mnn-tc-phase-dates">${esc(it.rangeLabel)}</span>
      </div>`;
    }).join("")}
  </div>`;
}

function scheduleLinkMarkup(cfg) {
  const snap = cfg.schedule || computeScheduleState(cfg);
  const future = snap.futureStart
    ? `<p class="mnn-tc-hint">Starts in ${snap.countdownDays} day${snap.countdownDays === 1 ? "" : "s"}. Lesson locked at L${snap.currentLesson}; previewing Day 1.</p>`
    : "";
  return `<section class="mnn-tc-card mnn-tc-schedule-link">
    <p class="mnn-tc-kicker">Single-anchor calendar</p>
    <p>Day 1 of L${snap.anchorLesson} is ${esc(formatShortDate(snap.anchorStartDate))}. Next Nao-san: ${esc(formatShortDate(snap.nextNaoSanDate))}.</p>
    ${future}
    <button type="button" class="mnn-tc-btn" data-action="open-schedule">Set 14-day schedule</button>
  </section>`;
}

function roadmapMarkup(cfg) {
  const snap = cfg.schedule || computeScheduleState(cfg);
  const from = snap.anchorLesson;
  const rows = lessonRoadmap(cfg, snap.today, from, 50);
  return `<section class="mnn-tc-roadmap" aria-label="Lesson date roadmap">
    <h3>Roadmap L${from}–L50</h3>
    <p class="mnn-tc-hint">Each lesson is 14 days from ${esc(formatShortDate(snap.anchorStartDate))}.</p>
    <ol class="mnn-tc-roadmap-list">
      ${rows.map(r => `<li class="${r.current ? "is-current" : r.past ? "is-past" : ""}">
        <strong>L${r.lessonId}</strong>
        <span>${esc(r.rangeLabel)}</span>
        <span class="mnn-tc-roadmap-live">Nao ${esc(formatShortDate(r.session1Date))} · ${esc(formatShortDate(r.session2Date))}</span>
        ${r.current ? "<em>now</em>" : ""}
      </li>`).join("")}
    </ol>
  </section>`;
}

function slowWatchlistMarkup(cfg) {
  const rows = (cfg && Array.isArray(cfg.naoWatchlist) ? cfg.naoWatchlist : []).slice(0, 8);
  const items = rows.map(r => `<li><strong>${esc(r.promptJp || r.cardId || "card")}</strong>
    <span>${((r.latencyMs || 0) / 1000).toFixed(1)}s</span></li>`).join("");
  return `<section class="mnn-tc-card nao-slow-watch">
    <p class="mnn-tc-kicker">Slow watchlist (8s+)</p>
    ${items ? `<ul class="nao-slow-list">${items}</ul>` : "<p class='mnn-tc-empty'>No overtime spoken cards yet.</p>"}
  </section>`;
}

function naoMarkup(cfg, mastery, cycle, radar) {
  return `<div class="mnn-tc-nao mnn-tc-dialogue nao-split-grid" data-lesson-id="${cfg.currentLesson}">
    <div class="nao-phase-list">
      <p class="mnn-tc-speaker">直人先生</p>
      ${cycleBarMarkup(cfg)}
      ${scheduleLinkMarkup(cfg)}
      ${phaseSwitcherMarkup(cfg)}
      ${consolidationMarkup(cfg, radar)}
    </div>
    <div class="nao-watchlist">
      ${slowWatchlistMarkup(cfg)}
      <section class="mnn-tc-card mnn-tc-current">
        <p class="mnn-tc-kicker">Current lesson</p>
        <h3>L${String(cfg.currentLesson).padStart(2, "0")} ${esc(getLesson(cfg.currentLesson)?.title || "")}</h3>
        ${dualMasteryMarkup(mastery)}
      </section>
      ${coldOpenMarkup(cfg, cycle, radar)}
      ${spokenListMarkup(mastery)}
      ${comboListMarkup(cycle)}
      ${sessionTwoMarkup(cfg)}
    </div>
  </div>`;
}

function comboTimerSvg() {
  return `<svg class="mnn-tc-ring" viewBox="0 0 48 48" role="img" aria-label="90 second timer">
    <circle class="mnn-tc-ring-track" cx="24" cy="24" r="${RING_R}" fill="none" stroke-width="4"></circle>
    <circle data-combo-ring class="mnn-tc-ring-arc" cx="24" cy="24" r="${RING_R}" fill="none" stroke="${INDIGO}"
      stroke-width="4" stroke-linecap="round" stroke-dasharray="${RING_C.toFixed(3)}"
      stroke-dashoffset="0" transform="rotate(-90 24 24)"></circle>
  </svg>`;
}

function comboModalMarkup(draft) {
  const canDictate = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  return `<div class="mnn-tc-modal" role="dialog" aria-modal="true" aria-labelledby="mnn-tc-combo-title">
    <div class="mnn-tc-modal-card">
      <header>
        <div class="mnn-tc-timer">
          ${comboTimerSvg()}
          <strong data-combo-time>${COMBO_SECONDS.toFixed(1)}s</strong>
        </div>
        <div>
          <p class="mnn-tc-kicker">End-of-run combo</p>
          <h3 id="mnn-tc-combo-title">Write one true sentence from your week</h3>
        </div>
        <button type="button" class="mnn-tc-icon" data-action="close-combo" aria-label="Close">×</button>
      </header>
      <p>Combine <strong>${esc(draft.targetPattern)}</strong> (L${draft.currentLesson}) with
         <strong>${esc(draft.interleavedOldPattern)}</strong> (L${draft.interleavedOldLesson}).</p>
      <p class="mnn-tc-hint" data-combo-timeout hidden>Time’s up — you can still save.</p>
      <p class="mnn-tc-hint" data-combo-full hidden>Scratchpad already holds 5 sentences. Delete one on the Nao-san tab, or replace later.</p>
      <label>Japanese
        <textarea data-combo-jp rows="3" maxlength="400" placeholder="きょうは …"></textarea>
      </label>
      <label>English (optional)
        <textarea data-combo-en rows="2" maxlength="400" placeholder="Today I …"></textarea>
      </label>
      <footer>
        ${canDictate ? `<button type="button" class="mnn-tc-btn" data-action="dictate">Dictate</button>` : ""}
        <button type="button" class="mnn-tc-btn" data-action="close-combo">Skip</button>
        <button type="button" class="mnn-tc-btn mnn-tc-btn-primary" data-action="save-combo">Save to Combo list</button>
      </footer>
    </div>
  </div>`;
}

function injectStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const css = document.createElement("style");
  css.id = STYLE_ID;
  css.textContent = `
.mnn-tc-nao,.mnn-tc-companion,.mnn-tc-lessons{font-family:var(--washi-ui,Outfit,ui-sans-serif,system-ui,sans-serif);color:var(--washi-ink,#1c1917);padding:12px;display:grid;gap:16px}
.mnn-tc-kicker{margin:0;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--washi-muted,#57534e)}
.mnn-tc-nao h3,.mnn-tc-companion h3,.mnn-tc-lessons h3,.mnn-tc-nao h4,.mnn-tc-companion h4{margin:4px 0 8px;font-size:18px;color:var(--washi-ink,#1c1917)}
.mnn-tc-hint,.mnn-tc-meta,.mnn-tc-en{color:var(--washi-muted,#57534e);font-size:13px;line-height:1.5}
.mnn-tc-card,.mnn-tc-combo,.mnn-tc-lesson{background:var(--washi-card,#fff);border:1px solid var(--washi-hairline,#E7E5E4);border-radius:16px;padding:14px;box-shadow:var(--washi-shadow,0 8px 24px rgba(28,25,23,.04));color:var(--washi-ink,#1c1917)}
.mnn-tc-cycle{display:grid;gap:8px}
.mnn-tc-ticks{display:grid;grid-template-columns:repeat(14,1fr);gap:4px;list-style:none;margin:0;padding:0}
.mnn-tc-tick{height:8px;border-radius:99px;background:var(--washi-hairline,#E7E5E4)}
.mnn-tc-tick-p1_mechanics.is-done,.mnn-tc-tick-p1_mechanics.is-current{background:var(--washi-accent,${INDIGO})}
.mnn-tc-tick-s1_live.is-done,.mnn-tc-tick-s1_live.is-current{background:var(--washi-shield,${AMBER})}
.mnn-tc-tick-p2_synthesis.is-done,.mnn-tc-tick-p2_synthesis.is-current{background:var(--washi-matcha,${MATCHA})}
.mnn-tc-tick-s2_live.is-done,.mnn-tc-tick-s2_live.is-current{background:var(--washi-hanko,${VERMILION})}
.mnn-tc-tick.is-current{transform:scaleY(1.6)}
.mnn-tc-rings{display:flex;align-items:center;gap:10px;position:relative;flex-wrap:nowrap}
.mnn-tc-ring{width:48px;height:48px}
.mnn-tc-ring-track{stroke:var(--washi-track,rgba(42,24,16,.14))}
.mnn-tc-ring-wrap{display:grid;justify-items:center;gap:2px}
.mnn-tc-ring-label{font-size:10px;letter-spacing:.04em;text-transform:uppercase;color:var(--washi-muted,#57534e)}
.mnn-tc-hanko{width:36px;height:36px;border:2px solid var(--washi-hanko,${VERMILION});border-radius:50%;color:var(--washi-hanko,${VERMILION});display:none;place-items:center;font-family:var(--washi-mincho,"Shippori Mincho"),serif;font-weight:700}
.mnn-tc-hanko.is-on{display:grid;animation:hankoSlam 360ms cubic-bezier(0.15,1.45,0.28,1) both}
.mnn-tc-check{display:flex;gap:8px;align-items:flex-start;padding:6px 0;font-size:14px;color:var(--washi-ink,#1c1917)}
.mnn-tc-check rt{font-size:9.5px}
.mnn-tc-check time{margin-left:auto;color:var(--washi-hanko,${VERMILION});font-size:12px}
.mnn-tc-btn{appearance:none;border:1px solid var(--washi-hairline,#E7E5E4);background:var(--washi-card,#fff);color:var(--washi-ink,#1c1917);border-radius:999px;padding:8px 14px;font:inherit;cursor:pointer}
.mnn-tc-btn-primary{background:var(--washi-accent,${INDIGO});color:#fff;border-color:var(--washi-accent,${INDIGO})}
.mnn-tc-btn:disabled{opacity:.5;cursor:not-allowed}
.mnn-tc-pills{display:flex;flex-wrap:wrap;gap:8px}
.mnn-tc-pill{appearance:none;border:1px solid var(--washi-hairline,#E7E5E4);background:var(--washi-card,#fff);color:var(--washi-ink,#1c1917);border-radius:999px;padding:6px 12px;font:inherit;cursor:pointer}
.mnn-tc-pill.is-on{background:var(--washi-matcha,${MATCHA});color:#fff;border-color:var(--washi-matcha,${MATCHA})}
.mnn-tc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.mnn-tc-lesson.is-hidden{display:none}
.mnn-tc-lesson h4,.mnn-tc-nao h3,.mnn-tc-lessons h3{line-break:strict}
.mnn-tc-lesson h4,.mnn-tc-lesson,.mnn-tc-check span{word-break:keep-all}
.mnn-tc-ln{font-size:12px;color:var(--washi-accent,${INDIGO});font-weight:600}
.mnn-tc-gap{color:var(--washi-shield,${AMBER});font-size:12px;margin:8px 0 0}
.mnn-tc-seal{color:var(--washi-hanko,${VERMILION});font-size:12px;margin:8px 0 0}
.mnn-tc-switch{display:flex;align-items:center;gap:8px;color:var(--washi-ink,#1c1917)}
.mnn-tc-brief{white-space:pre-wrap;background:var(--washi-canvas,#FAF9F6);color:var(--washi-ink,#1c1917);border-radius:12px;padding:10px;font-size:12px}
.mnn-tc-combos,.mnn-tc-spoken{display:grid;gap:8px}
.mnn-tc-combos-head{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap}
.mnn-tc-jp{font-size:20px;line-height:1.7;font-family:var(--washi-jp,"Zen Maru Gothic"),sans-serif;margin:6px 0;color:var(--washi-ink,#1c1917);word-break:keep-all;line-break:strict}
.mnn-tc-empty{color:var(--washi-muted,#78716c);font-size:13px}
.mnn-tc-modal{position:fixed;inset:0;background:rgba(17,19,23,.45);display:grid;place-items:center;z-index:80;padding:16px}
.mnn-tc-modal-card{background:var(--washi-card,#fff);color:var(--washi-ink,#1c1917);border-radius:20px;max-width:520px;width:100%;padding:18px;display:grid;gap:10px;box-shadow:var(--washi-shadow,0 24px 60px rgba(17,19,23,.25));border:1px solid var(--washi-hairline,#E7E5E4)}
.mnn-tc-modal-card header{display:flex;gap:12px;align-items:flex-start}
.mnn-tc-modal-card textarea{width:100%;border:1px solid var(--washi-hairline,#E7E5E4);background:var(--washi-canvas,#fff);color:var(--washi-ink,#1c1917);border-radius:12px;padding:8px;font:inherit}
.mnn-tc-modal-card footer{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
.mnn-tc-timer{position:relative;width:64px;height:64px;flex:none;padding:8px;box-sizing:border-box}
.mnn-tc-timer .mnn-tc-ring{position:absolute;inset:8px;width:auto;height:auto}
.mnn-tc-timer .mnn-tc-ring-arc{stroke:var(--washi-accent,${INDIGO})}
.mnn-tc-timer strong{position:absolute;inset:8px;display:flex;align-items:center;justify-content:center;margin:0;font-size:11px;font-variant-numeric:tabular-nums;line-height:1;pointer-events:none;color:var(--washi-numeral,var(--washi-ink,#1c1917))}
.mnn-tc-sr{position:absolute;width:0;height:0;overflow:hidden}
.mnn-tc-icon{border:0;background:none;font-size:24px;cursor:pointer;line-height:1;color:var(--washi-ink,#1c1917)}
.mnn-tc-timeout .mnn-tc-timer strong{color:var(--washi-shield,${AMBER})}
.mnn-tc-phases{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mnn-tc-phase{appearance:none;border:1px solid var(--washi-hairline,#E7E5E4);background:var(--washi-card,#fff);color:var(--washi-muted,#78716c);border-radius:12px;padding:10px 12px;font:inherit;font-size:12px;font-weight:650;text-align:left;display:grid;gap:2px}
.mnn-tc-phase.is-on{border-color:var(--washi-accent,${INDIGO});color:var(--washi-accent,${INDIGO});background:var(--washi-accent-soft,#eef2ff)}
.mnn-tc-phase-code{font-size:10px;letter-spacing:.08em;text-transform:uppercase}
.mnn-tc-phase-dates{font-size:11px;font-weight:500;color:var(--washi-muted,#78716c)}
.mnn-tc-phase.is-on .mnn-tc-phase-dates{color:var(--washi-accent,${INDIGO})}
.mnn-tc-roadmap{display:grid;gap:8px;margin:0 0 16px}
.mnn-tc-roadmap-list{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.mnn-tc-roadmap-list li{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;padding:8px 12px;border:1px solid var(--washi-hairline,#E7E5E4);border-radius:12px;background:var(--washi-card,#fff);font-size:13px}
.mnn-tc-roadmap-list li.is-current{border-color:var(--washi-accent,${INDIGO})}
.mnn-tc-roadmap-list em{font-style:normal;color:var(--washi-accent,${INDIGO});font-size:11px;font-weight:700}
.mnn-tc-roadmap-live{grid-column:1/-1;font-size:11px;color:var(--washi-muted,#78716c)}
@media(min-width:720px){.mnn-tc-roadmap-live{grid-column:auto}}
#habit-combo-modal[hidden]{display:none !important}
html[data-washi-theme="ink"] .mnn-tc-btn-primary{color:#111317}
html[data-washi-theme="ink"] .mnn-tc-pill.is-on{color:#111317}
html[data-washi-theme="ink"] .mnn-tc-ring-track{stroke:rgba(255,255,255,0.12)}
html[data-washi-theme="ink"] .mnn-tc-timer strong{color:#f5f5f4}
html[data-washi-theme="ink"] .mnn-tc-tick{background:rgba(255,255,255,0.12)}
`;
  document.head.appendChild(css);
}

/* ------------------------------------------------------------------ */
/* Paint / events                                                     */
/* ------------------------------------------------------------------ */

async function currentBundle() {
  const cfg = await loadCycleConfig();
  const mastery = await loadLessonMastery(cfg.currentLesson);
  const cycle = await loadTutorCycle(cfg.currentLesson);
  const radar = getGapRadarLessons();
  const picked = pickColdOpenLessons(cfg.currentLesson, radar);
  if (picked.join(",") !== (cycle.coldOpenOldLessons || []).join(",")) {
    cycle.coldOpenOldLessons = picked;
    await saveTutorCycle(cycle);
  }
  return { cfg, mastery, cycle, radar };
}

export async function paintNao(root) {
  const el = root || $(HABIT_MOUNT_IDS.nao);
  if (!el) return null;
  const bundle = await currentBundle();
  el.innerHTML = naoMarkup(bundle.cfg, bundle.mastery, bundle.cycle, bundle.radar);
  bindRoot(el, bundle.cfg.currentLesson);
  return el;
}

export async function paintCompanion(root) {
  const el = root || $(HABIT_MOUNT_IDS.companion);
  if (!el) return null;
  const bundle = await currentBundle();
  el.innerHTML = companionMarkup(bundle.cfg, bundle.mastery, bundle.cycle);
  bindRoot(el, bundle.cfg.currentLesson);
  return el;
}

export function paintComboModal(draft) {
  const el = $(HABIT_MOUNT_IDS.comboModal);
  if (!el) return null;
  el.innerHTML = comboModalMarkup(draft || comboDraft || pickComboPair(DEFAULT_CURRENT_LESSON));
  bindRoot(el);
  return el;
}

export async function paintLessons(root) {
  const el = root || $(HABIT_MOUNT_IDS.lessons);
  if (!el) return null;
  const lessons = listLessons();
  const all = await loadAllMastery();
  const byId = new Map(all.map(m => [m.lessonId, m]));
  const existingCards = el.querySelectorAll("[data-lesson-id]");
  if (existingCards.length && !el.querySelector(".mnn-tc-lessons")) {
    if (!el.querySelector(".mnn-tc-toolbar")) {
      el.insertAdjacentHTML("afterbegin", lessonsToolbarMarkup());
    }
    existingCards.forEach(card => {
      const n = Number(card.getAttribute("data-lesson-id"));
      const mastery = byId.get(n) || blankMastery(n);
      if (!card.querySelector(".mnn-tc-rings")) {
        const slot = card.querySelector("[data-mastery-slot]") || card;
        slot.insertAdjacentHTML("beforeend", dualMasteryMarkup(mastery));
      }
      const radar = isGapRadarLesson(mastery);
      card.classList.toggle("is-hidden", gapRadarOnly && !radar);
      card.setAttribute("data-gap", radar ? "1" : "0");
    });
    if (!el.querySelector(".mnn-tc-roadmap")) {
      const cfg = await loadCycleConfig();
      const toolbar = el.querySelector(".mnn-tc-toolbar");
      const html = roadmapMarkup(cfg);
      if (toolbar) toolbar.insertAdjacentHTML("afterend", html);
      else el.insertAdjacentHTML("afterbegin", html);
    }
    bindRoot(el);
    return el;
  }
  const rows = (lessons.length ? lessons : Array.from({ length: 50 }, (_, i) => ({ n: i + 1, title: `Lesson ${i + 1}`, jp: "" })));
  const cards = rows.map(lesson => lessonCardMarkup(lesson, byId.get(lesson.n))).join("");
  const visible = rows.filter(lesson => !(gapRadarOnly && !isGapRadarLesson(byId.get(lesson.n) || blankMastery(lesson.n))));
  const empty = gapRadarOnly && !visible.length
    ? `<p class="mnn-tc-empty" data-gap-empty>No JLPT-ready lessons still waiting on live speech with Nao-san.</p>`
    : "";
  const cfg = await loadCycleConfig();
  const focus = rows.find(l => Number(l.n) === Number(cfg.currentLesson)) || rows[0];
  const inspector = inspectorMarkup(focus);
  el.innerHTML = `<div class="mnn-tc-lessons mastery-split-grid"><div class="mastery-list-pane">${lessonsToolbarMarkup()}${roadmapMarkup(cfg)}<div class="mnn-tc-grid">${cards}${empty}</div></div>${inspector}</div>`;
  bindRoot(el);
  return el;
}

export async function paintCycleBar(root) {
  const el = root || document.querySelector("[data-habit-cycle-slot]");
  if (!el) return null;
  const cfg = await loadCycleConfig();
  const snap = cfg.schedule || computeScheduleState(cfg);
  const line = formatHudLine(snap);
  const status = document.getElementById("washi-schedule-status");
  if (el.matches("[data-habit-cycle-slot]")) {
    if (status) status.textContent = line;
    else el.textContent = line;
    el.title = line;
  } else {
    el.innerHTML = cycleBarMarkup(cfg);
  }
  return el;
}

function bindRoot(root) {
  if (!root || boundRoots.has(root)) return;
  boundRoots.add(root);
  root.addEventListener("click", onRootClick);
  root.addEventListener("change", onRootChange);
}

function inspectorMarkup(lesson) {
  if (!lesson) return `<div class="mastery-inspector-pane hud-glass"></div>`;
  const extra = contentPoints(lesson.n);
  const grams = extra.length ? extra : (Array.isArray(lesson.points) ? lesson.points : []);
  const list = grams.map(pt => {
    if (Array.isArray(pt)) {
      return `<li><strong class="jp-text">${furigana(pt[0] || "")}</strong> ${esc(pt[1] || "")}</li>`;
    }
    return `<li><strong>${esc(pt.pattern || "")}</strong> ${esc(pt.short || pt.note || "")}</li>`;
  }).join("");
  return `<div class="mastery-inspector-pane hud-glass">
        <p class="mnn-tc-kicker">Lesson inspector</p>
        <h3>L${lesson.n} ${esc(lesson.title || "")}</h3>
        <p class="mnn-tc-jp mastery-example-jp">${furigana(lesson.jp || "")}</p>
        ${list ? `<ul class="mastery-grammar-list">${list}</ul>` : ""}
        <button type="button" class="hd-btn hd-wide" data-action="launch-lesson" data-lesson="${lesson.n}">Launch Lesson ${lesson.n} Drill</button>
      </div>`;
}

function paintInspector(lessonId) {
  const pane = document.querySelector("#habit-lessons .mastery-inspector-pane");
  if (!pane) return;
  const lesson = getLesson(lessonId) || { n: lessonId, title: `Lesson ${lessonId}`, jp: "", points: [] };
  pane.outerHTML = inspectorMarkup(lesson);
}

async function onRootClick(ev) {
  const radarBtn = ev.target.closest("[data-radar]");
  if (radarBtn) {
    setGapRadarFilter(radarBtn.getAttribute("data-radar") === "on");
    const root = $(HABIT_MOUNT_IDS.lessons);
    if (root) {
      root.querySelectorAll("[data-radar]").forEach(btn => {
        btn.classList.toggle("is-on", btn.getAttribute("data-radar") === radarBtn.getAttribute("data-radar"));
      });
    }
    return;
  }
  const action = ev.target.closest("[data-action]");
  if (!action) {
    const lessonCard = ev.target.closest("#habit-lessons [data-lesson-id]");
    if (lessonCard) paintInspector(Number(lessonCard.getAttribute("data-lesson-id")));
    return;
  }
  const name = action.getAttribute("data-action");
  if (name === "copy-preply") {
    const { ok } = await copyPreplyPrepNote();
    action.textContent = ok ? "Copied ✓" : "Copy failed — select text on Nao-san";
    setTimeout(() => { action.textContent = "Copy Preply Prep Note"; }, 1500);
  } else if (name === "open-combo") {
    await openComboPrompt();
  } else if (name === "close-combo") {
    closeComboPrompt();
  } else if (name === "save-combo") {
    await submitComboFromModal();
  } else if (name === "dictate") {
    const modal = $(HABIT_MOUNT_IDS.comboModal);
    startDictation(modal && modal.querySelector("[data-combo-jp]"));
  } else if (name === "advance-lesson") {
    await advanceToNextLesson();
  } else if (name === "set-phase") {
    const day = Number(action.getAttribute("data-day"));
    await setCycleDay(day);
    await refreshAll();
  } else if (name === "open-schedule") {
    if (window.HabitEngine && typeof window.HabitEngine.openScheduleSettings === "function") {
      window.HabitEngine.openScheduleSettings();
    }
  } else if (name === "toggle-consolidation") {
    await toggleConsolidationSprint();
    await refreshAll();
  } else if (name === "launch-lesson") {
    if (typeof window.goto === "function") window.goto("#/run");
    else location.hash = "#/run";
  }
}

async function onRootChange(ev) {
  const spoken = ev.target.closest("[data-spoken-toggle]");
  if (spoken) {
    const host = spoken.closest("[data-lesson-id]");
    const lessonId = Number(host?.getAttribute("data-lesson-id") || await getCurrentLessonNumber());
    await setSpokenVerified(lessonId, spoken.getAttribute("data-spoken-toggle"), spoken.checked);
    return;
  }
  const live = ev.target.closest("[data-combo-live]");
  if (live) {
    const lessonId = await getCurrentLessonNumber();
    await updateComboSentence(lessonId, live.getAttribute("data-combo-live"), { testedLive: live.checked });
    return;
  }
  const consol = ev.target.closest("[data-action='toggle-consolidation-check']");
  if (consol) {
    await toggleConsolidationSprint(consol.checked);
  }
}

async function refreshNaoAndCompanion() {
  await paintNao();
  await paintCompanion();
}

export async function refreshAll() {
  await applyFsrsSnapshot();
  await paintLessons();
  await paintNao();
  await paintCompanion();
  await paintCycleBar();
}

function onComboKeydown(ev) {
  if (ev.key !== "Escape") return;
  const modal = $(HABIT_MOUNT_IDS.comboModal);
  if (modal && !modal.hidden) {
    ev.preventDefault();
    closeComboPrompt();
  }
}

function watchLessonMount() {
  const el = $(HABIT_MOUNT_IDS.lessons);
  if (!el || typeof MutationObserver !== "function") return;
  let scheduled = false;
  const obs = new MutationObserver(() => {
    if (scheduled) return;
    if (!(el.querySelector("[data-lesson-id]") && !el.querySelector(".mnn-tc-rings"))) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (el.querySelector("[data-lesson-id]") && !el.querySelector(".mnn-tc-rings")) paintLessons();
    });
  });
  obs.observe(el, { childList: true, subtree: true });
}

function watchHabitRoot() {
  const root = $(HABIT_MOUNT_IDS.root);
  if (!root || typeof MutationObserver !== "function") return;
  const obs = new MutationObserver(() => {
    if (!root.hidden && root.getAttribute("hidden") === null) refreshAll();
  });
  obs.observe(root, { attributes: true, attributeFilter: ["hidden"] });
}

/* ------------------------------------------------------------------ */
/* Init / public API                                                  */
/* ------------------------------------------------------------------ */

function attachEngine(api) {
  const stamp = () => {
    if (window.HabitEngine) window.HabitEngine.tutor = api;
  };
  stamp();
  let n = 0;
  const t = setInterval(() => {
    stamp();
    if (window.HabitEngine || ++n > 40) clearInterval(t);
  }, 50);
}

export function getTutorApi() {
  return {
    version: TUTOR_VERSION,
    mounts: {
      nao: HABIT_MOUNT_IDS.nao,
      companion: HABIT_MOUNT_IDS.companion,
      comboModal: HABIT_MOUNT_IDS.comboModal,
      lessons: HABIT_MOUNT_IDS.lessons
    },
    constants: {
      DEFAULT_CURRENT_LESSON,
      COMBO_TARGET,
      COMBO_SECONDS,
      CYCLE_DAYS,
      CYCLE_PHASES,
      JLPT_THRESHOLDS,
      DECAY_WINDOW
    },
    initTutorCompanion,
    refreshAll,
    paintNao,
    paintCompanion,
    paintLessons,
    paintCycleBar,
    paintComboModal,
    dualMasteryMarkup,
    loadLessonMastery,
    saveLessonMastery,
    loadTutorCycle,
    saveTutorCycle,
    loadAllMastery,
    applyFsrsSnapshot,
    computeJlptFromCards,
    expectedItemCount,
    defaultSpokenPatterns,
    setSpokenVerified,
    getGapRadarLessons,
    setGapRadarFilter,
    getGapRadarFilter,
    isGapRadarLesson,
    hankoUnlocked,
    loadCycleConfig,
    saveScheduleAnchor,
    setCycleDay,
    phaseFromDay,
    resolvePhase,
    cyclePacingHalf,
    toggleConsolidationSprint,
    advanceToNextLesson,
    pickComboPair,
    shouldOpenComboPrompt,
    onFullRunComplete,
    openComboPrompt,
    closeComboPrompt,
    addComboSentence,
    updateComboSentence,
    removeComboSentence,
    copyPreplyPrepNote,
    formatPreplyNote,
    buildConsolidationBrief,
    pickColdOpenLessons,
    pickDecayingLesson
  };
}

export async function initTutorCompanion(opts = {}) {
  injectStyles();
  if (inited && !opts.force) {
    await refreshAll();
    return getTutorApi();
  }
  inited = true;
  let skipAuthPaint = true;
  onAuthStateChanged(() => {
    if (skipAuthPaint) return;
    refreshAll();
  });
  skipAuthPaint = false;
  window.addEventListener("keydown", onComboKeydown);
  await loadCycleConfig();
  const current = await getCurrentLessonNumber();
  await loadLessonMastery(current);
  await loadTutorCycle(current);
  await loadAllMastery();
  await applyFsrsSnapshot();
  await paintLessons();
  await paintNao();
  await paintCompanion();
  paintComboModal(pickComboPair(current));
  const modal = $(HABIT_MOUNT_IDS.comboModal);
  if (modal) {
    modal.hidden = true;
    modal.setAttribute("hidden", "");
  }
  await paintCycleBar();
  watchLessonMount();
  watchHabitRoot();
  if (!listLessons().length && lessonsRetry < 8) {
    lessonsRetry += 1;
    setTimeout(() => initTutorCompanion({ force: true }), 400);
  }
  const api = getTutorApi();
  attachEngine(api);
  window.HabitTutor = api;
  emit("ready", { currentLesson: current, uid: uidOrLocal() });
  return api;
}

const api = getTutorApi();
attachEngine(api);
window.HabitTutor = api;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    initTutorCompanion().catch(err => console.warn("[tutor-companion]", err));
  }, { once: true });
} else {
  initTutorCompanion().catch(err => console.warn("[tutor-companion]", err));
}
