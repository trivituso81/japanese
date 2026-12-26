/**
 * Habit Engine v2 — FSRS-6 scheduler, daily queues, streak heatmap.
 *
 * Wave 2 Worker 2 exclusive file. Imports frozen firebase-store.js only.
 * Never writes mnn-study-v1* or the parent users/{uid} progressJson doc.
 *
 * Queue sizes (spec §3 / Worker 2 prompt):
 *   Full Run  = 22 (14 lowest-R interleaved L1..current-1 + 8 currentLesson)
 *     Cold start still fills 14+8 (~60/40); dailyNewCardCap does not shrink it.
 *   Shield    = 5 highest-priority overdue; Amber streak + 24h new-card pause
 * Retention 0.89, interval fuzz, leech at lapses >= 4, dailyNewCardCap 7.
 */

import {
  cacheGet,
  cacheSet,
  enqueueWrite,
  flushPendingWrites,
  ensureHabitConfig,
  getHabitConfig,
  setHabitConfig,
  getCachedSessionQueue,
  setCachedSessionQueue,
  DEFAULT_HABIT_CONFIG,
  FIRESTORE_PATHS
} from "./firebase-store.js";

/* ------------------------------------------------------------------ */
/*  Public constants                                                    */
/* ------------------------------------------------------------------ */

export const Rating = Object.freeze({ Again: 1, Hard: 2, Good: 3, Easy: 4 });
export const State = Object.freeze({
  New: "New",
  Learning: "Learning",
  Review: "Review",
  Relearning: "Relearning"
});

export const FSRS = Object.freeze({
  DESIRED_RETENTION: 0.89,
  LEECH_LAPSES: 4,
  FULL_RUN_SIZE: 22,
  RETRIEVAL_COUNT: 14,
  MICRO_PREP_COUNT: 8,
  SHIELD_COUNT: 5,
  DAILY_NEW_CARD_CAP: 7,
  MAX_INTERVAL_DAYS: 36500,
  SPOKEN_EASY_GUARD_MS: 8000,
  Rating,
  State
});

/** FSRS-6 default weights (open-spaced-repetition / ts-fsrs). */
const W = Object.freeze([
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001,
  1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014,
  1.8729, 0.5425, 0.0912, 0.0658, 0.1542
]);

const DECAY = -W[20];
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1;

const PHASE_TYPES = Object.freeze({
  p1_mechanics: Object.freeze(["vocab", "cloze"]),
  s1_live: Object.freeze(["vocab", "cloze", "spoken_8s"]),
  p2_synthesis: Object.freeze(["star_scramble", "cloze", "spoken_8s"]),
  s2_live: Object.freeze(["star_scramble", "cloze", "spoken_8s"])
});

const COL = FIRESTORE_PATHS.collections;

let flushTimer = null;
let inventoryOverride = null;

/* ------------------------------------------------------------------ */
/*  FSRS-6 DSR math                                                     */
/* ------------------------------------------------------------------ */

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function constrainDifficulty(d) {
  return clamp(d, 1, 10);
}

function initDifficulty(grade) {
  return constrainDifficulty(W[4] - Math.exp(W[5] * (grade - 1)) + 1);
}

function initStability(grade) {
  return Math.max(W[grade - 1], 0.1);
}

function meanReversion(init, current) {
  return W[7] * init + (1 - W[7]) * current;
}

function nextDifficulty(d, grade) {
  const delta = -W[6] * (grade - 3);
  return constrainDifficulty(meanReversion(initDifficulty(Rating.Easy), d + delta));
}

export function forgettingCurve(elapsedDays, stability) {
  const s = Math.max(stability, 0.1);
  const t = Math.max(elapsedDays, 0);
  return Math.pow(1 + FACTOR * t / s, DECAY);
}

export function retrievability(card, now = Date.now()) {
  if (!card || card.state === State.New || !card.stability) return 0;
  const last = card.lastReviewIso ? Date.parse(card.lastReviewIso) : NaN;
  const elapsed = Number.isFinite(last)
    ? (now - last) / 86400000
    : (card.elapsedDays || 0);
  return forgettingCurve(elapsed, card.stability);
}

function nextIntervalDays(stability, retention) {
  const s = Math.max(stability, 0.1);
  const raw = s / FACTOR * (Math.pow(retention, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, FSRS.MAX_INTERVAL_DAYS);
}

function nextRecallStability(d, s, r, grade) {
  const hardPenalty = grade === Rating.Hard ? W[15] : 1;
  const easyBonus = grade === Rating.Easy ? W[16] : 1;
  return s * (1 + Math.exp(W[8]) *
    (11 - d) *
    Math.pow(s, -W[9]) *
    (Math.exp((1 - r) * W[10]) - 1) *
    hardPenalty * easyBonus);
}

function nextForgetStability(d, s, r) {
  const forget = W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(s + 1, W[13]) - 1) *
    Math.exp((1 - r) * W[14]);
  return clamp(forget, W[19], s);
}

