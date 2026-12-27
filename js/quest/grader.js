/**
 * Kotoba Quest grader — romaji, kana/kanji normalize, mora graze, keigo traps,
 * and calculateTurnOutcome (5s crit / 8s overtime watchlist / FSRS 1–4).
 */

export const CRIT_MS = 5000;
export const OVERTIME_MS = 8000;
export const FSRS_RATING = Object.freeze({ Again: 1, Hard: 2, Good: 3, Easy: 4 });

const JA_PUNCT = /[\s\u3000。、．，,.!?！？・「」『』（）()[\]【】…‥ーｰ~～'"“”‘’]/g;

/** Longest-first kanji→kana folds for shipped lemmas (行く→いって, etc.). */
const KANJI_FOLDS = [
  ["行って来ます", "いってきます"], ["いらっしゃいます", "いらっしゃいます"],
  ["行かなかった", "いかなかった"], ["食べなかった", "たべなかった"],
  ["よさそうです", "よさそうです"], ["ではありません", "ではありません"],
  ["行って", "いって"], ["行きます", "いきます"], ["行きたい", "いきたい"],
  ["行きそう", "いきそう"], ["行かない", "いかない"], ["行ったら", "いったら"],
  ["行った", "いった"], ["行こう", "いこう"], ["行けば", "いけば"],
  ["行ける", "いける"], ["行く", "いく"],
  ["来ます", "きます"], ["来て", "きて"], ["来た", "きた"], ["来ない", "こない"],
  ["降りそう", "ふりそう"], ["降ります", "ふります"],
  ["良さそう", "よさそう"], ["よさそう", "よさそう"],
  ["学生", "がくせい"], ["先生", "せんせい"], ["辞書", "じしょ"],
  ["参ります", "まいります"], ["参り", "まいり"]
];

const ROMAJI_TABLE = [
  ["kya", "きゃ"], ["kyu", "きゅ"], ["kyo", "きょ"],
  ["gya", "ぎゃ"], ["gyu", "ぎゅ"], ["gyo", "ぎょ"],
  ["sha", "しゃ"], ["shu", "しゅ"], ["sho", "しょ"],
  ["sya", "しゃ"], ["syu", "しゅ"], ["syo", "しょ"],
  ["ja", "じゃ"], ["ju", "じゅ"], ["jo", "じょ"],
  ["jya", "じゃ"], ["jyu", "じゅ"], ["jyo", "じょ"],
  ["cha", "ちゃ"], ["chu", "ちゅ"], ["cho", "ちょ"],
  ["tya", "ちゃ"], ["tyu", "ちゅ"], ["tyo", "ちょ"],
  ["nya", "にゃ"], ["nyu", "にゅ"], ["nyo", "にょ"],
  ["hya", "ひゃ"], ["hyu", "ひゅ"], ["hyo", "ひょ"],
  ["bya", "びゃ"], ["byu", "びゅ"], ["byo", "びょ"],
  ["pya", "ぴゃ"], ["pyu", "ぴゅ"], ["pyo", "ぴょ"],
  ["mya", "みゃ"], ["myu", "みゅ"], ["myo", "みょ"],
  ["rya", "りゃ"], ["ryu", "りゅ"], ["ryo", "りょ"],
  ["shi", "し"], ["chi", "ち"], ["tsu", "つ"], ["fu", "ふ"],
  ["ji", "じ"], ["zi", "じ"], ["ti", "ち"], ["tu", "つ"], ["hu", "ふ"], ["si", "し"],
  ["ka", "か"], ["ki", "き"], ["ku", "く"], ["ke", "け"], ["ko", "こ"],
  ["ga", "が"], ["gi", "ぎ"], ["gu", "ぐ"], ["ge", "げ"], ["go", "ご"],
  ["sa", "さ"], ["su", "す"], ["se", "せ"], ["so", "そ"],
  ["za", "ざ"], ["zu", "ず"], ["ze", "ぜ"], ["zo", "ぞ"],
  ["ta", "た"], ["te", "て"], ["to", "と"],
  ["da", "だ"], ["di", "ぢ"], ["du", "づ"], ["de", "で"], ["do", "ど"],
  ["na", "な"], ["ni", "に"], ["nu", "ぬ"], ["ne", "ね"], ["no", "の"],
  ["ha", "は"], ["hi", "ひ"], ["he", "へ"], ["ho", "ほ"],
  ["ba", "ば"], ["bi", "び"], ["bu", "ぶ"], ["be", "べ"], ["bo", "ぼ"],
  ["pa", "ぱ"], ["pi", "ぴ"], ["pu", "ぷ"], ["pe", "ぺ"], ["po", "ぽ"],
  ["ma", "ま"], ["mi", "み"], ["mu", "む"], ["me", "め"], ["mo", "も"],
  ["ya", "や"], ["yu", "ゆ"], ["yo", "よ"],
  ["ra", "ら"], ["ri", "り"], ["ru", "る"], ["re", "れ"], ["ro", "ろ"],
  ["wa", "わ"], ["wo", "を"], ["vu", "ゔ"],
  ["a", "あ"], ["i", "い"], ["u", "う"], ["e", "え"], ["o", "お"],
  ["n", "ん"]
];

const YOUON_Y = new Set(["ya", "yu", "yo"]);

export function romajiToHiragana(input) {
  const raw = String(input == null ? "" : input);
  let s = raw.toLowerCase().replace(/ō/g, "ou").replace(/ū/g, "uu").replace(/ā/g, "aa").replace(/ē/g, "ee").replace(/ī/g, "ii");
  let out = "";
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "'" || ch === "-") { i += 1; continue; }
    if (!/[a-z]/.test(ch)) {
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "n") {
      const nxt = s[i + 1] || "";
      if (nxt === "'" || nxt === "’") {
        out += "ん";
        i += 2;
        continue;
      }
      if (nxt === "n") {
        const after = s[i + 2] || "";
        if ("aiueo".includes(after)) {
          out += "ん";
          i += 1;
          continue;
        }
        out += "ん";
        i += 2;
        continue;
      }
      if (nxt && !"aiueoyn'’".includes(nxt)) {
        out += "ん";
        i += 1;
        continue;
      }
      if (!nxt) {
        out += "ん";
        i += 1;
        continue;
      }
    }
    if (ch === s[i + 1] && /[bcdfghjklmpqrstvwxyz]/.test(ch) && ch !== "n") {
      const pair = ch + (s[i + 2] || "");
      const youon = YOUON_Y.has((s[i + 1] || "") + (s[i + 2] || ""));
      if (!youon) {
        out += "っ";
        i += 1;
        continue;
      }
      void pair;
    }
    let matched = false;
    for (const [roma, hira] of ROMAJI_TABLE) {
      if (s.startsWith(roma, i)) {
        out += hira;
        i += roma.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      out += ch;
      i += 1;
    }
  }
  return out;
}

