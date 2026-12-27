/**
 * Single-anchor 14-day Nao-san schedule (Master Spec §4.2).
 * Pure date math — no DOM, no Firebase.
 *
 * Projections: each lesson is 14 days, or 28 if in sprintLessons.
 * HUD phases (cycleDay): 1–3 P1 Input, 4–6 P2 Core FSRS, 7–10 P3 Session 1,
 * 11–14 P4 Output. FSRS cyclePhase ids stay 1–6 / 7 / 8–13 / 14.
 * Default missing anchorLesson → 43.
 */
export const CYCLE_DAYS = 14;
export const MIN_LESSON = 1;
export const MAX_LESSON = 50;
export const DEFAULT_ANCHOR_LESSON = 43;
export const DEFAULT_SPRINT_OFFSET = 0;

/** Same ids FSRS / tutor already route on. Display codes are P1–P4. */
export const CYCLE_PHASES = Object.freeze({
  P1: "p1_mechanics",
  P2: "s1_live",
  P3: "p2_synthesis",
  P4: "s2_live"
});

export const PHASE_DEFS = Object.freeze([
  {
    code: "P1",
    id: CYCLE_PHASES.P1,
    dayStart: 1,
    dayEnd: 6,
    label: "Phase 1 · Mechanics Prep",
    short: "P1"
  },
  {
    code: "P2",
    id: CYCLE_PHASES.P2,
    dayStart: 7,
    dayEnd: 7,
    label: "Phase 2 · Session 1 Live",
    short: "P2"
  },
  {
    code: "P3",
    id: CYCLE_PHASES.P3,
    dayStart: 8,
    dayEnd: 13,
    label: "Phase 3 · Synthesis & Traps",
    short: "P3"
  },
  {
    code: "P4",
    id: CYCLE_PHASES.P4,
    dayStart: 14,
    dayEnd: 14,
    label: "Phase 4 · Session 2 Live",
    short: "P4"
  }
]);

/** Guest / local persist key for the single-anchor fields. Default lesson 43. */
export const SCHEDULE_ANCHOR_KEY = "jp_schedule_anchor_v1";

export function clamp(n, lo, hi) {
  const x = Number(n);
  if (!Number.isFinite(x)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(x)));
}

export function clampLesson(n) {
  return clamp(n, MIN_LESSON, MAX_LESSON);
}

export function clampCycleDay(day) {
  return clamp(day, 1, CYCLE_DAYS);
}