function nextShortTermStability(s, grade) {
  return Math.max(s * Math.exp(W[17] * (grade - 3 + W[18])), 0.1);
}

function hash32(str) {
  let h = 2166136261;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Interval fuzz ~±5–15% when interval ≥ 2.5 days. Deterministic per card+day. */
export function fuzzInterval(days, seed) {
  if (days < 2.5) return Math.max(1, Math.round(days));
  const u = (hash32(seed) % 1000) / 1000;
  const span = 0.05 + u * 0.10;
  const sign = (hash32(seed + ":s") % 2) ? 1 : -1;
  return clamp(Math.round(days * (1 + sign * span)), 1, FSRS.MAX_INTERVAL_DAYS);
}

function applyLeech(card) {
  card.isLeech = (card.lapses || 0) >= FSRS.LEECH_LAPSES;
  return card;
}

/**
 * Step one FSRS card. `rating` is 1–4. Spoken Easy after 8s is demoted to Good.
 */
export function nextSchedule(card, rating, now = Date.now(), opts = {}) {
  const grade = normalizeRating(rating, opts.responseMs);
  const retention = opts.desiredRetention || FSRS.DESIRED_RETENTION;
  const nowDate = new Date(now);
  const nowIso = nowDate.toISOString();
  const prev = card ? { ...card } : blankCardState();
  const last = prev.lastReviewIso ? Date.parse(prev.lastReviewIso) : NaN;
  const elapsed = Number.isFinite(last) ? Math.max(0, (now - last) / 86400000) : 0;

  let stability = prev.stability || 0;
  let difficulty = prev.difficulty || 0;
  let state = prev.state || State.New;
  let lapses = prev.lapses || 0;
  let scheduledDays = 0;

  if (state === State.New || !stability) {
    difficulty = initDifficulty(grade);
    stability = initStability(grade);
    state = grade === Rating.Again ? State.Learning : State.Review;
  } else if (state === State.Learning || state === State.Relearning || elapsed < 0.5) {
    difficulty = nextDifficulty(difficulty, grade);
    stability = nextShortTermStability(stability, grade);
    state = grade === Rating.Again
      ? (state === State.Relearning ? State.Relearning : State.Learning)
      : State.Review;
  } else {
    const r = forgettingCurve(elapsed, stability);
    difficulty = nextDifficulty(difficulty, grade);
    if (grade === Rating.Again) {
      lapses += 1;
      stability = nextForgetStability(difficulty, stability, r);
      state = State.Relearning;
    } else {
      stability = nextRecallStability(difficulty, stability, r, grade);
      state = State.Review;
    }
  }

  if (grade === Rating.Again) {
    scheduledDays = 0;
  } else {
    scheduledDays = fuzzInterval(
      nextIntervalDays(stability, retention),
      (prev.cardId || "card") + ":" + nowIso.slice(0, 10)
    );
  }

  const due = new Date(now);
  if (scheduledDays <= 0) due.setMinutes(due.getMinutes() + 10);
  else due.setDate(due.getDate() + scheduledDays);

  const next = applyLeech({
    ...prev,
    stability,
    difficulty,
    elapsedDays: elapsed,
    scheduledDays,
    reps: (prev.reps || 0) + 1,
    lapses,
    state,
    dueIso: due.toISOString(),
    lastReviewIso: nowIso,
    lastResponseMs: opts.responseMs || 0
  });
  return next;
}

export function isLeech(card) {
  return !!(card && ((card.lapses || 0) >= FSRS.LEECH_LAPSES || card.isLeech));
}

function normalizeRating(rating, responseMs) {
  let g = rating;
  if (typeof g === "string") {
    const map = { again: 1, hard: 2, good: 3, easy: 4 };
    g = map[g.toLowerCase()] || Number(g);
  }
  g = clamp(Math.round(Number(g) || Rating.Good), Rating.Again, Rating.Easy);
  if (g === Rating.Easy && responseMs > FSRS.SPOKEN_EASY_GUARD_MS) g = Rating.Good;
  return g;
}

function blankCardState(partial = {}) {
  return {
    lessonId: 0,
    itemType: "cloze",
    grammarFamilyTag: "",
    confusableWithLessons: [],
    dueIso: new Date().toISOString(),
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    state: State.New,
    isLeech: false,
    lastResponseMs: 0,
    lastReviewIso: null,
    ...partial
  };
}

/* ------------------------------------------------------------------ */
/*  Dates, cache, config                                                */
/* ------------------------------------------------------------------ */

export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}_${m}_${day}`;
}

function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

async function loadConfig() {
  let cfg;
  try {
    cfg = (await getHabitConfig()) || {};
  } catch (e) {
    cfg = cacheGet("config", {}) || {};
  }
  return {
    ...DEFAULT_HABIT_CONFIG,
    dailyNewCardCap: FSRS.DAILY_NEW_CARD_CAP,
    desiredRetention: FSRS.DESIRED_RETENTION,
    currentLesson: 43,
    ...cfg
  };
}

function scheduleFlush(ms = 400) {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushReviewLogs();
  }, ms);
}

export async function flushReviewLogs() {
  try {
    return await flushPendingWrites();
  } catch (e) {
    const msg = (e && e.message) || "";
    if (/permission-denied|PERMISSION_DENIED/i.test(msg)) {
      return { flushed: 0, reason: "permission-denied" };
    }
    console.warn("[fsrs] flush", e);
    return { flushed: 0, reason: "flush-failed" };
  }
}

function enqueueCard(doc) {
  const cardId = doc.cardId;
  cacheSet("card:" + cardId, doc);
  const index = cacheGet("cardsIndex", []) || [];
  if (!index.includes(cardId)) {
    index.push(cardId);
    cacheSet("cardsIndex", index);
  }
  enqueueWrite({
    collection: COL.fsrsCards,
    id: cardId,
    data: doc,
    merge: true
  });
}

function loadCard(cardId) {
  return cacheGet("card:" + cardId, null);
}

function loadAllStates() {
  const ids = cacheGet("cardsIndex", []) || [];
  const out = [];
  ids.forEach(id => {
    const c = cacheGet("card:" + id, null);
    if (c) out.push(c);
  });
  return out;
}

/* ------------------------------------------------------------------ */
/*  Inventory — Worker 5 registerInventory(); legacy seed as fallback    */
/* ------------------------------------------------------------------ */

export function registerInventory(cards) {
  const list = Array.isArray(cards) ? cards.filter(c => c && c.cardId) : [];
  inventoryOverride = list;
  cacheSet("inventory", list);
  return list.length;
}

export function getInventory() {
  if (inventoryOverride && inventoryOverride.length) return inventoryOverride.slice();
  const cached = cacheGet("inventory", null);
  if (Array.isArray(cached) && cached.length) return cached;
  return seedInventoryFromLegacy();
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function seedInventoryFromLegacy() {
  const b = typeof window !== "undefined" ? window.MNN_LEGACY : null;
  const content = (b && typeof b.getContent === "function") ? b.getContent() : {};
  const vocab = (b && typeof b.getVocab === "function") ? b.getVocab() : {};
  const cfg = cacheGet("config", DEFAULT_HABIT_CONFIG) || DEFAULT_HABIT_CONFIG;
  const maxLesson = Math.max(50, cfg.currentLesson || 43);
  const cards = [];

  for (let n = 1; n <= maxLesson; n++) {
    const v = vocab[n];
    if (v && Array.isArray(v.v)) {
      v.v.forEach((_, i) => {
        cards.push({
          cardId: `L${n}_vocab_${pad2(i + 1)}`,
          lessonId: n,
          itemType: "vocab",
          grammarFamilyTag: "",
          confusableWithLessons: []
        });
      });
    }
    const points = (content[n] && content[n].points) || [];
    points.forEach((p, pi) => {
      const idx = pad2(pi + 1);
      const tag = (p && (p.short || p.pattern)) || "";
      cards.push({
        cardId: `L${n}_gram_${idx}_cloze`,
        lessonId: n,
        itemType: "cloze",
        grammarFamilyTag: String(tag).slice(0, 48),
        confusableWithLessons: []
      });
      cards.push({
        cardId: `L${n}_gram_${idx}_star`,
        lessonId: n,
        itemType: "star_scramble",
        grammarFamilyTag: String(tag).slice(0, 48),
        confusableWithLessons: []
      });
      cards.push({
        cardId: `L${n}_spoken_${idx}`,
        lessonId: n,
        itemType: "spoken_8s",
        grammarFamilyTag: String(tag).slice(0, 48),
        confusableWithLessons: []
      });
    });
  }
  cacheSet("inventory", cards);
  return cards;
}

function mergeLive(invItem, nowIso) {
  const live = loadCard(invItem.cardId);
  if (live) {
    return {
      ...invItem,
      ...live,
      cardId: invItem.cardId,
      lessonId: invItem.lessonId,
      itemType: invItem.itemType || live.itemType
    };
  }
  return blankCardState({
    ...invItem,
    dueIso: nowIso,
    state: State.New
  });
}

/* ------------------------------------------------------------------ */
/*  New-card cap + 24h shield pause                                     */
/* ------------------------------------------------------------------ */

export function isNewCardPaused(now = Date.now()) {
  const until = cacheGet("newCardPauseUntilIso", null);
  if (!until) return false;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > now;
}

function remainingNewCap(cfg, now = Date.now()) {
  if (cfg.consolidationMode) return 0;
  if (isNewCardPaused(now)) return 0;
  const cap = Number(cfg.dailyNewCardCap != null ? cfg.dailyNewCardCap : FSRS.DAILY_NEW_CARD_CAP);
  const today = dateKey(new Date(now));
  const usedOn = cacheGet("newCardsDateKey", "");
  const used = usedOn === today ? (cacheGet("newCardsToday", 0) || 0) : 0;
  return Math.max(0, cap - used);
}

function noteNewCardIntroduced(now = Date.now()) {
  const today = dateKey(new Date(now));
  const usedOn = cacheGet("newCardsDateKey", "");
  const used = usedOn === today ? (cacheGet("newCardsToday", 0) || 0) : 0;
  cacheSet("newCardsDateKey", today);
  cacheSet("newCardsToday", used + 1);
}

function pauseNewCards(now = Date.now()) {
  const until = new Date(now + 24 * 3600 * 1000).toISOString();
  cacheSet("newCardPauseUntilIso", until);
  return until;
}

function isNew(card) {
  return !card || card.state === State.New || !card.reps;
}

function isOverdue(card, now) {
  if (isNew(card)) return false;
  const due = Date.parse(card.dueIso);
  return Number.isFinite(due) && due <= now;
}

function duePriority(card, now) {
  const r = retrievability(card, now);
  const due = Date.parse(card.dueIso) || now;
  const overdueMs = Math.max(0, now - due);
  const leechBoost = isLeech(card) ? 0.15 : 0;
  return (1 - r) + overdueMs / 86400000 * 0.05 + leechBoost;
}

/* ------------------------------------------------------------------ */
/*  Queue builders                                                      */
/* ------------------------------------------------------------------ */

function sortByLowestR(cards, now) {
  return cards.slice().sort((a, b) => {
    const ra = retrievability(a, now);
    const rb = retrievability(b, now);
    if (ra !== rb) return ra - rb;
    const pa = duePriority(a, now);
    const pb = duePriority(b, now);
    return pb - pa;
  });
}

function takeInterleaved(pool, count, now, newBudget, usedLessonsTail, opts = {}) {
  const chosen = [];
  const skipLesson = usedLessonsTail || null;
  const due = [];
  const rest = [];
  const fresh = [];
  pool.forEach(c => {
    if (isNew(c)) fresh.push(c);
    else if (isOverdue(c, now) || c.state === State.Learning || c.state === State.Relearning) due.push(c);
    else rest.push(c);
  });
  sortByLowestR(due, now);
  sortByLowestR(rest, now);

  const pickAvoiding = list => {
    if (!list.length) return null;
    const last = chosen.length ? chosen[chosen.length - 1].lessonId : skipLesson;
    const lastType = chosen.length ? chosen[chosen.length - 1].itemType : null;
    const used = new Set(chosen.map(c => c.lessonId));
    const typeCounts = {};
    chosen.forEach(c => { typeCounts[c.itemType] = (typeCounts[c.itemType] || 0) + 1; });
    const typeBias = { cloze: 0, star_scramble: 0, spoken_8s: 6, vocab: 48, verb_sprint: 70 };
    const score = (c, i) => {
      let s = Math.min(i, 12) * 0.02;
      if (c.lessonId === last) s += 1000;
      if (used.has(c.lessonId)) s += 80;
      if (c.itemType === lastType) s += 40;
      s += (typeCounts[c.itemType] || 0) * 8;
      s += typeBias[c.itemType] != null ? typeBias[c.itemType] : 12;
      return s;
    };
    let best = 0;
    let bestScore = score(list[0], 0);
    for (let i = 1; i < list.length; i++) {
      const sc = score(list[i], i);
      if (sc < bestScore) {
        best = i;
        bestScore = sc;
      }
    }
    return list.splice(best, 1)[0];
  };

  const fillToCount = !!opts.fillToCount;
  let budget = newBudget;
  let newUsed = 0;
  while (chosen.length < count) {
    let next = pickAvoiding(due) || pickAvoiding(rest);
    if (!next && (budget > 0 || fillToCount)) {
      next = pickAvoiding(fresh);
      if (next) {
        budget -= 1;
        newUsed += 1;
      }
    }
    if (!next) break;
    chosen.push(next);
  }
  return { chosen, newUsed };
}

function phaseFilter(cards, phase) {
  const types = PHASE_TYPES[phase] || PHASE_TYPES.p1_mechanics;
  const ranked = cards.slice().sort((a, b) => {
    const ia = types.indexOf(a.itemType);
    const ib = types.indexOf(b.itemType);
    const pa = ia < 0 ? 99 : ia;
    const pb = ib < 0 ? 99 : ib;
    return pa - pb;
  });
  const preferred = ranked.filter(c => types.includes(c.itemType));
  return preferred.length ? preferred.concat(ranked.filter(c => !types.includes(c.itemType))) : ranked;
}

function interleaveRetrievalAndMicro(retrieval, micro) {
  const r = retrieval.slice();
  const m = micro.slice();
  const out = [];
  const total = r.length + m.length;
  const rTarget = r.length / Math.max(total, 1);
  while (r.length || m.length) {
    const last = out.length ? out[out.length - 1].lessonId : null;
    const rShare = out.filter(c => c._arm === "r").length / Math.max(out.length, 1);
    const wantR = r.length && (!m.length || rShare < rTarget);
    const pick = (list, arm) => {
      if (!list.length) return null;
      let i = list.findIndex(c => c.lessonId !== last);
      if (i < 0) i = 0;
      const card = list.splice(i, 1)[0];
      return Object.assign({}, card, { _arm: arm });
    };
    /* Never dump two current-lesson (micro) cards in a row when a retrieval card remains. */
    let next;
    if (wantR) next = pick(r, "r") || pick(m, "m");
    else if (last != null && m[0] && m[0].lessonId === last && r.length) next = pick(r, "r");
    else next = pick(m, "m") || pick(r, "r");
    if (!next) break;
    out.push(next);
  }
  return out.map(c => {
    const copy = { ...c };
    delete copy._arm;
    return copy;
  });
}

function unclumpConsecutiveLessons(items) {
  const out = (items || []).slice();
  for (let i = 1; i < out.length; i++) {
    if (out[i].lessonId !== out[i - 1].lessonId) continue;
    let swap = -1;
    for (let j = i + 1; j < out.length; j++) {
      const cand = out[j];
      if (cand.lessonId === out[i - 1].lessonId) continue;
      if (i + 1 < out.length && cand.lessonId === out[i + 1].lessonId) continue;
      swap = j;
      break;
    }
    if (swap < 0) continue;
    const tmp = out[i];
    out[i] = out[swap];
    out[swap] = tmp;
  }
  return out;
}

function decorateQueueItem(card, arm) {
  return {
    cardId: card.cardId,
    lessonId: card.lessonId,
    itemType: card.itemType,
    grammarFamilyTag: card.grammarFamilyTag || "",
    confusableWithLessons: card.confusableWithLessons || [],
    state: card.state || State.New,
    stability: card.stability || 0,
    difficulty: card.difficulty || 0,
    retrievability: card.state && card.state !== State.New ? retrievability(card) : 0,
    isLeech: isLeech(card),
    dueIso: card.dueIso,
    arm
  };
}

export async function getSchedulerConfig() {
  return loadConfig();
}

export async function buildFullRunQueue(opts = {}) {
  const now = opts.now || Date.now();
  const cfg = await loadConfig();
  const current = Number(opts.currentLesson || cfg.currentLesson || 43);
  const inventory = getInventory();
  const nowIso = new Date(now).toISOString();
  const live = inventory.map(item => mergeLive(item, nowIso));

  const retrievalPool = live.filter(c => c.lessonId >= 1 && c.lessonId <= current - 1);
  const microPool = phaseFilter(
    live.filter(c => c.lessonId === current),
    cfg.cyclePhase || "p1_mechanics"
  );

  const paused = isNewCardPaused(now) || !!cfg.consolidationMode;
  const cap = remainingNewCap(cfg, now);
  const retrievalWant = opts.retrievalCount != null ? opts.retrievalCount : FSRS.RETRIEVAL_COUNT;
  const microWant = opts.microPrepCount != null ? opts.microPrepCount : FSRS.MICRO_PREP_COUNT;
  /* Split the daily new-card budget 60/40 so L43 cannot consume the whole cap.
     Cold start still fills the 20-min 14+8 queue (cap only pauses/consolidates). */
  const retrNew = Math.round(cap * (retrievalWant / Math.max(1, retrievalWant + microWant)));
  const microNew = cap - retrNew;
  const fillToCount = !paused;

  const retrPick = takeInterleaved(retrievalPool, retrievalWant, now, retrNew, null, { fillToCount });
  const microPick = takeInterleaved(microPool, microWant, now, microNew, null, { fillToCount });

  const mixed = interleaveRetrievalAndMicro(
    retrPick.chosen.map(c => decorateQueueItem(c, "retrieval")),
    microPick.chosen.map(c => decorateQueueItem(c, "micro"))
  );
  const items = unclumpConsecutiveLessons(ensureFullRunMix(mixed, live, current));
  const retrievalCount = items.filter(c => Number(c.lessonId) < current).length;
  const microPrepCount = items.filter(c => Number(c.lessonId) === current).length;

  return {
    kind: "full_run",
    currentLesson: current,
    cyclePhase: cfg.cyclePhase,
    newCardCapRemaining: Math.max(0, remainingNewCap(cfg, now) - retrPick.newUsed - microPick.newUsed),
    newCardsInQueue: retrPick.newUsed + microPick.newUsed,
    newCardPaused: isNewCardPaused(now),
    items,
    retrievalCount,
    microPrepCount
  };
}

function ensureFullRunMix(items, live, current) {
  const out = (items || []).slice();
  const used = new Set(out.map(c => c.cardId));
  const cur = Number(current) || 43;
  const reqs = [
    { pred: c => c.itemType === "cloze" },
    { pred: c => c.itemType === "star_scramble" },
    { pred: c => Number(c.lessonId) >= 1 && Number(c.lessonId) < cur
      && (c.itemType === "vocab" || c.itemType === "spoken_8s") }
  ];
  const pool = (live || []).filter(c => c && c.cardId);
  const uniqueFor = (card, skipReq) =>
    reqs.some(r => r !== skipReq && r.pred(card) && out.filter(r.pred).length <= 1);

  const place = (found, req) => {
    const decorated = decorateQueueItem(found, "mix");
    let idx = -1;
    for (let i = 0; i < out.length; i++) {
      if (uniqueFor(out[i], req)) continue;
      const prev = i ? out[i - 1].lessonId : null;
      const next = i + 1 < out.length ? out[i + 1].lessonId : null;
      if (found.lessonId === prev || found.lessonId === next) continue;
      idx = i;
      break;
    }
    if (idx < 0) {
      for (let i = out.length - 1; i >= 0; i--) {
        if (!uniqueFor(out[i], req)) { idx = i; break; }
      }
    }
    if (idx >= 0) {
      used.delete(out[idx].cardId);
      out[idx] = decorated;
    } else {
      out.push(decorated);
    }
    used.add(found.cardId);
  };

  for (const req of reqs) {
    if (out.some(req.pred)) continue;
    const found = pool.find(c => req.pred(c) && !used.has(c.cardId));
    if (!found) continue;
    place(found, req);
  }

  /* Prefer an active-recall card first so cold start is not "Say: I". */
  const recall = out.findIndex(c => c.itemType === "cloze" || c.itemType === "star_scramble");
  if (recall > 0) {
    const first = out[0];
    const thin = first.itemType === "vocab" || first.itemType === "spoken_8s";
    const neighbor = out[1] && out[1].lessonId;
    if (thin && out[recall].lessonId !== neighbor) {
      const tmp = out[0];
      out[0] = out[recall];
      out[recall] = tmp;
    }
  }
  return out;
}

export async function buildShieldRunQueue(opts = {}) {
  const now = opts.now || Date.now();
  const cfg = await loadConfig();
  const current = Number(opts.currentLesson || cfg.currentLesson || 43);
  const inventory = getInventory();
  const nowIso = new Date(now).toISOString();
  const live = inventory.map(item => mergeLive(item, nowIso))
    .filter(c => c.lessonId >= 1 && c.lessonId <= current && isOverdue(c, now));

  live.sort((a, b) => duePriority(b, now) - duePriority(a, now));
  const items = live.slice(0, FSRS.SHIELD_COUNT).map(c => decorateQueueItem(c, "shield"));

  return {
    kind: "shield_run",
    currentLesson: current,
    items,
    newCardPaused: isNewCardPaused(now),
    canShield: items.length > 0
  };
}

export async function startRun(kind, opts = {}) {
  const built = kind === "shield_run" || kind === "shield"
    ? await buildShieldRunQueue(opts)
    : await buildFullRunQueue(opts);
  const session = {
    kind: built.kind,
    startedAtIso: new Date(opts.now || Date.now()).toISOString(),
    cursor: 0,
    grades: [],
    items: built.items
  };
  setCachedSessionQueue(session);
  cacheSet("activeRun", session);
  return session;
}

export function getActiveQueue() {
  const run = cacheGet("activeRun", null);
  if (run && run.items) return run;
  return getCachedSessionQueue();
}

/* ------------------------------------------------------------------ */
/*  Grade + complete                                                    */
/* ------------------------------------------------------------------ */

function bumpNewIfNeeded(before, after, now) {
  if (isNew(before) && after && after.reps > 0) noteNewCardIntroduced(now);
}

export async function gradeCard(cardId, rating, meta = {}) {
  const now = meta.now || Date.now();
  const cfg = await loadConfig();
  const inventory = getInventory();
  const inv = inventory.find(c => c.cardId === cardId) || { cardId, lessonId: 0, itemType: "cloze" };
  const before = mergeLive(inv, new Date(now).toISOString());
  const after = nextSchedule(before, rating, now, {
    responseMs: meta.responseMs || 0,
    desiredRetention: cfg.desiredRetention || FSRS.DESIRED_RETENTION
  });
  after.cardId = cardId;
  after.lessonId = inv.lessonId || before.lessonId;
  after.itemType = inv.itemType || before.itemType;
  after.grammarFamilyTag = inv.grammarFamilyTag || before.grammarFamilyTag || "";
  after.confusableWithLessons = inv.confusableWithLessons || before.confusableWithLessons || [];
  bumpNewIfNeeded(before, after, now);
  enqueueCard(after);

  const run = cacheGet("activeRun", null);
  if (run && Array.isArray(run.grades)) {
    run.grades.push({
      cardId,
      rating: normalizeRating(rating, meta.responseMs),
      atIso: new Date(now).toISOString(),
      responseMs: meta.responseMs || 0
    });
    run.cursor = (run.cursor || 0) + 1;
    cacheSet("activeRun", run);
    setCachedSessionQueue(run);
  }

  scheduleFlush(400);
  return after;
}

function readDailyLogs() {
  const logs = cacheGet("dailyLogs", {});
  return logs && typeof logs === "object" ? logs : {};
}

function writeDailyLog(log) {
  const logs = readDailyLogs();
  logs[log.dateKey] = log;
  cacheSet("dailyLogs", logs);
  enqueueWrite({
    collection: COL.dailyLogs,
    id: log.dateKey,
    data: log,
    merge: true
  });
}

function computeStreak(logs, todayKey) {
  const today = parseDateKey(todayKey);
  let n = 0;
  for (let i = 0; i < 400; i++) {
    const key = dateKey(addDays(today, -i));
    const row = logs[key];
    if (row && (row.completionTier === "full_run" || row.completionTier === "shield_run")) n += 1;
    else break;
  }
  return n;
}

function parseDateKey(key) {
  const m = String(key).match(/^(\d{4})_(\d{2})_(\d{2})$/);
  if (!m) return new Date();
  return new Date(+m[1], +m[2] - 1, +m[3]);
}

function monthKey(d) {
  return `${d.getFullYear()}_${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export async function completeRun(result = {}) {
  const now = result.now || Date.now();
  const d = new Date(now);
  const key = dateKey(d);
  const run = cacheGet("activeRun", null) || getCachedSessionQueue() || {};
  const kind = result.completionTier
    || (run.kind === "shield_run" ? "shield_run" : "full_run");
  const cardsReviewed = result.cardsReviewed != null
    ? result.cardsReviewed
    : (run.grades ? run.grades.length : (run.items ? run.items.length : 0));
  const durationSeconds = result.durationSeconds || 0;

  const existing = readDailyLogs()[key];
  const log = {
    dateKey: key,
    completionTier: kind,
    cardsReviewed: Math.max(cardsReviewed, (existing && existing.cardsReviewed) || 0),
    durationSeconds: (existing && existing.durationSeconds || 0) + durationSeconds,
    comboPromptSubmitted: !!(result.comboPromptSubmitted || (existing && existing.comboPromptSubmitted))
  };
  /* A full run on a day that already had a shield upgrades the tier. */
  if (existing && existing.completionTier === "full_run" && kind === "shield_run") {
    log.completionTier = "full_run";
  }
  writeDailyLog(log);

  const logs = readDailyLogs();
  const streak = computeStreak(logs, key);
  const month = monthKey(d);
  const shieldThisMonth = Object.keys(logs).filter(k => {
    const row = logs[k];
    return row && row.completionTier === "shield_run" && k.startsWith(month);
  }).length;

  const patch = {
    currentStreak: streak,
    shieldDaysUsedThisMonth: shieldThisMonth
  };
  try {
    await setHabitConfig(patch);
  } catch (e) { /* permission-denied swallowed in store */ }

  let pauseUntil = cacheGet("newCardPauseUntilIso", null);
  if (kind === "shield_run") pauseUntil = pauseNewCards(now);

  cacheSet("activeRun", null);
  setCachedSessionQueue(null);
  await flushReviewLogs();

  return {
    log,
    currentStreak: streak,
    shieldDaysUsedThisMonth: shieldThisMonth,
    newCardPauseUntilIso: kind === "shield_run" ? pauseUntil : cacheGet("newCardPauseUntilIso", null),
    heatmap: getHeatmap(35, now)
  };
}

/* ------------------------------------------------------------------ */
/*  Two-tier heatmap                                                    */
/* ------------------------------------------------------------------ */

export function getHeatmap(days = 35, now = Date.now()) {
  const logs = readDailyLogs();
  const origin = new Date(now);
  const cells = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(origin, -i);
    const key = dateKey(d);
    const row = logs[key];
    cells.push({
      dateKey: key,
      iso: d.toISOString().slice(0, 10),
      tier: row ? row.completionTier : null,
      cardsReviewed: row ? row.cardsReviewed : 0,
      durationSeconds: row ? row.durationSeconds : 0
    });
  }
  const todayKey = dateKey(origin);
  return {
    days: cells,
    currentStreak: computeStreak(logs, todayKey),
    fullRunDays: cells.filter(c => c.tier === "full_run").length,
    shieldDays: cells.filter(c => c.tier === "shield_run").length,
    twoTier: true
  };
}

