/**
 * Kotoba Quest: Chronicles of the Dual Realm — Phase 1 engine.
 * Lazy-loaded only from #/quest.
 */
import { TutorialEngine } from "../tutorial-engine.js";
import { getHabitConfig } from "../firebase-store.js";
import {
  loadQuestPack,
  loadQuestSave,
  persistQuestSave,
  currentLessonNumber,
  buildPools,
  applyStrikeToFsrs,
  pushNaoWatchlist,
  todaySummarySafe,
  setSprint,
  scheduleSnapshot,
  isLiveRehearsalDay,
  archetypeById,
  getOverlay
} from "./data-adapter.js";
import { createEncounterDirector } from "./encounter-director.js";
import {
  MAPS, mapById, walkable, bfsPath, facingOf, entityAt, facingTile,
  createWorldRenderer, VIEW_W, VIEW_H
} from "./world.js";
import { createBattle } from "./battle.js";
import { startBgm, stopBgm, sfx, speakJa, resumeAudio } from "./chiptune-audio.js";

const TITLE = "Kotoba Quest: Chronicles of the Dual Realm";
const RULA_MAP = { 1: "meishi_village", 43: "kizashi_sky_watch" };

let mounted = false;
let raf = 0;
let save = null;
let map = null;
let renderer = null;
let battle = null;
let director = null;
let walkQueue = [];
let logLine = "";
let mode = "overworld"; // overworld | talk | shrine | dojo | battle
let shrineStep = 0;
let rootEl = null;
let onTodayRefresh = null;

function monsterSrc(name) {
  return new URL(`../../assets/quest/monsters/${name}.png`, import.meta.url).href;
}

function hud() {
  return rootEl;
}

function setLog(s) {
  logLine = s;
  const el = hud() && hud().querySelector("#quest-log");
  if (el) el.textContent = s;
}

function paintHudChrome() {
  const hp = hud().querySelector("#quest-hp-val");
  const gold = hud().querySelector("#quest-gold-val");
  const mapName = hud().querySelector("#quest-map-name");
  if (hp) hp.textContent = `${save.hp}/${save.maxHp}`;
  if (gold) gold.textContent = String(save.gold || 0);
  if (mapName) mapName.textContent = map.titleJp || map.title || map.id;
}

async function persist() {
  save.x = save.x;
  save.mapId = map.id;
  save.lessonId = map.lessonId || save.lessonId;
  await persistQuestSave(save);
}

function poolsFor(lessonId) {
  const snap = scheduleSnapshot();
  const watch = (typeof window !== "undefined" && window.__questWatchlist) || [];
  return buildPools(lessonId || save.lessonId || 1, watch);
}

function monsterFor(prompt, bucket) {
  const family = (prompt && prompt.family) || "noun";
  const packArch = [
    ["copula", "copula_mushroom"],
    ["noun", "noun_slime"],
    ["te", "te_wolf"],
    ["appearance_soudesu", "sou_wisp"],
    ["te_kimasu", "kuru_fish"],
    ["yosasoudesu", "adj_plant"],
    ["bounty", "wanted_metal"],
    ["keigo_honorific", "keigo_knight"]
  ];
  let id = "noun_slime";
  for (const [fam, arch] of packArch) {
    if (family === fam) { id = arch; break; }
  }
  if (bucket === "bounty") id = "wanted_metal";
  if (prompt && /furisou|降将/.test(prompt.id || "")) id = "furisou";
  if (prompt && /kage|gatekeeper/.test(prompt.id || prompt.family || "")) id = "kage_meishi";
  const arch = archetypeById(id) || { id, name: "Slime", nameJp: "スライム", sprite: "slime", hp: 10, palette: "base" };
  return {
    ...arch,
    hp: arch.hp,
    maxHp: arch.hp,
    spriteUrl: monsterSrc(arch.sprite || "slime")
  };
}

async function beginBattle(prompt, bucket, opts = {}) {
  if (!prompt) {
    setLog("Encounter skipped — no card.");
    return;
  }
  mode = "battle";
  startBgm("battle");
  const mount = hud().querySelector("#quest-battle-slot");
  battle.start({
    prompt: { ...prompt, lessonId: map.lessonId || save.lessonId },
    monster: opts.monster || monsterFor(prompt, bucket),
    playerHp: save.hp,
    lessonId: map.lessonId,
    bucket
  });
  hud().setAttribute("data-quest-mode", "battle");
}

