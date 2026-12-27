#!/usr/bin/env node
/**
 * Dedicated calculateTurnOutcome table.
 * Run: node js/quest/turn-outcome.test.js
 */
import { calculateTurnOutcome, FSRS_RATING } from "./grader.js";

let failed = 0;
function eq(label, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    failed += 1;
    console.error(`FAIL ${label}\n  got  ${g}\n  want ${w}`);
  } else console.log(`ok   ${label}`);
}

function slice(o) {
  return {
    crit: o.crit,
    overtime: o.overtime,
    watchlist: o.watchlist,
    fsrsRating: o.fsrsRating,
    hit: o.hit
  };
}

eq("exact 0ms Easy crit", slice(calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 0 })), {
  crit: true, overtime: false, watchlist: false, fsrsRating: FSRS_RATING.Easy, hit: true
});
eq("exact 5000ms Easy crit", slice(calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 5000 })), {
  crit: true, overtime: false, watchlist: false, fsrsRating: FSRS_RATING.Easy, hit: true
});
eq("exact 5001ms Good", slice(calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 5001 })), {
  crit: false, overtime: false, watchlist: false, fsrsRating: FSRS_RATING.Good, hit: true
});
eq("exact 8000ms Good", slice(calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 8000 })), {
  crit: false, overtime: false, watchlist: false, fsrsRating: FSRS_RATING.Good, hit: true
});
eq("exact 8001ms Hard watchlist", slice(calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 8001 })), {
  crit: false, overtime: true, watchlist: true, fsrsRating: FSRS_RATING.Hard, hit: true
});
eq("graze Hard", slice(calculateTurnOutcome({ grade: { kind: "graze" }, responseMs: 1000 })), {
  crit: false, overtime: false, watchlist: false, fsrsRating: FSRS_RATING.Hard, hit: true
});
eq("miss Again", slice(calculateTurnOutcome({ grade: { kind: "miss" }, responseMs: 9999 })), {
  crit: false, overtime: true, watchlist: true, fsrsRating: FSRS_RATING.Again, hit: false
});
eq("hard_miss Again", slice(calculateTurnOutcome({ grade: { kind: "hard_miss" }, responseMs: 400 })), {
  crit: false, overtime: false, watchlist: false, fsrsRating: FSRS_RATING.Again, hit: false
});

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
