#!/usr/bin/env node
/**
 * Node tests for the 8-second overtime guardrail on reveal.
 * Run: node js/drill-engine.test.js
 */
import { spokenGuardrail, freezeRingOnReveal, SPOKEN_LIMIT_MS } from "./drill-engine.js";

let failed = 0;
function eq(label, got, want) {
  const g = typeof got === "object" ? JSON.stringify(got) : String(got);
  const w = typeof want === "object" ? JSON.stringify(want) : String(want);
  if (g !== w) {
    failed += 1;
    console.error(`FAIL ${label}\n  got  ${g}\n  want ${w}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

eq("limit is 8000", SPOKEN_LIMIT_MS, 8000);

const fast = freezeRingOnReveal(7999);
eq("fast not late", fast.late, false);
eq("fast all grades on", fast.allGradesEnabled, true);
eq("fast easy enabled", fast.easyEnabled, true);
eq("fast easy not disabled", fast.easyDisabled, false);
eq("fast no hard recommend", fast.recommend, null);
eq("fast jade class", fast.ringClass, "hd-fast");
eq("fast jade token", fast.ringToken, "jade");
eq("fast uses accent-jade", fast.ringColor.includes("--accent-jade"), true);
eq("fast spokenLatencyMs", fast.spokenLatencyMs, 7999);

const late = freezeRingOnReveal(8000);
eq("late is late", late.late, true);
eq("late easy disabled", late.easyDisabled, true);
eq("late easy not enabled", late.easyEnabled, false);
eq("late recommend hard", late.recommend, "hard");
eq("late overtime class", late.ringClass, "hd-late");
eq("late not jade token", late.ringToken, "overtime");
eq("late not jade color", late.ringColor.includes("accent-jade"), false);
eq("late gold/crimson", /washi-gold|washi-crimson/.test(late.ringColor), true);
eq("late spokenLatencyMs", late.spokenLatencyMs, 8000);

const guard = spokenGuardrail(12000);
eq("very late still disables easy", [guard.easyDisabled, guard.recommend], [true, "hard"]);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