export function katakanaToHiragana(s) {
  return String(s == null ? "" : s).replace(/[\u30a1-\u30f6]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

export function toMoras(hira) {
  const s = String(hira || "");
  const out = [];
  const small = "ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ";
  for (let i = 0; i < s.length; i++) {
    const cur = s[i];
    const nxt = s[i + 1] || "";
    if (nxt && small.includes(nxt)) {
      out.push(cur + nxt);
      i += 1;
    } else {
      out.push(cur);
    }
  }
  return out;
}

function moraDistance(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function stripFuriganaBraces(s) {
  return String(s == null ? "" : s)
    .replace(/\{([^}]+)\}/g, "")
    .replace(/[|｜]/g, "");
}

export function normalizeJapanese(input) {
  let s = stripFuriganaBraces(input);
  if (typeof s.normalize === "function") s = s.normalize("NFKC");
  s = katakanaToHiragana(s);
  if (/[a-zA-Z]/.test(s)) s = romajiToHiragana(s);
  for (const [kanji, kana] of KANJI_FOLDS) s = s.split(kanji).join(kana);
  s = s.replace(JA_PUNCT, "");
  s = s.replace(/じゃありませんでした/g, "ではありませんでした");
  s = s.replace(/じゃありません/g, "ではありません");
  s = s.replace(/じゃないです/g, "ではないです");
  return s;
}

function isKeigoContext(opts = {}) {
  if (opts.keigo === true) return true;
  const lesson = Number(opts.lessonId);
  if (lesson === 49 || lesson === 50) return true;
  const family = String(opts.family || opts.grammarFamilyTag || "");
  return /keigo|honorific|humble|尊敬|謙譲/i.test(family);
}

/**
 * Grade a produced Japanese string against accept[] / expected.
 * 1-mora graze unless L49/50 keigo, which is always a hard miss on mismatch.
 */
export function gradeJapaneseAnswer(raw, expected, opts = {}) {
  const got = normalizeJapanese(raw);
  const primary = Array.isArray(expected) ? expected[0] : expected;
  const want = normalizeJapanese(primary);
  const accept = [];
  if (Array.isArray(expected)) accept.push(...expected);
  if (Array.isArray(opts.accept)) accept.push(...opts.accept);
  if (primary != null) accept.unshift(primary);
  const targets = [...new Set(accept.map(normalizeJapanese).filter(Boolean))];

  if (targets.includes(got)) {
    return { kind: "exact", got, want, targets };
  }

  const keigo = isKeigoContext(opts);
  const gotMoras = toMoras(got);
  let graze = false;
  for (const t of targets) {
    if (moraDistance(gotMoras, toMoras(t)) === 1) {
      graze = true;
      break;
    }
  }

  if (keigo) {
    return { kind: "hard_miss", got, want, targets, keigo: true };
  }
  if (graze) {
    return { kind: "graze", got, want, targets };
  }
  return { kind: "miss", got, want, targets };
}

/**
 * Exact GDD formula:
 *   miss / hard_miss → FSRS 1
 *   graze           → FSRS 2
 *   exact ≤ 5s      → crit, FSRS 4
 *   exact ≤ 8s      → FSRS 3
 *   exact  > 8s     → FSRS 2 + naoWatchlist
 */
export function calculateTurnOutcome({ grade, responseMs } = {}) {
  const kind = (grade && grade.kind) || "miss";
  const ms = Math.max(0, Number(responseMs) || 0);
  const overtime = ms > OVERTIME_MS;
  const critWindow = ms <= CRIT_MS;

  if (kind === "miss" || kind === "hard_miss") {
    return {
      kind,
      hit: false,
      graze: false,
      crit: false,
      overtime,
      watchlist: overtime,
      fsrsRating: FSRS_RATING.Again,
      damageMult: 0,
      responseMs: ms
    };
  }
  if (kind === "graze") {
    return {
      kind,
      hit: true,
      graze: true,
      crit: false,
      overtime,
      watchlist: overtime,
      fsrsRating: FSRS_RATING.Hard,
      damageMult: 0.5,
      responseMs: ms
    };
  }
  if (critWindow) {
    return {
      kind: "exact",
      hit: true,
      graze: false,
      crit: true,
      overtime: false,
      watchlist: false,
      fsrsRating: FSRS_RATING.Easy,
      damageMult: 1.5,
      responseMs: ms
    };
  }
  if (!overtime) {
    return {
      kind: "exact",
      hit: true,
      graze: false,
      crit: false,
      overtime: false,
      watchlist: false,
      fsrsRating: FSRS_RATING.Good,
      damageMult: 1,
      responseMs: ms
    };
  }
  return {
    kind: "exact",
    hit: true,
    graze: false,
    crit: false,
    overtime: true,
    watchlist: true,
    fsrsRating: FSRS_RATING.Hard,
    damageMult: 0.75,
    responseMs: ms
  };
}

export default {
  romajiToHiragana,
  normalizeJapanese,
  gradeJapaneseAnswer,
  calculateTurnOutcome,
  toMoras,
  katakanaToHiragana,
  CRIT_MS,
  OVERTIME_MS,
  FSRS_RATING
};
