#!/usr/bin/env node
/**
 * Node tests for the 8-second overtime guardrail on reveal.
 * Run: node js/drill-engine.test.js
 */
import {
  spokenGuardrail,
  freezeRingOnReveal,
  SPOKEN_LIMIT_MS,
  spaceActionForCard,
  renderSmartFurigana,
  gradeCloze
} from "./drill-engine.js";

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

eq("space unrevealed spoken is reveal", spaceActionForCard({ itemType: "spoken_8s" }, { revealed: false }), "reveal");
eq("space unrevealed furigana is reveal", spaceActionForCard({ itemType: "furigana" }, { revealed: false }), "reveal");
eq("space revealed spoken is none until grade", spaceActionForCard({ itemType: "spoken_8s" }, { revealed: true }), "none");
eq("space revealed awaiting grade is rate", spaceActionForCard({ itemType: "spoken_8s" }, { revealed: true, awaitingGrade: true }), "rate");
eq("space scramble checks", spaceActionForCard({ itemType: "star_scramble" }, { checked: false }), "check");

const leak = "あの 人（あの 方）{あの ひと（あの かた）}";
const ruby = renderSmartFurigana(leak, { hide: false });
eq("spoken answer has ruby", ruby.includes("<ruby"), true);
eq("spoken answer no curly braces", /[{}]/.test(ruby), false);
eq("spoken answer keeps parenthetical base", ruby.includes("人（あの 方）"), true);

const vocabCloze = {
  itemType: "cloze",
  grammarFamilyTag: "vocab",
  answer: "あの 人",
  gloss: "that person",
  choices: [
    { text: "あの 人", correct: true, english: "that person" },
    {
      text: "これ",
      microNote: "Leitner/FSRS vocab readings. Key vocab (絵カード) is the 4th-slot flag.",
      english: "this"
    }
  ],
  microNotes: {
    "これ": "Leitner/FSRS vocab readings. Key vocab (絵カード) is the 4th-slot flag."
  }
};
const miss = gradeCloze(vocabCloze, 1);
eq("wrong vocab cloze not generic fallback", miss.microNote.includes("絵カード"), false);
eq("wrong vocab cloze names chosen", miss.microNote.includes("これ"), true);
eq("wrong vocab cloze names target", miss.microNote.includes("あの 人"), true);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nALL PASS");
