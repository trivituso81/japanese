#!/usr/bin/env node
/**
 * v2.0.8 surgical-fix presence checks (CSS/HTML/JS source).
 * Run: node js/v208.test.js
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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

const css = readFileSync(join(root, "css/design-tokens.css"), "utf8");
const index = readFileSync(join(root, "index.html"), "utf8");
const app = readFileSync(join(root, "js/app.js"), "utf8");
const drill = readFileSync(join(root, "js/drill-engine.js"), "utf8");
const tutor = readFileSync(join(root, "js/tutor-companion.js"), "utf8");

ok("cache-bust css 2.0.8", index.includes("design-tokens.css?v=2.0.8"));
ok("cache-bust app 2.0.8", index.includes("app.js?v=2.0.8"));
ok("no leftover 2.0.7 cache-bust", !index.includes("?v=2.0.7"));
ok("HABIT_VERSION 2.0.8", app.includes('HABIT_VERSION = "2.0.8"'));
ok("TUTOR_VERSION 2.0.8", tutor.includes('TUTOR_VERSION = "2.0.8"'));

ok("dark kh-pct", css.includes(".stat.kanji-home .kh-pct"));
ok("dark lv", css.includes(".stat.kanji-home .lv"));
ok("dark verbs numeral", css.includes(".stat.verbs-home .val"));
ok("dark grammar lbl", css.includes(".ltile.grammar .lbl"));
ok("dark k-home-bar", css.includes(".stat.kanji-home .k-home-bar"));
ok("dark vocab lt-bar", css.includes(".ltile.vocab .lt-bar"));
ok("dark grammar pbar", css.includes(".ltile.grammar .pbar"));
ok("track rgba", css.includes("rgba(148, 163, 216, 0.18)"));
ok("ink-primary", css.includes("--ink-primary"));

ok("hd-correct:disabled in tokens", css.includes(".hd-btn.hd-correct:disabled"));
ok("hd-wrong:disabled in tokens", css.includes(".hd-btn.hd-wrong:disabled"));
ok("hd-correct:disabled in drill css", drill.includes(".hd-btn.hd-correct:disabled"));
ok("accent-jade-soft", drill.includes("var(--accent-jade-soft") && css.includes("--accent-jade-soft"));

ok("sched card dark 0.96", app.includes("rgba(15, 21, 38, 0.96)") || app.includes("rgba(15,21,38,0.96)"));
ok("sched card light 0.97", app.includes("rgba(255, 255, 255, 0.97)") || app.includes("rgba(255,255,255,0.97)"));
ok("sched blur 20", app.includes("blur(20px)"));
ok("sched road padding-right 16px", app.includes("padding-right:16px") || app.includes("padding-right: 16px"));

ok("hide companion on drill", css.includes('#habit-root[data-habit-tab="drill"] #habit-companion') && /data-habit-tab="drill"\] #habit-companion \{\s*display: none !important/s.test(css));
ok("run-console-grid 62/38", /grid-template-columns:\s*minmax\(0,\s*62fr\)\s+minmax\(0,\s*38fr\)/.test(css) || css.includes("62% 38%"));
ok("stage-h minus 24px", css.includes("calc(var(--stage-h) - 24px)"));
ok("nao ribbon content", css.includes('#habit-nao::before') && css.includes('content: "直人先生"'));

ok("run-btn-reveal id", drill.includes('id="run-btn-reveal"'));
ok("spaceAction reveal first", drill.includes('spaceActionForCard(card, ui) === "reveal"'));
ok("run-console-grid markup", drill.includes('class="run-console-grid"'));

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
