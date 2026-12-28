/**
 * Procedural 16-bit SNES pixel atlas for Kotoba Quest.
 * 5-tone ramps, 16×16 tiles, 16×24 chibis, 32×32 props, 64/96 battle sprites.
 * Optional overrides: assets/quest/tileset.png, assets/quest/sprites.png.
 */
export const TILE = 16;
export const CHIBI_W = 16;
export const CHIBI_H = 24;
export const PROP = 32;

/** shadow, dark, mid, light, highlight — SNES 15-bit friendly */
export const RAMPS = Object.freeze({
  grass: Object.freeze(["#143818", "#2a6824", "#4a9a3c", "#7ed05a", "#d0f090"]),
  cobble: Object.freeze(["#2c2018", "#584838", "#8a7460", "#c4b090", "#ece0c8"]),
  kawara: Object.freeze(["#3a0c0c", "#7a1818", "#c43028", "#e86840", "#f0c080"]),
  kawaraAo: Object.freeze(["#0c1838", "#183068", "#2a58a0", "#5890d0", "#b8d8f0"]),
  plaster: Object.freeze(["#4a4034", "#7a7060", "#c8bca0", "#e8dcc4", "#f8f0dc"]),
  timber: Object.freeze(["#241810", "#4a3018", "#7a4c28", "#b07840", "#e0b070"]),
  water: Object.freeze(["#0c2038", "#184878", "#2a78b8", "#58b4dc", "#d0f0f8"]),
  leaf: Object.freeze(["#0c2810", "#1c5820", "#348838", "#58c050", "#c0e878"]),
  maple: Object.freeze(["#401008", "#802010", "#c04018", "#e07830", "#f0c070"]),
  skin: Object.freeze(["#5a3020", "#a06040", "#e09870", "#f0c8a8", "#fff0e0"]),
  hair: Object.freeze(["#18100c", "#3a2418", "#6a4030", "#a07050", "#e0b890"]),
  gold: Object.freeze(["#403010", "#8a6810", "#d4a018", "#f0d050", "#fff0a8"]),
  ink: Object.freeze(["#08080c", "#181820", "#3a3a48", "#8a8a9a", "#d8d8e0"]),
  vermillion: Object.freeze(["#480808", "#901010", "#d43020", "#f07840", "#f8d090"]),
  slate: Object.freeze(["#181820", "#303848", "#586070", "#8a98a8", "#d0d8e0"]),
  slime: Object.freeze(["#083060", "#1050a0", "#2080e0", "#58b8f0", "#d0f0ff"]),
  steel: Object.freeze(["#181c24", "#3a4450", "#687888", "#a0b0c0", "#e0e8f0"]),
  griffin: Object.freeze(["#3a2810", "#6a4820", "#b07830", "#e0b060", "#f8e8c0"]),
  storm: Object.freeze(["#101028", "#282860", "#4848a0", "#7878d8", "#c8c8f8"]),
  night: Object.freeze(["#080c18", "#101828", "#203040", "#486078", "#88a0b8"]),
  tatami: Object.freeze(["#3a3010", "#6a5820", "#a09040", "#c8bc70", "#e8e0b0"]),
  moss: Object.freeze(["#142418", "#284830", "#3c6c48", "#68a070", "#b8d8a8"])
});

export const TID = Object.freeze({
  empty: 0,
  grass: 1,
  cobble: 2,
  water: 3,
  floor: 4,
  wall: 5,
  wood: 6,
  kawara: 7,
  kawaraAo: 8,
  door: 9,
  stairs: 10,
  signShrine: 11,
  signDojo: 12,
  signShop: 13,
  signTower: 14,
  chest: 15,
  chestOpen: 16,
  rula: 17,
  flower: 18,
  stone: 19,
  dungeonFloor: 20,
  dungeonWall: 21,
  spire: 22,
  tatami: 23,
  altar: 24,
  cliff: 25
});

const TILE_KEYS = [
  "empty", "grass", "cobble", "water", "floor", "wall", "wood", "kawara", "kawaraAo",
  "door", "stairs", "signShrine", "signDojo", "signShop", "signTower",
  "chest", "chestOpen", "rula", "flower", "stone", "dungeonFloor", "dungeonWall",
  "spire", "tatami", "altar", "cliff"
];

const DIRS = ["down", "up", "left", "right"];
const CHIBI_IDS = ["hero", "furi", "shiori", "hibiki", "npc", "nao"];
const PROP_IDS = ["torii", "treePine", "treeMaple"];
const MONSTER_IDS = ["slime", "soldat", "griffin", "furisou", "kage"];

function hexRgba(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
}

function rampRgba(name) {
  return RAMPS[name].map(hexRgba);
}

function rnd(x, y, salt) {
  let n = Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(salt | 0, 83492791);
  n = Math.imul(n ^ (n >>> 16), 2246822519);
  n = Math.imul(n ^ (n >>> 13), 3266489917);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  return { c, ctx, w, h };
}

function imgData(w, h) {
  return new ImageData(w, h);
}

function pset(id, x, y, rgba) {
  if (x < 0 || y < 0 || x >= id.width || y >= id.height || !rgba) return;
  const i = (y * id.width + x) * 4;
  id.data[i] = rgba[0];
  id.data[i + 1] = rgba[1];
  id.data[i + 2] = rgba[2];
  id.data[i + 3] = rgba[3] == null ? 255 : rgba[3];
}

function pgetA(id, x, y) {
  if (x < 0 || y < 0 || x >= id.width || y >= id.height) return 0;
  return id.data[(y * id.width + x) * 4 + 3];
}

