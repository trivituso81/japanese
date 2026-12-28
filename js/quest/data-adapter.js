/**
 * Quest data adapter — overlays, inflections, player_save_v2, FSRS bridge.
 * japanese-data.js stays read-only; scheduler math stays in fsrs-scheduler.js.
 */
import { cacheGet, getHabitConfig, setHabitConfig } from "../firebase-store.js";
import { gradeCard, getInventory, getTodaySummary } from "../fsrs-scheduler.js";
import { computeScheduleState } from "../schedule-engine.js";
import { toggleConsolidationSprint } from "../tutor-companion.js";

export const SAVE_KEY = "player_save_v2";
export const QUEST_DATA_VERSION = 1;

const COMPANION_UNLOCK = Object.freeze([
  { id: "furi", lesson: 2, name: "Furi", nameJp: "フリ" },
  { id: "shiori", lesson: 13, name: "Shiori", nameJp: "シオリ" },
  { id: "hibiki", lesson: 26, name: "Hibiki", nameJp: "ヒビキ" }
]);

let pack = null;

function assetUrl(rel) {
  if (typeof document !== "undefined" && document.baseURI) {
    return new URL(rel, document.baseURI).href;
  }
  return rel;
}

async function fetchJson(rel) {
  if (typeof fetch !== "function") {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
    return JSON.parse(readFileSync(join(root, rel), "utf8"));
  }
  const url = assetUrl(rel);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`quest data ${rel} ${res.status}`);
  return res.json();
}

export async function loadQuestPack() {
  if (pack) return pack;
  const [inflections, grammarTemplates, monsterCatalog, overlay01, overlay43] = await Promise.all([
    fetchJson("data/quest/inflections.json"),
    fetchJson("data/quest/grammar_templates.json"),
    fetchJson("data/quest/monster_catalog.json"),
    fetchJson("data/quest/overlays/quest_lesson_overlay_01.json"),
    fetchJson("data/quest/overlays/quest_lesson_overlay_43.json")
  ]);
  pack = {
    inflections,
    grammarTemplates,
    monsterCatalog,
    overlays: {
      1: overlay01,
      43: overlay43
    }
  };
  return pack;
}

export function getOverlay(lessonId) {
  const n = Number(lessonId);
  return pack && pack.overlays[n] ? pack.overlays[n] : null;
}

export function inflect(lemma, form) {
  const row = pack && pack.inflections && pack.inflections.lemmas[lemma];
  if (!row || !row.forms[form]) return null;
  return row.forms[form];
}

export function lemmaRow(lemma) {
  return pack && pack.inflections && pack.inflections.lemmas[lemma];
}

export function forms13() {
  return (pack && pack.inflections && pack.inflections.forms) || [];
}

export function archetypeById(id) {
  return (pack && pack.monsterCatalog.archetypes || []).find(a => a.id === id) || null;
}

export function palettes() {
  return (pack && pack.monsterCatalog.palettes) || [];
}

export function unlockedCompanions(currentLesson) {
  const n = Number(currentLesson) || 0;
  return COMPANION_UNLOCK.filter(c => n >= c.lesson).map(c => c.id);
}

export function companionMeta() {
  return COMPANION_UNLOCK.slice();
}

export async function currentLessonNumber() {
  try {
    const cfg = await getHabitConfig();
    const snap = computeScheduleState(cfg);
    return Number(snap.currentLesson || cfg.currentLesson || 43) || 43;
  } catch (e) {
    return 43;
  }
}

export function defaultSave(lesson = 43) {
  const companions = unlockedCompanions(lesson);
  return {
    version: 2,
    hp: 40,
    maxHp: 40,
    mp: 20,
    maxMp: 20,
    lv: lesson >= 43 ? 43 : 1,
    gold: 0,
    xp: 0,
    mapId: lesson >= 43 ? "kizashi_sky_watch" : "meishi_village",
    lessonId: lesson >= 43 ? 43 : 1,
    mapRev: 3,
    x: lesson >= 43 ? 6 : 14,
    y: lesson >= 43 ? 16 : 16,
    facing: "down",
    companions,
    shrineStage: 0,
    dungeonFloor: 0,
    flags: {},
    inventory: [],
    forge: { lemma: "", form: "", attempt: "" },
    updatedAt: Date.now()
  };
}

export function loadLocalSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 2) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

export function writeLocalSave(save) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    return true;
  } catch (e) {
    return false;
  }
}

export async function loadQuestSave() {
  const local = typeof localStorage !== "undefined" ? loadLocalSave() : null;
  let cloud = null;
  try {
    const cfg = await getHabitConfig();
    cloud = cfg && cfg.questSave && cfg.questSave.version === 2 ? cfg.questSave : null;
  } catch (e) { /* guest */ }
  const lesson = await currentLessonNumber();
  const fallback = defaultSave(lesson);
  const picked = [local, cloud].filter(Boolean).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  const save = { ...fallback, ...(picked || {}) };
  save.companions = unlockedCompanions(lesson);
  save.version = 2;
  return save;
}

