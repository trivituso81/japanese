#!/usr/bin/env node
/** Tiny 16×16 indexed PNGs for Kotoba Quest placeholders. */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crcBuf = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcBuf));
  return Buffer.concat([len, t, data, crc]);
}

function indexedPng(w, h, palette, pixels, trans) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  const plte = Buffer.from(palette);
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0;
    for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = pixels[y * w + x] || 0;
  }
  const parts = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte)
  ];
  if (trans) parts.push(chunk("tRNS", Buffer.from(trans)));
  parts.push(chunk("IDAT", deflateSync(raw)));
  parts.push(chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}

function rgb(r, g, b) { return [r, g, b]; }

function fill(w, h, i) { return new Array(w * h).fill(i); }

function rect(px, w, x, y, rw, rh, i) {
  for (let yy = y; yy < y + rh; yy++) {
    for (let xx = x; xx < x + rw; xx++) {
      if (xx >= 0 && yy >= 0 && xx < w && yy < 16) px[yy * w + xx] = i;
    }
  }
}

function makeTile(kind) {
  const pal = [].concat(
    rgb(0, 0, 0),
    rgb(61, 122, 58),
    rgb(194, 163, 107),
    rgb(74, 59, 47),
    rgb(42, 106, 165),
    rgb(107, 90, 74),
    rgb(212, 180, 90),
    rgb(122, 74, 42),
    rgb(136, 153, 170),
    rgb(138, 90, 50),
    rgb(216, 192, 122),
    rgb(74, 138, 74),
    rgb(122, 132, 144),
    rgb(139, 46, 46),
    rgb(90, 74, 138),
    rgb(58, 74, 106)
  );
  const px = fill(16, 16, 0);
  const map = {
    grass: () => { rect(px, 16, 0, 0, 16, 16, 1); rect(px, 16, 3, 4, 2, 2, 11); rect(px, 16, 10, 9, 2, 2, 11); },
    path: () => { rect(px, 16, 0, 0, 16, 16, 2); rect(px, 16, 1, 1, 2, 1, 5); },
    wall: () => { rect(px, 16, 0, 0, 16, 16, 3); rect(px, 16, 0, 8, 16, 1, 0); },
    water: () => { rect(px, 16, 0, 0, 16, 16, 4); rect(px, 16, 2, 6, 6, 1, 8); },
    floor: () => { rect(px, 16, 0, 0, 16, 16, 5); rect(px, 16, 0, 0, 16, 1, 3); },
    shrine: () => { rect(px, 16, 0, 0, 16, 16, 1); rect(px, 16, 3, 4, 10, 10, 6); rect(px, 16, 7, 2, 2, 4, 13); },
    door: () => { rect(px, 16, 0, 0, 16, 16, 3); rect(px, 16, 4, 4, 8, 12, 7); },
    stairs: () => { rect(px, 16, 0, 0, 16, 16, 5); rect(px, 16, 2, 12, 12, 2, 8); rect(px, 16, 4, 8, 10, 2, 8); rect(px, 16, 6, 4, 8, 2, 8); },
    wood: () => { rect(px, 16, 0, 0, 16, 16, 9); rect(px, 16, 0, 5, 16, 1, 3); },
    notice: () => { rect(px, 16, 0, 0, 16, 16, 1); rect(px, 16, 4, 2, 8, 12, 10); },
    flower: () => { rect(px, 16, 0, 0, 16, 16, 1); rect(px, 16, 7, 8, 2, 6, 11); rect(px, 16, 6, 5, 4, 4, 13); },
    stone: () => { rect(px, 16, 0, 0, 16, 16, 12); rect(px, 16, 2, 2, 4, 3, 8); },
    roof: () => { rect(px, 16, 0, 0, 16, 16, 13); rect(px, 16, 0, 10, 16, 6, 3); },
    dojo: () => { rect(px, 16, 0, 0, 16, 16, 14); rect(px, 16, 4, 4, 8, 8, 6); },
    spire: () => { rect(px, 16, 0, 0, 16, 16, 15); rect(px, 16, 6, 1, 4, 14, 8); }
  };
  (map[kind] || map.grass)();
  return indexedPng(16, 16, pal, px, [0]);
}