export function getStreak(now = Date.now()) {
  const logs = readDailyLogs();
  const streak = computeStreak(logs, dateKey(new Date(now)));
  const cfg = cacheGet("config", DEFAULT_HABIT_CONFIG) || DEFAULT_HABIT_CONFIG;
  return {
    currentStreak: streak,
    shieldDaysUsedThisMonth: cfg.shieldDaysUsedThisMonth || 0,
    newCardPaused: isNewCardPaused(now),
    newCardPauseUntilIso: cacheGet("newCardPauseUntilIso", null)
  };
}

export function lessonFsrsStats(lessonId, now = Date.now()) {
  const n = +lessonId;
  const inventory = getInventory().filter(c => c.lessonId === n);
  const nowIso = new Date(now).toISOString();
  const live = inventory.map(item => mergeLive(item, nowIso));
  const reviewed = live.filter(c => c.reps > 0 && c.state !== State.New);
  const meanS = reviewed.length
    ? reviewed.reduce((a, c) => a + (c.stability || 0), 0) / reviewed.length
    : 0;
  const meanR = reviewed.length
    ? reviewed.reduce((a, c) => a + retrievability(c, now), 0) / reviewed.length
    : 0;
  return {
    lessonId: n,
    total: live.length,
    reviewed: reviewed.length,
    leeches: live.filter(isLeech).length,
    due: live.filter(c => isOverdue(c, now)).length,
    meanStability: meanS,
    meanRetrievability: meanR,
    jlptReadyHint: reviewed.length >= live.length * 0.8 && meanS >= 14
  };
}