function fillRectPx(id, x, y, w, h, rgba) {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) pset(id, xx, yy, rgba);
  }
}

function outlineDark(id, dark) {
  const w = id.width;
  const h = id.height;
  const copy = new Uint8ClampedArray(id.data);
  const aAt = (x, y) => (y < 0 || x < 0 || x >= w || y >= h) ? 0 : copy[(y * w + x) * 4 + 3];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (aAt(x, y) < 8) continue;
      if (aAt(x - 1, y) < 8 || aAt(x + 1, y) < 8 || aAt(x, y - 1) < 8 || aAt(x, y + 1) < 8) {
        pset(id, x, y, dark);
      }
    }
  }
}

function blitId(ctx, id, dx, dy) {
  ctx.putImageData(id, dx, dy);
}

function tone(ramp, i) {
  return ramp[Math.max(0, Math.min(4, i))];
}

/* ---------- tiles ---------- */

function tileGrass(frame) {
  const id = imgData(16, 16);
  const r = rampRgba("grass");
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const n = rnd(x, y, 11 + frame);
      let t = 2;
      if (n < 0.12) t = 1;
      else if (n > 0.82) t = 3;
      if (rnd(x, y, 44) > 0.94) t = 0;
      pset(id, x, y, tone(r, t));
    }
  }
  for (let i = 0; i < 18; i++) {
    const x = Math.floor(rnd(i, frame, 90) * 16);
    const y = Math.floor(rnd(i, frame, 91) * 16);
    const ox = frame ? 1 : 0;
    pset(id, x + ox, y, tone(r, 3));
    pset(id, x + ox, y - 1, tone(r, 4));
  }
  return id;
}

function tileCobble() {
  const id = imgData(16, 16);
  const r = rampRgba("cobble");
  fillRectPx(id, 0, 0, 16, 16, tone(r, 0));
  const stones = [
    [0, 0, 7, 6], [7, 0, 9, 5], [0, 6, 6, 5], [6, 5, 10, 6],
    [0, 11, 8, 5], [8, 11, 8, 5]
  ];
  stones.forEach(([sx, sy, sw, sh], i) => {
    const base = 1 + (i % 3);
    for (let y = sy + 1; y < sy + sh - 1; y++) {
      for (let x = sx + 1; x < sx + sw - 1; x++) {
        let t = base;
        if (x === sx + 1 || y === sy + 1) t = Math.min(4, base + 1);
        if (x === sx + sw - 2 || y === sy + sh - 2) t = Math.max(0, base - 1);
        if (rnd(x, y, 3 + i) > 0.86) t = Math.max(0, t - 1);
        pset(id, x, y, tone(r, t));
      }
    }
  });
  return id;
}

function tileWater(frame) {
  const id = imgData(16, 16);
  const r = rampRgba("water");
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const wave = Math.sin((x + frame * 3) * 0.7 + y * 0.45) + Math.sin((y - frame) * 0.9);
      let t = 2;
      if (wave > 0.8) t = 3;
      if (wave > 1.4) t = 4;
      if (wave < -0.6) t = 1;
      if (wave < -1.2) t = 0;
      pset(id, x, y, tone(r, t));
    }
  }
  for (let i = 0; i < 4; i++) {
    const x = (i * 5 + frame * 2) % 16;
    const y = 2 + ((i * 3) % 12);
    pset(id, x, y, tone(r, 4));
    pset(id, x + 1, y, tone(r, 3));
  }
  return id;
}

function tileWall() {
  const id = imgData(16, 16);
  const p = rampRgba("plaster");
  const t = rampRgba("timber");
  fillRectPx(id, 0, 0, 16, 16, tone(p, 2));
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if (rnd(x, y, 8) > 0.9) pset(id, x, y, tone(p, 1));
      else if (rnd(x, y, 9) > 0.92) pset(id, x, y, tone(p, 3));
    }
  }
  fillRectPx(id, 0, 0, 16, 2, tone(t, 1));
  fillRectPx(id, 0, 14, 16, 2, tone(t, 0));
  fillRectPx(id, 0, 0, 2, 16, tone(t, 1));
  fillRectPx(id, 14, 0, 2, 16, tone(t, 0));
  fillRectPx(id, 1, 0, 1, 16, tone(t, 2));
  fillRectPx(id, 0, 1, 16, 1, tone(t, 2));
  return id;
}

function tileWood() {
  const id = imgData(16, 16);
  const r = rampRgba("timber");
  for (let y = 0; y < 16; y++) {
    const row = 1 + (y % 5 === 0 ? 0 : 2);
    for (let x = 0; x < 16; x++) {
      let t = row;
      if (y % 5 === 0) t = 0;
      if (rnd(x, y, 12) > 0.88) t = Math.max(0, t - 1);
      if (x === 0) t = 0;
      pset(id, x, y, tone(r, t));
    }
  }
  return id;
}

function tileFloor() {
  const id = imgData(16, 16);
  const r = rampRgba("timber");
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const plank = Math.floor(x / 4);
      let t = 2 + (plank % 2);
      if (x % 4 === 0) t = 0;
      if (y === 0 || y === 15) t = 1;
      if (rnd(x, y, 21) > 0.9) t = Math.max(0, t - 1);
      pset(id, x, y, tone(r, t));
    }
  }
  return id;
}

