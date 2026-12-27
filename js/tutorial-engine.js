/**
 * Tactical Field Guide — contextual HUD tutorial (Master Spec §5).
 * localStorage `jp_tutorial_state_v1` union-merged with Firebase `tutorialState`.
 */

export const TUTORIAL_STORAGE_KEY = "jp_tutorial_state_v1";

export const TUTORIAL_REGISTRY = {
  tut_screen_today: {
    mode: "hud_map",
    badge: "DAILY DECK",
    title: "Daily Command Deck",
    pips: [
      { selector: "#habit-run-full", text: "<strong>Start Drill & Shield:</strong> Launch your full FSRS mix or a 5-card Streak Shield on busy days." },
      { selector: ".dual-rings-card, .hd-ring-fg", text: "<strong>Dual Mastery Rings:</strong> Cyan tracks JLPT accuracy; Indigo tracks spoken recall under 8.0s." },
      { selector: "#schedule-anchor-btn", text: "<strong>14-Day Anchor:</strong> Set 1 lesson + 1 date to compute your live tutor calendar." }
    ]
  },
  tut_drill_spoken: {
    mode: "spotlight",
    badge: "SPOKEN DRILL",
    title: "8-Second Spoken Production",
    body: "Say the full Japanese response out loud before the ring shifts from Indigo (0-5s) to Gold (5-8s) and Crimson (8s+). Revealing freezes your latency in Jade.",
    cue: "TRY IT: Tap Got It to start the 8.0s ring, or tap REVEAL [Space]",
    targets: ["#spoken-tension-ring", "#run-btn-reveal"],
    passThrough: "#run-btn-reveal"
  },
  tut_drill_furigana: {
    mode: "spotlight",
    badge: "SMART FURIGANA",
    title: "Blurred Kanji Decoding",
    body: "Furigana stays blurred by default so your eyes decode the kanji first. Tap a single word to peek or press [F] to toggle all readings.",
    cue: "TRY IT: Tap any blurred kanji word or tap [F] in the Right Dock",
    targets: [".smart-ruby, .mnn-tc-card ruby", "#run-btn-furigana"],
    passThrough: ".smart-ruby, .mnn-tc-card ruby, #run-btn-furigana"
  },
  tut_drill_cloze: {
    mode: "spotlight",
    badge: "JLPT CLOZE",
    title: "Contrastive Particle & Grammar Cloze",
    body: "Pick the exact token that fits the slot. Correct answers lock in Jade; Reveal surfaces an Amber note contrasting near-miss JLPT sibling traps.",
    cue: "TRY IT: Tap choice pill 1-4 in the Right Dock",
    targets: [".mnn-tc-cloze-slot", ".mnn-tc-choices"],
    passThrough: ".mnn-tc-choices button"
  },
  tut_drill_scramble: {
    mode: "spotlight",
    badge: "★ SCRAMBLE",
    title: "JLPT Star Sentence Scramble",
    body: "Tap choice pills 1-4 in natural Japanese order to fill all four slots and land the right token on the ★ slot. Tap a filled slot or [R] to undo.",
    cue: "TRY IT: Tap your first word pill in the Right Dock",
    targets: [".scramble-slot", ".mnn-tc-choices"],
    passThrough: ".mnn-tc-choices button"
  },
  tut_drill_fsrs: {
    mode: "spotlight",
    badge: "FSRS RATING",
    title: "Grade Honest Recall Speed",
    body: "Again = missed; Hard = hesitated or peeked furigana; Good = clean recall; Easy = effortless reflex under 5s.",
    cue: "TRY IT: Tap Again, Hard, Good, or Easy [Keys 1-4]",
    targets: [".run-fsrs-grid"],
    passThrough: ".run-fsrs-grid button"
  },
  tut_drill_shield: {
    mode: "spotlight",
    badge: "STREAK SHIELD",
    title: "5-Card Streak Shield Sprint",
    body: "Capped at 5 high-priority due cards with zero new-card expansion so you can protect retention and streak momentum in under 90 seconds.",
    cue: "TRY IT: Tap Got It or REVEAL to start card 1 of 5",
    targets: [".app-topbar", "#run-btn-reveal"],
    passThrough: "#run-btn-reveal"
  },
  tut_screen_mastery: {
    mode: "hud_map",
    badge: "LESSONS 1-50",
    title: "Lessons & Hanko Mastery Matrix",
    pips: [
      { selector: ".mastery-list-pane", text: "<strong>Projected Dates:</strong> Live 14-day windows through Lesson 50." },
      { selector: ".mastery-inspector-pane", text: "<strong>Lesson Inspector:</strong> Preview grammar, examples, and launch lesson drills." },
      { selector: ".hanko-seal, .mastery-list-pane", text: "<strong>Vermilion Hanko (済):</strong> Stamped automatically once JLPT + Spoken rings clear." }
    ]
  },
  tut_screen_nao: {
    mode: "hud_map",
    badge: "NAO-SAN LOOP",
    title: "14-Day Live Tutor Briefing",
    pips: [
      { selector: ".nao-phase-list", text: "<strong>4-Phase Calendar:</strong> Exact Day 7 (Session 1) and Day 14 (Session 2) tutor dates." },
      { selector: ".nao-watchlist", text: "<strong>Slow Watchlist:</strong> Cards over 8.0s spoken latency queued for live roleplay." },
      { selector: "#anchor-sprint-toggle, .nao-sprint-btn", text: "<strong>+14d Sprint:</strong> Pause advancement for extra review without shifting past dates." }
    ]
  },
  tut_screen_reference: {
    mode: "hud_map",
    badge: "REFERENCE HUB",
    title: "Instant Lookup & N5/N4 Telemetry",
    pips: [
      { selector: ".ref-search-input, input[type=\"search\"]", text: "<strong>Instant Filter:</strong> Search kanji, kana, or English glosses." },
      { selector: ".ltile.vocab, .ltile.grammar", text: "<strong>Dataset Switcher:</strong> Toggle Vocabulary and Grammar reference streams." },
      { selector: ".stat.kanji-home, .stat.verbs-home", text: "<strong>Coverage Tracks:</strong> Monitor cumulative Kanji and Verb mastery." }
    ]
  },
  tut_quest_overworld: {
    mode: "hud_map",
    badge: "QUEST OVERWORLD",
    title: "Kotoba Quest: Dual Realm",
    pips: [
      { selector: "#quest-canvas", text: "<strong>Tap to walk:</strong> BFS path on the 16×16 map. WASD / arrows on desktop." },
      { selector: "#quest-dpad", text: "<strong>D-pad:</strong> Coarse tile steps on the Right Dock." },
      { selector: "#quest-rula-btn", text: "<strong>ルーラ:</strong> Warp between Meishi Village (L1) and Kizashi Sky-Watch (L43)." }
    ]
  },
  tut_quest_shrine: {
    mode: "spotlight",
    badge: "SHRINE FORGE",
    title: "Four-Stage Shrine Forge",
    body: "Pick a lemma, pick a form, conjugate, then stamp the shrine. Each stamp writes the same FSRS card store as a drill strike.",
    cue: "TRY IT: Choose a lemma, then a form",
    targets: ["#quest-shrine"],
    passThrough: "#quest-shrine button"
  },
  tut_quest_battle_menu: {
    mode: "spotlight",
    badge: "DQ COMMANDS",
    title: "たたかう　じゅもん　ぼうぎょ",
    body: "たたかう starts the 8s ring. じゅもん is the 2×3 conjugation pad. ぼうぎょ is Active Defense (3 pills). どうぐ is a stub. にげる flees with no extra FSRS penalty.",
    cue: "TRY IT: Tap たたかう",
    targets: ["#quest-battle-menu"],
    passThrough: "#quest-battle-menu button"
  },
  tut_quest_active_defense: {
    mode: "spotlight",
    badge: "ACTIVE DEFENSE",
    title: "Hear it, pick the meaning",
    body: "Three pills. Speech is ja-JP speechSynthesis. No text field, so Safari will not pop a keyboard.",
    cue: "TRY IT: Tap the matching English pill",
    targets: ["#quest-active-defense"],
    passThrough: "#quest-active-defense button"
  },
  tut_quest_bounty: {
    mode: "spotlight",
    badge: "WATCHLIST BOUNTY",
    title: "HOLD the 8-second ring",
    body: "Bounty fights pull Nao-san's slow watchlist. The ring HOLDs while this guide is open, then resumes.",
    cue: "TRY IT: Got It, then speak before the ring turns crimson",
    targets: ["#quest-spoken-ring", "#spoken-tension-ring"],
    passThrough: ".conj-pad button, .cloze-pills button"
  }
};

