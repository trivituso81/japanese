#!/usr/bin/env node
/**
 * Validate Kotoba Quest data packs (Phase 0).
 * Run: node scripts/validate-quest-data.mjs
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FORMS13 = [
  "masu", "te", "ta", "nai", "nakatta", "dict", "tara",
  "potential", "volitional", "ba", "tai", "sou", "te_kuru"
];

let failed = 0;
function ok(label, cond, extra) {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${label}${extra ? " — " + extra : ""}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

function load(rel) {
  const p = join(root, rel);
  ok(`exists ${rel}`, existsSync(p));
  return JSON.parse(readFileSync(p, "utf8"));
}

const inf = load("data/quest/inflections.json");
const templates = load("data/quest/grammar_templates.json");
const monsters = load("data/quest/monster_catalog.json");
const ov1 = load("data/quest/overlays/quest_lesson_overlay_01.json");
const ov43 = load("data/quest/overlays/quest_lesson_overlay_43.json");

ok("13 MNN forms listed", Array.isArray(inf.forms) && inf.forms.length === 13, String(inf.forms));
ok("13 form ids match", FORMS13.every(f => inf.forms.includes(f)));

const iku = inf.lemmas && inf.lemmas["行く"];
ok("行く lemma", !!iku);
ok("行く→行って", iku && iku.forms.te.kanji === "行って" && iku.forms.te.kana === "いって");
ok("行く not 行いて", iku && iku.forms.te.kanji !== "行いて");

const ii = inf.lemmas && inf.lemmas["いい"];
ok("いい lemma", !!ii);
ok("いい→よさそう", ii && ii.forms.sou.kanji === "よさそう" && ii.forms.sou.kana === "よさそう");
ok("いい not いいそう", ii && ii.forms.sou.kanji !== "いいそう");

for (const [lemma, row] of Object.entries(inf.lemmas || {})) {
  ok(`${lemma} has 13 forms`, FORMS13.every(f => row.forms && row.forms[f] && row.forms[f].kana));
}

ok("grammar templates", Array.isArray(templates.templates) && templates.templates.length >= 6);
ok("18 archetypes", Array.isArray(monsters.archetypes) && monsters.archetypes.length === 18);
ok("3 palettes", Array.isArray(monsters.palettes) && monsters.palettes.map(p => p.id).join(",") === "base,veteran_n4,metal_wanted");

ok("L1 overlay", ov1.lessonId === 1 && ov1.worldId === "meishi_village");
ok("L1 dungeon 2 floors", ov1.dungeon && ov1.dungeon.floors === 2);
ok("L1 gatekeeper", ov1.boss && ov1.boss.id === "kage_meishi");

ok("L43 overlay", ov43.lessonId === 43 && ov43.worldId === "kizashi_sky_watch");
ok("L43 Stormfront Spire", ov43.dungeon && ov43.dungeon.id === "stormfront_spire");
ok("L43 Furisou", ov43.boss && ov43.boss.id === "furisou");
const families = ov43.grammarFamilies || [];
ok("L43 appearance そうです", families.includes("appearance_soudesu"));
ok("L43 て来ます", families.includes("te_kimasu"));
ok("L43 よさそうです", families.includes("yosasoudesu"));
ok("L43 yosasou prompt", (ov43.prompts || []).some(p => (p.accept || []).includes("よさそうです")));
ok("L43 te-kuru prompt", (ov43.prompts || []).some(p => (p.accept || []).some(a => a.includes("行って来"))));

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
