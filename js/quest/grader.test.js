#!/usr/bin/env node
/**
 * Quest grader + calculateTurnOutcome.
 * Run: node js/quest/grader.test.js
 */
import {
  romajiToHiragana,
  normalizeJapanese,
  gradeJapaneseAnswer,
  calculateTurnOutcome,
  toMoras,
  CRIT_MS,
  OVERTIME_MS,
  FSRS_RATING
} from "./grader.js";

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

eq("っ itte", romajiToHiragana("itte"), "いって");
eq("っ kitte", romajiToHiragana("kitte"), "きって");
eq("no sokuon ite", romajiToHiragana("ite"), "いて");
eq("ん hon", romajiToHiragana("hon"), "ほん");
eq("ん sensei", romajiToHiragana("sensei"), "せんせい");
eq("ん konnichiha", romajiToHiragana("konnichiha"), "こんにちは");
eq("ん onna", romajiToHiragana("onna"), "おんな");
eq("ん n'", romajiToHiragana("kin'en"), "きんえん");
eq("yosasou", romajiToHiragana("yosasou"), "よさそう");

eq("kanji/kana same", normalizeJapanese("行って"), normalizeJapanese("いって"));
eq("romaji te", normalizeJapanese("itte"), "いって");
eq("じゃありません ≡ ではありません",
  normalizeJapanese("学生じゃありません"),
  normalizeJapanese("学生ではありません"));
eq("katakana", normalizeJapanese("イッテ"), "いって");

eq("L14 te exact", gradeJapaneseAnswer("行って", "行って").kind, "exact");
eq("L14 te romaji", gradeJapaneseAnswer("itte", ["行って", "いって"]).kind, "exact");
eq("L43 よさそう", gradeJapaneseAnswer("よさそう", "よさそう").kind, "exact");
eq("L43 yosasou romaji", gradeJapaneseAnswer("yosasoudesu", "よさそうです").kind, "exact");
eq("L43 いいそう miss", gradeJapaneseAnswer("いいそう", "よさそう").kind, "miss");

eq("1-mora graze", gradeJapaneseAnswer("いきませ", "いきません").kind, "graze");
eq("1-mora っ graze", gradeJapaneseAnswer("いて", "いって").kind, "graze");
eq("graze moras", toMoras("いきません").length, 5);

eq("L49 keigo hard miss not graze",
  gradeJapaneseAnswer("いらっしゃいま", "いらっしゃいます", { lessonId: 49, keigo: true }).kind,
  "hard_miss");
eq("L50 humble trap",
  gradeJapaneseAnswer("行きます", "参ります", { lessonId: 50, family: "keigo_humble" }).kind,
  "hard_miss");
eq("L49 exact honorific",
  gradeJapaneseAnswer("いらっしゃいます", "いらっしゃいます", { lessonId: 49 }).kind,
  "exact");

const crit = calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 4200 });
eq("5s crit Easy", [crit.crit, crit.fsrsRating, crit.watchlist], [true, FSRS_RATING.Easy, false]);

const good = calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 6500 });
eq("under 8s Good", [good.crit, good.fsrsRating, good.watchlist], [false, FSRS_RATING.Good, false]);

const slow = calculateTurnOutcome({ grade: { kind: "exact" }, responseMs: 8100 });
eq("8s+ Hard watchlist", [slow.overtime, slow.fsrsRating, slow.watchlist], [true, FSRS_RATING.Hard, true]);

const miss = calculateTurnOutcome({ grade: { kind: "miss" }, responseMs: 2000 });
eq("miss Again", miss.fsrsRating, FSRS_RATING.Again);

const graze = calculateTurnOutcome({ grade: { kind: "graze" }, responseMs: 3000 });
eq("graze Hard", graze.fsrsRating, FSRS_RATING.Hard);

const hardMiss = calculateTurnOutcome({ grade: { kind: "hard_miss" }, responseMs: 1000 });
eq("keigo hard miss Again", hardMiss.fsrsRating, FSRS_RATING.Again);

eq("thresholds", [CRIT_MS, OVERTIME_MS], [5000, 8000]);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