function emptyState() {
  return { version: 1, mutedAll: false, seen: {}, updatedAt: 0 };
}

export const TutorialEngine = {
  state: emptyState(),
  activeId: null,
  isManualReplay: false,
  pauseTimerFn: () => {},
  resumeTimerFn: () => {},
  syncCloudFn: () => {},

  init({ pauseTimerFn, resumeTimerFn, syncCloudFn } = {}) {
    this.pauseTimerFn = pauseTimerFn || (() => {});
    this.resumeTimerFn = resumeTimerFn || (() => {});
    this.syncCloudFn = syncCloudFn || (() => {});
    this.loadState();
    this.mountDOM();

    window.addEventListener("resize", () => this.activeId && this.renderLayout());
    window.addEventListener("orientationchange", () => {
      if (this.activeId) setTimeout(() => this.renderLayout(), 120);
    });
    window.addEventListener("hashchange", () => {
      if (this.activeId) this.close("route_change");
    });

    document.addEventListener("pointerdown", (e) => this.handlePointerCapture(e), true);

    window.addEventListener("keydown", (e) => {
      if (!this.activeId) return;
      if (e.code === "Space" || e.key === " " || e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.close("keyboard");
      }
    }, true);
  },

  loadState() {
    try {
      const raw = localStorage.getItem(TUTORIAL_STORAGE_KEY);
      if (raw) this.state = { ...emptyState(), ...JSON.parse(raw) };
    } catch (_) { /* private mode */ }
  },

  saveState() {
    this.state.updatedAt = Date.now();
    try {
      localStorage.setItem(TUTORIAL_STORAGE_KEY, JSON.stringify(this.state));
    } catch (_) { /* private mode */ }
    try { this.syncCloudFn(this.state); } catch (_) { /* guest */ }
  },

  mergeCloudState(cloudState) {
    if (!cloudState) return;
    this.state.mutedAll = Boolean(this.state.mutedAll || cloudState.mutedAll);
    this.state.seen = { ...(cloudState.seen || {}), ...(this.state.seen || {}) };
    this.saveState();
  },

  mountDOM() {
    if (!document.getElementById("hud-tutorial-layer")) {
      const layer = document.createElement("div");
      layer.id = "hud-tutorial-layer";
      layer.hidden = true;
      document.body.appendChild(layer);
    }
    const help = document.getElementById("hud-help-trigger");
    if (help && !help.dataset.tutBound) {
      help.dataset.tutBound = "1";
      help.addEventListener("click", () => this.replayForCurrentContext());
    }
  },

  maybeTrigger(id) {
    if (this.activeId || this.state.mutedAll || this.state.seen[id]) return false;
    if (!TUTORIAL_REGISTRY[id]) return false;
    return this.open(id, false);
  },

  replayForCurrentContext() {
    const hash = window.location.hash || "#/today";
    if (hash.startsWith("#/run/shield")) return this.open("tut_drill_shield", true);
    if (hash.startsWith("#/run")) {
      if (window.appState?.run?.revealed) return this.open("tut_drill_fsrs", true);
      const type = window.appState?.run?.currentCard?.type || "spoken";
      return this.open(`tut_drill_${type}`, true);
    }
    if (hash.startsWith("#/mastery") || hash.startsWith("#/cards")) return this.open("tut_screen_mastery", true);
    if (hash.startsWith("#/nao")) return this.open("tut_screen_nao", true);
    if (hash.startsWith("#/reference")) return this.open("tut_screen_reference", true);
    if (hash.startsWith("#/quest")) {
      if (document.querySelector("#quest-active-defense")) return this.open("tut_quest_active_defense", true);
      if (document.querySelector("#quest-battle-menu")) return this.open("tut_quest_battle_menu", true);
      if (document.querySelector("#quest-shrine") && !document.querySelector("#quest-shrine")?.hidden) {
        return this.open("tut_quest_shrine", true);
      }
      return this.open("tut_quest_overworld", true);
    }
    return this.open("tut_screen_today", true);
  },

  resolveVisibleElements(selectorList) {
    const found = [];
    for (const sel of selectorList || []) {
      const el = document.querySelector(sel);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) found.push({ el, rect: r });
      }
    }
    return found;
  },

  open(id, isManual = false) {
    const spec = TUTORIAL_REGISTRY[id];
    if (!spec) return false;
    const selectors = spec.mode === "hud_map" ? spec.pips.map((p) => p.selector) : spec.targets;
    if (!this.resolveVisibleElements(selectors).length && !isManual) return false;

    this.activeId = id;
    this.isManualReplay = isManual;

    if ((window.location.hash || "").startsWith("#/quest")
      || ((window.location.hash || "").startsWith("#/run") && !window.appState?.run?.revealed)) {
      this.pauseTimerFn();
    }

    const layer = document.getElementById("hud-tutorial-layer");
    if (layer) layer.hidden = false;
    this.renderLayout();
    return true;
  },

  renderLayout() {
    const spec = TUTORIAL_REGISTRY[this.activeId];
    const layer = document.getElementById("hud-tutorial-layer");
    if (!spec || !layer) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 6;

    const items = spec.mode === "hud_map"
      ? spec.pips.map((p, idx) => ({ ...p, idx: idx + 1, hit: this.resolveVisibleElements([p.selector])[0] })).filter((x) => x.hit)
      : this.resolveVisibleElements(spec.targets).map((hit, idx) => ({ idx: idx + 1, hit }));

    const maskRects = items.map(({ hit }) => {
      const r = hit.el.getBoundingClientRect();
      return `<rect x="${Math.max(0, r.left - pad)}" y="${Math.max(0, r.top - pad)}" width="${r.width + pad * 2}" height="${r.height + pad * 2}" rx="12" fill="black" />`;
    }).join("");

    const overlaysHTML = spec.mode === "hud_map"
      ? items.map(({ idx, hit }) => {
          const r = hit.el.getBoundingClientRect();
          return `<div class="tut-pip" style="left:${Math.min(vw - 18, Math.max(18, r.left + 10))}px;top:${Math.max(18, r.top + 6)}px">${String(idx).padStart(2, "0")}</div>`;
        }).join("")
      : items.map(({ hit }) => {
          const r = hit.el.getBoundingClientRect();
          return `<div class="tut-reticle" style="left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px"></div>`;
        }).join("");

    const bodyHTML = spec.mode === "hud_map"
      ? `<ul class="tut-pip-list">${items.map((it) => `<li><span class="tut-pip-inline">${String(it.idx).padStart(2, "0")}</span><span>${it.text}</span></li>`).join("")}</ul>`
      : `<p class="tut-card-body">${spec.body}</p>${spec.cue ? `<div class="tut-action-cue">${spec.cue}</div>` : ""}`;

    const quietActionHTML = this.isManualReplay
      ? `<button type="button" class="tut-btn-quiet" data-tut-action="reset">Reset All Guides</button>`
      : `<button type="button" class="tut-btn-quiet" data-tut-action="mute">Mute Guides</button>`;

    layer.innerHTML = `
      <svg class="tut-mask-svg" viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <mask id="hud-tut-cutout">
            <rect x="0" y="0" width="${vw}" height="${vh}" fill="white" />
            ${maskRects}
          </mask>
        </defs>
        <rect x="0" y="0" width="${vw}" height="${vh}" fill="var(--tut-scrim)" mask="url(#hud-tut-cutout)" />
      </svg>
      ${overlaysHTML}
      <section class="tut-card" role="dialog" aria-modal="false" aria-label="${spec.title}">
        <div class="tut-card-head">
          <span class="hud-badge" style="color:var(--tut-reticle);background:var(--tut-cue-bg)"><span>戦術ガイド · ${spec.badge}</span></span>
        </div>
        <h2 class="tut-card-title">${spec.title}</h2>
        ${bodyHTML}
        <div class="tut-card-footer">
          ${quietActionHTML}
          <button type="button" class="tut-btn-primary" data-tut-action="got-it">了解 · Got It</button>
        </div>
      </section>
    `;

    this.positionCard(layer.querySelector(".tut-card"), items, vw, vh);

    layer.querySelector('[data-tut-action="got-it"]')?.addEventListener("click", () => this.close("got_it"));
    layer.querySelector('[data-tut-action="mute"]')?.addEventListener("click", () => {
      this.state.mutedAll = true;
      this.close("mute_all");
    });
    layer.querySelector('[data-tut-action="reset"]')?.addEventListener("click", () => {
      this.state.mutedAll = false;
      this.state.seen = {};
      this.saveState();
      this.close("reset_all");
    });
  },

  positionCard(cardEl, items, vw, vh) {
    if (!cardEl || !items.length) return;
    const primary = items[0].hit.el.getBoundingClientRect();
    const cx = primary.left + primary.width / 2;
    const cy = primary.top + primary.height / 2;

    if (vw >= 840) {
      const placeRight = cx <= vw * 0.54;
      const rightBlocked = items.length > 1 && items.some((it) => it.hit.el.getBoundingClientRect().left > vw * 0.58);
      if (placeRight && !rightBlocked) {
        cardEl.style.right = "max(20px, var(--safe-right))";
        cardEl.style.top = "50%";
        cardEl.style.transform = "translateY(-50%)";
      } else if (!placeRight) {
        cardEl.style.left = "calc(var(--safe-left) + 20px)";
        cardEl.style.top = "50%";
        cardEl.style.transform = "translateY(-50%)";
      } else {
        cardEl.style.left = "calc(var(--safe-left) + 20px)";
        cardEl.style.bottom = "calc(var(--bottomnav-h) + var(--safe-bottom) + 16px)";
      }
    } else {
      cardEl.style.left = "16px";
      cardEl.style.right = "16px";
      cardEl.style.width = "auto";
      if (cy < vh * 0.52) {
        cardEl.style.bottom = "calc(var(--bottomnav-h) + var(--safe-bottom) + 12px)";
      } else {
        cardEl.style.top = "calc(var(--topbar-h) + var(--safe-top) + 12px)";
      }
    }
  },

  handlePointerCapture(e) {
    if (!this.activeId) return;
    const layer = document.getElementById("hud-tutorial-layer");
    const cardEl = layer?.querySelector(".tut-card");
    if (cardEl && cardEl.contains(e.target)) return;

    const spec = TUTORIAL_REGISTRY[this.activeId];
    if (spec?.mode === "spotlight" && spec.passThrough && e.target.closest(spec.passThrough)) {
      requestAnimationFrame(() => this.close("pass_through"));
      return;
    }

    if (spec?.mode === "hud_map") {
      e.preventDefault();
      e.stopPropagation();
      this.close("outside_tap");
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    layer?.querySelectorAll(".tut-reticle").forEach((el) => {
      el.classList.remove("is-nudging");
      void el.offsetWidth;
      el.classList.add("is-nudging");
    });
  },

  close(reason) {
    if (!this.activeId) return;
    const closedId = this.activeId;
    this.activeId = null;

    if (reason !== "reset_all" && reason !== "route_change") {
      this.state.seen[closedId] = Date.now();
      this.saveState();
    }

    const layer = document.getElementById("hud-tutorial-layer");
    if (layer) {
      layer.hidden = true;
      layer.innerHTML = "";
    }

    if ((window.location.hash || "").startsWith("#/quest")
      || ((window.location.hash || "").startsWith("#/run") && !window.appState?.run?.revealed)) {
      this.resumeTimerFn();
    }
  }
};

if (typeof window !== "undefined") window.TutorialEngine = TutorialEngine;
export default TutorialEngine;
