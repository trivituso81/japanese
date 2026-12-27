#!/usr/bin/env node
/**
 * Node tests for the single-anchor 14-day schedule.
 * Run: node js/schedule-engine.test.js
 */
import {
  daysBetween,
  addDaysKey,
  resolveSchedule,
  computeScheduleState,
  lessonRoadmap,
  formatHeaderLine,
  formatHudLine,
  persistFields,
  parseScheduleAnchor,
  phaseFromDay,
  resolvePhase,
  specHudPhase,
  CYCLE_PHASES,
  DEFAULT_ANCHOR_LESSON,
  SCHEDULE_ANCHOR_KEY
} from "./schedule-engine.js";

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

eq("daysBetween same day", daysBetween("2026-12-26", "2026-12-26"), 0);
eq("daysBetween 3 days", daysBetween("2026-12-26", "2026-12-29"), 3);
eq("daysBetween future start signed", daysBetween("2026-12-29", "2026-12-26"), -3);
eq("addDaysKey month wrap", addDaysKey("2026-12-26", 14), "2027-01-09");

eq("phase 1-6 P1", phaseFromDay(4), CYCLE_PHASES.P1);
eq("phase 7 P2", phaseFromDay(7), CYCLE_PHASES.P2);
eq("phase 8-13 P3", phaseFromDay(10), CYCLE_PHASES.P3);
eq("phase 14 P4", phaseFromDay(14), CYCLE_PHASES.P4);

const day0 = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintOffsetDays: 0
}, "2026-12-26");
eq("day0 lesson", day0.currentLesson, 43);
eq("day0 cycleDay", day0.cycleDay, 1);
eq("day0 phase P1", day0.phaseCode, "P1");
eq("day0 elapsed", day0.elapsed, 0);
eq("day0 not future", day0.futureStart, false);

const day3 = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintOffsetDays: 0
}, "2026-12-29");
eq("day3 cycleDay", day3.cycleDay, 4);
eq("day3 lesson", day3.currentLesson, 43);
eq("header day3", formatHeaderLine(day3), "L43 · Day 4/14 · Nao-san Jan 1");

const day14 = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintOffsetDays: 0
}, "2027-01-09");
eq("elapsed 14 → L44 Day 1", [day14.currentLesson, day14.cycleDay, day14.rawElapsed], [44, 1, 14]);
eq("L44 day 1 offset in lesson", day14.elapsed, 0);

const day27 = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintOffsetDays: 0
}, "2027-01-22");
eq("elapsed 27 → L44 Day 14", [day27.currentLesson, day27.cycleDay, day27.phaseCode], [44, 14, "P4"]);

const future = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-29",
  sprintOffsetDays: 0
}, "2026-12-26");
eq("future lock lesson", future.currentLesson, 43);
eq("future preview day 1", [future.futureStart, future.cycleDay, future.previewDay1, future.countdownDays], [true, 1, true, 3]);
eq("future header", formatHeaderLine(future).includes("in 3 days"), true);

const late = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-01-01",
  sprintOffsetDays: 0
}, "2028-01-01");
eq("clamp at L50", late.currentLesson, 50);

const paused = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintOffsetDays: 14,
  consolidationMode: true,
  frozenLesson: 43,
  frozenCycleDay: 4
}, "2026-12-29");
eq("sprint freeze lesson", paused.currentLesson, 43);
eq("sprint freeze day", paused.cycleDay, 4);
eq("sprint stays on L43 window", paused.isConsolidationSprint || paused.consolidationMode, true);
eq("sprint day 4 offset", paused.elapsed, 3);

const afterSprint = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintOffsetDays: 14,
  consolidationMode: false
}, "2027-01-12");
eq("after +14 offset still L43 Day 4", [afterSprint.currentLesson, afterSprint.cycleDay], [43, 4]);

const persist = persistFields({ anchorLesson: 99, sprintOffsetDays: -3 });
eq("persist clamp lesson", persist.anchorLesson, 50);
eq("persist offset floor", persist.sprintOffsetDays, 0);

const road = lessonRoadmap({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintOffsetDays: 0
}, "2026-12-29", 43, 45);
eq("roadmap 3 rows", road.length, 3);
eq("roadmap L43 range", road[0].rangeLabel, "Dec 26–Jan 8");
eq("roadmap L44 starts after L43", road[1].startDate, "2027-01-09");
eq("roadmap current L43", road[0].current, true);

eq("default anchor", DEFAULT_ANCHOR_LESSON, 43);
eq("anchor storage key", SCHEDULE_ANCHOR_KEY, "jp_schedule_anchor_v1");

const fresh = computeScheduleState({}, "2026-12-26");
eq("computeScheduleState empty → L43", [fresh.anchorLesson, fresh.currentLesson], [43, 43]);
eq("computeScheduleState not L1", fresh.anchorLesson !== 1, true);
eq("computeScheduleState not L14", fresh.anchorLesson !== 14, true);

const missingAnchor = computeScheduleState({ currentLesson: 43, cycleDay: 4 }, "2026-12-26");
eq("missing anchorLesson → 43", missingAnchor.anchorLesson, 43);

const parsedEmpty = parseScheduleAnchor(null);
eq("jp_schedule_anchor_v1 missing → 43", parsedEmpty.anchorLesson, 43);
eq("jp_schedule_anchor_v1 keeps 20", parseScheduleAnchor({ anchorLesson: 20 }).anchorLesson, 20);

eq("resolvePhase d1", resolvePhase(1).label, "Phase 1 · Mechanics Prep");
eq("resolvePhase d6", resolvePhase(6).label, "Phase 1 · Mechanics Prep");
eq("resolvePhase d7", resolvePhase(7).label, "Phase 2 · Session 1 Live");
eq("resolvePhase d8", resolvePhase(8).label, "Phase 3 · Synthesis & Traps");
eq("resolvePhase d13", resolvePhase(13).label, "Phase 3 · Synthesis & Traps");
eq("resolvePhase d14", resolvePhase(14).label, "Phase 4 · Session 2 Live");

eq("hud phase d1", specHudPhase(1), { phase: 1, phaseTitle: "Input & Shadowing" });
eq("hud phase d4", specHudPhase(4), { phase: 2, phaseTitle: "Core FSRS Drill" });
eq("hud phase d7", specHudPhase(7), { phase: 3, phaseTitle: "Session 1 Live & Bridge" });
eq("hud phase d11", specHudPhase(11), { phase: 4, phaseTitle: "Output Sprint & Session 2 Live" });

const hud = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintLessons: []
}, "2026-12-29");
eq("hud line day 4", formatHudLine(hud), "L43 · DAY 4/14 · P2");

const sprint28 = resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintLessons: [43]
}, "2027-01-16");
eq("sprint 28d still L43", sprint28.currentLesson, 43);
eq("sprint 28d day 8 of second half", [sprint28.cycleDay, sprint28.status], [8, "consolidation_sprint"]);
eq("L44 after 28d sprint", resolveSchedule({
  anchorLesson: 43,
  anchorStartDate: "2026-12-26",
  sprintLessons: [43]
}, "2027-01-23").currentLesson, 44);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