function makeSprite(kind) {
  const pal = [].concat(
    rgb(0, 0, 0),
    rgb(242, 193, 78),
    rgb(232, 213, 163),
    rgb(40, 40, 50),
    rgb(90, 160, 220),
    rgb(200, 90, 120),
    rgb(80, 180, 120),
    rgb(180, 80, 200),
    rgb(240, 240, 240),
    rgb(30, 30, 40),
    rgb(120, 80, 40)
  );
  const px = fill(16, 16, 0);
  function body(cx, col) {
    rect(px, 16, cx, 4, 8, 8, col);
    rect(px, 16, cx + 2, 2, 4, 3, 2);
    rect(px, 16, cx + 1, 12, 3, 3, 9);
    rect(px, 16, cx + 5, 12, 3, 3, 9);
  }
  if (kind.startsWith("hero")) {
    body(4, 1);
    if (kind === "hero_left") rect(px, 16, 3, 6, 2, 2, 3);
    if (kind === "hero_right") rect(px, 16, 11, 6, 2, 2, 3);
    if (kind === "hero_up") rect(px, 16, 6, 3, 4, 2, 10);
  } else if (kind === "npc") body(4, 2);
  else if (kind === "nao") body(4, 4);
  else if (kind === "furi") body(4, 5);
  else if (kind === "shiori") body(4, 6);
  else if (kind === "hibiki") body(4, 7);
  else body(4, 2);
  return indexedPng(16, 16, pal, px, [0]);
}

function makeMonster(kind) {
  const pal = [].concat(
    rgb(0, 0, 0),
    rgb(90, 200, 90),
    rgb(60, 60, 80),
    rgb(180, 70, 70),
    rgb(200, 180, 60),
    rgb(80, 140, 200),
    rgb(160, 160, 180),
    rgb(240, 240, 240),
    rgb(40, 30, 50),
    rgb(120, 90, 200)
  );
  const px = fill(16, 16, 0);
  const blobs = {
    slime: [1, [2, 8, 12, 7]],
    bat: [2, [1, 6, 14, 5]],
    mushroom: [3, [4, 6, 8, 9]],
    wolf: [2, [2, 6, 12, 8]],
    drake: [3, [1, 4, 14, 10]],
    shade: [8, [3, 3, 10, 12]],
    beetle: [4, [3, 7, 10, 7]],
    wisp: [5, [5, 4, 6, 8]],
    golem: [6, [3, 3, 10, 12]],
    knight: [6, [4, 2, 8, 13]],
    plant: [1, [5, 5, 6, 10]],
    fish: [5, [2, 7, 12, 5]],
    bird: [4, [3, 5, 10, 6]],
    chest: [4, [3, 6, 10, 8]],
    spirit: [7, [4, 4, 8, 10]],
    metal: [6, [4, 4, 8, 8]],
    kage: [8, [3, 2, 10, 13]],
    furisou: [9, [2, 2, 12, 13]]
  };
  const spec = blobs[kind] || blobs.slime;
  rect(px, 16, spec[1][0], spec[1][1], spec[1][2], spec[1][3], spec[0]);
  rect(px, 16, spec[1][0] + 2, spec[1][1] + 2, 2, 2, 7);
  rect(px, 16, spec[1][0] + 6, spec[1][1] + 2, 2, 2, 7);
  return indexedPng(16, 16, pal, px, [0]);
}

const tiles = ["grass", "path", "wall", "water", "floor", "shrine", "door", "stairs", "wood", "notice", "flower", "stone", "roof", "dojo", "spire"];
const sprites = ["hero_down", "hero_up", "hero_left", "hero_right", "npc", "nao", "furi", "shiori", "hibiki"];
const monsters = ["slime", "bat", "mushroom", "wolf", "drake", "shade", "beetle", "wisp", "golem", "knight", "plant", "fish", "bird", "chest", "spirit", "metal", "kage", "furisou"];

mkdirSync(join(root, "assets/quest/tiles"), { recursive: true });
mkdirSync(join(root, "assets/quest/sprites"), { recursive: true });
mkdirSync(join(root, "assets/quest/monsters"), { recursive: true });

for (const t of tiles) writeFileSync(join(root, "assets/quest/tiles", t + ".png"), makeTile(t));
for (const s of sprites) writeFileSync(join(root, "assets/quest/sprites", s + ".png"), makeSprite(s));
for (const m of monsters) writeFileSync(join(root, "assets/quest/monsters", m + ".png"), makeMonster(m));
console.log(`wrote ${tiles.length + sprites.length + monsters.length} pngs`);