function tileTatami() {
  const id = imgData(16, 16);
  const r = rampRgba("tatami");
  fillRectPx(id, 0, 0, 16, 16, tone(r, 2));
  for (let y = 1; y < 15; y++) {
    for (let x = 1; x < 15; x++) {
      const t = ((x + y) % 2) ? 2 : 3;
      pset(id, x, y, tone(r, rnd(x, y, 2) > 0.85 ? t - 1 : t));
    }
  }
  fillRectPx(id, 0, 0, 16, 1, tone(r, 0));
  fillRectPx(id, 0, 15, 16, 1, tone(r, 0));
  fillRectPx(id, 0, 0, 1, 16, tone(r, 0));
  fillRectPx(id, 15, 0, 1, 16, tone(r, 0));
  fillRectPx(id, 7, 0, 2, 16, tone(r, 1));
  return id;
}

function tileKawara(ao) {
  const id = imgData(16, 16);
  const r = rampRgba(ao ? "kawaraAo" : "kawara");
  fillRectPx(id, 0, 0, 16, 16, tone(r, 1));
  for (let y = 0; y < 16; y++) {
    const band = y % 5;
    const ox = (Math.floor(y / 5) % 2) * 4;
    for (let x = 0; x < 16; x++) {
      const lx = (x + ox) % 8;
      let t = 2;
      if (band === 0) t = 4;
      else if (band === 1) t = lx === 0 || lx === 7 ? 1 : 3;
      else if (band === 2) t = lx === 0 || lx === 7 ? 0 : 2;
      else if (band === 3) t = 1;
      else t = 0;
      pset(id, x, y, tone(r, t));
    }
  }
  return id;
}

function tileDoor() {
  const id = imgData(16, 16);
  const t = rampRgba("timber");
  const g = rampRgba("gold");
  fillRectPx(id, 1, 0, 14, 16, tone(t, 1));
  for (let x = 2; x <= 13; x += 4) fillRectPx(id, x, 1, 1, 14, tone(t, 0));
  fillRectPx(id, 2, 1, 12, 1, tone(t, 2));
  fillRectPx(id, 2, 8, 12, 1, tone(t, 0));
  fillRectPx(id, 0, 0, 1, 16, tone(t, 0));
  fillRectPx(id, 15, 0, 1, 16, tone(t, 0));
  pset(id, 11, 9, tone(g, 3));
  pset(id, 12, 9, tone(g, 2));
  pset(id, 11, 10, tone(g, 2));
  return id;
}

function tileStairs() {
  const id = imgData(16, 16);
  const r = rampRgba("slate");
  fillRectPx(id, 0, 0, 16, 16, tone(r, 1));
  for (let s = 0; s < 4; s++) {
    const y = 1 + s * 4;
    fillRectPx(id, 2 + s, y, 12 - s * 2, 3, tone(r, 3));
    fillRectPx(id, 2 + s, y + 2, 12 - s * 2, 1, tone(r, 0));
  }
  return id;
}

function glyph(id, ox, oy, rows, rgba) {
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    for (let x = 0; x < row.length; x++) {
      if (row[x] === "#") pset(id, ox + x, oy + y, rgba);
    }
  }
}

function tileSign(kind) {
  const id = imgData(16, 16);
  const t = rampRgba("timber");
  const ink = rampRgba("ink");
  const paper = rampRgba("plaster");
  fillRectPx(id, 7, 10, 2, 6, tone(t, 1));
  fillRectPx(id, 1, 1, 14, 10, tone(t, 0));
  fillRectPx(id, 2, 2, 12, 8, tone(paper, 3));
  const g = tone(ink, 1);
  if (kind === "shrine") {
    glyph(id, 4, 3, ["#  # #", "## ###", "# #  #", "#####", "# # #"], g);
  } else if (kind === "dojo") {
    glyph(id, 4, 3, ["  #  #", " #####", "# # #", "#####", "#   #"], g);
  } else if (kind === "shop") {
    glyph(id, 4, 3, ["#####", "# # #", "#####", "  #  ", " ### "], g);
  } else {
    glyph(id, 4, 3, ["  #  ", " ### ", "# # #", " ### ", " # # "], g);
  }
  return id;
}

function tileChest(open) {
  const id = imgData(16, 16);
  const t = rampRgba("timber");
  const g = rampRgba("gold");
  fillRectPx(id, 2, 6, 12, 8, tone(t, 2));
  fillRectPx(id, 2, 6, 12, 1, tone(t, 0));
  fillRectPx(id, 2, 13, 12, 1, tone(t, 0));
  fillRectPx(id, 2, 6, 1, 8, tone(t, 0));
  fillRectPx(id, 13, 6, 1, 8, tone(t, 0));
  fillRectPx(id, 7, 8, 2, 4, tone(g, 2));
  if (open) {
    fillRectPx(id, 2, 2, 12, 5, tone(t, 1));
    fillRectPx(id, 3, 3, 10, 3, tone(g, 3));
  } else {
    fillRectPx(id, 2, 5, 12, 2, tone(t, 3));
  }
  outlineDark(id, tone(t, 0));
  return id;
}

function tileRula() {
  const id = imgData(16, 16);
  const s = rampRgba("slate");
  const g = rampRgba("gold");
  fillRectPx(id, 0, 0, 16, 16, tone(s, 2));
  const cx = 7.5;
  const cy = 7.5;
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (Math.abs(d - 6) < 0.8 || Math.abs(d - 3) < 0.7) pset(id, x, y, tone(g, 3));
      if (d < 1.2) pset(id, x, y, tone(g, 4));
    }
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    pset(id, Math.round(cx + Math.cos(a) * 5), Math.round(cy + Math.sin(a) * 5), tone(g, 4));
  }
  return id;
}

