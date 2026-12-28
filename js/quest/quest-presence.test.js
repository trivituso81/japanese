#!/usr/bin/env node
/**
 * Phase 1 presence + lazy-load contract.
 * Run: node js/quest/quest-presence.test.js
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
let failed = 0;
function ok(label, cond) {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${label}`);
  } else console.log(`ok   ${label}`);
}

const index = readFileSync(join(root, "index.html"), "utf8");
const app = readFileSync(join(root, "js/app.js"), "utf8");
const css = readFileSync(join(root, "css/quest-hud.css"), "utf8");
const tokens = readFileSync(join(root, "css/design-tokens.css"), "utf8");
const tut = readFileSync(join(root, "js/tutorial-engine.js"), "utf8");
const engine = readFileSync(join(root, "js/quest/engine.js"), "utf8");
const world = readFileSync(join(root, "js/quest/world.js"), "utf8");
const atlas = readFileSync(join(root, "js/quest/pixel-atlas.js"), "utf8");
const battle = readFileSync(join(root, "js/quest/battle.js"), "utf8");
const store = readFileSync(join(root, "js/firebase-store.js"), "utf8");

ok("title locked", engine.includes("Kotoba Quest: Chronicles of the Dual Realm"));
ok("route #/quest", app.includes('"#/quest"') && index.includes('data-habit-tab="quest"'));
ok("5th nav Quest", /data-habit-tab="quest"/.test(index) && /Quest/.test(index));
ok("portal card", index.includes("quest-portal-card") && index.includes("quest-portal-enter"));
ok("lazy import engine", app.includes('startsWith("#/quest")') && app.includes('import("./quest/engine.js")'));
ok("no static quest import", !/import\s+[^;]+from\s+["']\.\/quest\/engine/.test(app));
ok("lazy css", app.includes("quest-hud.css") && !index.includes("quest-hud.css"));
ok("HUD 62/38", css.includes("62%") && css.includes("38%"));
ok("stage-h", css.includes("var(--stage-h)"));
ok("overflow hidden", css.includes("overflow: hidden"));
ok("pixel canvas id", engine.includes("quest-pixel-canvas"));
ok("cartridge mode", css.includes("quest-cartridge-mode") && engine.includes("quest-cartridge-mode"));
ok("dq-window 112/168", css.includes("112px") && css.includes("168px"));
ok("no dock ほこら", !engine.includes("ほこら") && !engine.includes('data-ow="shrine"'));
ok("no dock どうじょう", !engine.includes("どうじょう") && !engine.includes('data-ow="dojo"'));
ok("no duplicate title header", !engine.includes("quest-title"));
ok("L43 hud label", engine.includes("きざしの見張り台（第43課）"));
ok("A off d-pad", /id="quest-dpad"[\s\S]*?<\/div>/.exec(engine)?.[0].includes("dpad-up") && !/id="quest-dpad"[\s\S]*?<\/div>/.exec(engine)?.[0].includes('data-pad="a"'));
ok("companions 44px", css.includes("min-height: 44px"));
ok("A 60px B 46px", css.includes("60px") && css.includes("46px"));
ok("5-tone ramps", atlas.includes("RAMPS") && atlas.includes("kawara") && atlas.includes("slime"));
ok("16x24 chibi", atlas.includes("CHIBI_H = 24") && atlas.includes("CHIBI_W = 16"));
ok("3 layers", world.includes("ground") && world.includes("structures") && world.includes("canopy"));
ok("28x20 town", world.includes("TOWN_W = 28") && world.includes("TOWN_H = 20"));
ok("320x192 view", world.includes("VIEW_H = 192") && world.includes("VIEW_W = 320"));
ok("120ms interp", world.includes("STEP_MS = 120"));
ok("180ms fade", world.includes("FADE_MS = 180"));
ok("24 dungeon", world.includes("DUNGEON_SIZE = 24"));
ok("EXIT pill", engine.includes("quest-exit-pill") && engine.includes("× EXIT"));
ok("dq-window keep-all", css.includes("keep-all"));
ok("battle 48px", css.includes("min-height: 48px"));
ok("5-tab nav", tokens.includes("repeat(5, 1fr)"));
ok("player_save_v2", store.includes("questSave") && store.includes("naoWatchlist"));
ok("no input in battle", battle.includes("Never mounts") || !/<input/i.test(battle));
ok("5 quest tutorials", ["tut_quest_overworld", "tut_quest_shrine", "tut_quest_battle_menu", "tut_quest_active_defense", "tut_quest_bounty"].every(id => tut.includes(id)));
ok("HOLD pause on quest", tut.includes('startsWith("#/quest")') && tut.includes("pauseTimerFn"));
ok("ルーラ", engine.includes("ルーラ") && engine.includes("meishi_village") && engine.includes("kizashi_sky_watch"));
ok("live QA runner Duo-only", existsSync(join(root, "scripts/validate-live-quest.mjs")) && !readFileSync(join(root, "scripts/validate-live-quest.mjs"), "utf8").includes("webkit.launch"));
ok("no adventures-of-tom", !index.includes("adventures-of-tom") && !engine.includes("adventures-of-tom"));
ok("no japanese-data rewrite hook", !engine.includes("japanese-data.js"));

const files = [
  "js/quest/engine.js", "js/quest/data-adapter.js", "js/quest/world.js", "js/quest/battle.js",
  "js/quest/pixel-atlas.js",
  "js/quest/encounter-director.js", "js/quest/grader.js", "js/quest/chiptune-audio.js",
  "css/quest-hud.css", "data/quest/inflections.json", "data/quest/grammar_templates.json",
  "data/quest/monster_catalog.json", "data/quest/overlays/quest_lesson_overlay_01.json",
  "data/quest/overlays/quest_lesson_overlay_43.json", "scripts/validate-quest-data.mjs",
  "assets/quest/tiles/grass.png", "assets/quest/sprites/hero_down.png", "assets/quest/monsters/furisou.png",
  "scripts/validate-live-quest.mjs"
];
for (const f of files) ok("exists " + f, existsSync(join(root, f)));

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
