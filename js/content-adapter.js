/**
 * Habit Engine v2 — Worker 5 content adapter.
 *
 * Maps Minna no Nihongo L1–50 inventory (via window.MNN_LEGACY) into
 * active FSRS drill items. Does not duplicate vocab tables and never
 * writes japanese-data.js.
 *
 * Card ids (contract):
 *   vocab        `{n}:v:{i}`
 *   proper noun  `{n}:p:{i}`
 *   CONTENT drill `{n}:{pointIndex}:{drillIndex}`  (legacy grammar-drill id)
 *   derived grammar `{n}:g:{pointIndex}:{kind}:{i}`
 *   authored overlay `{n}:x:{family}:{kind}:{i}`
 *
 * Consume from Worker 2 (queue) / Worker 3 (render):
 *   import { listInventory, getItemById, listForFullRunSeeds } from "./content-adapter.js"
 */

export const ADAPTER_VERSION = "2.0.0";
export const FOCUS_LESSON = 43;
export const PRIORITY_RANGE = Object.freeze([26, 45]);
export const HIGH_DENSITY_RANGE = Object.freeze([35, 44]);

export const ITEM_TYPES = Object.freeze({
  vocab: "vocab",
  cloze: "cloze",
  star: "star_scramble",
  spoken: "spoken_8s",
  verbSprint: "verb_sprint"
});

export const REGISTERS = Object.freeze({
  polite: "丁寧形 Polite",
  plain: "普通形 Plain"
});

export const CYCLE_PHASE_TYPES = Object.freeze({
  p1_mechanics: ["vocab", "spoken_8s", "verb_sprint"],
  s1_live: ["vocab", "spoken_8s", "cloze"],
  p2_synthesis: ["cloze", "star_scramble", "spoken_8s"],
  s2_live: ["cloze", "star_scramble", "spoken_8s"]
});

export const CARD_IDS = Object.freeze({
  vocab: (n, i) => `${n}:v:${i}`,
  proper: (n, i) => `${n}:p:${i}`,
  drill: (n, pointIndex, drillIndex) => `${n}:${pointIndex}:${drillIndex}`,
  derived: (n, pointIndex, kind, i) => `${n}:g:${pointIndex}:${kind}:${i}`,
  authored: (n, family, kind, i) => `${n}:x:${family}:${kind}:${i}`
});

const KIND_TO_TYPE = Object.freeze({
  cloze: "cloze",
  star: "star_scramble",
  spoken: "spoken_8s",
  vocab: "vocab",
  verb: "verb_sprint"
});

/* ------------------------------------------------------------------ */
/* Furigana (漢字{かんじ} as stored in japanese-data.js)                 */
/* ------------------------------------------------------------------ */

/* Consecutive CJK, mixed 起きます{おきます}, 来{き}ます, vocab-line
   増えます [輸出が～] {ふえますⅡ [ゆしゅつが～]} including fullwidth ［］,
   and parenthetical alternates 人（あの 方）{ひと（あの かた）}. */
const FURI_RE = /([\u3040-\u30ff\u3400-\u9fff々〆ヵヶー]+(?:\s*[\[［][^\]］]*[\]］])?(?:\s*[（(][^）)]*[）)])?)\s*\{([^{}]+)\}/g;
const FURI_LOOSE_RE = /([^\s{}]+)\s*\{([^{}]+)\}/g;
export const VOCAB_FALLBACK_NOTE = "Leitner/FSRS vocab readings. Key vocab (絵カード) is the 4th-slot flag.";

function escRuby(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));
}

function splitFuriWith(re, s) {
  const parts = [];
  const rx = new RegExp(re.source, "g");
  let last = 0;
  let m;
  while ((m = rx.exec(s))) {
    if (m.index > last) parts.push({ t: s.slice(last, m.index) });
    parts.push({ k: m[1], y: m[2] });
    last = m.index + m[0].length;
  }
  if (last < s.length) parts.push({ t: s.slice(last) });
  return parts;
}

export function parseFuriganaParts(src) {
  const s = String(src == null ? "" : src);
  const parts = splitFuriWith(FURI_RE, s);
  return parts.flatMap(p => {
    if (p.k || !p.t || p.t.indexOf("{") < 0) return [p];
    return splitFuriWith(FURI_LOOSE_RE, p.t).map(q => {
      if (q.t) q.t = q.t.replace(/[{}]/g, "");
      return q;
    });
  });
}

export function stripFurigana(s) {
  return parseFuriganaParts(s).map(p => p.k || p.t).join("").replace(/\s+/g, " ").trim();
}

export function toRuby(s) {
  return parseFuriganaParts(s).map(p => {
    if (p.k) return `<ruby>${escRuby(p.k)}<rt>${escRuby(p.y)}</rt></ruby>`;
    return escRuby(String(p.t || "").replace(/[{}]/g, ""));
  }).join("");
}

/** Prior-lesson furigana is hidden during drills (spec §2). */
export function shouldHideFurigana(itemLesson, currentLesson) {
  const cur = Number(currentLesson);
  const n = Number(itemLesson);
  if (!Number.isFinite(cur) || !Number.isFinite(n)) return false;
  return n < cur;
}

export function densityBand(lessonId) {
  const n = Number(lessonId);
  if (n === FOCUS_LESSON) return "focus";
  if (n >= HIGH_DENSITY_RANGE[0] && n <= HIGH_DENSITY_RANGE[1]) return "high";
  if (n >= PRIORITY_RANGE[0] && n <= PRIORITY_RANGE[1]) return "priority";
  return "coverage";
}

/* ------------------------------------------------------------------ */
/* Legacy bridge                                                       */
/* ------------------------------------------------------------------ */

function legacy() {
  if (typeof window !== "undefined" && window.MNN_LEGACY) return window.MNN_LEGACY;
  if (typeof globalThis !== "undefined" && globalThis.MNN_LEGACY) return globalThis.MNN_LEGACY;
  return null;
}

function asArray(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x;
  return Object.keys(x).map(k => x[k]).filter(Boolean);
}

function tableAt(table, n) {
  if (!table) return null;
  return table[n] || table[String(n)] || null;
}

export function getLegacyBundle() {
  const b = legacy();
  if (!b) {
    return {
      lessons: [],
      vocab: {},
      content: {},
      kanji: [],
      verbForms: [],
      ready: false
    };
  }
  return {
    lessons: typeof b.getLessons === "function" ? b.getLessons() : [],
    vocab: typeof b.getVocab === "function" ? b.getVocab() : {},
    content: typeof b.getContent === "function" ? b.getContent() : {},
    kanji: typeof b.getKanji === "function" ? b.getKanji() : [],
    verbForms: typeof b.getVerbForms === "function" ? b.getVerbForms() : [],
    ready: true
  };
}

/* ------------------------------------------------------------------ */
/* Grammar families — sibling traps Worker 3 reads on a wrong pick     */
/* ------------------------------------------------------------------ */

export const GRAMMAR_FAMILIES = Object.freeze({
  conjecture: Object.freeze({
    tag: "conjecture",
    label: "Appearance / conjecture",
    lessons: Object.freeze([32, 43, 46, 47]),
    note: "L43 visual 〜そうです (ます-stem) vs L47 hearsay 〜そうです (plain) vs L47 ようです vs L32 でしょう / かもしれません vs L46 はずです."
  }),
  hearsay: Object.freeze({
    tag: "hearsay",
    label: "Hearsay and reported speech",
    lessons: Object.freeze([21, 33, 47]),
    note: "L47 普通形 + そうです reports a source. L21 と思います is the speaker's own view. L33 と言っていました reports exact words."
  }),
  purpose: Object.freeze({
    tag: "purpose",
    label: "Purpose and intended result",
    lessons: Object.freeze([13, 36, 42]),
    note: "L36 ように takes a non-volitional / potential / negative goal. L42 ために takes a volitional action you decide on. L13 ます-stem に 行きます is purpose of motion only."
  }),
  giving_receiving: Object.freeze({
    tag: "giving_receiving",
    label: "Giving and receiving (things and favours)",
    lessons: Object.freeze([7, 24, 26, 41]),
    note: "L24 てくれます is in-group warmth. L41 てくださいます raises the giver. L26 ていただけませんか is a humble request. L7 あげます/もらいます are nouns/things, not て-favours."
  }),
  conditional: Object.freeze({
    tag: "conditional",
    label: "Conditionals と / たら / ば / なら / 場合は",
    lessons: Object.freeze([23, 25, 35, 45]),
    note: "と is automatic. たら is the flexible if/when. ば is a general conditional. なら takes up the other person's topic. 場合は is a stated case / contingency."
  }),
  concessive: Object.freeze({
    tag: "concessive",
    label: "Even if / even though",
    lessons: Object.freeze([25, 45]),
    note: "ても is hypothetical 'even if'. のに is 'even though' with surprise or dissatisfaction about a real situation. L42 のに is a different word (purpose / cost)."
  }),
  reason: Object.freeze({
    tag: "reason",
    label: "Cause and reason",
    lessons: Object.freeze([9, 28, 39, 42]),
    note: "から is speaker-asserted. ので is softer / more objective. て/で cause cannot take a volitional result. L42 ために is purpose, not cause."
  }),
  aspect: Object.freeze({
    tag: "aspect",
    label: "Resulting states and preparation",
    lessons: Object.freeze([14, 15, 29, 30, 43, 46]),
    note: "ている progressive vs state vs intransitive result. てある is a deliberate leftover state. ておく is preparing in advance. てくる is go-do-and-return or a change coming on. ところ marks the stage of an action."
  }),
  change: Object.freeze({
    tag: "change",
    label: "Becoming and making",
    lessons: Object.freeze([19, 36, 43, 44]),
    note: "くなる/になる is a change of state. ようになる is a change in ability or habit. くする/にする is making it so. てくる can mark a change approaching the speaker."
  }),
  request: Object.freeze({
    tag: "request",
    label: "Requests and permission",
    lessons: Object.freeze([14, 15, 26, 33, 41, 48]),
    note: "てください < てくださいませんか < ていただけませんか. Imperatives are blunt. させていただけませんか asks to be allowed to do it yourself."
  }),
  advice: Object.freeze({
    tag: "advice",
    label: "Advice and 'what should I'",
    lessons: Object.freeze([26, 32, 35]),
    note: "〜たら いいですか asks for advice. たほうがいい is the advice you give. ば いいですか asks for instructions."
  }),
  potential: Object.freeze({
    tag: "potential",
    label: "Ability and perception",
    lessons: Object.freeze([18, 27]),
    note: "ことができる vs potential verb. 見える/聞こえる is spontaneous perception, not 見られる/聞ける."
  }),
  explanatory: Object.freeze({
    tag: "explanatory",
    label: "んです / のだ",
    lessons: Object.freeze([26, 28]),
    note: "んです explains, asks for an explanation, or sets up a request. な-adj/N take な: 休みなんです."
  }),
  volition: Object.freeze({
    tag: "volition",
    label: "Plans and intent",
    lessons: Object.freeze([31]),
    note: "意向形と 思っています is a forming plan. つもり is the speaker's intention. 予定 is a schedule, not a wish."
  }),
  excess: Object.freeze({
    tag: "excess",
    label: "Too much / easy-hard / choosing",
    lessons: Object.freeze([44]),
    note: "すぎる attaches like L43 そう (drop い / drop な). やすい・にくい are い-adjectives. Nにします is a choice."
  }),
  passive: Object.freeze({
    tag: "passive",
    label: "Passive and affected subject",
    lessons: Object.freeze([37, 49]),
    note: "L37 られる is passive. L49 （ら）れます is honorific — same shape, different rank."
  }),
  nominalizer: Object.freeze({
    tag: "nominalizer",
    label: "Nominalising の / こと",
    lessons: Object.freeze([18, 38, 42]),
    note: "こと names a general act (hobby, ability). の is more immediate / felt. L42 Vるのに 使います / かかります is a purpose-cost の."
  }),
  embedded_question: Object.freeze({
    tag: "embedded_question",
    label: "Embedded questions",
    lessons: Object.freeze([40]),
    note: "疑問詞 + 普通形 + か. No question word → かどうか. な-adj/N drop だ."
  }),
  keigo: Object.freeze({
    tag: "keigo",
    label: "Honorific and humble language",
    lessons: Object.freeze([41, 49, 50]),
    note: "尊敬語 raises the other person's act. 謙譲語 lowers your own. 丁寧語 is です/ます/ございます. Do not mix levels in one clause."
  }),
  causative: Object.freeze({
    tag: "causative",
    label: "Causative make/let",
    lessons: Object.freeze([48]),
    note: "Intransitive: person を. Transitive: person に + object を. させていただけませんか is a humble request for permission."
  }),
  simultaneous: Object.freeze({
    tag: "simultaneous",
    label: "While / listing reasons",
    lessons: Object.freeze([16, 28, 34]),
    note: "ながら: two actions, main action last. て from L16 is sequence, not simultaneous. し lists reasons."
  }),
  obligation: Object.freeze({
    tag: "obligation",
    label: "Must / don't have to",
    lessons: Object.freeze([15, 17]),
    note: "なければ なりません vs なくても いい. ては いけません is prohibition, not 'must not forget to'."
  }),
  comparison: Object.freeze({
    tag: "comparison",
    label: "Comparisons",
    lessons: Object.freeze([12]),
    note: "より / のほうが / いちばん."
  }),
  vocab: Object.freeze({
    tag: "vocab",
    label: "Vocabulary",
    lessons: Object.freeze([]),
    note: VOCAB_FALLBACK_NOTE
  })
});

/**
 * CONTENT point → family. Keys are `${lesson}:${pointIndex}`.
 * Unlisted points fall back to keyword tagging.
 */