export async function getTodaySummary(opts = {}) {
  const now = opts.now || Date.now();
  const cfg = await loadConfig();
  const full = await buildFullRunQueue({ now, currentLesson: cfg.currentLesson });
  const shield = await buildShieldRunQueue({ now, currentLesson: cfg.currentLesson });
  const heat = getHeatmap(35, now);
  return {
    currentLesson: cfg.currentLesson,
    cyclePhase: cfg.cyclePhase,
    fullRunCount: full.items.length,
    shieldRunCount: shield.items.length,
    canShield: shield.canShield,
    newCardPaused: isNewCardPaused(now),
    newCapRemaining: remainingNewCap(cfg, now),
    heatmap: heat,
    currentStreak: heat.currentStreak
  };
}

export async function initScheduler() {
  try { await ensureHabitConfig(); } catch (e) {}
  getInventory();
  return getTodaySummary();
}

export const HabitScheduler = {
  FSRS,
  Rating,
  State,
  retrievability,
  forgettingCurve,
  nextSchedule,
  fuzzInterval,
  isLeech,
  dateKey,
  registerInventory,
  getInventory,
  getSchedulerConfig,
  buildFullRunQueue,
  buildShieldRunQueue,
  startRun,
  getActiveQueue,
  gradeCard,
  completeRun,
  flushReviewLogs,
  getHeatmap,
  getStreak,
  isNewCardPaused,
  lessonFsrsStats,
  getTodaySummary,
  initScheduler
};

if (typeof window !== "undefined") {
  window.HabitScheduler = HabitScheduler;
}