export async function persistQuestSave(save) {
  const next = { ...save, version: 2, updatedAt: Date.now() };
  writeLocalSave(next);
  try {
    await setHabitConfig({ questSave: next });
  } catch (e) { /* guest / permission-denied */ }
  return next;
}

export async function readNaoWatchlist() {
  try {
    const cfg = await getHabitConfig();
    return Array.isArray(cfg.naoWatchlist) ? cfg.naoWatchlist.slice() : [];
  } catch (e) {
    const cached = cacheGet("config", {}) || {};
    return Array.isArray(cached.naoWatchlist) ? cached.naoWatchlist.slice() : [];
  }
}

export async function pushNaoWatchlist(entry) {
  const list = await readNaoWatchlist();
  const row = {
    cardId: entry.cardId,
    promptEn: entry.promptEn || "",
    promptJp: entry.promptJp || "",
    latencyMs: entry.latencyMs || 0,
    atIso: new Date().toISOString()
  };
  const next = [row, ...list.filter(x => x.cardId !== row.cardId)].slice(0, 40);
  try {
    await setHabitConfig({ naoWatchlist: next });
  } catch (e) { /* guest */ }
  return next;
}

export async function removeNaoWatchlist(cardId) {
  const list = await readNaoWatchlist();
  const next = list.filter(x => x.cardId !== cardId);
  try {
    await setHabitConfig({ naoWatchlist: next });
  } catch (e) { /* guest */ }
  return next;
}

export function liveFsrsCards() {
  const inv = typeof getInventory === "function" ? getInventory() : [];
  const nowIso = new Date().toISOString();
  const now = Date.now();
  return inv.map(item => {
    const live = cacheGet("card:" + item.cardId, null) || {};
    return { ...item, ...live, cardId: item.cardId };
  }).map(card => {
    const due = Date.parse(card.dueIso);
    const overdue = Number.isFinite(due) && due <= now && card.reps > 0 && card.state !== "New";
    return { ...card, overdue, nowIso };
  });
}

export function overlayPrompts(lessonId) {
  const ov = getOverlay(lessonId);
  return (ov && ov.prompts) || [];
}

export function buildPools(lessonId, watchlist) {
  const prompts = overlayPrompts(lessonId);
  const bountyIds = new Set((watchlist || []).map(w => w.cardId));
  const fsrs = liveFsrsCards();
  const due = fsrs.filter(c => c.overdue).map(c => ({
    id: c.cardId,
    cardId: c.cardId,
    lessonId: c.lessonId,
    itemType: c.itemType,
    mode: c.itemType === "cloze" ? "cloze" : "spoken_8s",
    promptEn: c.cardId,
    accept: [],
    source: "fsrs"
  }));
  const bounty = prompts.filter(p => bountyIds.has(p.id)).concat(
    (watchlist || []).map(w => prompts.find(p => p.id === w.cardId) || {
      id: w.cardId,
      cardId: w.cardId,
      mode: "spoken_8s",
      promptEn: w.promptEn || "Watchlist bounty",
      promptJp: w.promptJp || "",
      accept: w.promptJp ? [w.promptJp] : [],
      choices: [],
      family: "bounty",
      source: "bounty"
    })
  );
  const active = prompts.map(p => ({ ...p, cardId: p.id, source: "overlay" }));
  return { bounty, active, due };
}

export async function applyStrikeToFsrs(cardId, rating, responseMs, prompt) {
  const id = cardId || (prompt && (prompt.cardId || prompt.id));
  if (!id) return null;
  const after = await gradeCard(id, rating, { responseMs: responseMs || 0 });
  return after;
}

export async function todaySummarySafe() {
  try {
    return await getTodaySummary();
  } catch (e) {
    return null;
  }
}

export async function setSprint(on) {
  return toggleConsolidationSprint(!!on);
}

export function scheduleSnapshot() {
  const cfg = cacheGet("config", {}) || {};
  try {
    return computeScheduleState(cfg);
  } catch (e) {
    return { currentLesson: 43, cycleDay: 1 };
  }
}

export function isLiveRehearsalDay(day) {
  const d = Number(day);
  return (d >= 5 && d <= 7) || (d >= 12 && d <= 14);
}

export function spriteUrl(kind, name) {
  if (kind === "tile") return assetUrl(`assets/quest/tiles/${name}.png`);
  if (kind === "monster") return assetUrl(`assets/quest/monsters/${name}.png`);
  return assetUrl(`assets/quest/sprites/${name}.png`);
}