const POINT_FAMILY = {
  "1:0": "copula", "1:1": "copula", "1:2": "copula", "1:3": "copula", "1:4": "copula", "1:5": "copula",
  "7:2": "giving_receiving", "7:3": "giving_receiving",
  "9:4": "reason",
  "13:2": "purpose", "13:3": "purpose",
  "14:1": "request", "14:2": "aspect",
  "15:0": "request", "15:1": "obligation", "15:2": "aspect", "15:4": "aspect",
  "16:0": "simultaneous", "16:2": "aspect",
  "17:1": "request", "17:2": "obligation", "17:3": "obligation",
  "18:1": "potential", "18:2": "nominalizer",
  "19:1": "experience", "19:3": "change", "19:4": "change",
  "21:0": "hearsay", "21:1": "hearsay",
  "23:0": "conditional", "23:1": "conditional", "23:3": "conditional",
  "24:0": "giving_receiving", "24:1": "giving_receiving", "24:2": "giving_receiving", "24:3": "giving_receiving",
  "25:0": "conditional", "25:1": "conditional", "25:2": "conditional", "25:3": "concessive",
  "26:0": "explanatory", "26:1": "request", "26:2": "advice",
  "27:0": "potential", "27:1": "potential", "27:2": "potential", "27:3": "potential",
  "28:0": "simultaneous", "28:1": "aspect", "28:2": "reason",
  "29:0": "aspect", "29:1": "aspect", "29:2": "aspect",
  "30:0": "aspect", "30:1": "aspect",
  "31:0": "volition", "31:1": "volition", "31:2": "volition", "31:3": "volition", "31:4": "aspect",
  "32:0": "advice", "32:1": "conjecture", "32:2": "conjecture",
  "33:0": "request", "33:1": "request", "33:4": "hearsay", "33:5": "request",
  "34:0": "simultaneous", "34:1": "aspect", "34:2": "aspect",
  "35:0": "conditional", "35:1": "conditional", "35:2": "conditional", "35:3": "advice", "35:4": "conditional",
  "36:0": "purpose", "36:1": "change", "36:2": "purpose",
  "37:0": "passive", "37:1": "passive", "37:2": "passive", "37:3": "passive", "37:4": "passive",
  "38:0": "nominalizer", "38:1": "nominalizer", "38:2": "nominalizer", "38:3": "nominalizer", "38:4": "nominalizer", "38:5": "nominalizer",
  "39:0": "reason", "39:1": "reason", "39:2": "reason",
  "40:0": "embedded_question", "40:1": "embedded_question", "40:2": "aspect",
  "41:0": "giving_receiving", "41:1": "giving_receiving", "41:2": "request",
  "42:0": "purpose", "42:1": "purpose", "42:2": "comparison", "42:3": "comparison",
  "43:0": "conjecture", "43:1": "aspect",
  "44:0": "excess", "44:1": "excess", "44:2": "change", "44:3": "change", "44:4": "change",
  "45:0": "conditional", "45:1": "concessive",
  "46:0": "aspect", "46:1": "aspect", "46:2": "conjecture",
  "47:0": "hearsay", "47:1": "conjecture", "47:2": "conjecture",
  "48:0": "causative", "48:1": "causative", "48:2": "causative", "48:3": "request",
  "49:0": "keigo", "49:1": "keigo", "49:2": "keigo", "49:3": "keigo", "49:4": "keigo",
  "50:0": "keigo", "50:1": "keigo"
};

const FAMILY_KEYWORDS = [
  [/そうです|ようです|でしょう|かも しれ|はずです|見え/, "conjecture"],
  [/ために|ように|のに|目的/, "purpose"],
  [/くれ|あげ|もら|くださ|いただ|やります|やりもらい/, "giving_receiving"],
  [/ば\b|なら|たら|場合|条件/, "conditional"],
  [/のに|ても|たとえ/, "concessive"],
  [/から|ので|原因|理由/, "reason"],
  [/て います|て あります|て おきます|て しま|て 来|ところ|ばかり/, "aspect"],
  [/なります|します|すぎ|やすく|にくく/, "change"],
  [/ください|いただけ|なさい|命令|禁止/, "request"],
  [/ほうが いい|たらいい|ば いい/, "advice"],
  [/可能|できる|見える|聞こえる/, "potential"],
  [/んです|のだ/, "explanatory"],
  [/意向|つもり|予定|（よ）う/, "volition"],
  [/受身|られる/, "passive"],
  [/謙譲|尊敬|敬語|ございま/, "keigo"],
  [/使役|させ/, "causative"],
  [/ながら|し、/, "simultaneous"],
  [/なければ|なくても|いけません/, "obligation"],
  [/かどうか|か、/, "embedded_question"],
  [/の\b|こと/, "nominalizer"]
];

export function familyForPoint(lessonId, pointIndex, pattern, short) {
  const hit = POINT_FAMILY[`${lessonId}:${pointIndex}`];
  if (hit && GRAMMAR_FAMILIES[hit]) return hit;
  const blob = `${pattern || ""} ${short || ""}`;
  for (const [re, tag] of FAMILY_KEYWORDS) {
    if (re.test(blob)) return tag;
  }
  return "vocab";
}

export function familyMeta(tag) {
  return GRAMMAR_FAMILIES[tag] || GRAMMAR_FAMILIES.vocab;
}

export function confusableLessons(tag, selfLesson) {
  const fam = familyMeta(tag);
  return (fam.lessons || []).filter(n => n !== Number(selfLesson));
}

/* ------------------------------------------------------------------ */
/* Authored overlay — L26–45 first, densest on L35–44, focus L43       */
/* Cloze tuple: [lesson, family, i, stem, answer, traps[], gloss]      */
/* trap: [text, trapLesson, microNote]                                 */
/* ------------------------------------------------------------------ */