async function onBattleResolve({ prompt, outcome, responseMs }) {
  const cardId = prompt.cardId || prompt.id;
  try {
    await applyStrikeToFsrs(cardId, outcome.fsrsRating, responseMs, prompt);
  } catch (e) {
    console.warn("[quest] fsrs", e);
  }
  if (outcome.watchlist) {
    try {
      const list = await pushNaoWatchlist({
        cardId,
        promptEn: prompt.promptEn,
        promptJp: prompt.promptJp,
        latencyMs: responseMs
      });
      window.__questWatchlist = list;
    } catch (e) { /* guest */ }
  }
  if (typeof onTodayRefresh === "function") {
    try { await onTodayRefresh(); } catch (e) {}
  }
  try { await todaySummarySafe(); } catch (e) {}
}

function wakeAtShrine() {
  const shrine = map.shrine || map.spawn;
  save.x = shrine.x;
  save.y = shrine.y;
  save.hp = save.maxHp;
  mode = "overworld";
  hud().setAttribute("data-quest-mode", "overworld");
  startBgm(map.lessonId === 43 ? "town43" : "overworld");
  setLog("祠で目が覚めた。Gold / XP / FSRS はそのまま。");
  persist();
}

function onBattleEnd(ev) {
  battle.abort();
  hud().setAttribute("data-quest-mode", "overworld");
  if (ev.result === "wipe") {
    wakeAtShrine();
    return;
  }
  if (ev.result === "win") {
    save.gold = (save.gold || 0) + (ev.gold || 0);
    save.xp = (save.xp || 0) + (ev.xp || 0);
    if (ev.state) save.hp = ev.state.playerHp;
    setLog("たたかい に かった！");
  } else {
    setLog("にげた。");
  }
  mode = "overworld";
  startBgm(map.lessonId === 43 ? "town43" : "overworld");
  paintHudChrome();
  persist();
}

function tryEncounter() {
  if (mode !== "overworld") return;
  const hit = director.noteStep();
  if (!hit || !hit.card) return;
  beginBattle(hit.card, hit.bucket);
}

function step(dx, dy) {
  if (mode !== "overworld") return;
  resumeAudio();
  const nx = save.x + dx;
  const ny = save.y + dy;
  if (!walkable(map, nx, ny)) return;
  save.x = nx;
  save.y = ny;
  save.facing = facingOf(dx, dy);
  sfx("step");
  tryEncounter();
  persistSoon();
}

let persistTimer = 0;
function persistSoon() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = 0;
    persist();
  }, 400);
}

function followWalk() {
  if (!walkQueue.length || mode !== "overworld") return;
  const n = walkQueue.shift();
  const dx = n.x - save.x;
  const dy = n.y - save.y;
  step(dx, dy);
}

function interact() {
  if (mode === "talk") {
    closeTalk();
    return;
  }
  if (mode !== "overworld") return;
  const t = facingTile(save.x, save.y, save.facing);
  const ent = entityAt(map, t.x, t.y) || entityAt(map, save.x, save.y);
  if (!ent) {
    setLog("……");
    return;
  }
  handleEntity(ent);
}

function handleEntity(ent) {
  if (ent.kind === "npc" || ent.kind === "notice" || ent.kind === "mart" || ent.kind === "inn") {
    openTalk(ent.name, ent.line);
    return;
  }
  if (ent.kind === "shrine") {
    openShrine();
    return;
  }
  if (ent.kind === "dojo") {
    openDojo();
    return;
  }
  if (ent.kind === "dungeon" || ent.kind === "stairs_up") {
    warp(ent.dest, ent.destX, ent.destY);
    return;
  }
  if (ent.kind === "gatekeeper") {
    openTalk(ent.name, ent.line);
    const ov = getOverlay(1);
    const prompt = (ov && ov.prompts && ov.prompts[0]) || null;
    setTimeout(() => beginBattle(prompt, "active", { monster: monsterFor({ family: "copula", id: "kage" }, "active") }), 600);
    return;
  }
  if (ent.kind === "boss") {
    const ov = getOverlay(43);
    const prompt = (ov && ov.prompts && ov.prompts[0]) || null;
    openTalk(ent.name, ent.line);
    setTimeout(() => beginBattle(prompt, "active", { monster: monsterFor({ family: "appearance_soudesu", id: "furisou" }, "active") }), 600);
  }
}

function openTalk(title, body) {
  mode = "talk";
  const box = hud().querySelector("#quest-talk");
  if (!box) return;
  box.hidden = false;
  box.querySelector("[data-talk-title]").textContent = title || "";
  box.querySelector("[data-talk-body]").textContent = body || "";
  speakJa(body);
}

