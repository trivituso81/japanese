/**
 * Kotoba Quest: Chronicles of the Dual Realm — SNES overworld engine.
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
  removeNaoWatchlist,
  todaySummarySafe,
  setSprint,
  scheduleSnapshot,
  isLiveRehearsalDay,
  archetypeById,
  getOverlay
} from "./data-adapter.js";
import { createEncounterDirector } from "./encounter-director.js";
import {
  MAPS, mapById, walkable, bfsPath, facingOf, entityAt, facingTile, doorAt,
  createWorldRenderer, VIEW_W, VIEW_H, STEP_MS, FADE_MS, MAP_REV, loadAtlas, TID
} from "./world.js";
import { monsterUrl, monsterSize, portraitUrl } from "./pixel-atlas.js";
import { createBattle } from "./battle.js";
import { startBgm, stopBgm, sfx, speakJa, resumeAudio } from "./chiptune-audio.js";

const TITLE = "Kotoba Quest: Chronicles of the Dual Realm";
const HERO = "永夢";
const RULA_MAP = { 1: "meishi_village", 43: "kizashi_sky_watch" };

let mounted = false;
let raf = 0;
let save = null;
let map = null;
let renderer = null;
let battle = null;
let lastBucket = "active";
let director = null;
let walkQueue = [];
let logLine = "";
let mode = "overworld";
let shrineStep = 0;
let rootEl = null;
let onTodayRefresh = null;
let moving = null;
let fading = null;

function hud() {
  return rootEl;
}

function setLog(s) {
  logLine = s;
  const el = hud() && hud().querySelector("#quest-log");
  if (el) el.textContent = s;
}

function hasCrest(lessonId) {
  const k = "crest_" + (lessonId || map.lessonId || 1);
  return !!(save.flags && save.flags[k]);
}

function mapLabel(m) {
  if (!m) return "";
  if (m.lessonId === 43 && !m.interior && !m.dungeon) return "きざしの見張り台（第43課）";
  if (m.lessonId === 1 && !m.interior && !m.dungeon) return "名刺の村（第1課）";
  return m.titleHud || m.titleJp || m.title || m.id;
}

function paintHudChrome() {
  if (!hud() || !save) return;
  const hp = hud().querySelector("#quest-hp-val");
  const mp = hud().querySelector("#quest-mp-val");
  const gold = hud().querySelector("#quest-gold-val");
  const lv = hud().querySelector("#quest-lv-val");
  const mapName = hud().querySelector("#quest-map-name");
  const hero = hud().querySelector("#quest-hero-name");
  if (hero) hero.textContent = HERO;
  if (hp) hp.textContent = `${save.hp}/${save.maxHp}`;
  if (mp) mp.textContent = `${save.mp}/${save.maxMp}`;
  if (gold) gold.textContent = String(save.gold || 0);
  if (lv) lv.textContent = String(save.lv || save.lessonId || 1);
  if (mapName) mapName.textContent = mapLabel(map);
}

async function persist() {
  save.mapId = map.id;
  save.lessonId = map.lessonId || save.lessonId;
  save.mapRev = MAP_REV;
  await persistQuestSave(save);
}

function poolsFor(lessonId) {
  const watch = (typeof window !== "undefined" && window.__questWatchlist) || [];
  return buildPools(lessonId || save.lessonId || 1, watch);
}

function artFor(arch, lessonId) {
  if (arch.id === "furisou" || arch.sprite === "furisou") return "furisou";
  if (arch.id === "kage_meishi" || arch.sprite === "kage") return "kage";
  const n = Number(lessonId) || 1;
  if (n >= 43) return "griffin";
  if (n >= 14) return "soldat";
  return "slime";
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
  let palette = arch.palette || "base";
  if (bucket === "due") palette = "veteran_n4";
  if (bucket === "bounty") palette = "metal_wanted";
  const art = artFor(arch, map && map.lessonId);
  const sz = monsterSize(art);
  return {
    ...arch,
    hp: arch.hp,
    maxHp: arch.hp,
    palette,
    sprite: art,
    spriteUrl: monsterUrl(art),
    artW: sz.w,
    artH: sz.h
  };
}

async function beginBattle(prompt, bucket, opts = {}) {
  if (!prompt) {
    setLog("Encounter skipped: no card.");
    return;
  }
  mode = "battle";
  lastBucket = bucket || "active";
  startBgm("battle");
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
  } else if (lastBucket === "bounty" && outcome.hit && !outcome.overtime) {
    save.bountyHits = save.bountyHits || {};
    save.bountyHits[cardId] = (save.bountyHits[cardId] || 0) + 1;
    if (save.bountyHits[cardId] >= 2) {
      try {
        const list = await removeNaoWatchlist(cardId);
        window.__questWatchlist = list;
      } catch (e) { /* guest */ }
    }
  }
  if (typeof onTodayRefresh === "function") {
    try { await onTodayRefresh(); } catch (e) {}
  }
  try { await todaySummarySafe(); } catch (e) {}
}