function tileFlower() {
  const id = tileGrass(0);
  const v = rampRgba("vermillion");
  const g = rampRgba("gold");
  pset(id, 8, 8, tone(g, 4));
  pset(id, 7, 8, tone(v, 3));
  pset(id, 9, 8, tone(v, 3));
  pset(id, 8, 7, tone(v, 2));
  pset(id, 8, 9, tone(v, 2));
  pset(id, 6, 11, tone(rampRgba("leaf"), 3));
  pset(id, 10, 5, tone(v, 4));
  pset(id, 11, 5, tone(v, 3));
  pset(id, 10, 4, tone(v, 3));
  return id;
}

function tileStone() {
  const id = imgData(16, 16);
  const r = rampRgba("slate");
  fillRectPx(id, 0, 0, 16, 16, tone(r, 2));
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const n = rnd(x, y, 30);
      let t = 2;
      if (n < 0.2) t = 1;
      if (n > 0.8) t = 3;
      if ((x + y) % 7 === 0) t = 0;
      pset(id, x, y, tone(r, t));
    }
  }
  return id;
}

function tileDungeonFloor() {
  const id = imgData(16, 16);
  const r = rampRgba("night");
  fillRectPx(id, 0, 0, 16, 16, tone(r, 1));
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if (x % 8 === 0 || y % 8 === 0) pset(id, x, y, tone(r, 0));
      else if (rnd(x, y, 41) > 0.9) pset(id, x, y, tone(r, 2));
    }
  }
  return id;
}

function tileDungeonWall() {
  const id = imgData(16, 16);
  const r = rampRgba("slate");
  fillRectPx(id, 0, 0, 16, 16, tone(r, 1));
  for (let by = 0; by < 16; by += 5) {
    const ox = (by / 5) % 2 === 0 ? 0 : 4;
    for (let bx = -4; bx < 16; bx += 8) {
      const x0 = bx + ox;
      fillRectPx(id, x0, by, 7, 4, tone(r, 2));
      fillRectPx(id, x0, by, 7, 1, tone(r, 3));
      fillRectPx(id, x0, by + 3, 7, 1, tone(r, 0));
    }
  }
  return id;
}

function tileSpire() {
  const id = imgData(16, 16);
  const r = rampRgba("storm");
  const s = rampRgba("slate");
  fillRectPx(id, 0, 0, 16, 16, tone(s, 1));
  for (let y = 0; y < 16; y++) {
    const inset = Math.floor((15 - y) / 5);
    fillRectPx(id, 3 + inset, y, 10 - inset * 2, 1, tone(r, y < 3 ? 4 : 2));
  }
  fillRectPx(id, 7, 0, 2, 4, tone(r, 4));
  return id;
}

function tileAltar() {
  const id = imgData(16, 16);
  const t = rampRgba("timber");
  const g = rampRgba("gold");
  fillRectPx(id, 1, 6, 14, 9, tone(t, 2));
  fillRectPx(id, 2, 4, 12, 4, tone(t, 3));
  fillRectPx(id, 5, 2, 6, 3, tone(g, 2));
  fillRectPx(id, 7, 0, 2, 3, tone(g, 4));
  outlineDark(id, tone(t, 0));
  return id;
}

function tileCliff() {
  const id = imgData(16, 16);
  const r = rampRgba("slate");
  fillRectPx(id, 0, 0, 16, 16, tone(r, 1));
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const n = rnd(x, y, 55);
      pset(id, x, y, tone(r, n > 0.7 ? 2 : n < 0.15 ? 0 : 1));
    }
  }
  fillRectPx(id, 0, 0, 16, 2, tone(r, 3));
  return id;
}

function tileEmpty() {
  return imgData(16, 16);
}

/* ---------- 32×32 props ---------- */

function propTorii() {
  const id = imgData(32, 32);
  const v = rampRgba("vermillion");
  const ink = rampRgba("ink");
  fillRectPx(id, 2, 4, 28, 3, tone(v, 2));
  fillRectPx(id, 2, 4, 28, 1, tone(v, 4));
  fillRectPx(id, 1, 3, 30, 1, tone(ink, 1));
  fillRectPx(id, 4, 7, 24, 2, tone(v, 3));
  fillRectPx(id, 6, 7, 3, 24, tone(v, 2));
  fillRectPx(id, 23, 7, 3, 24, tone(v, 2));
  fillRectPx(id, 6, 7, 3, 1, tone(v, 4));
  fillRectPx(id, 23, 7, 3, 1, tone(v, 4));
  fillRectPx(id, 6, 28, 3, 3, tone(ink, 1));
  fillRectPx(id, 23, 28, 3, 3, tone(ink, 1));
  fillRectPx(id, 9, 16, 14, 2, tone(v, 1));
  outlineDark(id, tone(ink, 0));
  return id;
}

function blob(id, cx, cy, rx, ry, ramp, lit) {
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
    for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      const d = nx * nx + ny * ny;
      if (d > 1) continue;
      const l = (lit.x * nx + lit.y * ny);
      let t = 2;
      if (l > 0.25) t = 3;
      if (l > 0.55) t = 4;
      if (l < -0.15) t = 1;
      if (l < -0.45) t = 0;
      if (d > 0.82) t = Math.max(0, t - 1);
      pset(id, x, y, tone(ramp, t));
    }
  }
}

