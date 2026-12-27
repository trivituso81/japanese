#!/usr/bin/env node
/**
 * EncounterDirector 8–14 steps, 15/45/40 buckets.
 * Run: node js/quest/encounter-director.test.js
 */
import {
  STEP_MIN,
  STEP_MAX,
  BUCKET_WEIGHTS,
  mulberry32,
  nextEncounterSteps,
  pickBucket,
  pickEncounterCard,
  createEncounterDirector
} from "./encounter-director.js";

let failed = 0;
function ok(label, cond) {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${label}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

ok("weights sum 1", Math.abs(BUCKET_WEIGHTS.bounty + BUCKET_WEIGHTS.active + BUCKET_WEIGHTS.due - 1) < 1e-9);
ok("15/45/40", BUCKET_WEIGHTS.bounty === 0.15 && BUCKET_WEIGHTS.active === 0.45 && BUCKET_WEIGHTS.due === 0.40);

const rng = mulberry32(42);
for (let i = 0; i < 200; i++) {
  const n = nextEncounterSteps(rng);
  if (n < STEP_MIN || n > STEP_MAX) {
    failed += 1;
    console.error(`FAIL step ${n} out of ${STEP_MIN}-${STEP_MAX}`);
    break;
  }
}
ok("200 draws in 8-14", failed === 0);

const counts = { bounty: 0, active: 0, due: 0 };
const rng2 = mulberry32(7);
for (let i = 0; i < 10000; i++) counts[pickBucket(rng2)] += 1;
ok("bounty ~15%", Math.abs(counts.bounty / 10000 - 0.15) < 0.03);
ok("active ~45%", Math.abs(counts.active / 10000 - 0.45) < 0.03);
ok("due ~40%", Math.abs(counts.due / 10000 - 0.40) < 0.03);

const pools = {
  bounty: [{ id: "b" }],
  active: [{ id: "a" }],
  due: [{ id: "d" }]
};
const picked = pickEncounterCard(pools, mulberry32(99));
ok("picks a card", picked.card && ["bounty", "active", "due"].includes(picked.bucket));

const dir = createEncounterDirector({ seed: 1, pools });
let saw = 0;
for (let i = 0; i < 20; i++) {
  const hit = dir.noteStep();
  if (hit) saw += 1;
}
ok("director fires at least once in 20 steps", saw >= 1);
ok("remaining always 1-14 after fire", dir.remaining() >= 1 && dir.remaining() <= 14);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
