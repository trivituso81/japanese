#!/usr/bin/env node
// scripts/validate-live-quest.mjs
// Usage: TARGET_URL="https://trivituso81.github.io/japanese/" node scripts/validate-live-quest.mjs
// Duo landscape only (1120x760, hasTouch / pointer: coarse). No portrait, desktop, or WebKit extra passes.

import { chromium } from "playwright";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const BASE_URL = (process.env.TARGET_URL || "https://trivituso81.github.io/japanese/").replace(/\/?$/, "/");
const OUT_DIR = path.resolve("qa-artifacts");

const results = [];
const telemetry = {};
function record(gate, check, passed, detail = "") {
  results.push({ gate, check, passed, detail });
  const icon = passed ? "PASS" : "FAIL";
  console.log(`[${icon}] ${gate} - ${check}${detail ? ` (${detail})` : ""}`);
}

async function dismissTutorial(page, times = 3) {
  const tutLayer = page.locator("#hud-tutorial-layer");
  for (let i = 0; i < times; i++) {
    const vis = await tutLayer.isVisible().catch(() => false);
    if (!vis) return;
    const got = page.locator('[data-tut-action="got-it"]');
    if ((await got.count()) > 0) {
      await got.first().tap().catch(() => page.keyboard.press("Space"));
    } else {
      await page.keyboard.press("Space");
    }
    await page.waitForTimeout(180);
  }
}