function wakeAtShrine() {
  const shrineMap = map.lessonId === 43 ? "kizashi_sky_watch" : "meishi_village";
  const town = mapById(shrineMap);
  map = town;
  const shrine = town.shrine || town.spawn;
  save.x = shrine.x;
  save.y = shrine.y + 1;
  save.hp = save.maxHp;
  save.mp = save.maxMp;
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
    const bountyMult = lastBucket === "bounty" ? 3 : 1;
    save.gold = (save.gold || 0) + ((ev.gold || 0) * bountyMult);
    save.xp = (save.xp || 0) + ((ev.xp || 0) * bountyMult);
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
  if (mode !== "overworld" || map.interior) return;
  const hit = director.noteStep();
  if (!hit || !hit.card) return;
  beginBattle(hit.card, hit.bucket);
}

function lockedDoor(door) {
  return !!(door && door.needCrest && !hasCrest(map.lessonId));
}

function step(dx, dy) {
  if (mode !== "overworld" || moving || fading) return;
  resumeAudio();
  const nx = save.x + dx;
  const ny = save.y + dy;
  save.facing = facingOf(dx, dy);
  const door = doorAt(map, nx, ny);
  if (lockedDoor(door)) {
    setLog("祠の紋章が必要です。");
    sfx("miss");
    return;
  }
  if (!walkable(map, nx, ny)) return;
  moving = {
    from: { x: save.x, y: save.y },
    to: { x: nx, y: ny },
    start: performance.now(),
    facing: save.facing
  };
  sfx("step");
}

function finishStep() {
  if (!moving) return;
  save.x = moving.to.x;
  save.y = moving.to.y;
  moving = null;
  const door = doorAt(map, save.x, save.y);
  if (door) {
    beginFade(door);
    persistSoon();
    return;
  }
  tryEncounter();
  persistSoon();
}

function beginFade(door) {
  fading = { t0: performance.now(), phase: "out", door };
}

function tickFade(now) {
  if (!fading) return 0;
  const t = (now - fading.t0) / FADE_MS;
  if (fading.phase === "out") {
    if (t >= 1) {
      const d = fading.door;
      warp(d.dest, d.destX, d.destY);
      fading = { t0: now, phase: "in" };
      return 1;
    }
    return Math.min(1, t);
  }
  if (t >= 1) {
    fading = null;
    return 0;
  }
  return 1 - Math.min(1, t);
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
  if (!walkQueue.length || mode !== "overworld" || moving || fading) return;
  const n = walkQueue.shift();
  const dx = n.x - save.x;
  const dy = n.y - save.y;
  if (dx || dy) step(dx, dy);
}

function interact() {
  if (mode === "talk") {
    closeTalk();
    closeRula();
    return;
  }
  if (mode === "shrine") { closeShrine(); return; }
  if (mode === "dojo") { closeDojo(); return; }
  if (mode !== "overworld" || moving || fading) return;
  const t = facingTile(save.x, save.y, save.facing);
  const ent = entityAt(map, t.x, t.y) || entityAt(map, save.x, save.y);
  const door = doorAt(map, t.x, t.y);
  if (door && lockedDoor(door)) {
    setLog("祠の紋章が必要です。");
    return;
  }
  if (door && !ent) {
    if (walkable(map, t.x, t.y) || door.kind === "enter" || door.kind === "dungeon" || door.kind === "exit") {
      const dx = t.x - save.x;
      const dy = t.y - save.y;
      step(dx, dy);
    }
    return;
  }
  if (!ent) {
    setLog("……");
    return;
  }
  handleEntity(ent);
}