function closeTalk() {
  const box = hud().querySelector("#quest-talk");
  if (box) box.hidden = true;
  mode = "overworld";
}

function warp(mapId, x, y) {
  const next = mapById(mapId);
  map = next;
  save.mapId = next.id;
  save.lessonId = next.lessonId;
  save.dungeonFloor = next.floor || 0;
  save.x = x != null ? x : next.spawn.x;
  save.y = y != null ? y : next.spawn.y;
  director.setPools(poolsFor(next.lessonId));
  startBgm(next.dungeon ? "battle" : (next.lessonId === 43 ? "town43" : "overworld"));
  setLog((next.titleJp || next.title) + " へ。");
  paintHudChrome();
  persist();
}

function rula() {
  const cur = map.lessonId === 43 ? 43 : 1;
  const destLesson = cur === 1 ? 43 : 1;
  const destId = RULA_MAP[destLesson];
  warp(destId);
  setLog("ルーラ！ " + (destLesson === 1 ? "名詞の村" : "兆しのスカイウォッチ"));
  sfx("crit");
}

const FORGE_LEMMAS = ["行く", "来る", "食べる", "いい", "降る"];
const FORGE_FORMS = ["te", "sou", "te_kuru", "masu", "nai", "ta"];

function openShrine() {
  mode = "shrine";
  shrineStep = 0;
  save.forge = save.forge || { lemma: "", form: "", attempt: "" };
  startBgm("shrine");
  renderShrine();
  requestAnimationFrame(() => TutorialEngine.maybeTrigger("tut_quest_shrine"));
}

function renderShrine() {
  const panel = hud().querySelector("#quest-shrine");
  if (!panel) return;
  panel.hidden = false;
  const f = save.forge || {};
  const stages = ["語を選ぶ", "形を選ぶ", "活用する", "刻印"];
  let body = `<p class="dq-window">祠 四段鍛錬 — ${stages[shrineStep]}</p>`;
  if (shrineStep === 0) {
    body += `<div class="cloze-pills">${FORGE_LEMMAS.map(l => `<button type="button" data-forge-lemma="${l}">${l}</button>`).join("")}</div>`;
  } else if (shrineStep === 1) {
    body += `<p>${f.lemma}</p><div class="cloze-pills">${FORGE_FORMS.map(fm => `<button type="button" data-forge-form="${fm}">${fm}</button>`).join("")}</div>`;
  } else if (shrineStep === 2) {
    const choices = ["行って", "行いて", "よさそう", "いいそう", "行って来ます", "降ります"];
    body += `<p>${f.lemma} → ${f.form}</p><div class="conj-pad">${choices.map(c => `<button type="button" data-forge-ans="${c}">${c}</button>`).join("")}</div>`;
  } else {
    body += `<p>刻印: ${f.lemma} ${f.form} = ${f.attempt || "…"}</p><button type="button" class="quest-wide" data-forge-stamp>印を押す</button>`;
  }
  body += `<button type="button" class="quest-ghost" data-forge-close>戻る</button>`;
  panel.innerHTML = body;
  panel.querySelectorAll("[data-forge-lemma]").forEach(b => b.addEventListener("click", () => {
    save.forge.lemma = b.getAttribute("data-forge-lemma");
    shrineStep = 1;
    renderShrine();
  }));
  panel.querySelectorAll("[data-forge-form]").forEach(b => b.addEventListener("click", () => {
    save.forge.form = b.getAttribute("data-forge-form");
    shrineStep = 2;
    renderShrine();
  }));
  panel.querySelectorAll("[data-forge-ans]").forEach(b => b.addEventListener("click", () => {
    save.forge.attempt = b.getAttribute("data-forge-ans");
    shrineStep = 3;
    renderShrine();
  }));
  const stamp = panel.querySelector("[data-forge-stamp]");
  if (stamp) stamp.addEventListener("click", async () => {
    const prompt = {
      id: `forge:${save.forge.lemma}:${save.forge.form}`,
      cardId: `forge:${save.forge.lemma}:${save.forge.form}`,
      accept: [save.forge.attempt],
      promptEn: "Shrine forge",
      family: save.forge.form,
      lessonId: map.lessonId
    };
    await applyStrikeToFsrs(prompt.cardId, 3, 2000, prompt);
    sfx("save");
    setLog("祠に刻印した。");
    closeShrine();
  });
  const close = panel.querySelector("[data-forge-close]");
  if (close) close.addEventListener("click", closeShrine);
}

function closeShrine() {
  const panel = hud().querySelector("#quest-shrine");
  if (panel) { panel.hidden = true; panel.innerHTML = ""; }
  mode = "overworld";
  startBgm(map.lessonId === 43 ? "town43" : "overworld");
}