function propTree(maple) {
  const id = imgData(32, 32);
  const leaf = rampRgba(maple ? "maple" : "leaf");
  const t = rampRgba("timber");
  fillRectPx(id, 14, 18, 4, 13, tone(t, 1));
  fillRectPx(id, 15, 18, 1, 13, tone(t, 3));
  fillRectPx(id, 13, 29, 6, 2, tone(t, 0));
  blob(id, 16, 12, 11, 9, leaf, { x: -0.4, y: -0.6 });
  blob(id, 11, 14, 7, 6, leaf, { x: -0.3, y: -0.5 });
  blob(id, 21, 14, 7, 6, leaf, { x: -0.2, y: -0.5 });
  outlineDark(id, tone(rampRgba("ink"), 0));
  return id;
}

/* ---------- chibis 16×24 × 2 frames × 4 dir ---------- */

const CHIBI_TEMPLATES = {
  down0: [
    "................",
    "....OOOOOO......",
    "...OHHHHHHO.....",
    "..OHHHHHHHHO....",
    "..OHHSSSSHHO....",
    "..OHSEESSEHO....",
    "..OHSPPSPPHO....",
    "...OSSSSSSO.....",
    "....OSSSSO......",
    "....OTTTTO......",
    "...OATTTTAO.....",
    "..OTTTTTTTTO....",
    "..OTTTTTTTTO....",
    "..OTTUUTTUTO....",
    "...OTTTTTTO.....",
    "...OTTTTTTO.....",
    "....OBB.BBO.....",
    "....OBB.BBO.....",
    "....OB...BO.....",
    ".....O...O......",
    "................",
    "................",
    "................",
    "................"
  ],
  down1: [
    "................",
    ".....OOOOOO.....",
    "....OHHHHHHO....",
    "...OHHHHHHHHO...",
    "...OHHSSSSHHO...",
    "...OHSEESSEHO...",
    "...OHSPPSPPHO...",
    "....OSSSSSSO....",
    ".....OSSSSO.....",
    ".....OTTTTO.....",
    "....OATTTTAO....",
    "...OTTTTTTTTO...",
    "...OTTTTTTTTO...",
    "...OTTUUTTUTO...",
    "....OTTTTTTO....",
    "....OTTTTTTO....",
    "....OBB..BBO....",
    "....OBB..BBO....",
    ".....BO..OB.....",
    ".....O....O.....",
    "................",
    "................",
    "................",
    "................"
  ],
  up0: [
    "................",
    "....OOOOOO......",
    "...OHHHHHHO.....",
    "..OHHHHHHHHO....",
    "..OHHHHHHHHO....",
    "..OHHHHHHHHO....",
    "..OHHHHHHHHO....",
    "...OHHHHHHO.....",
    "....OHHHHO......",
    "....OTTTTO......",
    "...OATTTTAO.....",
    "..OTTTTTTTTO....",
    "..OTTTTTTTTO....",
    "..OTTUUTTUTO....",
    "...OTTTTTTO.....",
    "...OTTTTTTO.....",
    "....OBB.BBO.....",
    "....OBB.BBO.....",
    "....OB...BO.....",
    ".....O...O......",
    "................",
    "................",
    "................",
    "................"
  ],
  up1: [
    "................",
    ".....OOOOOO.....",
    "....OHHHHHHO....",
    "...OHHHHHHHHO...",
    "...OHHHHHHHHO...",
    "...OHHHHHHHHO...",
    "...OHHHHHHHHO...",
    "....OHHHHHHO....",
    ".....OHHHHO.....",
    ".....OTTTTO.....",
    "....OATTTTAO....",
    "...OTTTTTTTTO...",
    "...OTTTTTTTTO...",
    "...OTTUUTTUTO...",
    "....OTTTTTTO....",
    "....OTTTTTTO....",
    "....OBB..BBO....",
    "....OBB..BBO....",
    ".....BO..OB.....",
    ".....O....O.....",
    "................",
    "................",
    "................",
    "................"
  ],
  left0: [
    "................",
    "....OOOOOO......",
    "...OHHHHHHO.....",
    "..OHHHHHHHOO....",
    "..OHHHSSSSHO....",
    "..OHHSEESSHO....",
    "..OHHSPPSSHO....",
    "...OSSSSSSO.....",
    "....OSSSSO......",
    "....OTTTTO......",
    "...OATTTTAO.....",
    "...OTTTTTTO.....",
    "..OOTTTTTTO.....",
    "..OTTUUTTTO.....",
    "...OTTTTTTO.....",
    "...OTTTTTTO.....",
    "....OBBBBO......",
    "....OBBBBO......",
    "....OBO.BO......",
    ".....O...O......",
    "................",
    "................",
    "................",
    "................"
  ],
  left1: [
    "................",
    ".....OOOOOO.....",
    "....OHHHHHHO....",
    "...OHHHHHHHOO...",
    "...OHHHSSSSHO...",
    "...OHHSEESSHO...",
    "...OHHSPPSSHO...",
    "....OSSSSSSO....",
    ".....OSSSSO.....",
    ".....OTTTTO.....",
    "....OATTTTAO....",
    "....OTTTTTTO....",
    "...OOTTTTTTO....",
    "...OTTUUTTTO....",
    "....OTTTTTTO....",
    "....OTTTTTTO....",
    ".....OB.BBO.....",
    "....OOB.BBO.....",
    "....O.B..BO.....",
    "....O.....O.....",
    "................",
    "................",
    "................",
    "................"
  ]
};

