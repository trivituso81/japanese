#!/usr/bin/env node
/**
 * Furigana parse + vocab cloze contrast notes.
 * Run: node js/content-adapter.test.js
 */
import {
  parseFuriganaParts,
  toRuby,
  stripFurigana,
  getContrastiveNote,
  meaningContrastNote,
  VOCAB_FALLBACK_NOTE,
  isGenericVocabNote,
  formatJapaneseNoOrphan
} from "./content-adapter.js";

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

eq("simple furi", parseFuriganaParts("雨{あめ}"), [{ k: "雨", y: "あめ" }]);
eq("vocab bracket furi still parses",
  parseFuriganaParts("増えます [輸出が～] {ふえますⅡ [ゆしゅつが～]}").some(p => p.k && p.y),
  true);

const leak = "あの 人（あの 方）{あの ひと（あの かた）}";
const parts = parseFuriganaParts(leak);
eq("parenthetical furi has ruby part", parts.some(p => p.k && p.y && p.y.includes("ひと")), true);
eq("parenthetical furi no leftover braces in parts",
  parts.every(p => !String(p.k || p.t || "").includes("{") && !String(p.y || "").includes("{")),
  true);

const html = toRuby(leak);
eq("toRuby has ruby", html.includes("<ruby>"), true);
eq("toRuby no curly braces", /[{}]/.test(html), false);
eq("stripFurigana drops reading", stripFurigana(leak).includes("{"), false);

eq("generic vocab note detect", isGenericVocabNote(VOCAB_FALLBACK_NOTE), true);
eq("empty is not generic", isGenericVocabNote(""), false);

const contrast = meaningContrastNote("これ", "あの 人", { chosenMeaning: "this", targetMeaning: "that person" });
eq("contrast names both", contrast.includes("これ") && contrast.includes("あの 人"), true);

const item = {
  itemType: "cloze",
  grammarFamilyTag: "vocab",
  answer: "駅{えき}",
  gloss: "station",
  choices: [
    { text: "駅{えき}", correct: true, english: "station" },
    { text: "学校{がっこう}", microNote: VOCAB_FALLBACK_NOTE, english: "school" }
  ],
  microNotes: { "学校{がっこう}": VOCAB_FALLBACK_NOTE }
};
const note = getContrastiveNote(item, "学校{がっこう}");
eq("contrastive note replaces fallback", note.note.includes("絵カード"), false);
eq("contrastive note chosen vs target", note.note.includes("学校") && note.note.includes("駅"), true);
eq("contrastive note uses meanings", note.note.includes("school") && note.note.includes("station"), true);

const grammar = {
  itemType: "cloze",
  grammarFamilyTag: "purpose",
  answer: "ように",
  choices: [
    { text: "ように", correct: true },
    { text: "ために", microNote: "ために needs a volitional action as the goal." }
  ],
  microNotes: { "ために": "ために needs a volitional action as the goal." }
};
eq("grammar trap keeps authored note", getContrastiveNote(grammar, "ために").note.includes("volitional"), true);

const noOrphan = formatJapaneseNoOrphan("マイク・ミラーです");
eq("no-orphan wraps katakana phrase", noOrphan.includes('class="jp-nowrap"') && noOrphan.includes("マイク・ミラーです"), true);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