const AUTHORED_CLOZE = [
  /* ===== L43 visual そうです vs L47 hearsay (highest density) ===== */
  [43, "conjecture", 0,
    "空が 暗く なって 来ました。今にも 雨が ＿＿。",
    "降りそうです",
    [
      ["降るそうです", 47, "雨が降りそうです drops い/uses the ます-stem before そう: you are judging from the sky. 降るそうです (dictionary + そうです) is hearsay — someone/a forecast told you."],
      ["降るようです", 47, "ようです is your inference from evidence, but 'about to happen, from what I see' is L43 ます-stem + そうです, often with 今にも."],
      ["降るでしょう", 32, "でしょう is a confident guess, not an appearance judged from what is in front of you."]
    ],
    "Looking at the sky: visual conjecture, not hearsay."],
  [43, "conjecture", 1,
    "天気予報に よると、あしたは 雪が ＿＿。",
    "降るそうです",
    [
      ["降りそうです", 43, "ます-stem + そうです is what you see now. A forecast is a source, so L47 plain form + そうです (and often 〜に よると)."],
      ["降るようです", 47, "ようです would be your own reading of the sky, not 'according to the forecast'."],
      ["降るはずです", 46, "はずです is a logical expectation from facts you already hold, not a report of the forecast's words."]
    ],
    "Named source → hearsay そうです, not visual そうです."],
  [43, "conjecture", 2,
    "まだ 食べて いませんが、この ケーキは とても ＿＿ ですね。",
    "おいしそう",
    [
      ["おいしいそう", 43, "い-adjectives drop the final い before そう. おいしそう, never おいしいそう. (いい→よさそう and ない→なさそう are the two irregulars.)"],
      ["おいしいそうです", 47, "おいしいそうです is hearsay: someone said it is tasty. You have not tasted it; you are judging from looks, so おいしそう."],
      ["おいしすぎます", 44, "すぎます means it is excessively tasty (after you know), not 'it looks tasty'."]
    ],
    "い-adj + visual そう: drop い."],
  [43, "conjecture", 3,
    "この 辞書、説明が やさしくて ＿＿ ですよ。",
    "よさそう",
    [
      ["いいそう", 43, "いい is irregular: よさそう, never いいそう. Same family as ない→なさそう."],
      ["いいそうです", 47, "いいそうです would mean you heard that it is good. Looks/feel of the page → よさそう."],
      ["よいそうです", 47, "よいそうです is still hearsay (plain よい + そうです). Visual form of いい is よさそう."]
    ],
    "いい → よさそう (not いいそう)."],
  [43, "conjecture", 4,
    "彼は 誘いましたが、忙しそうで、パーティーには ＿＿ です。",
    "来なさそう",
    [
      ["来ないそう", 43, "ない is irregular: なさそう. 来なさそう, not 来ないそう."],
      ["来ないそうです", 47, "来ないそうです is hearsay ('I hear he isn't coming'). You are judging from how busy he looks."],
      ["来ないでしょう", 32, "でしょう is a guess. The cue 忙しそうで asks for matching visual そう on the verb."]
    ],
    "ない → なさそう on the ます-stem of 来ます."],
  [43, "conjecture", 5,
    "田中さんは 元気が なくて、きょうは ＿＿ ですね。",
    "病気そう",
    [
      ["病気だそう", 47, "病気だそう(です) is hearsay (noun/な-adj keep だ). Visual そう drops な/だ: 病気そう."],
      ["病気なそう", 43, "な-adjectives drop な before visual そう. Not 病気なそう."],
      ["病気のようです", 47, "のようです is a broader inference. Face-value 'looks ill' is 病気そう."]
    ],
    "な-adj / noun: drop な/だ before visual そう."],
  [43, "conjecture", 6,
    "この 靴、まだ はいて いませんが、ちょっと ＿＿。歩くのが 大変そうです。",
    "小さそうです",
    [
      ["小さいそうです", 47, "小さいそうです = hearsay that they are small. Judging by eye, drop い: 小さそう."],
      ["小さすぎます", 44, "すぎます is 'too small' as a known fact (usually after wearing). Looks-small-from-here is そう."],
      ["小さいようです", 47, "ようです is inference. Immediate appearance of the shoe is そう."]
    ],
    "Same drop-い attachment as すぎる, different meaning."],
  [43, "conjecture", 7,
    "向こうの 女の 子、今にも ＿＿ よ。",
    "泣きそうです",
    [
      ["泣くそうです", 47, "泣くそうです is 'I hear she will cry'. 今にも marks an imminent appearance → ます-stem + そう."],
      ["泣くようです", 47, "ようです is a cooler inference. 今にも pairs with visual そう."],
      ["泣きすぎます", 44, "すぎます is 'cries too much', not 'looks about to cry'."]
    ],
    "今にも + ます-stem そうです = about to happen."],
  [43, "aspect", 8,
    "ちょっと コンビニで 牛乳を ＿＿。すぐ 戻ります。",
    "買って 来ます",
    [
      ["買いに 行きます", 13, "ます-stem に 行きます is purpose of going and does not promise a return. て来ます means you will do it and come back."],
      ["買って あります", 30, "てあります is a leftover prepared state ('milk has been bought and is sitting there'), not 'I'll pop out'."],
      ["買って おきます", 30, "ておきます is preparing in advance. Here you are leaving the room now and returning."]
    ],
    "て来ます = go, do, come back (or a change coming on)."],
  [43, "aspect", 9,
    "最近、日本語が 少しずつ ＿＿。",
    "わかって 来ました",
    [
      ["わかる ように なりました", 36, "ようになる is a completed change of ability. て来る paints the change approaching you over time."],
      ["わかって あります", 30, "てあります is a deliberate leftover state, not a gradual change."],
      ["わかりそうです", 43, "そうです is appearance ('it looks understandable'), not 'I've started to get it'."]
    ],
    "て来る can mark a change coming toward the speaker."],

  /* L47 siblings so the family is playable from both lessons */
  [47, "hearsay", 0,
    "新聞に よると、来月 新しい 駅が ＿＿。",
    "できるそうです",
    [
      ["できそうです", 43, "できそうです is visual 'it looks completable / about to be finished'. 新聞に よると names a source → hearsay, keep the plain form."],
      ["できるようです", 47, "ようです is your inference, not 'the newspaper says'."],
      ["できるでしょう", 32, "でしょう is your guess. に よると wants そうです hearsay."]
    ],
    "に よると + plain + そうです."],
  [47, "hearsay", 1,
    "バリ島は 海が きれいで、とても ＿＿。まだ 行った ことが ありません。",
    "きれいだそうです",
    [
      ["きれいそうです", 43, "きれいそう is how it looks (you can see it). You have never been; you are passing on what you heard, so な-adj keeps だ: きれいだそうです."],
      ["きれいなそうです", 47, "Hearsay keeps だ after な-adj/nouns, never な. Visual そう drops な entirely."],
      ["きれいなようです", 47, "ようです takes な (きれいなよう), but that is your inference, not a report."]
    ],
    "Hearsay: な-adj/N keep だ. Visual: drop な."],
  [47, "conjecture", 2,
    "パトカーと 救急車が 来て います。どうも ＿＿。",
    "事故のようです",
    [
      ["事故そうです", 43, "Noun + visual そう would be 事故そう, and even then it is 'looks like an accident' from the scene's appearance. ようです is the cooler inference from evidence (sirens)."],
      ["事故だそうです", 47, "だそうです would mean someone told you there was an accident. You are inferring from what you see/hear."],
      ["事故でしょう", 32, "でしょう is a guess with no 'evidence' flavour. どうも…ようです is the textbook pair."]
    ],
    "ようです = speaker's inference from evidence."],

  /* ===== L36 ように vs L42 ために ===== */
  [36, "purpose", 0,
    "日本語が ＿＿、毎日 練習して います。",
    "話せる ように",
    [
      ["話す ために", 42, "ために needs a volitional verb you choose (話す). 話せる is potential / non-volitional, so the purpose pattern is ように."],
      ["話しに", 13, "ます-stem に only attaches to 行きます/来ます/帰ります, not to 練習します."],
      ["話す のに", 42, "Vるのに marks cost/use (時間が かかる, 使う), not a goal you train toward."]
    ],
    "Non-volitional / potential goal → ように."],
  [36, "purpose", 1,
    "忘れない ＿＿、メモを して おきます。",
    "ように",
    [
      ["ために", 42, "忘れない is a negative / non-volitional result. ない + ために is almost never the purpose pattern; use ない ように."],
      ["のに", 45, "のに after a plain form is 'even though' (L45). Wrong attachment and wrong meaning."],
      ["から", 9, "から gives a reason, not a purpose you are taking notes in order to achieve."]
    ],
    "ない ように = so that it won't happen."],
  [36, "change", 2,
    "日本に 来てから、刺身が ＿＿。",
    "食べられる ように なりました",
    [
      ["食べる ために なりました", 42, "ために does not pair with なる to mean a change of ability. ようになる is the change-over-time pattern."],
      ["食べそうに なりました", 43, "そう is appearance, not a completed change of what you can do."],
      ["食べて 来ました", 43, "て来る is not 'came to be able to'."]
    ],
    "ようになる = came to be able / started to."],
  [42, "purpose", 0,
    "自分の 店を ＿＿、貯金して います。",
    "持つ ために",
    [
      ["持てる ように", 36, "持てる is potential. If the goal is a decision you are saving for (持つ), ために is the fit. ように would recast it as an ability you cannot directly will."],
      ["持ちに", 13, "持ちに 行きます would be motion-purpose. 貯金します is not a motion verb."],
      ["持つ のに", 42, "持つ のに お金が いります is cost. Here the second clause is a deliberate action toward a goal → ために."]
    ],
    "Volitional goal you can decide on → ために."],
  [42, "purpose", 1,
    "健康の ＿＿、毎朝 走って います。",
    "ために",
    [
      ["ように", 36, "Noun purpose takes のための / Nの ために, never Nの ように in this meaning (ように after a noun is 'like / as if')."],
      ["のに", 42, "N に 便利/かかる is the cost/use pattern, no の. Health as a goal of jogging is のために."],
      ["から", 9, "健康だから 走る is a reason. 健康のために is purpose."]
    ],
    "Nの ために = for the sake of N."],
  [42, "purpose", 2,
    "電話番号を 調べる ＿＿ 時間が かかりました。",
    "のに",
    [
      ["ために", 42, "ために + 時間が かかる is not the textbook cost pattern. Cost/use takes Vる のに / N に."],
      ["ように", 36, "ように is a goal, not 'it took time to…'."],
      ["ので", 39, "ので is because. The time is what the looking-up consumed, not the reason."]
    ],
    "Vるのに かかる / いる / 使う."],

  /* ===== L41 てくださいます vs L24 てくれます ===== */
  [41, "giving_receiving", 0,
    "部長が この 本を ＿＿。",
    "くださいました",
    [
      ["くれました", 24, "くれます is for equals / in-group warmth. A department chief is above you: くださいます raises the giver."],
      ["いただきました", 41, "いただきます is receiving as your own humble act (わたしは 部長に いただきました). Here 部長が is the subject doing the giving."],
      ["やりました", 41, "やります is giving downward (child, pet). Never used of a superior giving to you."]
    ],
    "Superior gives to me → くださいます (subject = giver)."],
  [41, "giving_receiving", 1,
    "わたしは 部長に 手紙の まちがいを ＿＿。",
    "直して いただきました",
    [
      ["直して くれました", 24, "てくれます wants the helper as が (部長が 直して くれました). With わたしは 部長に, the humble receive-a-favour verb is ていただきます."],
      ["直して くださいました", 41, "てくださいます also wants the superior as が, not に. に marks the giver with ていただく / てもらう."],
      ["直して もらいました", 24, "てもらう is the plain sister of ていただく. Toward 部長, humble ていただきました."]
    ],
    "わたしは 上位に ていただきます."],
  [41, "request", 2,
    "コピー機の 使い方を ＿＿。",
    "教えて くださいませんか",
    [
      ["教えて ください", 14, "てください is a plain request. てくださいませんか is the polite step up used with people you must not order."],
      ["教えて いただけませんか", 26, "ていただけませんか is even humbler (L26). Both are possible; this lesson's form is てくださいませんか — do not mix the two in one drill answer."],
      ["教えて くれませんか", 24, "てくれませんか is casual in-group. Office equipment + a colleague you are careful with → てくださいませんか."]
    ],
    "てくださいませんか = would you be so kind."],
  [24, "giving_receiving", 0,
    "友だちが 引っ越しを ＿＿。",
    "手伝って くれました",
    [
      ["手伝って くださいました", 41, "くださいます raises the giver. A friend doing you a favour is てくれます — grateful, not honorific."],
      ["手伝って あげました", 24, "てあげる is you doing it for them, and can sound condescending. Here the friend is the giver."],
      ["手伝って やりました", 41, "てやる is downward. Friends take てくれる."]
    ],
    "Equal / in-group does me a favour → てくれる."],

  /* ===== Conditionals と / たら / ば / なら / 場合は ===== */
  [35, "conditional", 0,
    "安けれ＿＿、買います。高くても 買いません。",
    "ば",
    [
      ["たら", 25, "安かったら is also grammatical, but this point drills the ば form (安ければ). ば is the general 'if' and likes a good-outcome second clause."],
      ["と", 23, "安いと 買う sounds like an automatic habit. A purchase decision is ば / たら, not と."],
      ["なら", 35, "なら takes up the other person's topic ('if it's cheap you're talking about'). The speaker is stating their own condition."]
    ],
    "い-adj ば-conditional: 〜ければ."],
  [35, "conditional", 1,
    "A: 日本語の 辞書を 探して いるんですが。 B: 辞書＿＿、今 使って いませんから、どうぞ。",
    "なら",
    [
      ["ば", 35, "辞書があれば is 'if a dictionary exists'. Here B takes up A's topic: 'if it's a dictionary (you need)'. That is なら."],
      ["たら", 25, "辞書だったら can work, but the textbook 'taking up the other person's words' pattern is Nなら."],
      ["と", 23, "辞書だと is not how you offer something just mentioned."]
    ],
    "Nなら = as for X, taking up the listener's topic."],
  [25, "conditional", 0,
    "雨が ＿＿、行きません。",
    "降ったら",
    [
      ["降れば", 35, "降れば is a general conditional and sits awkwardly with a negative personal decision. たら is the everyday if/when."],
      ["降ると", 23, "降ると 行きません reads like a natural law. Weather + a plan you will drop is たら."],
      ["降るなら", 35, "降るなら comments on someone else's premise ('if you're saying it will rain'). The speaker is setting their own condition."]
    ],
    "たら = flexible if/when for a specific case."],
  [23, "conditional", 0,
    "この ボタンを ＿＿、ドアが 開きます。",
    "押すと",
    [
      ["押したら", 25, "押したら is a one-off 'when you have pressed'. Machine / natural-consequence instructions use と."],
      ["押せば", 35, "押せば is possible as advice, but automatic results (press → opens) are と."],
      ["押すなら", 35, "押すなら is 'if you're going to press it' (topic), not the mechanism."]
    ],
    "と = automatic / machine / every time."],
  [45, "conditional", 0,
    "会議に 間に 合わない ＿＿、連絡して ください。",
    "場合は",
    [
      ["たら", 25, "間に 合わなかったら is fine in speech. 場合は is the written/contingency form ('in the event that') used in notices and instructions."],
      ["ば", 35, "間に 合わなければ is a general if. 場合は frames a stated case, often with a request after it."],
      ["のに", 45, "のに is 'even though', not 'in the event that'. Same lesson, opposite meaning."]
    ],
    "場合は = in the event that (notices, contingencies)."],
  [45, "concessive", 1,
    "約束した＿＿、来ませんでした。",
    "のに",
    [
      ["ても", 25, "しても would be 'even if he promised' (hypothetical). He did promise; the speaker is unhappy → のに."],
      ["ので", 39, "ので would mean 'because he promised, he didn't come' — causal, not contrastive."],
      ["ために", 42, "ために is purpose. L42 のに (cost) is also the wrong のに: that one needs の after a verb (Vるのに)."]
    ],
    "のに = even though (real situation + dissatisfaction)."],
  [25, "concessive", 1,
    "雨が ＿＿、試合は あります。",
    "降って も",
    [
      ["降った のに", 45, "降ったのに needs the rain to have already happened as a known fact the speaker resents. ても is 'even if it rains' (still hypothetical)."],
      ["降れば", 35, "降れば 試合は あります would mean 'if it rains, there is a match' — the opposite concession."],
      ["降ると", 23, "降ると states an automatic result, not 'even if'."]
    ],
    "ても = even if (concessive hypothetical)."],

  /* ===== L26 んです / ていただけませんか ===== */
  [26, "explanatory", 0,
    "どうして 遅れた＿＿か。",
    "んです",
    [
      ["のですから", 39, "のですから is not the asking-for-an-explanation form. んですか / んです asks or gives the explanation."],
      ["ようです", 47, "ようです is inference. どうして…んですか asks the listener to explain."],
      ["そうです", 43, "Visual/hearsay そう does not form どうして 遅れたそうですか in this meaning."]
    ],
    "んですか asks for an explanation."],
  [26, "request", 1,
    "日本語で 書いたんですが、ちょっと ＿＿。",
    "見て いただけませんか",
    [
      ["見て ください", 14, "てください is a straight request. After んですが (setting up a favour), ていただけませんか is the matching politeness."],
      ["見て くださいませんか", 41, "てくださいませんか is L41's polite request. This lesson's form is humble ていただけませんか."],
      ["見て くれませんか", 24, "てくれませんか is in-group casual."]
    ],
    "んですが + ていただけませんか."],
  [26, "advice", 2,
    "細かい お金が ないんですが、どう ＿＿。",
    "したら いいですか",
    [
      ["すれば いいですか", 35, "ば いいですか is L35's 'what should I' asking for instructions. L26 uses たら いいですか."],
      ["した ほうが いいですか", 32, "たほうがいい is advice you give, not the form for asking 'what should I do?'."],
      ["しましょうか", 6, "ましょうか is 'shall I…?' offering to do it, not asking for advice."]
    ],
    "疑問詞 + たら いいですか."],

  /* ===== L29/L30 aspect traps ===== */
  [29, "aspect", 0,
    "窓が ＿＿。誰も 閉めて いません。",
    "開いて います",
    [
      ["開けて あります", 30, "てあります needs a transitive verb (開ける) and a deliberate leftover state. An intransitive result (窓が 開く) is て います."],
      ["開けて おきます", 30, "ておきます is the act of preparing, not the resulting state of the window."],
      ["開いて あります", 30, "てある does not attach to this intransitive. 開いて います is the resulting state."]
    ],
    "Intransitive result → て います (not て あります)."],
  [30, "aspect", 0,
    "壁に 地図が ＿＿。誰かが わざと 貼った 状態です。",
    "貼って あります",
    [
      ["貼って います", 29, "人が 地図を 貼って います is an ongoing action. The map sitting on the wall as a prepared state is て あります."],
      ["貼って おきます", 30, "ておきます is the preparing action ('I'll stick it up in advance'), not the resulting display."],
      ["貼って しまいました", 29, "てしまう is completion or regret, not 'left in place on purpose'."]
    ],
    "Transitive leftover state → て あります."],
  [30, "aspect", 1,
    "あした 会議が ありますから、きょう 資料を ＿＿。",
    "コピーして おきます",
    [
      ["コピーして あります", 30, "てあります describes the resulting state. Here you are announcing the preparatory action you will take → ておきます."],
      ["コピーして います", 14, "ています is progressive/habit, not 'in advance for tomorrow'."],
      ["コピーして 来ます", 43, "て来ます is pop-out-and-return, not 'prepare ahead'."]
    ],
    "ておく = do it in advance."],
  [29, "aspect", 1,
    "宿題を うちに ＿＿。あした 先生に 出せません。",
    "忘れて しまいました",
    [
      ["忘れて あります", 30, "てあります is never used of a regrettable accident. てしまう marks the regrettable completion."],
      ["忘れて おきました", 30, "ておく would mean you forgot on purpose as preparation — the opposite."],
      ["忘れる ところです", 46, "ところです is the stage of an action ('just about to forget'), not 'I went and forgot it'."]
    ],
    "てしまう = regrettable / finished off."],

  /* ===== L31 volition ===== */
  [31, "volition", 0,
    "来年 留学＿＿ 思って います。",
    "しようと",
    [
      ["する つもりだと", 31, "つもりです already means 'I intend to'. 意向形 + と 思っています is the forming plan; do not stack つもり into と思う."],
      ["する 予定だと", 31, "予定 is a schedule (ticket, school). A still-forming wish uses the volitional + と思う."],
      ["しますと", 21, "しますと 思います is the wrong form before と思う — it needs the plain/volitional, not ます."]
    ],
    "意向形 + と 思っています = forming plan."],
  [31, "volition", 1,
    "来週 大阪へ 行く＿＿です。切符も もう 買いました。",
    "予定",
    [
      ["つもり", 31, "つもり is the speaker's intention and can change. A bought ticket is an arrangement → 予定."],
      ["ところ", 46, "ところ is the stage of an action (about to / in the middle / just did), not a next-week plan."],
      ["はず", 46, "はず is a logical expectation about someone/something, not your booked schedule."]
    ],
    "予定 = scheduled arrangement."],

  /* ===== L32 advice / probability ===== */
  [32, "advice", 0,
    "頭が 痛いんですか。薬を ＿＿ ほうが いいですよ。",
    "飲んだ",
    [
      ["飲む", 32, "Advice uses た-form (or ない-form), never the dictionary form, before ほうが いい."],
      ["飲めば", 35, "飲めば いい is L35 'it would be good if'. This lesson's advice pattern is たほうがいい."],
      ["飲んだら", 26, "飲んだら いいです is closer to L26 たら いい, not ほうがいい."]
    ],
    "た / ない + ほうが いい."],
  [32, "conjecture", 1,
    "あしたは たぶん 雨が ＿＿。",
    "降るでしょう",
    [
      ["降りそうです", 43, "そうです visual needs something you can see now. たぶん pairs with でしょう, not with 今にも そう."],
      ["降るそうです", 47, "降るそうです is hearsay. たぶん is the speaker's own guess → でしょう."],
      ["降る かもしれません", 32, "かもしれません is much weaker. たぶん regularly pairs with でしょう."]
    ],
    "たぶん + でしょう; もしかしたら + かもしれない."],
  [32, "conjecture", 2,
    "もしかしたら 彼は もう ＿＿。",
    "帰ったかも しれません",
    [
      ["帰ったでしょう", 32, "でしょう is too strong next to もしかしたら. That adverb wants かもしれない."],
      ["帰りそうです", 43, "visual そう is 'looks about to go home', not a weak guess about a completed leaving."],
      ["帰ったはずです", 46, "はず is a reasoned expectation, stronger than もしかしたら."]
    ],
    "もしかしたら + かもしれません."],

  /* ===== L39 ので / て cause vs L9 から ===== */
  [39, "reason", 0,
    "日本語が わからない＿＿、英語で 話して いただけませんか。",
    "ので",
    [
      ["から", 9, "から is fine as 'because' but sounds more speaker-asserted. Asking a favour, ので is the softer textbook choice."],
      ["て", 39, "わからなくて 話して いただけませんか is a て-cause plus a request — て-cause cannot take a volitional follow-up."],
      ["ために", 42, "ために is purpose ('in order to not understand' is nonsense here)."]
    ],
    "ので + request is softer than から."],
  [39, "reason", 1,
    "ニュースを ＿＿、びっくりしました。",
    "聞いて",
    [
      ["聞くので", 39, "ので can give a reason, but a spontaneous feeling after hearing the news is the て-cause pattern."],
      ["聞くから", 9, "から is possible; the drilled cause-of-a-feeling form is て."],
      ["聞くために", 42, "ために would mean you listened in order to be surprised."]
    ],
    "て-cause: result is beyond your control (feelings, potential)."],

  /* ===== L27 potential vs 見える ===== */
  [27, "potential", 0,
    "わたしは 日本語が 少し ＿＿。",
    "話せます",
    [
      ["話します", 4, "話します is the plain polite 'I speak', not ability. Ability takes the potential and が, not を."],
      ["話す ことが できます", 18, "ことができる is L18's ability. This lesson wants the potential verb (話せる)."],
      ["話して います", 14, "ている is progressive/habit, not 'can'."]
    ],
    "Potential verb; object を → が."],
  [27, "potential", 1,
    "新幹線から 富士山が ＿＿。",
    "見えます",
    [
      ["見られます", 27, "見られます is the potential of 見る ('can look at it if I try'). 見える is spontaneous: the mountain comes into view."],
      ["見ます", 4, "見ます is an action you take, not 'is visible'."],
      ["見て あります", 30, "てあります is a leftover state of a transitive action."]
    ],
    "見える / 聞こえる = spontaneous perception."],

  /* ===== L28 ながら / し ===== */
  [28, "simultaneous", 0,
    "音楽を ＿＿ 勉強します。",
    "聞きながら",
    [
      ["聞いて", 16, "聞いて 勉強します is sequence (listen, then study) or a weak link, not true simultaneity. ながら: secondary action first, main action last."],
      ["聞くと", 23, "と is automatic consequence, not 'while'."],
      ["聞く ように", 36, "ように is purpose/change, not simultaneous action."]
    ],
    "ながら: doing A while doing B (B is main)."],
  [28, "reason", 1,
    "この アパートは 駅から 近い＿＿、安いです。",
    "し",
    [
      ["から", 9, "から gives one reason. し lists reasons / qualities with 'and what's more'."],
      ["ので", 39, "ので is a single because. Two selling points → し."],
      ["て", 16, "近くて 安い is L16 linking, also possible; this point drills し."]
    ],
    "し lists reasons or qualities."],

  /* ===== L33 messages / L34 とおり ===== */
  [33, "hearsay", 0,
    "ミラーさんは あした 来ない＿＿ 言って いました。",
    "と",
    [
      ["そうです", 47, "来ないそうです is hearsay without naming that Miller said it. と 言って いました reports the speaker's words."],
      ["ように", 36, "来ないように 言って いました would be 'told me not to come' (order), not reporting Miller's plan."],
      ["か", 40, "か would embed a question, not a reported statement."]
    ],
    "普通形 + と 言って いました."],
  [34, "simultaneous", 0,
    "わたしが やった ＿＿ して ください。",
    "とおりに",
    [
      ["ように", 36, "ように can mean 'so that' or 'like', but following a model action is た/辞書 + とおりに."],
      ["あとで", 34, "あとで is 'after', not 'in the same way as'."],
      ["ために", 42, "ために is purpose, not manner."]
    ],
    "とおりに = do it the way …"],

  /* ===== L37 passive vs L49 honorific ===== */
  [37, "passive", 0,
    "わたしは 部長に ＿＿。",
    "ほめられました",
    [
      ["ほめました", 4, "ほめました would make you the praiser. Passive: わたしは 部長に ほめられました."],
      ["ほめられましたね", 49, "（ら）れます is also L49 honorific. わたしは cannot be the subject of honorific ほめられました — you do not raise yourself."],
      ["ほめて くれました", 24, "てくれました is possible (部長が ほめて くれました) but the subject would be 部長が, not わたしは 部長に."]
    ],
    "Direct passive: わたしは 相手に V-passive."],
  [49, "keigo", 0,
    "ワット先生は もう 研究室へ ＿＿。",
    "来られました",
    [
      ["来ました", 4, "来ました is polite to the listener but does not raise the teacher. 来られました is honorific (same shape as the passive)."],
      ["いらっしゃいました", 49, "いらっしゃいました is also honorific and correct, but this item drills （ら）れます. Do not mix answers."],
      ["参られました", 50, "参ります is humble (your own coming). Never raise 先生 with 参る."]
    ],
    "（ら）れます honorific ≠ L37 passive."],

  /* ===== L38 の vs こと ===== */
  [38, "nominalizer", 0,
    "絵を かく＿＿が 好きです。",
    "の",
    [
      ["こと", 18, "こと is possible in general, but のが 好き / 上手 is the L38 pattern. ことは 趣味です was L18."],
      ["ため", 42, "ため is purpose, not a nominaliser of 'drawing'."],
      ["そう", 43, "そう is appearance."]
    ],
    "Vるのが 好き / 上手 / 下手."],
  [38, "nominalizer", 1,
    "牛乳を 買う＿＿を 忘れました。",
    "の",
    [
      ["こと", 18, "忘れた is 'forgot to do' with の, not こと, in this lesson."],
      ["ところ", 46, "ところ is the stage of an action, not 'forgot to'."],
      ["はず", 46, "はず is expectation."]
    ],
    "Vるのを 忘れました = forgot to."],

  /* ===== L40 embedded Q / てみる ===== */
  [40, "embedded_question", 0,
    "パーティーに だれが 来る＿＿、まだ わかりません。",
    "か",
    [
      ["かどうか", 40, "かどうか is used when there is no question word. だれ already is one, so just か."],
      ["と", 21, "と 思います would quote, not embed an unknown."],
      ["か どう", 40, "か どう is a fragment of かどうか and is ungrammatical here."]
    ],
    "疑問詞 + 普通形 + か (no どうか)."],
  [40, "embedded_question", 1,
    "その 話は ほんとう＿＿、わかりません。",
    "か どうか",
    [
      ["か", 40, "No question word, so you need かどうか, not a bare か (unless you keep か ほんとうか)."],
      ["かどうか だ", 40, "な-adj/N drop だ before か どうか: ほんとうか どうか, not ほんとうだか."],
      ["ようです", 47, "ようです would be your inference, not 'whether or not'."]
    ],
    "No 疑問詞 → か どうか; N/な-adj drop だ."],
  [40, "aspect", 2,
    "この ズボンを ＿＿ も いいですか。",
    "はいて みて",
    [
      ["はいて", 15, "はいても いいですか is permission to wear them. てみる is 'try and see' (try them on)."],
      ["はいて おいて", 30, "ておく is preparation, not trying on."],
      ["はきながら", 28, "ながら is simultaneous."]
    ],
    "てみる = try doing it and see."],

  /* ===== L44 すぎ / やすい / にする ===== */
  [44, "excess", 0,
    "ゆうべ お酒を ＿＿。頭が 痛いです。",
    "飲みすぎました",
    [
      ["飲みそうです", 43, "そう is 'about to drink / looks like they'll drink'. After the fact + headache is すぎる."],
      ["飲んで しまいました", 29, "てしまう is regret/completion and is possible, but this point drills すぎる (excess)."],
      ["飲む ところでした", 46, "ところ was 'just about to'; you already drank."]
    ],
    "ます-stem + すぎる (same stem as L43 そう)."],
  [44, "excess", 1,
    "この パソコンは ＿＿ です。",
    "使いやすい",
    [
      ["使いそう", 43, "そう is appearance. Easy-to-use as a property is やすい."],
      ["使いにくくない", 44, "double negative. The antonym pair is やすい / にくい."],
      ["使うのが 好き", 38, "のが 好き is fondness, not ease."]
    ],
    "ます-stem + やすい / にくい."],
  [44, "change", 2,
    "ちょっと 寒いですね。エアコンの 温度を ＿＿。",
    "高く します",
    [
      ["高く なります", 19, "なる is a change that happens. する is making it so (you operate the switch)."],
      ["高い そうです", 43, "そう is appearance, not adjusting."],
      ["高く しておきます", 30, "ておく is possible as preparation, but the drilled pattern is く/に する."]
    ],
    "く / に する = make it so (vs なる)."],
  [44, "change", 3,
    "わたしは コーヒー＿＿。",
    "に します",
    [
      ["を します", 6, "コーヒーを します is not 'I'll have coffee'. Ordering / choosing is Nに します."],
      ["に なります", 19, "になる is becoming, not choosing from a menu."],
      ["が いいです", 8, "が いいです is 'coffee is good', not the order form."]
    ],
    "Nに します = I'll have / I'll go with N."],

  /* ===== L46 ところ / ばかり / はず ===== */
  [46, "aspect", 0,
    "これから 昼ごはんを ＿＿ ところです。",
    "食べる",
    [
      ["食べて いる", 46, "ている ところ is the middle of the action. これから marks 'just about to' → dictionary form."],
      ["食べた", 46, "た ところ is 'just finished'. Opposite stage."],
      ["食べた ばかり", 46, "ばかり is 'only just did it' as a feeling of recency, not 'about to start'."]
    ],
    "辞書形 ところ = about to; ている ところ = in the middle; た ところ = just did."],
  [46, "conjecture", 1,
    "ミラーさんは きょう 来る＿＿です。きのう 電話が ありましたから。",
    "はず",
    [
      ["そう", 47, "来るそうです is hearsay. から here is your own grounds → はずです."],
      ["よう", 47, "ようです is a softer inference. はず is a logical expectation from a reason you can name."],
      ["つもり", 31, "つもり is Miller's intention, which you cannot assert this way. はず is your conclusion."]
    ],
    "はず = logical expectation from grounds."],

  /* ===== L48 causative vs L41 request ===== */
  [48, "causative", 0,
    "部長は 加藤さんを 大阪へ ＿＿。",
    "出張させました",
    [
      ["出張されました", 37, "された is passive/honorific. Causative: the chief makes Kato go → させる, person を because 出張する is intransitive."],
      ["出張して もらいました", 24, "てもらう is receiving a favour, not sending someone on a business trip."],
      ["出張して いただきました", 41, "ていただく is humble receiving. The chief is not receiving a favour from Kato here."]
    ],
    "Intransitive causative: person を + させる."],
  [48, "request", 1,
    "友だちの 結婚式が あるので、＿＿。",
    "早退させて いただけませんか",
    [
      ["早退して いただけませんか", 26, "ていただける would ask them to leave early for you. You want permission to leave: causative + ていただけませんか."],
      ["早退してください", 14, "てください orders the listener. You are asking to be allowed."],
      ["早退させます", 48, "させます is 'I will make someone leave', not a request."]
    ],
    "V-causative て いただけませんか = please let me."],

  /* ===== L50 humble vs L49 honorific ===== */
  [50, "keigo", 0,
    "重そうですね。荷物、＿＿。",
    "お持ちしましょうか",
    [
      ["お持ちに なりますか", 49, "お〜に なります is honorific of their action. You are offering your own action → お〜します (humble)."],
      ["持って さしあげますか", 41, "さしあげる is giving upward; the humble pattern here is お持ちします."],
      ["持たれましょうか", 49, "（ら）れます would raise the listener as if they were carrying it."]
    ],
    "お + ます-stem + します = humble offer."],

  /* ===== L13 motion purpose (sibling of 36/42) ===== */
  [13, "purpose", 0,
    "郵便局へ 荷物を ＿＿ 行きます。",
    "出しに",
    [
      ["出す ために", 42, "ために can state purpose, but with 行きます the textbook motion-purpose is ます-stem に."],
      ["出せる ように", 36, "ように would be 'so that I can send it', a different goal."],
      ["出して 来ます", 43, "て来ます is go-do-and-return, also possible, but this item drills L13 に 行きます."]
    ],
    "ます-stem に 行きます / 来ます / 帰ります."]
];

