#!/usr/bin/env node
/**
 * v2.1.0 Master Spec presence checks.
 * Run: node js/v210.test.js
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeScheduleState, formatHudLine, specHudPhase, DEFAULT_ANCHOR_LESSON } from "./schedule-engine.js";
import { formatJapaneseNoOrphan } from "./content-adapter.js";
import { RING_CIRCUMFERENCE } from "./spoken-timer.js";
import { TUTORIAL_REGISTRY, TUTORIAL_STORAGE_KEY } from "./tutorial-engine.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failed = 0;
function ok(label, cond) {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${label}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

const index = readFileSync(join(root, "index.html"), "utf8");
const css = readFileSync(join(root, "css/design-tokens.css"), "utf8");
const app = readFileSync(join(root, "js/app.js"), "utf8");
const drill = readFileSync(join(root, "js/drill-engine.js"), "utf8");
const store = readFileSync(join(root, "js/firebase-store.js"), "utf8");

ok("viewport-fit + max-scale", /maximum-scale=1/.test(index) && /viewport-fit=cover/.test(index));
ok("Outfit Zen Maru Shippori fonts", /family=Outfit:wght@500;600;700;800/.test(index) && /Zen\+Maru\+Gothic/.test(index) && /Shippori\+Mincho/.test(index));
ok("cache-bust 2.2.1", index.includes("?v=2.2.1"));
ok("schedule-anchor-btn", index.includes('id="schedule-anchor-btn"'));
ok("hud-help-trigger", index.includes('id="hud-help-trigger"'));
ok("hud-tutorial-layer", index.includes('id="hud-tutorial-layer"'));
ok("run-exit-btn", index.includes('id="run-exit-btn"'));
ok("anchor-sprint-toggle", index.includes('id="anchor-sprint-toggle"'));
ok("habit-run-full", index.includes('id="habit-run-full"'));
ok("habit-run-shield", index.includes('id="habit-run-shield"'));
ok("today-deck-grid", index.includes("today-deck-grid"));

ok("sakura tokens", css.includes("--bg-canvas: #F4F6FB") && css.includes("--accent-indigo: #3B5BDB"));
ok("tokyo midnight tokens", css.includes("[data-theme=\"dark\"]") && css.includes("--ref-stat-numeral: #F8FAFC"));
ok("tutorial css", css.includes("#hud-tutorial-layer") && css.includes(".tut-reticle"));
ok("tension ring css", css.includes("#spoken-tension-ring"));
ok("v208 dark tracks", css.includes("rgba(148, 163, 216, 0.18)"));
ok("v208 hd-correct disabled", css.includes(".hd-btn.hd-correct:disabled"));
ok("nao ribbon", css.includes('content: "直人先生"'));
ok("companion hidden on drill", css.includes('#habit-root[data-habit-tab="drill"] #habit-companion'));

ok("default anchor 43", DEFAULT_ANCHOR_LESSON === 43);
ok("hud P2 day 4", specHudPhase(4).phase === 2);
ok("hud line", formatHudLine(computeScheduleState({
  anchorLesson: 43, anchorStartDate: "2026-12-26"
}, "2026-12-29")) === "L43 · DAY 4/14 · P2");
ok("no-orphan", formatJapaneseNoOrphan("マイク・ミラーです").includes("jp-nowrap"));
ok("ring circ", Math.abs(RING_CIRCUMFERENCE - 175.93) < 0.01);
ok("15 tutorials", Object.keys(TUTORIAL_REGISTRY).length === 15);
ok("tutorial storage key", TUTORIAL_STORAGE_KEY === "jp_tutorial_state_v1");
ok("firestore tutorialState", store.includes("tutorialState"));
ok("firestore scheduleAnchor", store.includes("scheduleAnchor"));
ok("SpokenTimer in drill", drill.includes("SpokenTimer"));
ok("run-fsrs-grid", drill.includes("run-fsrs-grid"));
ok("run-btn-furigana", drill.includes("run-btn-furigana"));
ok("SPACE after tutorial", app.includes("TutorialEngine.init"));
ok("cold start order", app.includes('"spoken"') && app.includes("findFuriganaSeed"));
ok("cold start skips furi opener pin", /isColdStartQueue\(\)[\s\S]{0,80}pinSmartFuriOpener/.test(app));
const tutor = readFileSync(join(root, "js/tutor-companion.js"), "utf8");
ok("HUD pill uses formatHudLine", /formatHudLine\(snap\)/.test(tutor));
ok("inspector grammar list", tutor.includes("mastery-grammar-list"));
ok("no adventures-of-tom touch", !index.includes("adventures-of-tom"));

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