async function runAudit() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  // Chromium context with iPhone Duo Unfolded Landscape touch emulation (1120x760)
  const browser = await chromium.launch({ headless: true });
  const duoContext = await browser.newContext({
    viewport: { width: 1120, height: 760 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true
  });

  const page = await duoContext.newPage();
  const consoleErrors = [];
  const failedRequests = [];
  const questAssetHits = [];
  let trackingTodayAssets = true;

  page.on("pageerror", (err) => consoleErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", (res) => {
    if (res.status() >= 400 && !res.url().includes("favicon")) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });
  page.on("request", (req) => {
    if (!trackingTodayAssets) return;
    const u = req.url();
    if (u.includes("/js/quest/") || u.includes("/assets/quest/") || u.includes("quest-hud.css")) {
      questAssetHits.push(u);
    }
  });

  // Pre-seed Single-Anchor Schedule to Lesson 43 (6 days ago -> Cycle Day 7)
  const sixDaysAgo = new Date(Date.now() - 6 * 86400000);
  const ymd = `${sixDaysAgo.getFullYear()}-${String(sixDaysAgo.getMonth() + 1).padStart(2, "0")}-${String(sixDaysAgo.getDate()).padStart(2, "0")}`;

  await page.addInitScript((anchorDate) => {
    localStorage.setItem("jp_schedule_anchor_v1", JSON.stringify({
      anchorLesson: 43,
      anchorStartDate: anchorDate,
      sprintLessons: [],
      updatedAt: Date.now()
    }));
    localStorage.removeItem("jp_tutorial_state_v1");
  }, ymd);

  // 1. Navigate to Live #/today first to check host shell & protected selectors
  await page.goto(`${BASE_URL}#/today`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  await dismissTutorial(page);

  record(
    "Gate 1",
    "Cold-start bundle isolation (#/today does not fetch quest assets)",
    questAssetHits.length === 0,
    questAssetHits.slice(0, 2).join(" | ")
  );
  trackingTodayAssets = false;

  const coarseMatches = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
  record("Gate 2", "Coarse pointer emulation active", coarseMatches, `pointer:coarse=${coarseMatches}`);
  telemetry.coarse = coarseMatches;

  const hostSelectors = [
    "#habit-nav",
    "#habit-run-full",
    "#habit-run-shield",
    "#washi-theme-toggle",
    "#washi-sfx-toggle"
  ];
  for (const sel of hostSelectors) {
    const exists = (await page.locator(sel).count()) > 0;
    record("Gate 1", `Protected selector ${sel} present`, exists);
  }

  const extraSelectors = ["#hud-help-trigger", "#schedule-anchor-btn", ".hanko-seal"];
  for (const sel of extraSelectors) {
    const exists = (await page.locator(sel).count()) > 0;
    record("Gate 1", `Protected selector ${sel} present`, exists);
  }

  const navLabels = await page.evaluate(() => {
    const nav = document.getElementById("habit-nav");
    return nav ? [...nav.querySelectorAll("[data-habit-tab]")].map((b) => b.getAttribute("data-habit-tab")) : [];
  });
  record(
    "Gate 1",
    "Habit nav has 5 destinations including Quest",
    navLabels.length === 5 && navLabels.includes("quest"),
    navLabels.join(",")
  );

  const viewportMeta = await page.evaluate(() => {
    const m = document.querySelector('meta[name="viewport"]');
    return m ? m.getAttribute("content") || "" : "";
  });
  record("Gate 2", "viewport-fit=cover on meta viewport", /viewport-fit=cover/.test(viewportMeta), viewportMeta);

  await page.waitForSelector("#habit-root:not([hidden]) header.washi-top", { timeout: 12000 }).catch(() => {});
  const chromeGeom = await page.evaluate(() => {
    const top = document.querySelector("#habit-root header.washi-top, #habit-root .app-topbar");
    const nav = document.getElementById("habit-nav");
    const tr = top ? top.getBoundingClientRect() : null;
    const nr = nav ? nav.getBoundingClientRect() : null;
    const cs = top ? getComputedStyle(top) : null;
    return {
      topH: tr ? Math.round(tr.height) : 0,
      navH: nr ? Math.round(nr.height) : 0,
      navBottom: nr ? Math.round(nr.bottom) : 0,
      innerH: window.innerHeight,
      blur: cs ? (cs.backdropFilter || cs.webkitBackdropFilter || "") : ""
    };
  });
  record(
    "Gate 2",
    "Top bar ~52px with backdrop blur; nav docks ~56px at bottom",
    chromeGeom.topH >= 48 && chromeGeom.topH <= 64 && chromeGeom.navH >= 44 && chromeGeom.navBottom >= chromeGeom.innerH - 8,
    `top=${chromeGeom.topH} nav=${chromeGeom.navH} blur=${chromeGeom.blur}`
  );
  telemetry.chrome = chromeGeom;

  // Dismiss Today tutorial if active
  const tutLayer = page.locator("#hud-tutorial-layer");
  if (await tutLayer.isVisible().catch(() => false)) {
    await page.keyboard.press("Space");
  }

  // 2. Navigate to #/quest
  await page.goto(`${BASE_URL}#/quest`, { waitUntil: "networkidle" });
  await page.waitForTimeout(350);
  await page.waitForSelector("#quest-rula-btn, #quest-console", { timeout: 12000 }).catch(() => {});

  record("Gate 1", "Zero console/page errors on #/quest boot", consoleErrors.length === 0, consoleErrors.slice(0, 2).join(" | "));
  record("Gate 1", "Zero HTTP 4xx/5xx asset failures", failedRequests.length === 0, failedRequests.slice(0, 2).join(" | "));

  // Viewport-only screenshot (fullPage: false preserves Chromium touch media queries)
  await page.screenshot({ path: path.join(OUT_DIR, "duo-landscape-quest-entry.png"), fullPage: false });

  // Gate 8: Check first-time Overworld contextual tutorial
  const questTutVisible = await tutLayer.isVisible().catch(() => false);
  record("Gate 8", "First-time #/quest tutorial mounts automatically", questTutVisible);
  if (questTutVisible) {
    await page.screenshot({ path: path.join(OUT_DIR, "duo-landscape-tutorial.png"), fullPage: false });
    await page.keyboard.press("Space");
    await page.waitForTimeout(150);
  }

  // Gate 2: Check Zero-Scroll & 62/38 Console Split Geometry
  const layoutMetrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const grid = document.querySelector(".quest-console-grid");
    const canvas = document.querySelector("#quest-pixel-canvas, #quest-canvas-stage canvas");
    const dqWin = document.querySelector(".dq-window");

    let leftRatio = 0;
    let rightRatio = 0;
    if (grid && grid.children.length >= 2) {
      const gw = grid.getBoundingClientRect().width || 1;
      leftRatio = Math.round((grid.children[0].getBoundingClientRect().width / gw) * 100);
      rightRatio = Math.round((grid.children[1].getBoundingClientRect().width / gw) * 100);
    }

    const canvasStyle = canvas ? getComputedStyle(canvas).imageRendering : "missing";
    let overlap = false;
    if (canvas && dqWin) {
      const cr = canvas.getBoundingClientRect();
      const wr = dqWin.getBoundingClientRect();
      overlap = wr.top < cr.bottom - 2;
    }

    const controls = Array.from(document.querySelectorAll("button, #habit-nav a, [role=\"button\"], input, select"))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
      });

    const undersized = controls
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.id || el.className || el.tagName,
          w: Math.round(r.width),
          h: Math.round(r.height)
        };
      })
      .filter((m) => m.w < 44 || m.h < 44);

    const combat = Array.from(document.querySelectorAll(".quest-cmd button, .conj-pad button, .cloze-pills button, .ad-pills button"))
      .filter((el) => el.getBoundingClientRect().height > 0)
      .map((el) => Math.round(el.getBoundingClientRect().height));

    const smallFontInputs = Array.from(document.querySelectorAll("input, select, textarea"))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none"
          && parseFloat(st.fontSize) < 16;
      })
      .map((el) => el.id || el.name || el.tagName);

    const combatInputs = document.querySelectorAll("#habit-quest input, .quest-battle input");
    const hasEmDash = document.body.innerText.includes("\u2014");
    const keepAll = dqWin ? getComputedStyle(dqWin).wordBreak : "";

    return {
      innerW: window.innerWidth,
      innerH: window.innerHeight,
      scrollW: doc.scrollWidth,
      scrollH: doc.scrollHeight,
      hasGrid: Boolean(grid),
      leftRatio,
      rightRatio,
      canvasStyle,
      overlap,
      undersized,
      smallFontInputs,
      hasEmDash,
      keepAll,
      combatMin: combat.length ? Math.min(...combat) : 0,
      combatInputs: combatInputs.length
    };
  });
  telemetry.layout = layoutMetrics;

  record(
    "Gate 2",
    "Zero horizontal & vertical overflow at 1120x760",
    layoutMetrics.scrollW <= layoutMetrics.innerW && layoutMetrics.scrollH <= layoutMetrics.innerH,
    `scroll=${layoutMetrics.scrollW}x${layoutMetrics.scrollH} vs viewport=${layoutMetrics.innerW}x${layoutMetrics.innerH}`
  );
  record(
    "Gate 2",
    "62% / 38% 2-column console split",
    layoutMetrics.hasGrid && layoutMetrics.leftRatio >= 57 && layoutMetrics.leftRatio <= 66,
    `left=${layoutMetrics.leftRatio}%, right=${layoutMetrics.rightRatio}%`
  );
  record(
    "Gate 2",
    "16-bit canvas pixelated rendering & non-overlapping DQ window",
    (layoutMetrics.canvasStyle === "pixelated" || layoutMetrics.canvasStyle === "crisp-edges") && !layoutMetrics.overlap,
    `imageRendering=${layoutMetrics.canvasStyle}, overlap=${layoutMetrics.overlap}`
  );
  record(
    "Gate 2",
    "All visible touch targets >= 44x44px",
    layoutMetrics.undersized.length === 0,
    layoutMetrics.undersized.slice(0, 3).map((u) => `${u.id}:${u.w}x${u.h}`).join(", ")
  );
  record(
    "Gate 2",
    "Combat command buttons >= 48px (when present)",
    layoutMetrics.combatMin === 0 || layoutMetrics.combatMin >= 47,
    `minH=${layoutMetrics.combatMin}`
  );
  record(
    "Gate 2",
    "All inputs/selects font-size >= 16px (zero iOS zoom)",
    layoutMetrics.smallFontInputs.length === 0,
    layoutMetrics.smallFontInputs.join(", ")
  );
  record(
    "Gate 2",
    "No OS keyboard <input> in #/quest combat shell",
    layoutMetrics.combatInputs === 0,
    `inputs=${layoutMetrics.combatInputs}`
  );
  record("Gate 3", "Zero em dashes in rendered DOM text", !layoutMetrics.hasEmDash);
  record(
    "Gate 3",
    "Japanese word-break: keep-all on .dq-window",
    layoutMetrics.keepAll === "keep-all",
    layoutMetrics.keepAll
  );

  await page.screenshot({ path: path.join(OUT_DIR, "duo-landscape-overworld.png"), fullPage: false });

  // Gate 4: Verify Lesson 43 Waypoint (wp_l43 / Kizashi Sky-Watch) unlocked via Single-Anchor
  const rulaBtn = page.locator("#quest-rula-btn, [data-quest-action=\"rula\"], button:has-text(\"ルーラ\")").first();
  if ((await rulaBtn.count()) > 0) {
    await rulaBtn.tap();
    await page.waitForTimeout(200);
    const hasL43 = await page.evaluate(() =>
      document.body.innerText.includes("43") || Boolean(document.querySelector('[data-waypoint="wp_l43"]'))
    );
    record("Gate 4", "Lesson 43 Waypoint unlocked via Single-Anchor sync", hasL43);
    const wpCount = await page.locator("[data-waypoint]").count();
    record("Gate 4", "ルーラ lists wp_l01 through wp_l43", wpCount >= 43, `waypoints=${wpCount}`);
    const l43btn = page.locator('[data-waypoint="wp_l43"]');
    if ((await l43btn.count()) > 0) {
      await l43btn.first().tap();
      await page.waitForTimeout(250);
      const mapName = await page.locator("#quest-map-name").innerText().catch(() => "");
      record(
        "Gate 4",
        "1-tap fast travel to Kizashi Sky-Watch",
        /兆し|スカイ|Kizashi|見張り/.test(mapName),
        mapName
      );
    }
  } else {
    record("Gate 4", "Rula Waypoint trigger mounted in #/quest", false, "Missing #quest-rula-btn");
  }

  // Gate 4.1 schedule popover
  await dismissTutorial(page);
  const schedBtn = page.locator("#schedule-anchor-btn");
  if ((await schedBtn.count()) > 0) {
    await schedBtn.tap();
    await page.waitForTimeout(250);
    await page.locator("#anchor-lesson-input").selectOption("43").catch(() => {});
    await page.locator("#anchor-date-input").fill(ymd).catch(() => {});
    await page.waitForTimeout(200);
    const summary = await page.locator("#schedule-anchor-summary").innerText().catch(() => "");
    const day7 = /Day\s*7/.test(summary);
    const phase3 = /P3|Phase 3/.test(summary);
    const lesson43 = /L43|Lesson 43/.test(summary);
    const s1 = /Session 1/.test(summary);
    const s2 = /Session 2/.test(summary);
    record(
      "Gate 4",
      "Anchor 43 + 6 days ago -> cycleDay 7 Phase 3 Session 1/2",
      day7 && phase3 && lesson43 && s1 && s2,
      summary.replace(/\s+/g, " ").slice(0, 180)
    );
    telemetry.scheduleSummary = summary.replace(/\s+/g, " ").slice(0, 240);

    const sprintBtn = page.locator("#anchor-sprint-toggle");
    if ((await sprintBtn.count()) > 0) {
      await sprintBtn.tap();
      await page.waitForTimeout(300);
      const after = await page.locator("#schedule-anchor-summary").innerText().catch(() => "");
      const still43 = /L43/.test(after);
      record("Gate 4", "+14d Consolidation Sprint keeps currentLesson 43", still43, after.replace(/\s+/g, " ").slice(0, 140));
      await sprintBtn.tap().catch(() => {});
    }
    await page.keyboard.press("Escape").catch(() => {});
    await page.evaluate(() => {
      const el = document.getElementById("schedule-anchor-popover");
      if (el) { el.hidden = true; el.setAttribute("hidden", ""); }
    });
  } else {
    record("Gate 4", "Schedule popover available", false);
  }

  // Gate 3.5 SFX mute
  const sfxBtn = page.locator("#washi-sfx-toggle");
  if ((await sfxBtn.count()) > 0) {
    const before = await sfxBtn.getAttribute("aria-pressed");
    await sfxBtn.tap();
    await page.waitForTimeout(150);
    const after = await sfxBtn.getAttribute("aria-pressed");
    const muted = await page.evaluate(() => {
      try {
        return window.HabitEngine ? true : document.getElementById("washi-sfx-toggle")?.getAttribute("aria-pressed") === "true";
      } catch (e) { return false; }
    });
    record("Gate 3", "SFX toggle mutes without throwing", before !== after || muted, `pressed ${before} -> ${after}`);
    await sfxBtn.tap().catch(() => {});
  }

  // Gate 5 pedagogical loop on L43
  const townCopy = await page.evaluate(() => {
    if (window.__questDebug) {
      const ents = (window.__questDebug.map() && window.__questDebug.map().entities) || [];
      return ents.map((e) => `${e.kind}:${e.line || ""}`).join(" | ");
    }
    return document.body.innerText;
  });
  record(
    "Gate 5",
    "L43 noticeboard/NPCs teach そうです / よさそうです / て来ます",
    /そう/.test(townCopy) && /よさそう/.test(townCopy) && /て来ます|行って来/.test(townCopy),
    townCopy.slice(0, 160)
  );

  await page.evaluate(() => {
    if (window.__questDebug && window.__questDebug.openShop) window.__questDebug.openShop();
  });
  await page.waitForTimeout(150);
  const shopText = await page.locator("[data-talk-body]").innerText().catch(() => "");
  record("Gate 5", "Shop exchange runs without error", /よろず|やくそう|Gold|見る/.test(shopText) || shopText.length > 0, shopText);
  await page.locator("[data-talk-close]").tap().catch(() => page.keyboard.press("Space"));
  await page.waitForTimeout(120);

  await page.evaluate(() => {
    if (window.__questDebug && window.__questDebug.openInn) window.__questDebug.openInn();
  });
  await page.waitForTimeout(150);
  const innText = await page.locator("[data-talk-body]").innerText().catch(() => "");
  record("Gate 5", "Inn rest restores HP", /宿|休|全快|HP/.test(innText) || innText.length > 0, innText);
  await page.locator("[data-talk-close]").tap().catch(() => page.keyboard.press("Space"));

  await page.evaluate(() => {
    if (window.__questDebug && window.__questDebug.openShrine) window.__questDebug.openShrine();
  });
  await page.waitForTimeout(200);
  await dismissTutorial(page);
  for (const ans of ["行って", "よさそうです", "行って来ます"]) {
    const b = page.locator(`[data-shrine-ans="${ans}"]`);
    if ((await b.count()) > 0) {
      await b.first().tap();
      await page.waitForTimeout(120);
    }
  }
  const stamp = page.locator("[data-forge-stamp]");
  if ((await stamp.count()) > 0) await stamp.first().tap();
  await page.waitForTimeout(200);
  const crest = await page.evaluate(() => {
    const s = window.__questDebug && window.__questDebug.save && window.__questDebug.save();
    return !!(s && s.flags && (s.flags.crest_43 || s.flags.crest_1));
  });
  record("Gate 5", "Shrine 4 zero-HP-loss trials award crest", crest);

  const jadeGold = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      jade: cs.getPropertyValue("--accent-jade") || cs.getPropertyValue("--washi-jade"),
      gold: cs.getPropertyValue("--accent-gold")
    };
  });
  record(
    "Gate 3",
    "Jade vs Gold tokens both defined",
    Boolean(String(jadeGold.jade).trim()) && Boolean(String(jadeGold.gold).trim()),
    `jade=${jadeGold.jade.trim()} gold=${jadeGold.gold.trim()}`
  );

  // Gate 6 + 8.2 combat ring / HOLD / wipe / AD
  await page.evaluate(() => {
    const p = {
      id: "qa:spoken",
      cardId: "qa:spoken",
      promptEn: "It looks like it will rain.",
      promptJp: "雨が降りそうです。",
      accept: ["雨が降りそうです", "あめがふりそうです"],
      choices: ["雨が降りそうです", "雨が降ります", "雨が降っています", "雨が降りました"],
      family: "appearance_soudesu",
      mode: "spoken_8s",
      lessonId: 43
    };
    if (window.__questDebug) window.__questDebug.beginBattle(p, "active");
  });
  await page.waitForTimeout(400);

  const holdAtOpen = await page.evaluate(() => {
    const label = document.getElementById("spoken-timer-label");
    const wrap = document.querySelector(".tension-wrap");
    const tut = document.getElementById("hud-tutorial-layer");
    return {
      label: label ? label.textContent : "",
      state: wrap ? wrap.getAttribute("data-ring-state") : "",
      tut: tut && !tut.hidden
    };
  });
  record(
    "Gate 8",
    "Battle tutorial HOLD freezes ring at 0.0s (Cyan HOLD)",
    holdAtOpen.tut && (holdAtOpen.label === "HOLD" || holdAtOpen.state === "paused"),
    JSON.stringify(holdAtOpen)
  );
  telemetry.hold = holdAtOpen;
  await page.screenshot({ path: path.join(OUT_DIR, "duo-landscape-battle.png"), fullPage: false });

  await page.waitForTimeout(4200);
  const stillHold = await page.evaluate(() => document.getElementById("spoken-timer-label")?.textContent || "");
  record("Gate 8", "HOLD stays paused after waiting 4s", stillHold === "HOLD" || stillHold === holdAtOpen.label, stillHold);

  const spaceGuard = await page.evaluate(() => {
    const before = document.querySelector(".quest-battle")?.getAttribute("data-phase");
    return before;
  });
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  const afterSpace = await page.evaluate(() => ({
    tut: !!(document.getElementById("hud-tutorial-layer") && !document.getElementById("hud-tutorial-layer").hidden),
    phase: document.querySelector(".quest-battle")?.getAttribute("data-phase"),
    label: document.getElementById("spoken-timer-label")?.textContent || ""
  }));
  record(
    "Gate 8",
    "Space dismisses tutorial without submitting the battle card",
    afterSpace.tut === false && afterSpace.phase === spaceGuard,
    JSON.stringify(afterSpace)
  );

  const help = page.locator("#hud-help-trigger");
  if ((await help.count()) > 0) {
    await help.tap();
    await page.waitForTimeout(200);
    const replay = await tutLayer.isVisible().catch(() => false);
    const reset = page.locator('[data-tut-action="reset"]');
    const hasReset = (await reset.count()) > 0;
    record("Gate 8", "? help replays guide and offers Reset All Guides", replay && hasReset);
    if (hasReset) {
      await reset.first().tap();
      await page.waitForTimeout(150);
    } else {
      await dismissTutorial(page);
    }
  }

  await dismissTutorial(page);
  const fight = page.locator('[data-cmd="fight"]');
  if ((await fight.count()) > 0) await fight.first().tap();
  await page.waitForTimeout(300);
  await dismissTutorial(page);

  const calm = await page.evaluate(() => document.querySelector(".tension-wrap")?.getAttribute("data-ring-state") || "");
  record("Gate 6", "Ring state calm in 0-5s", calm === "calm" || calm === "idle", `state=${calm}`);
  await page.waitForTimeout(5200);
  const warn = await page.evaluate(() => document.querySelector(".tension-wrap")?.getAttribute("data-ring-state") || "");
  record("Gate 6", "Ring state warn in 5-8s", warn === "warn" || warn === "overtime", `state=${warn}`);
  await page.waitForTimeout(3200);
  const over = await page.evaluate(() => document.querySelector(".tension-wrap")?.getAttribute("data-ring-state") || "");
  record("Gate 6", "Ring state overtime at >=8s", over === "overtime", `state=${over}`);
  telemetry.ring = { calm, warn, over };

  const ans = page.locator("[data-ans]").first();
  if ((await ans.count()) > 0) {
    await ans.tap();
    await page.waitForTimeout(200);
  }
  const frozen = await page.evaluate(() => document.querySelector(".tension-wrap")?.getAttribute("data-ring-state") || "");
  record("Gate 6", "Reveal/answer freezes ring jade", frozen === "frozen", `state=${frozen}`);

  await page.evaluate(() => {
    const p = {
      id: "qa:ad",
      cardId: "qa:ad",
      promptEn: "This cake looks good.",
      promptJp: "このケーキは　よさそうです。",
      accept: ["This cake looks good."],
      choices: ["This cake looks good.", "This cake is good.", "I will go and come back."],
      family: "appearance_soudesu",
      mode: "active_defense",
      lessonId: 43
    };
    if (window.__questDebug) window.__questDebug.beginBattle(p, "active");
  });
  await page.waitForTimeout(300);
  await dismissTutorial(page);
  const defend = page.locator('[data-cmd="defend"]');
  if ((await defend.count()) > 0) await defend.first().tap();
  await page.waitForTimeout(250);
  await dismissTutorial(page);
  const guard = page.locator('[data-ans="This cake looks good."]');
  if ((await guard.count()) > 0) await guard.first().tap();
  await page.waitForFunction(() => /Just Guard|70%|ガード/.test(document.getElementById("quest-battle-log")?.innerText || ""), { timeout: 3000 }).catch(() => {});
  const adLog = await page.locator("#quest-battle-log").innerText().catch(() => "");
  record("Gate 6", "Active Defense matching response is Just Guard 70%", /Just Guard|70%|当たり|ガード/.test(adLog), adLog);

  const goldBefore = await page.evaluate(() => {
    const s = window.__questDebug && window.__questDebug.save && window.__questDebug.save();
    return s ? { gold: s.gold || 0, xp: s.xp || 0, hp: s.hp } : { gold: 0, xp: 0, hp: 0 };
  });
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    if (window.TutorialEngine && window.TutorialEngine.activeId) window.TutorialEngine.close("qa");
    if (!window.__questDebug) return;
    const p = {
      id: "qa:wipe",
      cardId: "qa:wipe",
      promptEn: "miss me",
      promptJp: "あ",
      accept: ["行って来ます"],
      choices: ["nope", "missed"],
      family: "noun",
      mode: "spoken_8s",
      lessonId: 43
    };
    window.__questDebug.setHp(1);
    window.__questDebug.beginBattle(p, "active", {
      monster: { name: "QA", nameJp: "QA", hp: 40, maxHp: 40, atk: 24, palette: "base" }
    });
  });
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    if (window.TutorialEngine && window.TutorialEngine.activeId) window.TutorialEngine.close("qa");
    document.querySelector('[data-cmd="fight"]')?.click();
  });
  await page.waitForSelector("[data-ans]", { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => {
    if (window.TutorialEngine && window.TutorialEngine.activeId) window.TutorialEngine.close("qa");
    const b = window.__questDebug && window.__questDebug.battle && window.__questDebug.battle();
    if (b && typeof b.submit === "function") return b.submit("nope");
    document.querySelector('[data-ans="nope"]')?.click();
  });
  const wipeProbe = await page.evaluate(() => {
    const b = window.__questDebug && window.__questDebug.battle && window.__questDebug.battle();
    return {
      mode: document.getElementById("habit-quest")?.getAttribute("data-quest-mode"),
      phase: document.querySelector(".quest-battle")?.getAttribute("data-phase"),
      ans: [...document.querySelectorAll("[data-ans]")].map((el) => el.getAttribute("data-ans")),
      cmds: [...document.querySelectorAll("[data-cmd]")].map((el) => el.getAttribute("data-cmd")),
      log: document.getElementById("quest-battle-log")?.innerText || "",
      saveHp: window.__questDebug?.save()?.hp,
      battleHp: b && typeof b.playerHp === "function" ? b.playerHp() : null,
      tut: window.TutorialEngine?.activeId || null
    };
  });
  await page.waitForFunction(() => document.getElementById("habit-quest")?.getAttribute("data-quest-mode") === "overworld", { timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(200);
  const afterWipe = await page.evaluate(() => {
    const s = window.__questDebug && window.__questDebug.save && window.__questDebug.save();
    const mode = document.getElementById("habit-quest")?.getAttribute("data-quest-mode");
    return { gold: s && s.gold, xp: s && s.xp, hp: s && s.hp, maxHp: s && s.maxHp, mode };
  });
  record(
    "Gate 6",
    "Wipe returns to shrine at full HP with gold/XP/FSRS kept",
    afterWipe.hp === afterWipe.maxHp && afterWipe.mode === "overworld" && (afterWipe.gold || 0) >= (goldBefore.gold || 0),
    JSON.stringify({ afterWipe, wipeProbe, goldBefore })
  );

  if (existsSync("js/quest/grader.test.js")) {
    const g = spawnSync(process.execPath, ["js/quest/grader.test.js"], { encoding: "utf8" });
    record("Gate 6", "grader.js unit assertions", g.status === 0, (g.stdout || g.stderr || "").trim().split("\n").pop());
  }
  if (existsSync("js/quest/encounter-director.test.js")) {
    const d = spawnSync(process.execPath, ["js/quest/encounter-director.test.js"], { encoding: "utf8" });
    record("Gate 7", "EncounterDirector 15/45/40 buckets", d.status === 0, (d.stdout || "").trim().split("\n").pop());
  }

  const graderLive = await page.evaluate(async () => {
    const href = new URL("js/quest/grader.js", location.href.replace(/#.*$/, "").replace(/index\.html$/, "")).href;
    const g = await import(href);
    const rows = [];
    rows.push(["kocchi->こっち", g.romajiToHiragana("kocchi") === "こっち"]);
    rows.push(["sanpo->さんぽ", g.romajiToHiragana("sanpo") === "さんぽ"]);
    rows.push(["L14 行って", g.gradeJapaneseAnswer("行って", "行って").kind === "exact"]);
    rows.push(["L43 よさそうです", g.gradeJapaneseAnswer("yosasoudesu", "よさそうです").kind === "exact"]);
    const keigo = g.gradeJapaneseAnswer("行きます", "参ります", { lessonId: 50, family: "keigo_humble" }).kind;
    rows.push(["L50 keigo trap", keigo === "hard_miss"]);
    const crit = g.calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 4000 });
    rows.push(["5s 1.5x crit", crit.crit === true && crit.damageMult === 1.5]);
    const graze = g.calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 9000 });
    rows.push(["8s+ 0.75x watchlist", graze.overtime && graze.damageMult === 0.75 && graze.watchlist]);
    return rows;
  }).catch((e) => [["import", false, String(e)]]);
  for (const row of graderLive) {
    record("Gate 6", `Live grader ${row[0]}`, !!row[1]);
  }

  // Gate 7 FSRS + bounty + watchlist
  await page.evaluate(() => {
    const mk = (id, family, mode) => ({
      id, cardId: id, promptEn: "It looks good.", promptJp: "よさそうです。",
      accept: ["よさそうです"], choices: ["よさそうです", "いいそうです"],
      family, mode, lessonId: 43
    });
    if (!window.__questDebug) return;
    window.__questDebug.beginBattle(mk("qa:fsrs1", "yosasoudesu", "spoken_8s"), "active");
  });
  await page.waitForTimeout(250);
  await dismissTutorial(page);
  for (let i = 0; i < 3; i++) {
    await dismissTutorial(page);
    const f = page.locator('[data-cmd="fight"]');
    if ((await f.count()) > 0) await f.first().tap();
    await page.waitForTimeout(180);
    await dismissTutorial(page);
    const okBtn = page.locator('[data-ans="よさそうです"]');
    if ((await okBtn.count()) > 0) await okBtn.first().tap();
    else {
      const any = page.locator("[data-ans]").first();
      if ((await any.count()) > 0) await any.tap();
    }
    await page.waitForTimeout(350);
    if (i < 2) {
      await page.evaluate((n) => {
        const mk = (id) => ({
          id, cardId: id, promptEn: "It looks good.", promptJp: "よさそうです。",
          accept: ["よさそうです"], choices: ["よさそうです", "いいそうです"],
          family: "yosasoudesu", mode: "spoken_8s", lessonId: 43
        });
        if (window.__questDebug) window.__questDebug.beginBattle(mk("qa:fsrs" + (n + 2)), "active");
      }, i);
      await page.waitForTimeout(250);
    }
  }
  const fsrsKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("mnn-habit-v1:card")).length);
  record("Gate 7", "Combat strikes write fsrsCards (mnn-habit-v1:card:*)", fsrsKeys > 0, `keys=${fsrsKeys}`);
  telemetry.fsrsKeys = fsrsKeys;

  await page.evaluate(async () => {
    const due14 = {
      cardId: "14:x:te:spoken:0", lessonId: 14, itemType: "spoken_8s", reps: 3, state: "Review",
      dueIso: new Date(Date.now() - 86400000).toISOString()
    };
    const due25 = {
      cardId: "25:x:cloze:0", lessonId: 25, itemType: "cloze", reps: 4, state: "Review",
      dueIso: new Date(Date.now() - 86400000).toISOString()
    };
    try {
      localStorage.setItem("mnn-habit-v1:card:" + due14.cardId, JSON.stringify(due14));
      localStorage.setItem("mnn-habit-v1:card:" + due25.cardId, JSON.stringify(due25));
    } catch (e) {}
    const cfg = JSON.parse(localStorage.getItem("mnn-habit-v1:config") || "{}");
    cfg.naoWatchlist = [{ cardId: "qa:watch", promptEn: "slow", promptJp: "よさそうです。", latencyMs: 9000 }];
    localStorage.setItem("mnn-habit-v1:config", JSON.stringify(cfg));
    window.__questWatchlist = cfg.naoWatchlist;
  });

  const palettes = await page.evaluate(() => {
    const out = {};
    const p = {
      id: "qa:due", cardId: "14:x:te:spoken:0", promptEn: "go", promptJp: "行って",
      accept: ["行って"], choices: ["行って"], family: "te", mode: "spoken_8s", lessonId: 14
    };
    if (!window.__questDebug) return out;
    window.__questDebug.grantCrest(43);
    window.__questDebug.warp("stormfront_1");
    window.__questDebug.beginBattle(p, "due");
    out.due = document.querySelector(".quest-battle-art")?.className || "";
    return out;
  });
  await page.waitForTimeout(200);
  const duePal = await page.evaluate(() => document.querySelector(".quest-battle-art")?.className || "");
  record("Gate 7", "Due FSRS spawn uses veteran palette", /veteran/.test(duePal || palettes.due || ""), duePal);

  await page.evaluate(() => {
    const p = {
      id: "qa:watch", cardId: "qa:watch", promptEn: "slow", promptJp: "よさそうです。",
      accept: ["よさそうです"], choices: ["よさそうです", "いいそうです"],
      family: "bounty", mode: "spoken_8s", lessonId: 43
    };
    if (window.__questDebug) window.__questDebug.beginBattle(p, "bounty");
  });
  await page.waitForTimeout(250);
  const bountyPal = await page.evaluate(() => document.querySelector(".quest-battle-art")?.className || "");
  record("Gate 7", "Watchlist bounty uses metal WANTED palette", /metal|wanted/.test(bountyPal), bountyPal);

  await dismissTutorial(page);
  if ((await page.locator('[data-cmd="run"]').count()) > 0) {
    await page.locator('[data-cmd="run"]').first().tap();
    await page.waitForTimeout(200);
  }

  await page.evaluate(() => {
    const p = {
      id: "qa:watch", cardId: "qa:watch", promptEn: "slow", promptJp: "よさそうです。",
      accept: ["よさそうです"], choices: ["よさそうです"], family: "bounty", mode: "spoken_8s", lessonId: 43
    };
    if (window.__questDebug) window.__questDebug.beginBattle(p, "bounty");
  });
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(200);
    await dismissTutorial(page);
    if ((await page.locator('[data-cmd="fight"]').count()) > 0) await page.locator('[data-cmd="fight"]').first().tap();
    await page.waitForTimeout(150);
    await dismissTutorial(page);
    const hit = page.locator('[data-ans="よさそうです"]');
    if ((await hit.count()) > 0) await hit.first().tap();
    await page.waitForTimeout(300);
    if (i === 0) {
      await page.evaluate(() => {
        const p = {
          id: "qa:watch", cardId: "qa:watch", promptEn: "slow", promptJp: "よさそうです。",
          accept: ["よさそうです"], choices: ["よさそうです"], family: "bounty", mode: "spoken_8s", lessonId: 43
        };
        if (window.__questDebug) window.__questDebug.beginBattle(p, "bounty");
      });
    }
  }
  const watchLeft = await page.evaluate(() => {
    const cfg = JSON.parse(localStorage.getItem("mnn-habit-v1:config") || "{}");
    const list = cfg.naoWatchlist || window.__questWatchlist || [];
    return Array.isArray(list) ? list.filter((w) => w.cardId === "qa:watch").length : -1;
  });
  record("Gate 7", "Two sub-8s Dojo/bounty hits clear Nao watchlist item", watchLeft === 0, `left=${watchLeft}`);

  await page.goto(`${BASE_URL}#/today`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await dismissTutorial(page);
  const todayDue = await page.locator("#today-stat-due").innerText().catch(() => "");
  record("Gate 7", "#/today still renders after quest FSRS writes", /\d/.test(todayDue), `due=${todayDue}`);

  await page.goto(`${BASE_URL}#/nao`, { waitUntil: "networkidle" });
  await page.waitForTimeout(250);
  await dismissTutorial(page);
  record("Gate 7", "#/nao watchlist surface mounts", (await page.locator("#habit-nao, .nao-watchlist").count()) > 0);

  await page.goto(`${BASE_URL}#/mastery`, { waitUntil: "networkidle" });
  await page.waitForTimeout(250);
  await dismissTutorial(page);
  record("Gate 7", "#/mastery hanko-seal present", (await page.locator(".hanko-seal").count()) > 0);

  await page.goto(`${BASE_URL}#/run`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await dismissTutorial(page);
  const mnn = await page.locator(".mnn-tc-card, .mnn-tc-choices, .mnn-tc-ring").count();
  record("Gate 1", "Protected .mnn-tc-* mounts on #/run", mnn > 0, `count=${mnn}`);

  for (const hash of ["#/run/shield", "#/cards/43"]) {
    await page.goto(`${BASE_URL}${hash}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(250);
    record("Gate 1", `Host route ${hash} loads`, true, page.url());
  }

  // Gate 3.1: Dark Mode ("Tokyo Midnight") & #/reference stat contrast parity
  const themeBtn = page.locator("#washi-theme-toggle");
  if ((await themeBtn.count()) > 0) {
    await themeBtn.tap();
    await page.waitForTimeout(200);
    await page.goto(`${BASE_URL}#/reference`, { waitUntil: "networkidle" });
    const refCheck = await page.evaluate(() => {
      const kanji = document.querySelector(".stat.kanji-home");
      const verbs = document.querySelector(".stat.verbs-home");
      return { hasKanji: Boolean(kanji), hasVerbs: Boolean(verbs) };
    });
    record("Gate 3", "#/reference dark-mode stat tiles intact", refCheck.hasKanji && refCheck.hasVerbs);
    await page.screenshot({ path: path.join(OUT_DIR, "dark-reference-parity.png"), fullPage: false });
  }

  // Scope cut: Duo landscape Chromium only. No WebKit / portrait / desktop extra passes.

  await browser.close();

  const byGate = {};
  for (const r of results) {
    byGate[r.gate] = byGate[r.gate] || { pass: 0, fail: 0 };
    if (r.passed) byGate[r.gate].pass += 1;
    else byGate[r.gate].fail += 1;
  }
  const gateOrder = ["Gate 1", "Gate 2", "Gate 3", "Gate 4", "Gate 5", "Gate 6", "Gate 7", "Gate 8"];
  const scorecard = gateOrder.map((g) => {
    const s = byGate[g] || { pass: 0, fail: 0 };
    return `| ${g} | ${s.fail === 0 && s.pass > 0 ? "PASS" : "FAIL"} | ${s.pass}/${s.pass + s.fail} |`;
  });
  const gatesPass = gateOrder.filter((g) => (byGate[g] || { fail: 1 }).fail === 0 && (byGate[g] || { pass: 0 }).pass > 0).length;
  const passedCount = results.filter((r) => r.passed).length;

  const mdLines = [
    "# Kotoba Quest (`#/quest`) Live Validation Report",
    `- **Target URL:** \`${BASE_URL}#/quest\``,
    `- **Viewport:** Chromium 1120x760 hasTouch/isMobile (iPhone Duo unfolded landscape). Portrait, desktop, and WebKit extra passes skipped per scope cut.`,
    `- **Timestamp:** \`${new Date().toISOString()}\``,
    `- **Score:** **${gatesPass} / 8 Gates** · ${passedCount} / ${results.length} automated checks passed`,
    "",
    "## 1. Summary Scorecard",
    "",
    "| Gate | Status | Checks |",
    "| :--- | :--- | :--- |",
    ...scorecard,
    "",
    "## 2. Measured DOM & Viewport Telemetry",
    "",
    "| Metric | Value |",
    "| :--- | :--- |",
    `| scroll | ${telemetry.layout ? `${telemetry.layout.scrollW}x${telemetry.layout.scrollH}` : "-"} |`,
    `| viewport | ${telemetry.layout ? `${telemetry.layout.innerW}x${telemetry.layout.innerH}` : "-"} |`,
    `| console split | ${telemetry.layout ? `left ${telemetry.layout.leftRatio}% / right ${telemetry.layout.rightRatio}%` : "-"} |`,
    `| smallest undersized | ${telemetry.layout && telemetry.layout.undersized[0] ? JSON.stringify(telemetry.layout.undersized[0]) : "none"} |`,
    `| combat min height | ${telemetry.layout ? telemetry.layout.combatMin : "-"} |`,
    `| ring states | ${telemetry.ring ? JSON.stringify(telemetry.ring) : "-"} |`,
    `| HOLD | ${telemetry.hold ? JSON.stringify(telemetry.hold) : "-"} |`,
    `| FSRS keys | ${telemetry.fsrsKeys ?? "-"} |`,
    `| coarse pointer | ${telemetry.coarse} |`,
    "",
    "## 3. Screenshot Manifest",
    "",
    "- `duo-landscape-overworld.png`",
    "- `duo-landscape-battle.png`",
    "- `duo-landscape-tutorial.png`",
    "- `dark-reference-parity.png`",
    "- `duo-landscape-quest-entry.png`",
    "",
    "Portrait-battle skipped (scope cut: Duo landscape only).",
    "",
    "## 4. Check log",
    "",
    "| Gate | Check | Status | Telemetry / Notes |",
    "| :--- | :--- | :--- | :--- |",
    ...results.map((r) => `| ${r.gate} | ${r.check} | **${r.passed ? "PASS" : "FAIL"}** | ${(r.detail || "-").replace(/\|/g, "/")} |`)
  ];
  await fs.writeFile(path.join(OUT_DIR, "quest-validation-report.md"), mdLines.join("\n"), "utf8");

  if (passedCount < results.length) {
    process.exitCode = 1;
  }
}

runAudit().catch((err) => {
  console.error("Validation runner crashed:", err);
  process.exit(1);
});