/* Star tuple: [lesson, family, i, fragments[4], starIndex, english, note]
   ★ is slot 3 (index 2) unless overridden — JLPT 問題2 frame [1][2][★][4] */

const AUTHORED_STAR = [
  [43, "conjecture", 0, ["今にも", "雨が", "降り", "そうです"], 2,
    "It looks like it is going to rain at any moment.",
    "★ must be the ます-stem 降り, not dictionary 降る. そうです is hearsay if 降る lands here."],
  [43, "conjecture", 1, ["この 料理は", "とても", "おいし", "そうです"], 2,
    "This dish looks very tasty.",
    "★ おいし — い has already dropped. おいしい in the ★ slot is the L47/wrong-attachment trap."],
  [43, "conjecture", 2, ["ガソリンが", "なくなり", "そう", "です"], 2,
    "The petrol looks as if it is going to run out.",
    "★ そう is the visual-appearance suffix. なくなり (ます-stem) must stay in slot 2, not なくなる."],
  [43, "conjecture", 3, ["あの 子は", "今にも", "泣き", "そうです"], 2,
    "That child looks as if she is about to cry.",
    "★ 泣き = ます-stem. 泣くそうです in this frame would flip the meaning to hearsay."],
  [43, "aspect", 4, ["ちょっと", "たばこを", "買って", "来ます"], 2,
    "I'm just popping out to buy some cigarettes (and I'll come back).",
    "★ 買って is the て-form linking to 来ます. 買いに would be L13 motion-purpose and drops the return."],
  [43, "aspect", 5, ["スーパーで", "牛乳を", "買って", "来ます"], 2,
    "I'll go to the supermarket, buy some milk, and come back.",
    "Place of the action takes で, not へ, because 来ます is the motion home."],

  [47, "hearsay", 0, ["天気予報に", "よると", "寒く なる", "そうです"], 2,
    "According to the forecast, it will get cold.",
    "★ 寒く なる is the plain form. 寒く なり would wrongly make L43 visual そう."],
  [47, "hearsay", 1, ["バリ島は", "とても", "きれいだ", "そうです"], 2,
    "I hear that Bali is very beautiful.",
    "★ きれいだ — hearsay keeps だ. Visual そう would want きれい in that slot with no だ."],
  [47, "conjecture", 2, ["事故の", "よう", "ですね。", "救急車が 来ています"], 1,
    "It seems there's been an accident. An ambulance is here.",
    "★ よう is inference. Noun takes の before よう, not だそう."],

  [36, "purpose", 0, ["日本語が", "話せる", "ように", "毎日 練習します"], 2,
    "I practise every day so that I can speak Japanese.",
    "★ ように after a potential. ために in the ★ slot is the L42 volitional trap."],
  [36, "purpose", 1, ["忘れない", "ように", "メモを", "して おきます"], 1,
    "I take notes so that I won't forget.",
    "★ ように after ない. ために / のに in this slot are sibling traps."],
  [36, "change", 2, ["刺身が", "食べられる", "ように", "なりました"], 2,
    "I have come to be able to eat sashimi.",
    "★ ように なる. ために なる is not a change-of-ability pattern."],
  [42, "purpose", 0, ["店を", "持つ", "ために", "貯金しています"], 2,
    "I'm saving in order to have my own shop.",
    "★ ために after a volitional verb. ように would want 持てる."],
  [42, "purpose", 1, ["調べる", "のに", "時間が", "かかりました"], 1,
    "It took time to look it up.",
    "★ のに is cost/use, not L45 'even though' (that のに takes a full clause, no extra の)."],

  [41, "giving_receiving", 0, ["部長が", "本を", "ください", "ました"], 2,
    "The department chief gave me a book.",
    "★ ください (くださいます). くれ in this slot is L24, too low for 部長が."],
  [41, "giving_receiving", 1, ["部長に", "まちがいを", "直して", "いただきました"], 2,
    "I had the department chief correct the mistakes.",
    "★ 直して + いただく. に marks the giver; が would want てくださる."],
  [41, "request", 2, ["使い方を", "教えて", "くださいません", "か"], 2,
    "Would you be so kind as to show me how to use it?",
    "★ くださいません. いただけません is L26; くれません is L24."],
  [24, "giving_receiving", 0, ["友だちが", "引っ越しを", "手伝って", "くれました"], 2,
    "A friend helped me with the move.",
    "★ 手伝って + くれる. ください in this slot over-raises a friend."],

  [35, "conditional", 0, ["安けれ", "ば", "買います。", "高いなら やめます"], 1,
    "If it's cheap, I'll buy it.",
    "★ ば. たら / と / なら are the sibling conditionals."],
  [35, "conditional", 1, ["辞書", "なら", "今 使っていませんから", "どうぞ"], 1,
    "If it's a dictionary (you need), I'm not using mine — please go ahead.",
    "★ なら takes up the other person's topic."],
  [25, "conditional", 0, ["雨が", "降ったら", "試合は", "ありません"], 1,
    "If it rains, there will be no match.",
    "★ 降ったら. 降ると would sound like a natural law; 降れば is a general if."],
  [23, "conditional", 0, ["ボタンを", "押すと", "ドアが", "開きます"], 1,
    "If you press this button, the door opens.",
    "★ 押すと automatic result."],
  [45, "conditional", 0, ["間に 合わない", "場合は", "連絡して", "ください"], 1,
    "If you cannot make the meeting, please contact us.",
    "★ 場合は. のに in this slot would mean 'even though you cannot make it'."],
  [45, "concessive", 1, ["約束した", "のに", "彼女は", "来ませんでした"], 1,
    "She didn't come, even though she had promised.",
    "★ のに (dissatisfaction). ても would be hypothetical; L42 のに needs の after the verb."],

  [26, "explanatory", 0, ["どうして", "遅れた", "んです", "か"], 2,
    "Why were you late? (asking for an explanation)",
    "★ んです. な-adj/N would take なんです."],
  [26, "request", 1, ["ちょっと", "見て", "いただけません", "か"], 2,
    "Could you possibly take a look?",
    "★ いただけません. くださいません is L41; ください is L14."],
  [32, "advice", 0, ["薬を", "飲んだ", "ほうが", "いいです"], 1,
    "You'd better take some medicine.",
    "★ 飲んだ (た-form). Dictionary 飲むほうがいい is the common miss."],
  [32, "conjecture", 1, ["あしたは", "たぶん", "雨が 降る", "でしょう"], 2,
    "It will probably rain tomorrow.",
    "★ 降る でしょう. 降り そう is visual (L43); 降る そう is hearsay (L47)."],

  [29, "aspect", 0, ["窓が", "開いて", "います。", "閉めましょうか"], 1,
    "The window is open (resulting state).",
    "★ 開いて います. 開けて あります is the transitive leftover-state trap."],
  [30, "aspect", 0, ["壁に", "地図が", "貼って", "あります"], 2,
    "A map has been put up on the wall (and is there on purpose).",
    "★ 貼って あります. ています would be someone in the act of sticking."],
  [30, "aspect", 1, ["資料を", "コピーして", "おき", "ます"], 2,
    "I'll copy the materials in advance.",
    "★ おき. あり would describe a resulting state, not the preparatory act."],
  [31, "volition", 0, ["来年", "留学しようと", "思って", "います"], 1,
    "I'm thinking of studying abroad next year.",
    "★ 留学しようと (volitional + と). つもり / 予定 do not take と 思う this way."],
  [39, "reason", 0, ["わからない", "ので", "英語で", "話して ください"], 1,
    "I don't understand, so please speak in English.",
    "★ ので before a request. て-cause cannot be followed by a request."],
  [27, "potential", 0, ["わたしは", "日本語が", "話せ", "ます"], 2,
    "I can speak Japanese.",
    "★ 話せ (potential stem). を 話し is the particle/form trap."],
  [28, "simultaneous", 0, ["音楽を", "聞きながら", "勉強", "します"], 1,
    "I study while listening to music.",
    "★ 聞きながら. Main action comes last."],
  [34, "simultaneous", 0, ["やった", "とおりに", "して", "ください"], 1,
    "Please do it the way I did.",
    "★ とおりに. ように in this slot is the L36 sibling."],
  [38, "nominalizer", 0, ["かく", "のが", "好き", "です"], 1,
    "I like drawing.",
    "★ のが. ことが 好き is not this lesson's pattern."],
  [40, "embedded_question", 0, ["だれが", "来るか", "まだ", "わかりません"], 1,
    "I still don't know who is coming.",
    "★ 来るか. Extra どうか is the no-question-word pattern."],
  [44, "excess", 0, ["お酒を", "飲みすぎ", "ました。", "頭が 痛いです"], 1,
    "I drank too much.",
    "★ 飲みすぎ. Same ます-stem as L43 そう, different suffix."],
  [44, "change", 1, ["コーヒー", "に", "します。", "お願いします"], 1,
    "I'll have coffee.",
    "★ に します = choosing / ordering."],
  [46, "aspect", 0, ["これから", "食べる", "ところ", "です"], 2,
    "I'm just about to eat.",
    "★ ところ after the dictionary form. た ところ / ている ところ are the other stages."],
  [48, "causative", 0, ["加藤さんを", "大阪へ", "出張させ", "ました"], 2,
    "He had Mr Kato go to Osaka on business.",
    "★ 出張させ. Person を because 出張する is intransitive."],
  [50, "keigo", 0, ["荷物、", "お持ち", "しましょう", "か"], 1,
    "Shall I carry your bag?",
    "★ お持ち (humble お〜します). お持ちに なり is honorific of their carrying."]
];