const CHIBI_PAL = {
  hero: {
    O: "ink", H: "hair", S: "skin", T: "gold", A: "vermillion", B: "timber",
    E: "plaster", P: "ink", U: "gold"
  },
  furi: {
    O: "ink", H: "maple", S: "skin", T: "vermillion", A: "gold", B: "ink",
    E: "plaster", P: "ink", U: "vermillion"
  },
  shiori: {
    O: "ink", H: "ink", S: "skin", T: "storm", A: "gold", B: "ink",
    E: "plaster", P: "ink", U: "storm"
  },
  hibiki: {
    O: "ink", H: "hair", S: "skin", T: "leaf", A: "gold", B: "timber",
    E: "plaster", P: "ink", U: "leaf"
  },
  npc: {
    O: "ink", H: "slate", S: "skin", T: "plaster", A: "kawara", B: "timber",
    E: "plaster", P: "ink", U: "plaster"
  },
  nao: {
    O: "ink", H: "slate", S: "skin", T: "ink", A: "storm", B: "ink",
    E: "plaster", P: "ink", U: "ink"
  }
};

function drawChibiFrame(who, key, flip) {
  const rows = CHIBI_TEMPLATES[key];
  const pal = CHIBI_PAL[who] || CHIBI_PAL.npc;
  const cache = {};
  const col = (ch) => {
    if (ch === ".") return null;
    if (!cache[ch]) {
      const rampName = pal[ch] || "ink";
      const ramp = rampRgba(rampName);
      const idx = ch === "O" || ch === "P" ? 0
        : ch === "U" || ch === "B" ? 1
          : ch === "E" ? 4
            : ch === "A" ? 3
              : 2;
      cache[ch] = tone(ramp, idx);
      if (ch === "H") cache[ch] = tone(ramp, who === "hero" ? 1 : 0);
      if (ch === "S") cache[ch] = tone(ramp, 2);
      if (ch === "T") cache[ch] = tone(ramp, 2);
    }
    return cache[ch];
  };
  const id = imgData(16, 24);
  for (let y = 0; y < 24; y++) {
    const row = rows[y] || "";
    for (let x = 0; x < 16; x++) {
      const ch = row[x] || ".";
      const rgba = col(ch);
      if (!rgba) continue;
      const dx = flip ? 15 - x : x;
      pset(id, dx, y, rgba);
    }
  }
  return id;
}

function frameCanvas(id) {
  const sheet = makeCanvas(id.width, id.height);
  sheet.ctx.putImageData(id, 0, 0);
  return sheet.c;
}

function allChibiFrames(who) {
  const raw = {
    down: [drawChibiFrame(who, "down0", false), drawChibiFrame(who, "down1", false)],
    up: [drawChibiFrame(who, "up0", false), drawChibiFrame(who, "up1", false)],
    left: [drawChibiFrame(who, "left0", false), drawChibiFrame(who, "left1", false)],
    right: [drawChibiFrame(who, "left0", true), drawChibiFrame(who, "left1", true)]
  };
  const out = {};
  for (const d of DIRS) out[d] = raw[d].map(frameCanvas);
  return out;
}

/* ---------- monsters ---------- */

function monsterSlime() {
  const id = imgData(64, 64);
  const r = rampRgba("slime");
  const ink = rampRgba("ink");
  const skin = rampRgba("plaster");
  for (let y = 8; y < 60; y++) {
    for (let x = 4; x < 60; x++) {
      const cx = 32;
      const cy = 38;
      const nx = (x - cx) / 22;
      const ny = (y - cy) / 20;
      const pinch = y < 28 ? 1.35 + (28 - y) / 18 : 1;
      const d = (nx * nx) * pinch + ny * ny;
      if (d > 1) continue;
      const lx = (x - 18) / 40;
      const ly = (y - 16) / 40;
      let t = 2;
      if (lx + ly * 0.4 < 0.35) t = 3;
      if (lx + ly * 0.4 < 0.12) t = 4;
      if (nx > 0.35 || ny > 0.45) t = 1;
      if (d > 0.82) t = Math.max(0, t - 1);
      pset(id, x, y, tone(r, t));
    }
  }
  fillRectPx(id, 22, 28, 6, 7, tone(skin, 4));
  fillRectPx(id, 36, 28, 6, 7, tone(skin, 4));
  fillRectPx(id, 24, 30, 3, 4, tone(ink, 0));
  fillRectPx(id, 38, 30, 3, 4, tone(ink, 0));
  fillRectPx(id, 26, 42, 12, 2, tone(ink, 1));
  pset(id, 26, 41, tone(ink, 1));
  pset(id, 37, 41, tone(ink, 1));
  fillRectPx(id, 18, 18, 5, 4, tone(r, 4));
  outlineDark(id, tone(ink, 0));
  return id;
}

function monsterSoldat() {
  const id = imgData(64, 64);
  const st = rampRgba("steel");
  const v = rampRgba("vermillion");
  const sk = rampRgba("skin");
  const ink = rampRgba("ink");
  const g = rampRgba("gold");
  blob(id, 32, 18, 10, 10, st, { x: -0.3, y: -0.5 });
  fillRectPx(id, 22, 14, 20, 4, tone(st, 3));
  fillRectPx(id, 28, 6, 8, 10, tone(v, 2));
  fillRectPx(id, 30, 4, 4, 4, tone(v, 4));
  fillRectPx(id, 26, 20, 12, 6, tone(sk, 2));
  fillRectPx(id, 28, 22, 3, 3, tone(ink, 0));
  fillRectPx(id, 35, 22, 3, 3, tone(ink, 0));
  fillRectPx(id, 18, 28, 28, 18, tone(st, 2));
  fillRectPx(id, 20, 30, 24, 4, tone(g, 2));
  fillRectPx(id, 14, 30, 6, 16, tone(st, 1));
  fillRectPx(id, 44, 30, 6, 16, tone(st, 1));
  fillRectPx(id, 48, 8, 3, 36, tone(st, 3));
  fillRectPx(id, 47, 6, 5, 5, tone(g, 3));
  fillRectPx(id, 22, 46, 8, 14, tone(st, 1));
  fillRectPx(id, 34, 46, 8, 14, tone(st, 1));
  fillRectPx(id, 21, 58, 10, 4, tone(ink, 1));
  fillRectPx(id, 33, 58, 10, 4, tone(ink, 1));
  outlineDark(id, tone(ink, 0));
  return id;
}