export function localDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function normalizeDateKey(value) {
  const s = String(value || "").trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return "";
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function parseLocalKey(key) {
  const k = normalizeDateKey(key);
  if (!k) return null;
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Signed calendar-day difference. Future start → negative. */
export function daysBetween(startKey, endKey) {
  const a = parseLocalKey(startKey);
  const b = parseLocalKey(endKey);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function addDaysKey(key, days) {
  const dt = parseLocalKey(key) || new Date();
  dt.setDate(dt.getDate() + (Number(days) || 0));
  return localDateKey(dt);
}

export function formatShortDate(key) {
  const dt = parseLocalKey(key);
  if (!dt) return "";
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatRange(startKey, endKey) {
  if (startKey === endKey) return formatShortDate(startKey);
  return `${formatShortDate(startKey)}–${formatShortDate(endKey)}`;
}

export function phaseFromDay(day) {
  const d = clampCycleDay(day);
  if (d <= 6) return CYCLE_PHASES.P1;
  if (d === 7) return CYCLE_PHASES.P2;
  if (d <= 13) return CYCLE_PHASES.P3;
  return CYCLE_PHASES.P4;
}

export function phaseDefFromDay(day) {
  const id = phaseFromDay(day);
  return PHASE_DEFS.find(p => p.id === id) || PHASE_DEFS[0];
}

/** Exact Nao-san 4-phase names for a cycle day (1–14). */
export function resolvePhase(cycleDay) {
  return phaseDefFromDay(cycleDay);
}

const MS_PER_DAY = 86400000;

export function parseLocalNoon(ymd) {
  const [y, m, d] = String(ymd || "").split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function formatLocalYMD(date) {
  return localDateKey(date instanceof Date ? date : new Date(date));
}

export function addDaysYMD(ymd, days) {
  return addDaysKey(ymd, days);
}

/** HUD titles from Master Spec §4.2 (distinct from FSRS Nao-san PHASE_DEFS). */
export function specHudPhase(cycleDay) {
  const d = clampCycleDay(cycleDay);
  if (d <= 3) return { phase: 1, phaseTitle: "Input & Shadowing" };
  if (d <= 6) return { phase: 2, phaseTitle: "Core FSRS Drill" };
  if (d <= 10) return { phase: 3, phaseTitle: "Session 1 Live & Bridge" };
  return { phase: 4, phaseTitle: "Output Sprint & Session 2 Live" };
}

function normalizeSprintLessons(input = {}) {
  const raw = input.sprintLessons;
  const fromArr = Array.isArray(raw)
    ? raw.map(Number).filter((n) => Number.isFinite(n) && n >= MIN_LESSON && n <= MAX_LESSON)
    : [];
  const set = new Set(fromArr);
  const offset = Math.max(0, Math.round(Number(input.sprintOffsetDays) || 0));
  if (!set.size && (offset >= CYCLE_DAYS || input.consolidationMode)) {
    const lesson = clampLesson(input.currentLesson || input.frozenLesson || input.anchorLesson || DEFAULT_ANCHOR_LESSON);
    set.add(lesson);
  }
  return [...set].sort((a, b) => a - b);
}

export function persistFields(input = {}) {
  const today = localDateKey();
  const rawLesson = Number(input.anchorLesson);
  const anchorLesson = Number.isFinite(rawLesson) && rawLesson >= MIN_LESSON
    ? clampLesson(rawLesson)
    : DEFAULT_ANCHOR_LESSON;
  const sprintLessons = normalizeSprintLessons({ ...input, anchorLesson });
  return {
    anchorLesson,
    anchorStartDate: normalizeDateKey(input.anchorStartDate) || today,
    sprintLessons,
    sprintOffsetDays: sprintLessons.length ? CYCLE_DAYS : Math.max(0, Math.round(Number(input.sprintOffsetDays) || 0)),
    updatedAt: Number(input.updatedAt) || Date.now()
  };
}

/** Parse `jp_schedule_anchor_v1` JSON / number. Missing → Lesson 43. */
export function parseScheduleAnchor(raw) {
  if (raw == null || raw === "") {
    return persistFields({ anchorLesson: DEFAULT_ANCHOR_LESSON });
  }
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch (e) {
      const n = Number(raw);
      value = Number.isFinite(n) ? { anchorLesson: n } : {};
    }
  }
  if (typeof value === "number") value = { anchorLesson: value };
  const src = value && typeof value === "object" ? value : {};
  return persistFields({
    anchorLesson: src.anchorLesson,
    anchorStartDate: src.anchorStartDate,
    sprintOffsetDays: src.sprintOffsetDays,
    sprintLessons: src.sprintLessons,
    currentLesson: src.currentLesson,
    consolidationMode: src.consolidationMode,
    frozenLesson: src.frozenLesson,
    updatedAt: src.updatedAt
  });
}

/**
 * Fill missing anchor fields from a pre-schedule config
 * (currentLesson / cycleDay / cycleAnchorDate).
 */
export function normalizeScheduleInput(stored = {}, todayKey) {
  const today = normalizeDateKey(todayKey) || localDateKey();
  const current = clampLesson(stored.currentLesson ?? DEFAULT_ANCHOR_LESSON);
  const cycleDay = clampCycleDay(stored.cycleDay || 1);
  let anchorLesson = Number(stored.anchorLesson);
  if (!Number.isFinite(anchorLesson) || anchorLesson < MIN_LESSON) {
    /* Fresh / guest / missing jp_schedule_anchor_v1 → Lesson 43, not 1 or 14. */
    anchorLesson = DEFAULT_ANCHOR_LESSON;
  }
  anchorLesson = clampLesson(anchorLesson);
  let anchorStartDate = normalizeDateKey(stored.anchorStartDate);
  if (!anchorStartDate) {
    const cycleAnchor = normalizeDateKey(stored.cycleAnchorDate);
    if (cycleAnchor) {
      /* cycleAnchorDate was Day 1 of currentLesson. Back up to the original anchor. */
      const lessonGap = (current - anchorLesson) * CYCLE_DAYS;
      anchorStartDate = addDaysKey(cycleAnchor, -lessonGap);
    } else {
      /* Preserve the in-progress cycle day. */
      const lessonGap = (current - anchorLesson) * CYCLE_DAYS;
      anchorStartDate = addDaysKey(today, 1 - cycleDay - lessonGap);
    }
  }
  const sprintLessons = normalizeSprintLessons({ ...stored, anchorLesson, currentLesson: current });
  const sprintOffsetDays = sprintLessons.length
    ? CYCLE_DAYS
    : Math.max(0, Math.round(Number(stored.sprintOffsetDays) || 0));
  return {
    ...stored,
    anchorLesson,
    anchorStartDate,
    sprintLessons,
    sprintOffsetDays,
    frozenLesson: stored.frozenLesson == null ? null : clampLesson(stored.frozenLesson),
    frozenCycleDay: stored.frozenCycleDay == null ? null : clampCycleDay(stored.frozenCycleDay)
  };
}

function derivedLesson(anchorLesson, elapsed) {
  return clampLesson(anchorLesson + Math.floor(elapsed / CYCLE_DAYS));
}

function derivedCycleDay(elapsed) {
  const e = Math.max(0, Math.round(elapsed));
  return (e % CYCLE_DAYS) + 1;
}

export function phaseRangesForCycle(cycleStartDate) {
  const start = normalizeDateKey(cycleStartDate);
  return PHASE_DEFS.map(def => {
    const from = addDaysKey(start, def.dayStart - 1);
    const to = addDaysKey(start, def.dayEnd - 1);
    return { ...def, startDate: from, endDate: to, rangeLabel: formatRange(from, to) };
  });
}

export function nextNaoSanDate(snap) {
  const start = snap.cycleStartDate;
  const day = snap.cycleDay;
  if (snap.futureStart) return addDaysKey(snap.anchorStartDate, 6);
  if (day <= 7) return addDaysKey(start, 6);
  if (day < 14) return addDaysKey(start, 13);
  if (snap.currentLesson >= MAX_LESSON) return addDaysKey(start, 13);
  return addDaysKey(start, CYCLE_DAYS + 6);
}

function buildProjections(anchorLesson, anchorStartDate, sprintSet) {
  const projections = {};
  let cursorYMD = anchorStartDate;
  for (let lesson = anchorLesson; lesson <= MAX_LESSON; lesson++) {
    const hasSprint = sprintSet.has(lesson);
    const durationDays = hasSprint ? 28 : 14;
    const startYMD = cursorYMD;
    const endYMD = addDaysYMD(startYMD, durationDays - 1);
    projections[lesson] = {
      lesson,
      hasSprint,
      durationDays,
      startYMD,
      endYMD,
      session1YMD: addDaysYMD(startYMD, hasSprint ? 20 : 6),
      session2YMD: addDaysYMD(startYMD, hasSprint ? 27 : 13)
    };
    cursorYMD = addDaysYMD(startYMD, durationDays);
  }
  return projections;
}

function todayKeyFrom(todayDateOrKey) {
  if (todayDateOrKey instanceof Date) return localDateKey(todayDateOrKey);
  return normalizeDateKey(todayDateOrKey) || localDateKey();
}

/**
 * Schedule snapshot for HUD / Nao-san. Missing anchorLesson → 43 so
 * fresh and guest sessions stay on Lesson 43 until Schedule Settings.
 * Uses spec projection math (14d / 28d sprintLessons).
 */
export function computeScheduleState(input = {}, todayDate = new Date()) {
  const src = input && typeof input === "object" ? { ...input } : {};
  const rawAnchor = Number(src.anchorLesson);
  if (!Number.isFinite(rawAnchor) || rawAnchor < MIN_LESSON) {
    src.anchorLesson = DEFAULT_ANCHOR_LESSON;
  }
  if (src.currentLesson == null || src.currentLesson === "") {
    src.currentLesson = DEFAULT_ANCHOR_LESSON;
  }
  return resolveSchedule(src, todayDate);
}

export function resolveSchedule(input = {}, todayDate = new Date()) {
  const today = todayKeyFrom(todayDate);
  const base = normalizeScheduleInput(input, today);
  const persist = persistFields(base);
  const { anchorLesson, anchorStartDate } = persist;
  const sprintSet = new Set((persist.sprintLessons || []).map(Number).filter((n) => n >= anchorLesson));
  const projections = buildProjections(anchorLesson, anchorStartDate, sprintSet);
  const rawElapsed = daysBetween(anchorStartDate, today);
  const futureStart = rawElapsed < 0;

  let status = "active";
  let currentLesson = anchorLesson;
  let cycleDay = 1;
  let isConsolidationSprint = false;
  let inSecondHalfSprint = false;
  let session1YMD = addDaysYMD(anchorStartDate, 6);
  let session2YMD = addDaysYMD(anchorStartDate, 13);
  let cycleBlockStart = anchorStartDate;
  let offsetInLesson = 0;

  if (futureStart) {
    status = "pre_start";
    currentLesson = anchorLesson;
    cycleDay = 1;
    session1YMD = addDaysYMD(anchorStartDate, 6);
    session2YMD = addDaysYMD(anchorStartDate, 13);
  } else {
    let found = false;
    for (let lesson = anchorLesson; lesson <= MAX_LESSON; lesson++) {
      const win = projections[lesson];
      offsetInLesson = Math.round(
        (parseLocalNoon(today) - parseLocalNoon(win.startYMD)) / MS_PER_DAY
      );
      if (offsetInLesson >= 0 && offsetInLesson < win.durationDays) {
        inSecondHalfSprint = win.hasSprint && offsetInLesson >= 14;
        cycleDay = (offsetInLesson % 14) + 1;
        cycleBlockStart = inSecondHalfSprint ? addDaysYMD(win.startYMD, 14) : win.startYMD;
        currentLesson = lesson;
        isConsolidationSprint = inSecondHalfSprint || win.hasSprint;
        status = inSecondHalfSprint ? "consolidation_sprint" : "active";
        session1YMD = addDaysYMD(cycleBlockStart, 6);
        session2YMD = addDaysYMD(cycleBlockStart, 13);
        found = true;
        break;
      }
    }
    if (!found) {
      const l50 = projections[MAX_LESSON];
      const daysPastL50Start = Math.round(
        (parseLocalNoon(today) - parseLocalNoon(l50.startYMD)) / MS_PER_DAY
      );
      const loopIndex = Math.floor(daysPastL50Start / 14);
      cycleDay = (daysPastL50Start % 14) + 1;
      cycleBlockStart = addDaysYMD(l50.startYMD, loopIndex * 14);
      currentLesson = MAX_LESSON;
      status = "completed_maintenance";
      session1YMD = addDaysYMD(cycleBlockStart, 6);
      session2YMD = addDaysYMD(cycleBlockStart, 13);
      offsetInLesson = daysPastL50Start;
    }
  }

  const hud = specHudPhase(cycleDay);
  const fsrsPhase = phaseDefFromDay(cycleDay);
  const consolidationMode = isConsolidationSprint || !!base.consolidationMode;
  const cycleStartDate = cycleBlockStart;
  const phaseRanges = phaseRangesForCycle(cycleStartDate);
  const snapshot = {
    today,
    status,
    daysUntilStart: futureStart ? Math.abs(rawElapsed) : 0,
    isConsolidationSprint,
    phase: hud.phase,
    phaseTitle: hud.phaseTitle,
    session1YMD,
    session2YMD,
    projections,
    sprintLessons: persist.sprintLessons,
    anchorLesson,
    anchorStartDate,
    sprintOffsetDays: persist.sprintOffsetDays,
    elapsed: futureStart ? rawElapsed : offsetInLesson,
    rawElapsed,
    futureStart,
    locked: futureStart || isConsolidationSprint,
    countdownDays: futureStart ? Math.abs(rawElapsed) : 0,
    previewDay1: futureStart,
    consolidationMode,
    frozenLesson: consolidationMode ? currentLesson : null,
    frozenCycleDay: consolidationMode ? cycleDay : null,
    currentLesson,
    cycleDay,
    cyclePhase: fsrsPhase.id,
    phaseCode: fsrsPhase.code,
    phaseLabel: fsrsPhase.label,
    cycleStartDate,
    cycleEndDate: addDaysKey(cycleStartDate, CYCLE_DAYS - 1),
    phaseRanges,
    nextNaoSanDate: ""
  };
  snapshot.nextNaoSanDate = nextNaoSanDate(snapshot);
  snapshot.nextSessionIso = `${snapshot.nextNaoSanDate}T19:00:00`;
  return snapshot;
}

export function formatHeaderLine(snap) {
  const nao = formatShortDate(snap.nextNaoSanDate);
  if (snap.futureStart) {
    const n = snap.countdownDays;
    const unit = n === 1 ? "day" : "days";
    return `L${snap.currentLesson} · in ${n} ${unit} · Nao-san ${nao}`;
  }
  const sprint = snap.consolidationMode || snap.isConsolidationSprint ? " · sprint" : "";
  return `L${snap.currentLesson} · Day ${snap.cycleDay}/14 · Nao-san ${nao}${sprint}`;
}

/** Spec HUD pill: `L43 · DAY 4/14 · P2` */
export function formatHudLine(snap) {
  const phase = snap.phase || specHudPhase(snap.cycleDay).phase;
  if (snap.futureStart) {
    const n = snap.countdownDays;
    const unit = n === 1 ? "day" : "days";
    return `L${snap.currentLesson} · in ${n} ${unit} · P${phase}`;
  }
  return `L${snap.currentLesson} · DAY ${snap.cycleDay}/14 · P${phase}`;
}

export function lessonRoadmap(input = {}, todayKey, fromLesson, toLesson = MAX_LESSON) {
  const snap = resolveSchedule(input, todayKey);
  const from = clampLesson(fromLesson ?? snap.anchorLesson);
  const to = clampLesson(toLesson);
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const rows = [];
  for (let L = lo; L <= hi; L++) {
    const win = snap.projections && snap.projections[L];
    const start = win ? win.startYMD : addDaysKey(
      snap.anchorStartDate,
      (L - snap.anchorLesson) * CYCLE_DAYS
    );
    const end = win ? win.endYMD : addDaysKey(start, CYCLE_DAYS - 1);
    const session1Date = win ? win.session1YMD : addDaysKey(start, 6);
    const session2Date = win ? win.session2YMD : addDaysKey(start, 13);
    const cycleStart = (win && win.hasSprint && L === snap.currentLesson && snap.cycleDay)
      ? snap.cycleStartDate
      : start;
    rows.push({
      lessonId: L,
      startDate: start,
      endDate: end,
      session1Date,
      session2Date,
      rangeLabel: formatRange(start, end),
      phases: phaseRangesForCycle(cycleStart),
      hasSprint: !!(win && win.hasSprint),
      durationDays: win ? win.durationDays : CYCLE_DAYS,
      current: L === snap.currentLesson,
      past: !snap.futureStart && L < snap.currentLesson,
      future: snap.futureStart || L > snap.currentLesson
    });
  }
  return rows;
}

export function configPatchFromSnapshot(snap) {
  return {
    anchorLesson: snap.anchorLesson,
    anchorStartDate: snap.anchorStartDate,
    sprintOffsetDays: snap.sprintOffsetDays,
    sprintLessons: snap.sprintLessons || [],
    scheduleAnchor: {
      anchorLesson: snap.anchorLesson,
      anchorStartDate: snap.anchorStartDate,
      sprintLessons: snap.sprintLessons || [],
      updatedAt: Date.now()
    },
    currentLesson: snap.currentLesson,
    cycleDay: snap.cycleDay,
    cyclePhase: snap.cyclePhase,
    cycleAnchorDate: snap.cycleStartDate,
    lastCycleTickDate: snap.today,
    nextSessionIso: snap.nextSessionIso,
    consolidationMode: !!snap.consolidationMode,
    frozenLesson: snap.frozenLesson,
    frozenCycleDay: snap.frozenCycleDay
  };
}