/* Spoken tuple: [lesson, family, i, promptEn, register('polite'|'plain'), hint, targetJp, situation] */

const AUTHORED_SPOKEN = [
  /* L43 — 8s situational, mixed register */
  [43, "conjecture", 0, "Looking out the office window at black clouds: it looks like rain any minute.",
    "polite", "〜そうです (visual)", "今にも 雨が 降りそうです。",
    "At your desk with a coworker; sky is the evidence."],
  [43, "conjecture", 1, "The cherry buds on the street look as if they will open any day now.",
    "polite", "ます-stem + そう", "もうすぐ 桜が 咲きそうです。",
    "Walking to the station, talking to a neighbour."],
  [43, "conjecture", 2, "You have not tasted it yet. Tell the waiter this dish looks spicy.",
    "polite", "い-adj drop い + そう", "この 料理は 辛そうです。",
    "Restaurant; judging from the colour, not hearsay."],
  [43, "conjecture", 3, "That dictionary looks good (いい → よさそう). Recommend it politely.",
    "polite", "よさそう", "この 辞書は よさそうですよ。",
    "In a bookshop with a classmate."],
  [43, "conjecture", 4, "He looks busy; you doubt he will come to the party. Plain style to a close friend.",
    "plain", "なさそう", "彼、来なさそうだよ。",
    "Line chat with a friend; visual judgement, not 'I heard he isn't coming'."],
  [43, "conjecture", 5, "Tanaka looks ill today — no energy. Tell a colleague politely.",
    "polite", "な-adj + そう", "田中さんは 病気そうですね。",
    "Office kitchen; you can see his face."],
  [43, "conjecture", 6, "A child across the platform looks about to cry. Plain, to yourself / a friend.",
    "plain", "今にも + ます-stem そう", "今にも 泣きそうだ。",
    "On the train; appearance, not a report."],
  [43, "conjecture", 7, "The petrol gauge is near empty. Polite, to someone in the car.",
    "polite", "なくなりそう", "ガソリンが なくなりそうです。",
    "Driving; you can see the needle."],
  [43, "aspect", 8, "You stand up from the table: you'll just grab some milk from the convenience store and come back.",
    "polite", "て来ます", "ちょっと コンビニで 牛乳を 買って 来ます。",
    "Leaving the room; promise of return."],
  [43, "aspect", 9, "Same errand, talking to a roommate in plain style.",
    "plain", "て来る", "ちょっと 牛乳 買って 来る。",
    "Home; casual, still て来る not 買いに 行く."],
  [43, "aspect", 10, "You will fetch a glass from the kitchen and come back. Polite, at a friend's house.",
    "polite", "て来ます / から", "台所から コップを 取って 来ます。",
    "Guest; から because you bring the thing away."],
  [43, "conjecture", 11, "That bag looks heavy. Offer nothing yet — just the appearance, polite.",
    "polite", "重そう", "その 荷物、重そうですね。",
    "Sets up L50 お持ちしましょうか in a later combo."],

  [47, "hearsay", 0, "According to the weather forecast, it will get cold tomorrow. Report it politely.",
    "polite", "普通形 + そうです", "天気予報に よると、あしたは 寒く なるそうです。",
    "You did not look at the sky; you read/heard the forecast."],
  [47, "hearsay", 1, "You have never been. You hear Bali is very beautiful. Polite.",
    "polite", "な-adj だそうです", "バリ島は とても きれいだそうです。",
    "Keep だ. Do not say きれいそうです unless you can see it."],
  [47, "conjecture", 2, "Sirens. You infer there has been an accident. Polite to a passer-by.",
    "polite", "Nの ようです", "事故のようですね。",
    "Evidence, not a named source."],

  [36, "purpose", 0, "You practise every day so that you can speak Japanese. Tell Nao-san politely.",
    "polite", "potential + ように", "日本語が 話せる ように、毎日 練習して います。",
    "Non-volitional goal. Do not use ために after 話せる."],
  [36, "purpose", 1, "You jot a memo so you will not forget. Plain, to yourself as a resolution.",
    "plain", "ない ように", "忘れない ように、メモして おく。",
    "Negative purpose is ない ように, not ない ために."],
  [36, "change", 2, "Since coming to Japan you have come to be able to eat sashimi. Polite.",
    "polite", "ように なる", "日本に 来てから、刺身が 食べられる ように なりました。",
    "Change of ability, not ために."],
  [42, "purpose", 0, "You are saving in order to have your own shop. Polite, to Nao-san.",
    "polite", "Vる ために", "自分の 店を 持つ ために、貯金して います。",
    "Volitional 持つ, not 持てる ように."],
  [42, "purpose", 1, "You jog every morning for your health. Polite.",
    "polite", "Nの ために", "健康の ために、毎朝 走って います。",
    "Noun purpose takes の."],
  [42, "purpose", 2, "It took a long time to look up the number. Polite, complaining lightly.",
    "polite", "Vるのに かかる", "電話番号を 調べるのに 時間が かかりました。",
    "Cost のに, not L45 even-though のに."],

  [41, "giving_receiving", 0, "The general manager gave you a souvenir. Report it politely.",
    "polite", "くださいます", "部長が お土産を くださいました。",
    "Giver is が. Not くれました."],
  [41, "giving_receiving", 1, "You had the section chief correct your letter. Polite, humble.",
    "polite", "ていただきます", "課長に 手紙の まちがいを 直して いただきました。",
    "You are は; giver is に."],
  [41, "request", 2, "Ask a careful colleague how to use the copier.",
    "polite", "てくださいませんか", "コピー機の 使い方を 教えて くださいませんか。",
    "Not てください, not てくれませんか."],
  [24, "giving_receiving", 0, "A friend helped you move. Tell another friend, polite-casual.",
    "polite", "てくれます", "友だちが 手伝って くれました。",
    "Do not raise a friend with くださる."],
  [26, "request", 0, "You wrote a letter in Japanese; ask someone to look at it, very politely.",
    "polite", "ていただけませんか", "日本語で 書いたんですが、ちょっと 見て いただけませんか。",
    "んですが sets up the request."],
  [26, "advice", 1, "You have no small change. Ask what you should do.",
    "polite", "たら いいですか", "細かい お金が ないんですが、どう したら いいですか。",
    "Not ば いいですか (that's L35)."],
  [26, "explanatory", 2, "You were late because the bus did not come. Explain politely.",
    "polite", "んです", "バスが 来なかったんです。",
    "Plain past + んです."],

  [35, "conditional", 0, "If it's cheap, you will buy it. Polite, stating your rule.",
    "polite", "ば", "安ければ、買います。",
    "い-adj → ければ."],
  [35, "conditional", 1, "A colleague is looking for a dictionary. Offer yours: if it's a dictionary, you are not using it.",
    "polite", "Nなら", "辞書なら、今 使って いませんから、どうぞ。",
    "Take up their topic with なら."],
  [25, "conditional", 0, "If it rains, you will not go. Polite.",
    "polite", "たら", "雨が 降ったら、行きません。",
    "Flexible if/when, not と."],
  [23, "conditional", 0, "Give a machine instruction: press this and the door opens.",
    "polite", "と", "この ボタンを 押すと、ドアが 開きます。",
    "Automatic result."],
  [45, "conditional", 0, "On a notice: if you cannot make the meeting, contact us.",
    "polite", "場合は", "会議に 間に 合わない 場合は、連絡して ください。",
    "Contingency, not のに."],
  [45, "concessive", 1, "She promised, but she did not come. Polite, dissatisfied.",
    "polite", "のに", "約束したのに、来ませんでした。",
    "Real situation + のに, not ても."],
  [25, "concessive", 2, "Even if it rains, the match will go ahead. Polite.",
    "polite", "ても", "雨が 降って も、試合は あります。",
    "Hypothetical concession."],

  [29, "aspect", 0, "The window is open (you can see it). Suggest closing it, politely.",
    "polite", "intransitive ている", "窓が 開いて いますよ。",
    "Not 開けて あります."],
  [30, "aspect", 0, "You put a map on the wall on purpose. Describe the resulting state.",
    "polite", "てあります", "壁に 地図が 貼って あります。",
    "Transitive leftover state."],
  [30, "aspect", 1, "Meeting tomorrow; you will copy the materials in advance. Polite.",
    "polite", "ておく", "あしたの 会議の 資料を コピーして おきます。",
    "Preparation, not てあります."],
  [29, "aspect", 2, "You left your homework at home. Regret, polite.",
    "polite", "てしまう", "宿題を うちに 忘れて しまいました。",
    "Regrettable completion."],
  [31, "volition", 0, "You are thinking of studying abroad next year. Polite, still a forming plan.",
    "polite", "意向形と 思う", "来年 留学しようと 思って います。",
    "Not つもり / 予定 yet."],
  [31, "volition", 1, "You already bought the ticket: you are scheduled to go to Osaka next week.",
    "polite", "予定です", "来週 大阪へ 行く 予定です。",
    "Arrangement, not つもり."],
  [32, "advice", 0, "A colleague has a headache. Advise them to take medicine.",
    "polite", "たほうがいい", "薬を 飲んだ ほうが いいですよ。",
    "た-form, not dictionary."],
  [32, "conjecture", 1, "It will probably rain tomorrow. Polite guess.",
    "polite", "たぶん でしょう", "あしたは たぶん 雨が 降るでしょう。",
    "Not 降りそうです (you cannot see tomorrow)."],
  [32, "conjecture", 2, "He might already have gone home — you are not sure. Polite.",
    "polite", "かもしれない", "もしかしたら もう 帰ったかも しれません。",
    "Weak possibility."],
  [39, "reason", 0, "You do not understand Japanese; ask them to speak English. Polite favour.",
    "polite", "ので", "日本語が わからないので、英語で 話して いただけませんか。",
    "ので, not て-cause, before a request."],
  [27, "potential", 0, "You can speak a little Japanese. Polite, to a new acquaintance.",
    "polite", "potential + が", "日本語が 少し 話せます。",
    "が, not を."],
  [27, "potential", 1, "Mt Fuji is visible from the Shinkansen. Polite, looking out the window.",
    "polite", "見える", "新幹線から 富士山が 見えます。",
    "Spontaneous 見える, not 見られる."],
  [28, "simultaneous", 0, "You study while listening to music. Polite.",
    "polite", "ながら", "音楽を 聞きながら 勉強します。",
    "Secondary action + ながら, main last."],
  [33, "hearsay", 0, "Miller said he is not coming tomorrow. Report it politely.",
    "polite", "と 言って いました", "ミラーさんは あした 来ないと 言って いました。",
    "Quoted speech, not 来ないそうです unless the source is unnamed."],
  [34, "simultaneous", 0, "Ask someone to do it exactly the way you did. Polite.",
    "polite", "とおりに", "わたしが やった とおりに して ください。",
    "Not ように."],
  [37, "passive", 0, "The department chief praised you. Polite, slightly embarrassed.",
    "polite", "direct passive", "わたしは 部長に ほめられました。",
    "Not honorific られる of yourself."],
  [38, "nominalizer", 0, "You like drawing. Polite.",
    "polite", "のが 好き", "絵を かくのが 好きです。",
    "の, not こと, for 好き."],
  [38, "nominalizer", 1, "You forgot to buy milk. Polite, annoyed with yourself.",
    "polite", "のを 忘れました", "牛乳を 買うのを 忘れました。",
    "Dictionary form + のを 忘れる."],
  [40, "embedded_question", 0, "You still do not know who is coming to the party. Polite.",
    "polite", "疑問詞 + か", "パーティーに だれが 来るか、まだ わかりません。",
    "No どうか after a question word."],
  [40, "aspect", 1, "Ask if you may try the trousers on. Polite.",
    "polite", "てみる", "この ズボンを はいて みても いいですか。",
    "Try and see."],
  [44, "excess", 0, "You drank too much last night. Polite, morning-after.",
    "polite", "すぎる", "ゆうべ お酒を 飲みすぎました。",
    "Same stem as そう, suffix すぎ."],
  [44, "excess", 1, "This computer is easy to use. Polite.",
    "polite", "やすい", "この パソコンは 使いやすいです。",
    "ます-stem + やすい."],
  [44, "change", 2, "Turn the volume up. Polite, offering to do it.",
    "polite", "く する", "音を 大きく します。",
    "Make it so, not なる."],
  [44, "change", 3, "Order coffee. Polite.",
    "polite", "Nに します", "わたしは コーヒーに します。",
    "Choice."],
  [46, "aspect", 0, "You are just about to have lunch. Polite, standing up.",
    "polite", "辞書形 ところ", "これから 昼ごはんを 食べる ところです。",
    "Not た ところ / ばかり."],
  [46, "conjecture", 1, "Miller should come today — he phoned yesterday. Polite.",
    "polite", "はずです", "ミラーさんは きょう 来る はずです。きのう 電話が ありましたから。",
    "Logical expectation, not そう hearsay."],
  [48, "request", 0, "A friend's wedding; ask your boss to let you leave early. Humble.",
    "polite", "させて いただけませんか", "結婚式が あるので、早退させて いただけませんか。",
    "Causative + humble request: let me, not do it for me."],
  [49, "keigo", 0, "Ask what time Professor Watt came to his office. Honorific.",
    "polite", "（ら）れます", "ワット先生は 何時に 研究室へ 来られましたか。",
    "Raise the teacher, not 来ました."],
  [50, "keigo", 0, "A guest's bag looks heavy. Offer to carry it. Humble.",
    "polite", "お〜します", "重そうですね。お持ちしましょうか。",
    "Combines L43 そう with L50 humble offer."],
  [13, "purpose", 0, "You are going to the post office to send a parcel. Polite.",
    "polite", "ます-stem に 行きます", "郵便局へ 荷物を 出しに 行きます。",
    "Motion purpose, not ために / て来ます."],
  [14, "request", 0, "Ask someone to wait a moment. Polite, everyday.",
    "polite", "てください", "ちょっと 待って ください。",
    "Baseline request; L26/L41 are more polite."],
  [15, "request", 0, "Ask if you may take a photo. Polite.",
    "polite", "ても いいですか", "写真を 撮って も いいですか。",
    "Permission, not てください."]
];

