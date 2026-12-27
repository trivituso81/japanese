/**
 * DQ command battle: たたかう じゅもん ぼうぎょ どうぐ にげる.
 * Conjugation 2×3 pad, 4-pill cloze, 8s spoken ring, Active Defense 3 pills.
 * Never mounts an <input> (no Safari keyboard).
 */
import { SpokenTimer } from "../spoken-timer.js";
import { TutorialEngine } from "../tutorial-engine.js";
import { gradeJapaneseAnswer, calculateTurnOutcome } from "./grader.js";
import { sfx, speakJa } from "./chiptune-audio.js";

const COMMANDS = [
  { id: "fight", label: "たたかう" },
  { id: "spell", label: "じゅもん" },
  { id: "defend", label: "ぼうぎょ" },
  { id: "item", label: "どうぐ" },
  { id: "run", label: "にげる" }
];

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor((rng ? rng() : Math.random()) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function promptChoices(prompt, n) {
  const raw = (prompt.choices || []).map(String);
  const accept = (prompt.accept || [])[0];
  if (accept && !raw.some(c => c === accept)) raw.unshift(accept);
  const unique = [...new Set(raw)];
  return unique.slice(0, n);
}

export function createBattle(opts) {
  const root = opts.mount;
  const onResolve = opts.onResolve || (async () => {});
  const onEnd = opts.onEnd || (() => {});
  let state = null;

  function monsterHpBar(m) {
    const pct = Math.max(0, Math.round(100 * m.hp / m.maxHp));
    return `<div class="quest-hp" aria-label="HP ${m.hp}/${m.maxHp}"><i style="width:${pct}%"></i></div>`;
  }

  function renderMenu() {
    const m = state.monster;
    const pal = m.palette || "base";
    root.innerHTML = `
      <div class="quest-battle" data-phase="menu">
        <div class="dq-window quest-battle-art pal-${esc(pal)}" id="quest-battle-art">
          <img src="${esc(m.spriteUrl || "")}" alt="" width="64" height="64" class="quest-mon-img pal-${esc(pal)}">
          <p class="quest-mon-name">${esc(m.nameJp || m.name)}</p>
          ${monsterHpBar(m)}
        </div>
        <div class="dq-window" id="quest-battle-log">${esc(state.log)}</div>
        <div class="quest-cmd" id="quest-battle-menu" role="group" aria-label="Battle commands">
          ${COMMANDS.map(c => `<button type="button" data-cmd="${c.id}">${c.label}</button>`).join("")}
        </div>
      </div>`;
    root.querySelectorAll("[data-cmd]").forEach(btn => {
      btn.addEventListener("click", () => onCommand(btn.getAttribute("data-cmd")));
    });
    requestAnimationFrame(() => TutorialEngine.maybeTrigger("tut_quest_battle_menu"));
  }

  function ringMarkup() {
    return `<div class="tension-wrap quest-ring-wrap" data-ring-state="idle" id="quest-spoken-ring">
      <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
        <circle cx="32" cy="32" r="28" fill="none" stroke="rgba(148,163,216,.25)" stroke-width="6"/>
        <circle id="spoken-tension-ring" cx="32" cy="32" r="28" fill="none" stroke="var(--accent-indigo, #3B5BDB)"
          stroke-width="6" stroke-linecap="round" stroke-dasharray="175.93" stroke-dashoffset="0"
          transform="rotate(-90 32 32)"/>
      </svg>
      <span id="spoken-timer-label">8.0s</span>
    </div>`;
  }

  function startRing() {
    SpokenTimer.start();
    sfx("menu");
  }

  function freezeRing() {
    const ms = SpokenTimer.freezeOnReveal();
    const wrap = root.querySelector(".tension-wrap");
    if (wrap) wrap.dataset.ringState = "frozen";
    return ms;
  }

  function renderSpoken(prompt) {
    const pills = promptChoices(prompt, 6);
    while (pills.length < 6) pills.push("—");
    state.phase = "spoken";
    root.innerHTML = `
      <div class="quest-battle" data-phase="spoken">
        <div class="dq-window">${esc(prompt.promptEn || "Speak the Japanese.")}</div>
        ${ringMarkup()}
        <div class="conj-pad" role="group" aria-label="Conjugation pad">
          ${pills.map((p, i) => `<button type="button" data-ans="${esc(p)}" ${p === "—" ? "disabled" : ""}>${esc(p)}</button>`).join("")}
        </div>
      </div>`;
    startRing();
    if (prompt.promptJp) speakJa(prompt.promptJp);
    root.querySelectorAll("[data-ans]").forEach(btn => {
      btn.addEventListener("click", () => submitAnswer(btn.getAttribute("data-ans"), prompt));
    });
    if (state.bucket === "bounty") {
      requestAnimationFrame(() => TutorialEngine.maybeTrigger("tut_quest_bounty"));
    }
  }

  function renderCloze(prompt) {
    const pills = promptChoices(prompt, 4);
    while (pills.length < 4) pills.push("—");
    state.phase = "cloze";
    root.innerHTML = `
      <div class="quest-battle" data-phase="cloze">
        <div class="dq-window">${esc(prompt.promptEn || "")}<br><span class="jp-text">${esc(prompt.sentence || prompt.promptJp || "")}</span></div>
        ${ringMarkup()}
        <div class="cloze-pills" role="group" aria-label="Cloze">
          ${pills.map(p => `<button type="button" data-ans="${esc(p)}" ${p === "—" ? "disabled" : ""}>${esc(p)}</button>`).join("")}
        </div>
      </div>`;
    startRing();
    root.querySelectorAll("[data-ans]").forEach(btn => {
      btn.addEventListener("click", () => submitAnswer(btn.getAttribute("data-ans"), prompt));
    });
  }

  function renderConj(prompt) {
    const pills = promptChoices(prompt, 6);
    if (pills.length < 6) {
      ["行って", "行いて", "来て", "して", "よさそう", "いいそう"].forEach(x => {
        if (pills.length < 6 && !pills.includes(x)) pills.push(x);
      });
    }
    state.phase = "conj";
    root.innerHTML = `
      <div class="quest-battle" data-phase="conj">
        <div class="dq-window">${esc(prompt.promptEn || "Produce the form.")}</div>
        ${ringMarkup()}
        <div class="conj-pad" role="group" aria-label="Conjugation 2x3">
          ${pills.slice(0, 6).map(p => `<button type="button" data-ans="${esc(p)}">${esc(p)}</button>`).join("")}
        </div>
      </div>`;
    startRing();
    root.querySelectorAll("[data-ans]").forEach(btn => {
      btn.addEventListener("click", () => submitAnswer(btn.getAttribute("data-ans"), prompt));
    });
  }

  function renderActiveDefense(prompt) {
    const pills = promptChoices({
      ...prompt,
      choices: prompt.choices && prompt.choices.length ? prompt.choices : [prompt.promptEn, "I will go.", "It is a book."]
    }, 3);
    state.phase = "ad";
    root.innerHTML = `
      <div class="quest-battle" data-phase="ad">
        <div class="dq-window">Active Defense — 意味を選べ</div>
        ${ringMarkup()}
        <div class="ad-pills" id="quest-active-defense" role="group" aria-label="Active Defense">
          ${pills.map(p => `<button type="button" data-ans="${esc(p)}">${esc(p)}</button>`).join("")}
        </div>
      </div>`;
    startRing();
    if (prompt.promptJp) speakJa(prompt.promptJp);
    root.querySelectorAll("[data-ans]").forEach(btn => {
      btn.addEventListener("click", () => submitAnswer(btn.getAttribute("data-ans"), prompt, { english: true }));
    });
    requestAnimationFrame(() => TutorialEngine.maybeTrigger("tut_quest_active_defense"));
  }

  async function submitAnswer(raw, prompt, extra = {}) {
    if (state.busy) return;
    state.busy = true;
    const ms = freezeRing();
    sfx("ok");
    let grade;
    if (extra.english) {
      const want = (prompt.accept && prompt.accept[0]) || prompt.promptEn;
      const kind = String(raw).trim() === String(want).trim() ? "exact" : "miss";
      grade = { kind, got: raw, want };
    } else {
      grade = gradeJapaneseAnswer(raw, prompt.accept || prompt.promptJp || "", {
        accept: prompt.accept,
        lessonId: prompt.lessonId || state.lessonId,
        family: prompt.family,
        keigo: !!prompt.keigo
      });
    }
    const outcome = calculateTurnOutcome({ grade, responseMs: ms });
    const dmg = Math.max(0, Math.round((state.monster.atk || 6) * (outcome.hit ? 0 : 1)));
    const deal = Math.max(0, Math.round(8 * (outcome.damageMult || 0)));
    if (outcome.crit) sfx("crit");
    else if (outcome.hit) sfx("hit");
    else sfx("miss");
    state.monster.hp = Math.max(0, state.monster.hp - deal);
    if (!outcome.hit) state.playerHp = Math.max(0, state.playerHp - Math.max(3, dmg));
    state.log = outcome.crit ? "会心！ Critical!"
      : outcome.graze ? "かすり。 Graze."
      : outcome.hit ? (outcome.overtime ? "遅い… Overtime." : "当たり！")
      : "ミス！";
    try {
      await onResolve({ prompt, grade, outcome, responseMs: ms, monster: state.monster });
    } catch (e) {
      console.warn("[quest] onResolve", e);
    }
    if (state.playerHp <= 0) {
      sfx("wipe");
      onEnd({ result: "wipe", state });
      return;
    }
    if (state.monster.hp <= 0) {
      sfx("crit");
      onEnd({ result: "win", state, gold: 4, xp: 6 });
      return;
    }
    state.busy = false;
    renderMenu();
  }

  function onCommand(cmd) {
    sfx("menu");
    const prompt = state.prompt;
    if (cmd === "run") {
      onEnd({ result: "run", state });
      return;
    }
    if (cmd === "item") {
      state.log = "どうぐは Phase 2 です。";
      renderMenu();
      return;
    }
    if (cmd === "defend") {
      renderActiveDefense(prompt);
      return;
    }
    if (cmd === "spell") {
      renderConj(prompt);
      return;
    }
    const mode = prompt.mode || "spoken_8s";
    if (mode === "cloze") renderCloze(prompt);
    else if (mode === "conjugation") renderConj(prompt);
    else if (mode === "active_defense") renderActiveDefense(prompt);
    else renderSpoken(prompt);
  }

  return {
    start({ prompt, monster, playerHp, lessonId, bucket }) {
      state = {
        prompt,
        monster: { atk: 5, ...monster, maxHp: monster.maxHp || monster.hp, hp: monster.hp },
        playerHp,
        lessonId,
        bucket: bucket || "active",
        log: (monster.nameJp || monster.name || "モンスター") + " が あらわれた！",
        busy: false,
        phase: "menu"
      };
      renderMenu();
    },
    playerHp() { return state ? state.playerHp : 0; },
    isOpen() { return !!state; },
    abort() {
      state = null;
      SpokenTimer.cancel && SpokenTimer.cancel();
      root.innerHTML = "";
    }
  };
}

export { COMMANDS, shuffle };