function handleEntity(ent) {
  if (ent.kind === "npc" || ent.kind === "notice") {
    openTalk(ent.name, ent.line);
    return;
  }
  if (ent.kind === "chest") {
    save.inventory = save.inventory || [];
    if (ent.line && /Gold/.test(ent.line)) save.gold = (save.gold || 0) + 5;
    else save.inventory.push("やくそう");
    if (map.structures[ent.y]) map.structures[ent.y][ent.x] = TID.chestOpen;
    openTalk(ent.name || "宝箱", ent.line || "中は空だ。");
    paintHudChrome();
    persist();
    return;
  }
  if (ent.kind === "mart") {
    openShop();
    return;
  }
  if (ent.kind === "inn") {
    openInn();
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
    const destDoor = { dest: ent.dest, destX: ent.destX, destY: ent.destY, needCrest: ent.kind === "dungeon" && !map.dungeon };
    if (lockedDoor(destDoor)) {
      setLog("祠の紋章が必要です。");
      return;
    }
    beginFade(destDoor);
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
  if (!box) {
    setLog((title ? title + "： " : "") + (body || ""));
    return;
  }
  box.hidden = false;
  box.querySelector("[data-talk-title]").textContent = title || "";
  box.querySelector("[data-talk-body]").textContent = body || "";
  setLog((title ? title + "： " : "") + (body || ""));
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
  if (save.x < 0 || save.y < 0 || save.x >= next.w || save.y >= next.h) {
    save.x = next.spawn.x;
    save.y = next.spawn.y;
  }
  director.setPools(poolsFor(next.lessonId));
  startBgm(next.dungeon ? "battle" : (next.lessonId === 43 ? "town43" : "overworld"));
  setLog((next.titleJp || next.title) + " へ。");
  paintHudChrome();
  persist();
}

function closeRula() {
  const panel = hud().querySelector("#quest-rula");
  if (panel) { panel.hidden = true; panel.innerHTML = ""; }
  mode = "overworld";
}

function rula() {
  const panel = hud().querySelector("#quest-rula");
  if (!panel) return;
  mode = "talk";
  const unlocked = 43;
  let body = `<p>ルーラ · Waypoint Shrines wp_l01 to wp_l43</p><div class="rula-list">`;
  for (let i = 1; i <= unlocked; i++) {
    const wp = "wp_l" + String(i).padStart(2, "0");
    const label = i === 1 ? "L1 名刺の村"
      : i === 43 ? "L43 きざしの見張り台"
      : "L" + i;
    body += `<button type="button" data-waypoint="${wp}">${label}</button>`;
  }
  body += `</div><button type="button" class="quest-ghost" data-rula-close>戻る</button>`;
  panel.hidden = false;
  panel.innerHTML = body;
  panel.querySelectorAll("[data-waypoint]").forEach(btn => {
    btn.addEventListener("click", () => {
      const wp = btn.getAttribute("data-waypoint") || "";
      const n = Number(wp.replace("wp_l", "")) || 1;
      const destId = n >= 43 ? RULA_MAP[43] : RULA_MAP[1];
      closeRula();
      beginFade({ dest: destId });
      setLog("ルーラ！ " + (n >= 43 ? "きざしの見張り台" : "名刺の村"));
      sfx("crit");
    });
  });
  panel.querySelector("[data-rula-close]")?.addEventListener("click", closeRula);
}

function openShop() {
  save.inventory = save.inventory || [];
  if ((save.gold || 0) >= 8) {
    save.gold -= 8;
    save.inventory.push("やくそう");
    save.hp = Math.min(save.maxHp, (save.hp || 0) + 10);
    openTalk("よろず屋", "やくそうを買った。HPが少し戻った。");
  } else {
    openTalk("よろず屋", "Goldが足りない。見るだけならどうぞ。");
  }
  paintHudChrome();
  persist();
}

function openInn() {
  const cost = Math.min(5, save.gold || 0);
  save.gold = Math.max(0, (save.gold || 0) - cost);
  save.hp = save.maxHp;
  save.mp = save.maxMp;
  openTalk("宿屋", "ゆっくり休んだ。HPが全快した。");
  paintHudChrome();
  persist();
}

function openItems() {
  const inv = save.inventory || [];
  const list = inv.length ? inv.join("、") : "どうぐは ない。";
  openTalk("どうぐ・装備", list + "　装備は祠の紋章と仲間だけだ。");
}

function toggleFullscreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement) {
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
  } else if (document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

const SHRINE_TRIALS = ["活用の金床", "対比の橋", "★ Star Scramble", "祠の紋章"];

function openShrine() {
  mode = "shrine";
  shrineStep = 0;
  save.forge = save.forge || { lemma: "行く", form: "te", attempt: "" };
  startBgm("shrine");
  renderShrine();
  requestAnimationFrame(() => TutorialEngine.maybeTrigger("tut_quest_shrine"));
}

function renderShrine() {
  const panel = hud().querySelector("#quest-shrine");
  if (!panel) return;
  panel.hidden = false;
  let body = `<p>祠 四段鍛錬: ${SHRINE_TRIALS[shrineStep]} (0 HP loss)</p>`;
  if (shrineStep === 0) {
    body += `<p>Conjugation Anvil: 行く te-form</p><div class="conj-pad">`;
    ["行って", "行いて", "行きて"].forEach(c => {
      body += `<button type="button" data-shrine-ans="${c}" class="${c === "行って" ? "" : "quest-trap"}">${c}</button>`;
    });
    body += `</div>`;
  } else if (shrineStep === 1) {
    body += `<p>Contrastive Bridge: いい looks like...</p><div class="cloze-pills">`;
    body += `<button type="button" data-shrine-ans="よさそうです" class="quest-hit">よさそうです</button>`;
    body += `<button type="button" data-shrine-ans="いいそうです" class="quest-trap">いいそうです</button>`;
    body += `</div>`;
  } else if (shrineStep === 2) {
    body += `<p>★ Star Scramble: tap 行って来ます</p><div class="cloze-pills">`;
    ["行って来ます", "行きます", "来ます"].forEach(c => {
      body += `<button type="button" data-shrine-ans="${c}">${c}</button>`;
    });
    body += `</div>`;
  } else {
    body += `<p>Shrine Crest: stamp to unlock the dungeon gate.</p><button type="button" class="quest-wide" data-forge-stamp>印を押す</button>`;
  }
  body += `<button type="button" class="quest-ghost" data-forge-close>戻る</button>`;
  panel.innerHTML = body;
  panel.querySelectorAll("[data-shrine-ans]").forEach(b => b.addEventListener("click", () => {
    const ans = b.getAttribute("data-shrine-ans");
    const ok = ["行って", "よさそうです", "行って来ます"].includes(ans);
    if (!ok) {
      b.classList.add("quest-trap");
      setLog("対比: 金のトラップ。もう一度。");
      return;
    }
    b.classList.add("quest-hit");
    shrineStep = Math.min(3, shrineStep + 1);
    renderShrine();
  }));
  const stamp = panel.querySelector("[data-forge-stamp]");
  if (stamp) stamp.addEventListener("click", async () => {
    const prompt = {
      id: `forge:shrine:${map.lessonId}`,
      cardId: `forge:shrine:${map.lessonId}`,
      accept: ["よさそうです"],
      promptEn: "Shrine crest",
      family: "yosasoudesu",
      lessonId: map.lessonId
    };
    await applyStrikeToFsrs(prompt.cardId, 3, 2000, prompt);
    save.flags = save.flags || {};
    save.flags["crest_" + (map.lessonId || 1)] = true;
    sfx("save");
    setLog("祠の紋章を刻印した。ダンジョンが開く。");
    closeShrine();
    persist();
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
    <p>直人先生ギルド道場</p>
    <p>Day ${snap.cycleDay}/14 ${live ? "· ライブリハーサル期間" : ""}</p>
    <p>Watchlist ${watch.length}</p>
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

function pressB() {
  if (mode === "battle") return;
  if (mode === "talk") { closeTalk(); closeRula(); return; }
  if (mode === "shrine") { closeShrine(); return; }
  if (mode === "dojo") { closeDojo(); return; }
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
  if (mode === "battle") {
    if (battle && typeof battle.handleKey === "function") battle.handleKey(e);
    return;
  }
  if (k === "ArrowUp" || k === "w" || k === "W") { e.preventDefault(); step(0, -1); }
  else if (k === "ArrowDown" || k === "s" || k === "S") { e.preventDefault(); step(0, 1); }
  else if (k === "ArrowLeft" || k === "a" || k === "A") { e.preventDefault(); step(-1, 0); }
  else if (k === "ArrowRight" || k === "d" || k === "D") { e.preventDefault(); step(1, 0); }
  else if (k === "Enter" || k === " ") { e.preventDefault(); interact(); }
  else if (k === "Escape" || k === "Backspace") { e.preventDefault(); pressB(); }
  else if (k === "r" || k === "R") { e.preventDefault(); rula(); }
}

function bindPad() {
  const pad = hud().querySelector("#quest-dpad");
  const ab = hud().querySelector("#quest-ab");
  const bind = el => {
    if (!el || el.dataset.bound === "1") return;
    el.dataset.bound = "1";
    el.addEventListener("pointerdown", e => {
      const btn = e.target.closest("[data-pad]");
      if (!btn) return;
      e.preventDefault();
      const d = btn.getAttribute("data-pad");
      if (d === "up") step(0, -1);
      if (d === "down") step(0, 1);
      if (d === "left") step(-1, 0);
      if (d === "right") step(1, 0);
      if (d === "a") interact();
      if (d === "b") pressB();
    });
  };
  bind(pad);
  bind(ab);
}

function bindCanvasTap(canvas) {
  canvas.addEventListener("pointerdown", e => {
    if (mode !== "overworld" || fading) return;
    resumeAudio();
    const tile = renderer.canvasToTile(e.clientX, e.clientY, visView(performance.now()), map);
    const ent = entityAt(map, tile.x, tile.y);
    if (ent && tile.x === save.x && tile.y === save.y) {
      handleEntity(ent);
      return;
    }
    walkQueue = bfsPath(map, { x: save.x, y: save.y }, tile);
  });
}

function visView(now) {
  let visX = save.x;
  let visY = save.y;
  let walkFrame = 0;
  if (moving) {
    const t = Math.min(1, (now - moving.start) / STEP_MS);
    visX = moving.from.x + (moving.to.x - moving.from.x) * t;
    visY = moving.from.y + (moving.to.y - moving.from.y) * t;
    walkFrame = t < 0.5 ? 0 : 1;
  }
  return {
    x: save.x,
    y: save.y,
    visX,
    visY,
    facing: save.facing || "down",
    walkFrame,
    now,
    fade: 0
  };
}

function loop(now) {
  if (!mounted) return;
  if (moving && now - moving.start >= STEP_MS) finishStep();
  else followWalk();
  const fade = tickFade(now);
  const view = visView(now);
  view.fade = fade;
  renderer.draw(map, view);
  paintHudChrome();
  raf = requestAnimationFrame(loop);
}

function markup() {
  return `
  <button type="button" class="quest-exit-pill" id="quest-exit-pill" aria-label="Exit Quest">× EXIT</button>
  <div class="quest-console-grid" id="quest-console">
    <div class="quest-stage">
      <div id="quest-canvas-stage">
        <canvas id="quest-pixel-canvas" width="${VIEW_W}" height="${VIEW_H}" aria-label="Quest overworld"></canvas>
      </div>
      <div class="dq-window" id="quest-log">${TITLE}</div>
      <div id="quest-battle-slot"></div>
      <aside id="quest-talk" class="quest-modal" hidden>
        <strong data-talk-title></strong>
        <p data-talk-body></p>
        <button type="button" data-talk-close>OK</button>
      </aside>
      <aside id="quest-shrine" class="dq-window quest-modal" hidden></aside>
      <aside id="quest-dojo" class="dq-window quest-modal" hidden></aside>
      <aside id="quest-rula" class="dq-window quest-modal" hidden></aside>
    </div>
    <div class="quest-dock">
      <div class="quest-party" id="quest-party">
        <div class="quest-party-hero">
          <strong id="quest-hero-name">${HERO}</strong>
          <span>LV <span id="quest-lv-val">1</span></span>
          <span>HP <span id="quest-hp-val">40/40</span></span>
          <span>MP <span id="quest-mp-val">20/20</span></span>
          <span>金 <span id="quest-gold-val">0</span></span>
        </div>
        <div class="quest-map-label" id="quest-map-name"></div>
      </div>
      <div class="quest-companions" id="quest-companions"></div>
      <div class="quest-cmd" id="quest-overworld-cmd">
        <button type="button" data-ow="talk">しらべる・話す</button>
        <button type="button" id="quest-rula-btn" data-ow="rula">ルーラ</button>
        <button type="button" data-ow="item">どうぐ・装備</button>
        <button type="button" data-ow="full">全画面</button>
      </div>
      <div class="quest-pad-row">
        <div class="quest-dpad" id="quest-dpad" aria-label="D-pad">
          <button type="button" data-pad="up" class="dpad-up">▲</button>
          <button type="button" data-pad="left" class="dpad-left">◀</button>
          <button type="button" data-pad="right" class="dpad-right">▶</button>
          <button type="button" data-pad="down" class="dpad-down">▼</button>
        </div>
        <div class="quest-ab" id="quest-ab">
          <button type="button" data-pad="b" class="quest-btn-b">B</button>
          <button type="button" data-pad="a" class="quest-btn-a">A</button>
        </div>
      </div>
    </div>
  </div>`;
}

function paintCompanions() {
  const el = hud().querySelector("#quest-companions");
  if (!el) return;
  const names = { furi: "フリ", shiori: "シオリ", hibiki: "ヒビキ" };
  const ids = save.companions || [];
  if (!ids.length) {
    el.innerHTML = `<span class="quest-chip">solo</span>`;
    return;
  }
  el.innerHTML = ids.map(id => {
    const src = portraitUrl(id);
    return `<div class="quest-comp" data-comp="${id}">
      <img src="${src}" alt="" width="16" height="24">
      <span>${names[id] || id}</span>
    </div>`;
  }).join("");
}

function enterCartridge() {
  document.body.classList.add("quest-cartridge-mode");
}

function leaveCartridge() {
  document.body.classList.remove("quest-cartridge-mode");
  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

function exitQuest() {
  leaveCartridge();
  location.hash = "#/today";
}

function migrateSave(lesson) {
  if (save.mp == null) save.mp = 20;
  if (save.maxMp == null) save.maxMp = 20;
  if (save.lv == null) save.lv = lesson || save.lessonId || 1;
  const m = mapById(save.mapId);
  if (save.mapRev !== MAP_REV || save.x >= m.w || save.y >= m.h || save.x < 0 || save.y < 0) {
    map = m;
    save.x = m.spawn.x;
    save.y = m.spawn.y;
    save.mapRev = MAP_REV;
  }
}

export async function mountQuest(el, opts = {}) {
  rootEl = el;
  onTodayRefresh = opts.onTodayRefresh || null;
  await loadQuestPack();
  await loadAtlas();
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
  migrateSave(lesson);
  director = createEncounterDirector({ seed: Date.now() % 99991, pools: poolsFor(map.lessonId) });
  el.innerHTML = markup();
  enterCartridge();
  const canvas = el.querySelector("#quest-pixel-canvas");
  renderer = createWorldRenderer(canvas);
  await renderer.preload();
  battle = createBattle({
    mount: el.querySelector("#quest-battle-slot"),
    logEl: el.querySelector("#quest-log"),
    onResolve: onBattleResolve,
    onEnd: onBattleEnd
  });
  bindKeys();
  bindPad();
  bindCanvasTap(canvas);
  el.querySelector("[data-talk-close]")?.addEventListener("click", closeTalk);
  el.querySelector("#quest-exit-pill")?.addEventListener("click", exitQuest);
  el.querySelector("#quest-overworld-cmd")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-ow]");
    if (!btn) return;
    const a = btn.getAttribute("data-ow");
    if (a === "talk") interact();
    if (a === "rula") rula();
    if (a === "item") openItems();
    if (a === "full") toggleFullscreen();
  });
  paintCompanions();
  paintHudChrome();
  setLog(mapLabel(map) + " — 扉から建物へ。");
  mounted = true;
  startBgm(map.lessonId === 43 ? "town43" : "overworld");
  if (raf) cancelAnimationFrame(raf);
  raf = requestAnimationFrame(loop);
  requestAnimationFrame(() => TutorialEngine.maybeTrigger("tut_quest_overworld"));
  window.__questDebug = {
    save: () => save,
    map: () => map,
    battle: () => battle,
    setHp(n) { save.hp = n; paintHudChrome(); },
    beginBattle,
    warp,
    rula,
    openShrine,
    openDojo,
    openShop,
    openInn,
    wakeAtShrine,
    grantCrest(lessonId) {
      save.flags = save.flags || {};
      save.flags["crest_" + (lessonId || map.lessonId || 1)] = true;
    },
    director
  };
  return { title: TITLE };
}

export function unmountQuest() {
  mounted = false;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  moving = null;
  fading = null;
  stopBgm();
  if (battle) battle.abort();
  leaveCartridge();
}

export { TITLE, MAPS, HERO };