/* Worker 4 spoken-pattern checklist (one row per core pattern). */
const SPOKEN_PATTERN_DEFS = [
  [26, "L26_n_desu", "〜んです (explanation)"],
  [26, "L26_itadakemasen", "〜ていただけませんか"],
  [26, "L26_tara_ii", "〜たら いいですか"],
  [27, "L27_potential", "可能動詞"],
  [27, "L27_mieru", "見えます／聞こえます"],
  [28, "L28_nagara", "〜ながら"],
  [28, "L28_shi", "〜し、〜"],
  [29, "L29_teiru_result", "自動詞 + て います"],
  [29, "L29_teshimau", "〜て しまいます"],
  [30, "L30_tearu", "〜て あります"],
  [30, "L30_teoku", "〜て おきます"],
  [31, "L31_volitional_omou", "意向形と 思っています"],
  [31, "L31_tsumori", "〜つもりです"],
  [31, "L31_yotei", "〜予定です"],
  [32, "L32_hou_ga_ii", "〜た ほうが いいです"],
  [32, "L32_deshou", "〜でしょう"],
  [32, "L32_kamo", "〜かも しれません"],
  [33, "L33_to_itteita", "〜と 言って いました"],
  [34, "L34_toori", "〜とおりに"],
  [35, "L35_ba", "〜ば"],
  [35, "L35_nara", "Nなら"],
  [36, "L36_you_ni_purpose", "〜ように (purpose)"],
  [36, "L36_you_ni_naru", "〜ように なる"],
  [36, "L36_you_ni_suru", "〜ように する"],
  [37, "L37_passive", "受身"],
  [38, "L38_no_ga", "〜のが 好き／上手"],
  [38, "L38_no_wo_wasureru", "〜のを 忘れる"],
  [39, "L39_node", "〜ので"],
  [39, "L39_te_cause", "て-cause"],
  [40, "L40_ka_douka", "〜か どうか"],
  [40, "L40_temiru", "〜て みる"],
  [41, "L41_kudasaimasu", "〜てくださいます"],
  [41, "L41_itadakimasu", "〜ていただきます"],
  [41, "L41_kudasaimasenka", "〜てくださいませんか"],
  [42, "L42_tame_ni", "〜ために"],
  [42, "L42_noni_cost", "〜のに (cost/use)"],
  [43, "L43_sou_desu_visual", "〜そうです (visual conjecture)"],
  [43, "L43_ii_yosasou", "いい → よさそう"],
  [43, "L43_nai_nasasou", "ない → なさそう"],
  [43, "L43_te_kimasu", "〜て 来ます"],
  [44, "L44_sugiru", "〜すぎます"],
  [44, "L44_yasui_nikui", "〜やすい／にくい"],
  [44, "L44_ni_suru", "〜く／に します"],
  [45, "L45_baai_wa", "〜場合は"],
  [45, "L45_noni_even", "〜のに (even though)"],
  [46, "L46_tokoro", "〜ところです"],
  [46, "L46_hazudesu", "〜はずです"],
  [47, "L47_sou_desu_hearsay", "〜そうです (hearsay)"],
  [47, "L47_youdesu", "〜ようです"],
  [48, "L48_causative", "使役"],
  [48, "L48_sasete_itadake", "〜させて いただけませんか"],
  [49, "L49_sonkeigo", "尊敬語"],
  [50, "L50_kenjougo", "謙譲語"]
];

/* ------------------------------------------------------------------ */
/* Factories                                                           */
/* ------------------------------------------------------------------ */

function shuffleChoiceOrder(choices, seed) {
  const out = choices.slice();
  let s = seed || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  const correctAt = out.findIndex(c => c.correct);
  if (correctAt === 0) {
    const k = 1 + (s % (out.length - 1));
    const tmp = out[0];
    out[0] = out[k];
    out[k] = tmp;
  }
  return out;
}

function starShuffle(fragments, starAt, seed) {
  const n = fragments.length;
  const idx = fragments.map((_, i) => i);
  let s = (Number(seed) || 1) + starAt * 17;
  for (let i = n - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    const tmp = idx[i];
    idx[i] = idx[j];
    idx[j] = tmp;
  }
  const shuffled = idx.map(i => fragments[i]);
  const correctOrder = [];
  for (let slot = 0; slot < n; slot++) correctOrder[slot] = idx.indexOf(slot);
  return {
    shuffled,
    correctOrder,
    anchors: [correctOrder[starAt]]
  };
}

function makeCloze(lesson, family, i, stem, answer, traps, gloss, extra) {
  const id = CARD_IDS.authored(lesson, family, "cloze", i);
  const trapChoices = traps.map((t, idx) => ({
    id: `${id}:trap:${idx}`,
    text: t[0],
    correct: false,
    trapLesson: t[1],
    trapTag: family,
    microNote: t[2]
  }));
  const correct = {
    id: `${id}:ok`,
    text: answer,
    correct: true,
    trapLesson: null,
    trapTag: null,
    microNote: (extra && extra.correctNote) || familyMeta(family).note
  };
  const choices = shuffleChoiceOrder([correct, ...trapChoices], lesson * 17 + i);
  const notesByChoice = {};
  choices.forEach((c, idx) => { notesByChoice[idx] = c.microNote || ""; });
  return {
    id,
    cardId: id,
    lessonId: lesson,
    itemType: ITEM_TYPES.cloze,
    grammarFamilyTag: family,
    confusableWithLessons: confusableLessons(family, lesson),
    densityBand: densityBand(lesson),
    source: "authored",
    stem,
    sentence: stem,
    stemPlain: stripFurigana(stem),
    answer,
    choices,
    gloss,
    patternLabel: familyMeta(family).label,
    notesByChoice,
    microNotes: Object.fromEntries(
      [correct, ...trapChoices].map(c => [c.text, c.microNote])
    )
  };
}

function makeStar(lesson, family, i, fragments, starIndex, english, note) {
  const id = CARD_IDS.authored(lesson, family, "star", i);
  const starAt = starIndex == null ? 2 : starIndex;
  const ordered = fragments.slice();
  const shuffled = starShuffle(ordered, starAt, lesson * 31 + i);
  return {
    id,
    cardId: id,
    lessonId: lesson,
    itemType: ITEM_TYPES.star,
    grammarFamilyTag: family,
    confusableWithLessons: confusableLessons(family, lesson),
    densityBand: densityBand(lesson),
    source: "authored",
    frame: ["[ 1 ]", "[ 2 ]", "[ ★ ]", "[ 4 ]"],
    fragmentsCorrect: ordered,
    fragments: shuffled.shuffled,
    fragmentsPlain: shuffled.shuffled.map(stripFurigana),
    correctOrder: shuffled.correctOrder,
    starIndex: starAt,
    starSlot: starAt,
    starMustBe: ordered[starAt],
    anchors: shuffled.anchors,
    english,
    revealNote: note,
    patternLabel: familyMeta(family).label
  };
}