async function openDojo() {
  mode = "dojo";
  const panel = hud().querySelector("#quest-dojo");
  if (!panel) return;
  panel.hidden = false;
  let cfg = {};
  try { cfg = await getHabitConfig(); } catch (e) {}
  const snap = scheduleSnapshot();
  const live = isLiveRehearsalDay(snap.cycleDay);
  const sprintOn = (snap.sprintLessons || []).includes(snap.currentLesson);
  const watch = cfg.naoWatchlist || [];
  panel.innerHTML = `
    <div class="dq-window">
      <p>直人先生ギルド道場</p>
      <p>Day ${snap.cycleDay}/14 ${live ? "· ライブリハーサル期間" : ""}</p>
      <p>Watchlist ${watch.length}</p>
    </div>
    <button type="button" class="quest-wide" data-dojo-bounty id="quest-bounty-btn">Watchlist bounty</button>
    <button type="button" class="quest-wide" data-dojo-live ${live ? "" : "disabled"}>Live rehearsal</button>
    <button type="button" class="quest-wide" data-dojo-sprint aria-pressed="${sprintOn ? "true" : "false"}">Consolidation sprint ${sprintOn ? "ON" : "OFF"}</button>
    <button type="button" class="quest-ghost" data-dojo-close>戻る</button>`;
  panel.querySelector("[data-dojo-bounty]").addEventListener("click", async () => {
    closeDojo();
    const pools = buildPools(43, watch);
    const card = (pools.bounty[0] || pools.active[0]);
    beginBattle(card, "bounty");
  });
  panel.querySelector("[data-dojo-live]").addEventListener("click", () => {
    if (!live) return;
    closeDojo();
    const pools = buildPools(43, watch);
    beginBattle(pools.active[0], "active");
  });
  panel.querySelector("[data-dojo-sprint]").addEventListener("click", async () => {
    await setSprint(!sprintOn);
    sfx("ok");
    openDojo();
  });
  panel.querySelector("[data-dojo-close]").addEventListener("click", closeDojo);
}

function closeDojo() {
  const panel = hud().querySelector("#quest-dojo");
  if (panel) { panel.hidden = true; panel.innerHTML = ""; }
  mode = "overworld";
}

function bindKeys() {
  if (rootEl.dataset.keys === "1") return;
  rootEl.dataset.keys = "1";
  window.addEventListener("keydown", onKey);
}

function onKey(e) {
  if (!mounted) return;
  const hash = window.location.hash || "";
  if (!hash.startsWith("#/quest")) return;
  if (TutorialEngine.activeId) return;
  const k = e.key;
  if (mode === "battle") return;
  if (k === "ArrowUp" || k === "w" || k === "W") { e.preventDefault(); step(0, -1); }
  else if (k === "ArrowDown" || k === "s" || k === "S") { e.preventDefault(); step(0, 1); }
  else if (k === "ArrowLeft" || k === "a" || k === "A") { e.preventDefault(); step(-1, 0); }
  else if (k === "ArrowRight" || k === "d" || k === "D") { e.preventDefault(); step(1, 0); }
  else if (k === "Enter" || k === " ") { e.preventDefault(); interact(); }
  else if (k === "r" || k === "R") { e.preventDefault(); rula(); }
}

function bindPad() {
  const pad = hud().querySelector("#quest-dpad");
  if (!pad || pad.dataset.bound === "1") return;
  pad.dataset.bound = "1";
  pad.addEventListener("pointerdown", e => {
    const btn = e.target.closest("[data-pad]");
    if (!btn) return;
    e.preventDefault();
    const d = btn.getAttribute("data-pad");
    if (d === "up") step(0, -1);
    if (d === "down") step(0, 1);
    if (d === "left") step(-1, 0);
    if (d === "right") step(1, 0);
    if (d === "a") interact();
  });
}

function bindCanvasTap(canvas) {
  canvas.addEventListener("pointerdown", e => {
    if (mode !== "overworld") return;
    resumeAudio();
    const tile = renderer.canvasToTile(e.clientX, e.clientY, save);
    const ent = entityAt(map, tile.x, tile.y);
    if (ent && tile.x === save.x && tile.y === save.y) {
      handleEntity(ent);
      return;
    }
    walkQueue = bfsPath(map, { x: save.x, y: save.y }, tile);
  });
}

function loop() {
  if (!mounted) return;
  followWalk();
  renderer.draw(map, save, save.companions);
  paintHudChrome();
  raf = requestAnimationFrame(loop);
}