function monsterGriffin() {
  const id = imgData(96, 96);
  const g = rampRgba("griffin");
  const w = rampRgba("plaster");
  const ink = rampRgba("ink");
  const gold = rampRgba("gold");
  blob(id, 28, 48, 18, 22, g, { x: -0.3, y: -0.4 });
  blob(id, 48, 36, 16, 14, g, { x: -0.2, y: -0.5 });
  blob(id, 22, 28, 22, 10, w, { x: -0.4, y: -0.6 });
  blob(id, 70, 32, 20, 12, w, { x: 0.2, y: -0.5 });
  blob(id, 78, 48, 14, 16, w, { x: 0.1, y: -0.3 });
  fillRectPx(id, 52, 28, 14, 12, tone(g, 3));
  fillRectPx(id, 60, 22, 8, 8, tone(gold, 3));
  pset(id, 58, 32, tone(ink, 0));
  pset(id, 59, 32, tone(ink, 0));
  fillRectPx(id, 64, 34, 8, 3, tone(gold, 2));
  fillRectPx(id, 18, 66, 8, 16, tone(g, 1));
  fillRectPx(id, 30, 68, 8, 16, tone(g, 1));
  fillRectPx(id, 16, 80, 12, 4, tone(gold, 2));
  fillRectPx(id, 28, 82, 12, 4, tone(gold, 2));
  fillRectPx(id, 40, 60, 18, 6, tone(g, 0));
  outlineDark(id, tone(ink, 0));
  return id;
}

function monsterFurisou() {
  const id = imgData(96, 96);
  const st = rampRgba("storm");
  const steel = rampRgba("steel");
  const v = rampRgba("vermillion");
  const sk = rampRgba("skin");
  const ink = rampRgba("ink");
  const gold = rampRgba("gold");
  blob(id, 48, 78, 28, 8, ink, { x: 0, y: 0 });
  fillRectPx(id, 20, 34, 56, 40, tone(steel, 1));
  fillRectPx(id, 24, 38, 48, 10, tone(st, 2));
  fillRectPx(id, 14, 40, 12, 28, tone(st, 3));
  fillRectPx(id, 70, 40, 12, 28, tone(st, 1));
  blob(id, 48, 24, 14, 14, steel, { x: -0.3, y: -0.5 });
  fillRectPx(id, 34, 10, 6, 16, tone(st, 4));
  fillRectPx(id, 56, 10, 6, 16, tone(st, 4));
  fillRectPx(id, 40, 26, 16, 10, tone(sk, 2));
  fillRectPx(id, 44, 28, 3, 3, tone(v, 3));
  fillRectPx(id, 51, 28, 3, 3, tone(v, 3));
  fillRectPx(id, 36, 74, 10, 16, tone(steel, 0));
  fillRectPx(id, 50, 74, 10, 16, tone(steel, 0));
  fillRectPx(id, 72, 18, 6, 50, tone(gold, 2));
  fillRectPx(id, 70, 14, 10, 8, tone(st, 4));
  for (let i = 0; i < 10; i++) {
    const x = 18 + i * 7;
    pset(id, x, 8 + (i % 3), tone(st, 4));
    pset(id, x + 1, 10 + (i % 2), tone(st, 3));
  }
  outlineDark(id, tone(ink, 0));
  return id;
}

function monsterKage() {
  const id = imgData(64, 64);
  const n = rampRgba("ink");
  const g = rampRgba("gold");
  blob(id, 32, 36, 16, 22, n, { x: -0.2, y: -0.4 });
  fillRectPx(id, 24, 18, 16, 14, tone(n, 2));
  fillRectPx(id, 26, 22, 4, 4, tone(g, 3));
  fillRectPx(id, 34, 22, 4, 4, tone(g, 3));
  fillRectPx(id, 22, 48, 8, 12, tone(n, 1));
  fillRectPx(id, 34, 48, 8, 12, tone(n, 1));
  outlineDark(id, tone(n, 0));
  return id;
}

/* ---------- atlas assembly ---------- */

let atlas = null;

function bakeSheet(cells, cw, ch, cols) {
  const rows = Math.ceil(cells.length / cols);
  const sheet = makeCanvas(cols * cw, rows * ch);
  const map = {};
  cells.forEach((cell, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    sheet.ctx.putImageData(cell.id, col * cw, row * ch);
    map[cell.key] = { x: col * cw, y: row * ch, w: cw, h: ch };
  });
  return { canvas: sheet.c, ctx: sheet.ctx, map, cw, ch };
}