function makeSpoken(lesson, family, i, promptEn, register, hint, targetJp, situation) {
  const id = CARD_IDS.authored(lesson, family, "spoken", i);
  const reg = register === "plain" ? "plain" : "polite";
  const plain = stripFurigana(targetJp);
  return {
    id,
    cardId: id,
    lessonId: lesson,
    itemType: ITEM_TYPES.spoken,
    grammarFamilyTag: family,
    confusableWithLessons: confusableLessons(family, lesson),
    densityBand: densityBand(lesson),
    source: "authored",
    promptEn,
    situation: situation || promptEn,
    register: reg,
    registerBadge: REGISTERS[reg],
    grammarHint: hint,
    targetJp,
    answerJp: targetJp,
    targetPlain: plain,
    targetRuby: toRuby(targetJp),
    tts: plain,
    timerMs: 8000,
    hideHintWhenStabilityDays: 21,
    patternLabel: familyMeta(family).label
  };
}

function authoredItems() {
  const out = [];
  for (const row of AUTHORED_CLOZE) {
    out.push(makeCloze(row[0], row[1], row[2], row[3], row[4], row[5], row[6]));
  }
  for (const row of AUTHORED_STAR) {
    out.push(makeStar(row[0], row[1], row[2], row[3], row[4], row[5], row[6]));
  }
  for (const row of AUTHORED_SPOKEN) {
    out.push(makeSpoken(row[0], row[1], row[2], row[3], row[4], row[5], row[6], row[7]));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Inventory from MNN_LEGACY (vocab + derived grammar)                 */
/* ------------------------------------------------------------------ */

function vocabEntries(block, kind) {
  const list = block && Array.isArray(block[kind]) ? block[kind] : [];
  return list;
}

function makeVocabCard(n, kind, i, entry) {
  const kana = entry[0] || "";
  const kanji = entry[1] || "";
  const english = entry[2] || "";
  const keyFlag = !!entry[3];
  const id = kind === "p" ? CARD_IDS.proper(n, i) : CARD_IDS.vocab(n, i);
  return {
    id,
    cardId: id,
    lessonId: n,
    itemType: ITEM_TYPES.vocab,
    grammarFamilyTag: "vocab",
    confusableWithLessons: [],
    densityBand: densityBand(n),
    source: "vocab",
    slot: kind,
    index: i,
    kana,
    kanji,
    english,
    keyVocab: keyFlag,
    display: kanji ? `${kanji}{${kana}}` : kana,
    displayPlain: kanji || kana,
    promptEn: english,
    promptKana: kana,
    promptKanji: kanji
  };
}

function listVocabCards(bundle) {
  const out = [];
  const vocab = bundle.vocab || {};
  const keys = new Set([
    ...Object.keys(vocab),
    ...asArray(bundle.lessons).map(l => String(l.n))
  ]);
  for (const key of keys) {
    const n = Number(key);
    if (!Number.isFinite(n) || n < 1 || n > 50) continue;
    const block = tableAt(vocab, n);
    if (!block) continue;
    vocabEntries(block, "v").forEach((e, i) => out.push(makeVocabCard(n, "v", i, e)));
    vocabEntries(block, "p").forEach((e, i) => out.push(makeVocabCard(n, "p", i, e)));
  }
  return out.sort((a, b) => {
    if (a.lessonId !== b.lessonId) return a.lessonId - b.lessonId;
    const sa = a.slot === "v" ? 0 : 1;
    const sb = b.slot === "v" ? 0 : 1;
    if (sa !== sb) return sa - sb;
    return a.index - b.index;
  });
}

function tokensOf(jp) {
  return stripFurigana(jp)
    .replace(/[。！？!?]/g, "")
    .split(/\s+/)
    .filter(Boolean);
}

function tokensKeepRuby(jp) {
  return String(jp || "")
    .replace(/[。！？!?]/g, "")
    .split(/\s+/)
    .filter(Boolean);
}

function fourChunksFrom(jp) {
  const tok = tokensKeepRuby(jp);
  if (tok.length < 3) return null;
  if (tok.length === 3) return [tok[0], tok[1], tok[2], "。"];
  if (tok.length === 4) return tok;
  const n = tok.length;
  const a = tok.slice(0, Math.ceil(n / 4));
  const b = tok.slice(a.length, a.length + Math.ceil((n - a.length) / 3));
  const c = tok.slice(a.length + b.length, a.length + b.length + Math.ceil((n - a.length - b.length) / 2));
  const d = tok.slice(a.length + b.length + c.length);
  return [a, b, c, d].map(x => x.join(" "));
}

function blankLastPredicate(jp) {
  const raw = String(jp || "").trim();
  const parts = raw.split(/\s+/);
  if (parts.length < 2) {
    return { stem: "＿＿", answer: stripFurigana(raw) };
  }
  const take = parts.length >= 4 ? 2 : 1;
  const answer = stripFurigana(parts.slice(-take).join(" ").replace(/[。]$/, ""));
  const stem = parts.slice(0, -take).join(" ") + " ＿＿。";
  return { stem, answer };
}

const JUNK_EN = /^(is |bank employee is |ladies and gentlemen|teacher is |student is |engineer is |medical doctor is |company employee is |employee of)/i;

function isQualityPair(en, jp) {
  if (!en || !jp) return false;
  if (JUNK_EN.test(en.trim())) return false;
  if (en.length < 8 || stripFurigana(jp).length < 4) return false;
  return true;
}

function distractorsFor(family, lesson, answer, pool) {
  const fam = familyMeta(family);
  const notes = {
    conjecture: "Sibling in the そう / よう / でしょう family — check attachment (ます-stem vs plain) and whose eyes the judgement is from.",
    hearsay: "Hearsay needs a source and the plain form; visual そう drops い/な and does not keep だ.",
    purpose: "ように = non-volitional goal; ために = volitional goal; に 行きます = motion only; のに = cost/use.",
    giving_receiving: "Check rank: くれる vs くださる, もらう vs いただく, あげる vs やる, and whether the giver is が or に.",
    conditional: "と automatic · たら if/when · ば general · なら topic · 場合は contingency.",
    concessive: "ても is hypothetical even-if; のに is even-though about a real (often annoying) fact.",
    reason: "て-cause cannot take a volitional follow-up; ので is softer than から before a request.",
    aspect: "ている vs てある vs ておく vs てしまう vs てくる vs ところ — state vs preparation vs regret vs stage.",
    change: "なる happens; する makes it so; ようになる is a change of ability/habit.",
    request: "てください < てくださいませんか < ていただけませんか. Causative ていただけませんか means 'let me'.",
    advice: "Ask with たら いいですか; give with たほうがいい; ば いいですか is L35 instructions.",
    potential: "Potential verb takes が. 見える/聞こえる is not the potential of 見る/聞く.",
    default: fam.note
  };
  const note = notes[family] || notes.default;
  const uniq = [];
  const seen = new Set([answer]);
  for (const p of pool) {
    const t = stripFurigana(p);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    uniq.push(t);
    if (uniq.length >= 3) break;
  }
  const fallback = {
    conjecture: ["そうです", "ようです", "でしょう"],
    hearsay: ["だそうです", "のようです", "と言っていました"],
    purpose: ["ために", "ように", "のに"],
    giving_receiving: ["くれました", "くださいました", "いただきました"],
    conditional: ["たら", "ば", "と", "なら"],
    concessive: ["のに", "ても", "でも"],
    reason: ["から", "ので", "て"],
    aspect: ["て います", "て あります", "て おきます"],
    change: ["なります", "します", "ように なります"],
    request: ["て ください", "て くださいませんか", "て いただけませんか"],
    advice: ["た ほうが いいです", "たら いいですか", "ば いいですか"],
    potential: ["できます", "見えます", "られます"],
    volition: ["つもりです", "予定です", "しようと 思っています"],
    excess: ["すぎます", "やすいです", "に します"],
    keigo: ["いらっしゃいます", "いたします", "でございます"],
    causative: ["させます", "されます", "させて いただけませんか"],
    explanatory: ["んです", "んですから", "からです"],
    embedded_question: ["か", "か どうか", "と"],
    nominalizer: ["の", "こと", "ところ"],
    obligation: ["なければなりません", "なくても いいです", "ては いけません"],
    simultaneous: ["ながら", "て、", "し、"],
    passive: ["られます", "されます", "て くれます"],
    vocab: ["です", "ます", "ました"]
  };
  const fb = fallback[family] || fallback.vocab;
  for (const t of fb) {
    if (uniq.length >= 3) break;
    if (!seen.has(t) && t !== answer) {
      seen.add(t);
      uniq.push(t);
    }
  }
  const trapLesson = (fam.lessons || []).find(n => n !== lesson) || lesson;
  return uniq.slice(0, 3).map(text => [text, trapLesson, note]);
}

function derivedFromContent(bundle) {
  const out = [];
  const content = bundle.content || {};
  for (let n = 1; n <= 50; n++) {
    const block = tableAt(content, n);
    const points = block && Array.isArray(block.points) ? block.points : [];
    points.forEach((pt, pi) => {
      const family = familyForPoint(n, pi, pt.pattern, pt.short);
      const examples = Array.isArray(pt.examples) ? pt.examples : [];
      const drills = Array.isArray(pt.drills) ? pt.drills : [];
      const pairs = [];
      examples.forEach((ex, ei) => {
        if (ex && ex[0] && ex[1]) pairs.push({ en: ex[1], jp: ex[0], src: "example", idx: ei, drillIndex: null });
      });
      drills.forEach((d, di) => {
        if (!isQualityPair(d[0], d[1])) return;
        pairs.push({ en: d[0], jp: d[1], src: "drill", idx: di, drillIndex: di, drillId: CARD_IDS.drill(n, pi, di) });
      });

      const clozeCap = densityBand(n) === "coverage" ? 1 : densityBand(n) === "priority" ? 2 : 3;
      const starCap = densityBand(n) === "coverage" ? 1 : 2;
      const spokenCap = densityBand(n) === "coverage" ? 1 : densityBand(n) === "priority" ? 2 : 3;

      let clozeI = 0;
      let starI = 0;
      let spokenI = 0;
      const answerPool = pairs.map(p => blankLastPredicate(p.jp).answer);

      for (const pair of pairs) {
        if (clozeI >= clozeCap && starI >= starCap && spokenI >= spokenCap) break;
        const jp = pair.jp;
        const en = pair.en;
        if (clozeI < clozeCap) {
          const { stem, answer } = blankLastPredicate(jp);
          if (answer && stem.includes("＿＿")) {
            const traps = distractorsFor(family, n, answer, answerPool.filter(a => a !== answer));
            const item = makeCloze(n, family, 100 + pi * 10 + clozeI, stem, answer, traps, en);
            item.id = CARD_IDS.derived(n, pi, "cloze", clozeI);
            item.cardId = item.id;
            item.source = "content-derived";
            item.contentPoint = pi;
            item.pattern = pt.pattern;
            item.short = pt.short;
            item.formation = pt.formation;
            if (pair.drillId) item.sourceDrillId = pair.drillId;
            out.push(item);
            clozeI += 1;
          }
        }
        if (starI < starCap) {
          const chunks = fourChunksFrom(jp);
          if (chunks) {
            const item = makeStar(n, family, 100 + pi * 10 + starI, chunks, 2, en, pt.short || familyMeta(family).note);
            item.id = CARD_IDS.derived(n, pi, "star", starI);
            item.cardId = item.id;
            item.source = "content-derived";
            item.contentPoint = pi;
            item.pattern = pt.pattern;
            if (pair.drillId) item.sourceDrillId = pair.drillId;
            out.push(item);
            starI += 1;
          }
        }
        if (spokenI < spokenCap) {
          const plain = /[だよね]$/.test(stripFurigana(jp)) && !/です|ます/.test(stripFurigana(jp));
          const item = makeSpoken(
            n,
            family,
            100 + pi * 10 + spokenI,
            en,
            plain ? "plain" : "polite",
            stripFurigana(pt.pattern || pt.short || ""),
            jp,
            en
          );
          item.id = CARD_IDS.derived(n, pi, "spoken", spokenI);
          item.cardId = item.id;
          item.source = "content-derived";
          item.contentPoint = pi;
          item.pattern = pt.pattern;
          if (pair.drillId) item.sourceDrillId = pair.drillId;
          out.push(item);
          spokenI += 1;
        }
      }
    });
  }
  return out;
}

const SPRINT_DISTRACTORS = {
  ta: ["た", "て", "った", "んだ"],
  nai: ["ない", "ません", "なく", "ぬ"],
  potential: ["られる", "できる", "させる", "える"],
  volitional: ["よう", "ましょう", "たい", "う"],
  passive: ["られる", "させる", "できる", "ている"],
  causative: ["させる", "られる", "できる", "てみる"]
};

function sprintChoices(answer, formId) {
  const pool = SPRINT_DISTRACTORS[formId] || ["ます", "ました", "て", "ない"];
  const out = [answer];
  for (const p of pool) {
    if (out.length >= 4) break;
    if (!out.includes(p)) out.push(p);
  }
  while (out.length < 4) out.push(out[0] + "う");
  return shuffleChoiceOrder(out.map((text, i) => ({ text, correct: i === 0 })), 9).map(c => c.text);
}

function verbSprintItems(bundle) {
  const forms = bundle.verbForms || [];
  const seeds = forms.map((f, i) => ({
    id: `verb:sprint:${f.id || i}`,
    cardId: `verb:sprint:${f.id || i}`,
    lessonId: Number(f.n) || 0,
    itemType: ITEM_TYPES.verbSprint,
    grammarFamilyTag: f.keigo ? "keigo" : f.id === "potential" ? "potential" : f.id === "causative" ? "causative" : f.id === "passive" ? "passive" : "volition",
    confusableWithLessons: [],
    densityBand: densityBand(f.n),
    source: "verb-forms",
    formId: f.id,
    label: f.label,
    jp: f.jp,
    polite: !!f.polite,
    keigo: !!f.keigo,
    promptEn: `Produce the ${f.label} (${f.jp}).`,
    timerMs: 60000
  }));
  if (!forms.length) return seeds;
  const warm = {
    id: "verb:sprint:warm",
    cardId: "verb:sprint:warm",
    lessonId: 38,
    itemType: ITEM_TYPES.verbSprint,
    grammarFamilyTag: "volition",
    confusableWithLessons: [],
    densityBand: "priority",
    source: "verb-forms",
    durationMs: 60000,
    items: forms.slice(0, 12).map(f => ({
      prompt: f.jp,
      formLabel: f.label,
      answer: f.jp,
      choices: sprintChoices(f.jp, f.id)
    }))
  };
  return [...seeds, warm];
}

/* ------------------------------------------------------------------ */
/* Merge / index                                                       */
/* ------------------------------------------------------------------ */

let _cache = null;
let _byId = null;

function buildAll() {
  const bundle = getLegacyBundle();
  const vocab = listVocabCards(bundle);
  const authored = authoredItems();
  const derived = bundle.ready ? derivedFromContent(bundle) : [];
  const verbs = verbSprintItems(bundle);
  const authoredIds = new Set(authored.map(x => `${x.lessonId}|${x.itemType}|${x.grammarFamilyTag}`));
  const derivedKept = derived.filter(d => {
    if (d.densityBand === "focus" || d.densityBand === "high") {
      const key = `${d.lessonId}|${d.itemType}|${d.grammarFamilyTag}`;
      if (authoredIds.has(key) && d.itemType !== ITEM_TYPES.vocab) {
        return false;
      }
    }
    return true;
  });
  const items = [...vocab, ...authored, ...derivedKept, ...verbs];
  const byId = new Map();
  for (const it of items) byId.set(it.id, it);
  return { bundle, items, byId, vocab, authored, derived: derivedKept, verbs };
}

export function rebuildInventory() {
  _cache = buildAll();
  _byId = _cache.byId;
  return _cache;
}

function ensure() {
  if (!_cache) rebuildInventory();
  return _cache;
}

export function listInventory(filter) {
  const { items } = ensure();
  if (!filter) return items.slice();
  return items.filter(it => {
    if (filter.lessonId != null && it.lessonId !== Number(filter.lessonId)) return false;
    if (filter.itemType && it.itemType !== filter.itemType) return false;
    if (filter.family && it.grammarFamilyTag !== filter.family) return false;
    if (filter.source && it.source !== filter.source) return false;
    if (filter.band && it.densityBand !== filter.band) return false;
    if (filter.upTo != null && it.lessonId > Number(filter.upTo)) return false;
    if (filter.from != null && it.lessonId < Number(filter.from)) return false;
    return true;
  });
}

export function getItemById(id) {
  ensure();
  return _byId.get(id) || null;
}

export function listByLesson(n) {
  return listInventory({ lessonId: n });
}

export function listByType(itemType) {
  return listInventory({ itemType });
}

export function listVocab(n) {
  const f = { itemType: ITEM_TYPES.vocab };
  if (n != null) f.lessonId = n;
  return listInventory(f);
}

export function listCloze(n) {
  const f = { itemType: ITEM_TYPES.cloze };
  if (n != null) f.lessonId = n;
  return listInventory(f);
}

export function listStarScrambles(n) {
  const f = { itemType: ITEM_TYPES.star };
  if (n != null) f.lessonId = n;
  return listInventory(f);
}

export function listSpoken(n) {
  const f = { itemType: ITEM_TYPES.spoken };
  if (n != null) f.lessonId = n;
  return listInventory(f);
}

export function listVerbSprint() {
  return listInventory({ itemType: ITEM_TYPES.verbSprint });
}

export function getSiblingFamily(tag) {
  const fam = familyMeta(tag);
  return {
    ...fam,
    items: listInventory({ family: tag }).filter(it => it.itemType !== ITEM_TYPES.vocab)
  };
}

export function getConfusableItems(item) {
  if (!item) return [];
  const lessons = new Set(item.confusableWithLessons || []);
  return listInventory({ family: item.grammarFamilyTag }).filter(
    it => it.id !== item.id && (lessons.has(it.lessonId) || it.lessonId === item.lessonId)
  );
}

export function isGenericVocabNote(note) {
  return String(note || "").trim() === VOCAB_FALLBACK_NOTE;
}

export function meaningContrastNote(chosen, target, extras) {
  const x = extras || {};
  const chosenBit = x.chosenMeaning
    ? `「${chosen}」 (${x.chosenMeaning})`
    : `「${chosen}」`;
  const targetBit = x.targetMeaning
    ? `「${target}」 (${x.targetMeaning})`
    : `「${target}」`;
  return `Chose ${chosenBit}. Target is ${targetBit}.`;
}

function choiceMeaning(choice) {
  if (!choice || typeof choice !== "object") return "";
  return choice.english || choice.gloss || choice.meaning || choice.en || "";
}

export function getContrastiveNote(item, chosenText) {
  if (!item || item.itemType !== ITEM_TYPES.cloze) return null;
  const choices = item.choices || [];
  const choice = choices.find(c => c.text === chosenText);
  const correctChoice = choices.find(c => c.correct);
  const target = item.answer || (correctChoice && correctChoice.text) || "";
  let note = "";
  if (item.microNotes && item.microNotes[chosenText]) {
    note = item.microNotes[chosenText];
  } else if (choice && choice.microNote) {
    note = choice.microNote;
  } else {
    note = familyMeta(item.grammarFamilyTag).note;
  }
  const vocabish = item.grammarFamilyTag === "vocab" || isGenericVocabNote(note);
  if (vocabish && chosenText !== target) {
    note = meaningContrastNote(chosenText, target, {
      chosenMeaning: choiceMeaning(choice),
      targetMeaning: item.gloss || choiceMeaning(correctChoice)
    });
  }
  return {
    chosen: chosenText,
    correct: chosenText === target || !!(choice && choice.correct),
    note
  };
}

export function vocabToSpoken(card, register) {
  if (!card || card.itemType !== ITEM_TYPES.vocab) return null;
  const reg = register === "plain" ? "plain" : "polite";
  const jp = card.kanji ? `${card.kanji}{${card.kana}}` : card.kana;
  return makeSpoken(
    card.lessonId,
    "vocab",
    `v-${card.slot}-${card.index}`,
    `Say: ${card.english}`,
    reg,
    "vocab reading",
    jp,
    `Lesson ${card.lessonId} ${card.keyVocab ? "key vocab" : "vocab"}`
  );
}

export function listSpokenPatterns(lessonId) {
  const rows = lessonId == null
    ? SPOKEN_PATTERN_DEFS
    : SPOKEN_PATTERN_DEFS.filter(r => r[0] === Number(lessonId));
  return rows.map(([lesson, patternId, label]) => ({
    lessonId: lesson,
    patternId,
    label,
    verifiedWithTutor: false,
    verifiedAtIso: null
  }));
}

export function listForFullRunSeeds(opts) {
  const currentLesson = Number((opts && opts.currentLesson) || FOCUS_LESSON);
  const cyclePhase = (opts && opts.cyclePhase) || "p1_mechanics";
  const types = CYCLE_PHASE_TYPES[cyclePhase] || CYCLE_PHASE_TYPES.p1_mechanics;
  const all = listInventory();
  const reviewPool = all.filter(it =>
    it.lessonId >= 1 && it.lessonId < currentLesson && it.itemType !== ITEM_TYPES.verbSprint
  );
  const currentPool = all.filter(it =>
    it.lessonId === currentLesson && types.includes(it.itemType)
  );
  return {
    currentLesson,
    cyclePhase,
    phaseTypes: types,
    reviewPool,
    currentPool,
    authoredPreferred: all.filter(it => it.source === "authored" && it.lessonId === currentLesson)
  };
}

export function toFsrsSeed(item) {
  if (!item) return null;
  return {
    cardId: item.cardId || item.id,
    lessonId: item.lessonId,
    itemType: item.itemType,
    grammarFamilyTag: item.grammarFamilyTag,
    confusableWithLessons: item.confusableWithLessons || [],
    source: item.source,
    densityBand: item.densityBand
  };
}

/** Worker 3 startSession() shape (cloze/star/spoken/verb_sprint). */
export function toDrillCard(item) {
  if (!item) return null;
  if (item.itemType === ITEM_TYPES.vocab) return vocabToSpoken(item, "polite");
  return item;
}

/** Katakana no-orphan wrap for #/mastery Japanese examples (Bugfix #4). */
export function formatJapaneseNoOrphan(text = "") {
  return String(text).replace(
    /([\u30A0-\u30FFー・]+(?:です|ます|さん|ちゃん|くん|じん)?)/g,
    '<span class="jp-nowrap">$1</span>'
  );
}

export function toFuriganaCard(item) {
  if (!item) return null;
  const jp = item.answerJp || item.sentence || item.targetJp || "";
  if (!jp || !/\{[^}]+\}/.test(String(jp))) return null;
  const lessonId = Number(item.lessonId);
  if (!Number.isFinite(lessonId) || lessonId < 1 || lessonId > 42) return null;
  return {
    ...item,
    itemType: "furigana",
    drillType: "furigana",
    sentence: jp,
    meaningEn: item.promptEn || item.english || item.gloss || item.meaningEn || "",
    answerJp: jp,
    id: item.id || item.cardId,
    cardId: item.cardId || item.id
  };
}

/** Highest-priority L1–42 ruby sentence for Smart Furigana cold-start. */
export function findFuriganaSeed(currentLesson) {
  const cap = Math.min(Math.max(1, Number(currentLesson) || FOCUS_LESSON), 42);
  for (let n = cap; n >= 1; n--) {
    const pools = [].concat(listSpoken(n) || [], listCloze(n) || []);
    for (const it of pools) {
      const card = toFuriganaCard(it);
      if (card) return card;
    }
  }
  return null;
}

export function listDrillQueue(filter) {
  const types = new Set([
    ITEM_TYPES.cloze,
    ITEM_TYPES.star,
    ITEM_TYPES.spoken,
    ITEM_TYPES.verbSprint
  ]);
  return listInventory(filter).filter(it => types.has(it.itemType));
}

export function listFsrsSeeds(filter) {
  return listInventory(filter).map(toFsrsSeed);
}

function countBy(items, keyFn) {
  const m = {};
  for (const it of items) {
    const k = keyFn(it);
    m[k] = (m[k] || 0) + 1;
  }
  return m;
}

export function getCoverage() {
  const { items, bundle, vocab, authored, derived, verbs } = ensure();
  const byLesson = {};
  for (let n = 1; n <= 50; n++) {
    const L = items.filter(it => it.lessonId === n);
    byLesson[n] = {
      band: densityBand(n),
      vocab: L.filter(i => i.itemType === ITEM_TYPES.vocab && i.slot === "v").length,
      proper: L.filter(i => i.itemType === ITEM_TYPES.vocab && i.slot === "p").length,
      cloze: L.filter(i => i.itemType === ITEM_TYPES.cloze).length,
      star: L.filter(i => i.itemType === ITEM_TYPES.star).length,
      spoken: L.filter(i => i.itemType === ITEM_TYPES.spoken).length,
      authored: L.filter(i => i.source === "authored").length
    };
  }
  return {
    adapterVersion: ADAPTER_VERSION,
    legacyReady: !!bundle.ready,
    lessons: asArray(bundle.lessons).length,
    totals: {
      items: items.length,
      vocab: vocab.length,
      authored: authored.length,
      derived: derived.length,
      verbSprint: verbs.length,
      cloze: items.filter(i => i.itemType === ITEM_TYPES.cloze).length,
      star: items.filter(i => i.itemType === ITEM_TYPES.star).length,
      spoken: items.filter(i => i.itemType === ITEM_TYPES.spoken).length
    },
    byType: countBy(items, i => i.itemType),
    bySource: countBy(items, i => i.source),
    byBand: countBy(items, i => i.densityBand),
    byFamily: countBy(items.filter(i => i.itemType !== ITEM_TYPES.vocab), i => i.grammarFamilyTag),
    byLesson,
    focus: byLesson[FOCUS_LESSON],
    priorityLessons: PRIORITY_RANGE,
    highDensity: HIGH_DENSITY_RANGE,
    cardIdContract: {
      vocab: "{n}:v:{i}",
      proper: "{n}:p:{i}",
      legacyDrill: "{n}:{pointIndex}:{drillIndex}",
      derived: "{n}:g:{pointIndex}:{kind}:{i}",
      authored: "{n}:x:{family}:{kind}:{i}"
    }
  };
}

export const api = {
  ADAPTER_VERSION,
  FOCUS_LESSON,
  ITEM_TYPES,
  REGISTERS,
  CARD_IDS,
  GRAMMAR_FAMILIES,
  CYCLE_PHASE_TYPES,
  stripFurigana,
  parseFuriganaParts,
  toRuby,
  VOCAB_FALLBACK_NOTE,
  isGenericVocabNote,
  meaningContrastNote,
  shouldHideFurigana,
  densityBand,
  getLegacyBundle,
  familyForPoint,
  familyMeta,
  rebuildInventory,
  listInventory,
  getItemById,
  listByLesson,
  listByType,
  listVocab,
  listCloze,
  listStarScrambles,
  listSpoken,
  listVerbSprint,
  getSiblingFamily,
  getConfusableItems,
  getContrastiveNote,
  vocabToSpoken,
  listSpokenPatterns,
  listForFullRunSeeds,
  toFsrsSeed,
  listFsrsSeeds,
  toDrillCard,
  toFuriganaCard,
  findFuriganaSeed,
  formatJapaneseNoOrphan,
  listDrillQueue,
  getCoverage
};

if (typeof window !== "undefined") {
  window.MNN_CONTENT_ADAPTER = api;
}

export default api;