function markup() {
  return `
  <div class="quest-console-grid" id="quest-console">
    <div class="quest-stage">
      <canvas id="quest-canvas" width="${VIEW_W}" height="${VIEW_H}" aria-label="Quest overworld"></canvas>
      <div class="dq-window" id="quest-log">Dual Realm</div>
      <div class="dq-window quest-status">HP <span id="quest-hp-val">40/40</span> · 金 <span id="quest-gold-val">0</span> · <span id="quest-map-name">Village</span></div>
      <div id="quest-battle-slot"></div>
      <aside id="quest-talk" class="dq-window" hidden>
        <strong data-talk-title></strong>
        <p data-talk-body></p>
        <button type="button" data-talk-close>OK</button>
      </aside>
      <aside id="quest-shrine" class="dq-window quest-modal" hidden></aside>
      <aside id="quest-dojo" class="dq-window quest-modal" hidden></aside>
    </div>
    <div class="quest-dock">
      <p class="quest-title">${TITLE}</p>
      <div class="quest-cmd" id="quest-overworld-cmd">
        <button type="button" data-ow="talk">はなす</button>
        <button type="button" id="quest-rula-btn" data-ow="rula">ルーラ</button>
        <button type="button" data-ow="shrine">ほこら</button>
        <button type="button" data-ow="dojo">どうじょう</button>
      </div>
      <div class="quest-dpad" id="quest-dpad" aria-label="D-pad">
        <span></span><button type="button" data-pad="up">▲</button><span></span>
        <button type="button" data-pad="left">◀</button>
        <button type="button" data-pad="a">A</button>
        <button type="button" data-pad="right">▶</button>
        <span></span><button type="button" data-pad="down">▼</button><span></span>
      </div>
      <div class="quest-companions" id="quest-companions"></div>
    </div>
  </div>`;
}

function paintCompanions() {
  const el = hud().querySelector("#quest-companions");
  if (!el) return;
  const names = { furi: "フリ", shiori: "シオリ", hibiki: "ヒビキ" };
  el.innerHTML = (save.companions || []).map(id => `<span class="quest-chip">${names[id] || id}</span>`).join("") || "<span class='quest-chip'>solo</span>";
}

export async function mountQuest(el, opts = {}) {
  rootEl = el;
  onTodayRefresh = opts.onTodayRefresh || null;
  await loadQuestPack();
  const lesson = await currentLessonNumber();
  save = await loadQuestSave();
  if (!save.companions || !save.companions.length) save.companions = ["furi", "shiori", "hibiki"].filter((_, i) => lesson >= [2, 13, 26][i]);
  window.__questWatchlist = [];
  try {
    const cfg = await getHabitConfig();
    window.__questWatchlist = cfg.naoWatchlist || [];
  } catch (e) {}
  map = mapById(save.mapId || (lesson >= 43 ? "kizashi_sky_watch" : "meishi_village"));
  if (!MAPS[save.mapId]) {
    map = mapById(lesson >= 43 ? "kizashi_sky_watch" : "meishi_village");
    save.mapId = map.id;
    save.x = map.spawn.x;
    save.y = map.spawn.y;
  }
  director = createEncounterDirector({ seed: Date.now() % 99991, pools: poolsFor(map.lessonId) });
  el.innerHTML = markup();
  const canvas = el.querySelector("#quest-canvas");
  renderer = createWorldRenderer(canvas);
  renderer.preload();
  battle = createBattle({
    mount: el.querySelector("#quest-battle-slot"),
    onResolve: onBattleResolve,
    onEnd: onBattleEnd
  });
  bindKeys();
  bindPad();
  bindCanvasTap(canvas);
  el.querySelector("[data-talk-close]")?.addEventListener("click", closeTalk);
  el.querySelector("#quest-overworld-cmd")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-ow]");
    if (!btn) return;
    const a = btn.getAttribute("data-ow");
    if (a === "talk") interact();
    if (a === "rula") rula();
    if (a === "shrine") openShrine();
    if (a === "dojo") openDojo();
  });
  paintCompanions();
  paintHudChrome();
  setLog(TITLE);
  mounted = true;
  startBgm(map.lessonId === 43 ? "town43" : "overworld");
  if (raf) cancelAnimationFrame(raf);
  raf = requestAnimationFrame(loop);
  requestAnimationFrame(() => TutorialEngine.maybeTrigger("tut_quest_overworld"));
  return { title: TITLE };
}

export function unmountQuest() {
  mounted = false;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  stopBgm();
  if (battle) battle.abort();
}

export { TITLE, MAPS };