function buildProcedural() {
  const grass0 = tileGrass(0);
  const grass1 = tileGrass(1);
  const water0 = tileWater(0);
  const water1 = tileWater(1);
  const tileCells = [
    { key: "empty", id: tileEmpty() },
    { key: "grass", id: grass0 },
    { key: "grass1", id: grass1 },
    { key: "cobble", id: tileCobble() },
    { key: "water", id: water0 },
    { key: "water1", id: water1 },
    { key: "floor", id: tileFloor() },
    { key: "wall", id: tileWall() },
    { key: "wood", id: tileWood() },
    { key: "kawara", id: tileKawara(false) },
    { key: "kawaraAo", id: tileKawara(true) },
    { key: "door", id: tileDoor() },
    { key: "stairs", id: tileStairs() },
    { key: "signShrine", id: tileSign("shrine") },
    { key: "signDojo", id: tileSign("dojo") },
    { key: "signShop", id: tileSign("shop") },
    { key: "signTower", id: tileSign("tower") },
    { key: "chest", id: tileChest(false) },
    { key: "chestOpen", id: tileChest(true) },
    { key: "rula", id: tileRula() },
    { key: "flower", id: tileFlower() },
    { key: "stone", id: tileStone() },
    { key: "dungeonFloor", id: tileDungeonFloor() },
    { key: "dungeonWall", id: tileDungeonWall() },
    { key: "spire", id: tileSpire() },
    { key: "tatami", id: tileTatami() },
    { key: "altar", id: tileAltar() },
    { key: "cliff", id: tileCliff() }
  ];
  const tiles = bakeSheet(tileCells, 16, 16, 8);

  const propCells = [
    { key: "torii", id: propTorii() },
    { key: "treePine", id: propTree(false) },
    { key: "treeMaple", id: propTree(true) }
  ];
  const props = bakeSheet(propCells, 32, 32, 3);

  const chibis = {};
  CHIBI_IDS.forEach(id => { chibis[id] = allChibiFrames(id); });

  const monsters = {
    slime: { id: monsterSlime(), w: 64, h: 64 },
    soldat: { id: monsterSoldat(), w: 64, h: 64 },
    griffin: { id: monsterGriffin(), w: 96, h: 96 },
    furisou: { id: monsterFurisou(), w: 96, h: 96 },
    kage: { id: monsterKage(), w: 64, h: 64 }
  };
  Object.keys(monsters).forEach(k => {
    const m = monsters[k];
    const sheet = makeCanvas(m.w, m.h);
    sheet.ctx.putImageData(m.id, 0, 0);
    m.canvas = sheet.c;
    m.url = sheet.c.toDataURL("image/png");
  });

  const portraits = {};
  CHIBI_IDS.forEach(id => {
    portraits[id] = chibis[id].down[0].toDataURL("image/png");
  });

  atlas = { tiles, props, chibis, monsters, portraits, ready: true };
  return atlas;
}

function assetUrl(rel) {
  try {
    return new URL(rel, import.meta.url).href;
  } catch (e) {
    return rel;
  }
}

function loadImg(src) {
  return new Promise(resolve => {
    if (typeof Image === "undefined") { resolve(null); return; }
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => resolve(null);
    im.src = src;
  });
}

function stampOverride(sheet, img) {
  if (!img || !img.width) return;
  const ctx = sheet.canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
}

export async function loadAtlas() {
  if (atlas) return atlas;
  if (typeof document === "undefined") {
    atlas = { ready: false, tiles: null, props: null, chibis: {}, monsters: {}, portraits: {} };
    return atlas;
  }
  buildProcedural();
  const [tileset, sprites] = await Promise.all([
    loadImg(assetUrl("../../assets/quest/tileset.png")),
    loadImg(assetUrl("../../assets/quest/sprites.png"))
  ]);
  if (tileset) stampOverride(atlas.tiles, tileset);
  if (sprites) stampOverride(atlas.props, sprites);
  return atlas;
}

export function getAtlas() {
  return atlas;
}

function tileKey(tid, frame) {
  if (tid === TID.grass) return frame ? "grass1" : "grass";
  if (tid === TID.water) return frame ? "water1" : "water";
  return TILE_KEYS[tid] || "grass";
}

export function blitTile(ctx, tid, dx, dy, frame) {
  if (!atlas || !atlas.tiles) return;
  const key = tileKey(tid, frame);
  const cell = atlas.tiles.map[key] || atlas.tiles.map.grass;
  ctx.drawImage(atlas.tiles.canvas, cell.x, cell.y, 16, 16, dx, dy, 16, 16);
}

export function blitProp(ctx, name, dx, dy) {
  if (!atlas || !atlas.props) return;
  const cell = atlas.props.map[name];
  if (!cell) return;
  ctx.drawImage(atlas.props.canvas, cell.x, cell.y, 32, 32, dx, dy, 32, 32);
}

export function blitChibi(ctx, who, dir, frame, dx, dy) {
  if (!atlas || !atlas.chibis) return;
  const set = atlas.chibis[who] || atlas.chibis.npc;
  const d = DIRS.includes(dir) ? dir : "down";
  const fr = set[d][frame & 1];
  ctx.drawImage(fr, dx, dy);
}

export function blitMonster(ctx, name, dx, dy) {
  if (!atlas || !atlas.monsters) return;
  const m = atlas.monsters[name] || atlas.monsters.slime;
  ctx.drawImage(m.canvas, dx, dy);
}

export function monsterUrl(name) {
  if (!atlas || !atlas.monsters) return "";
  const m = atlas.monsters[name] || atlas.monsters.slime;
  return m.url || "";
}

export function portraitUrl(who) {
  if (!atlas || !atlas.portraits) return "";
  return atlas.portraits[who] || atlas.portraits.npc || "";
}

export function monsterSize(name) {
  const m = atlas && atlas.monsters && (atlas.monsters[name] || atlas.monsters.slime);
  return m ? { w: m.w, h: m.h } : { w: 64, h: 64 };
}

export { TILE_KEYS, CHIBI_IDS, PROP_IDS, MONSTER_IDS, DIRS };
