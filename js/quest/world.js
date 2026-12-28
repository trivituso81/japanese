/**
 * Dual Realm overworld — 3 layers, 320×192 view (20×12), 28×20 towns,
 * 120ms step interpolation, 180ms doorway fades.
 */
import {
  TILE, TID, loadAtlas, blitTile, blitProp, blitChibi
} from "./pixel-atlas.js";

export { TILE, TID };
export const VIEW_W = 320;
export const VIEW_H = 192;
export const TOWN_W = 28;
export const TOWN_H = 20;
export const DUNGEON_SIZE = 24;
export const STEP_MS = 120;
export const FADE_MS = 180;
export const MAP_REV = 3;

const BLOCK = new Set([
  TID.wall, TID.wood, TID.kawara, TID.kawaraAo, TID.water, TID.cliff,
  TID.dungeonWall, TID.signShrine, TID.signDojo, TID.signShop, TID.signTower,
  TID.chest, TID.spire, TID.altar
]);

function grid(w, h, fill) {
  return Array.from({ length: h }, () => Array.from({ length: w }, () => fill));
}

function fill(g, x, y, w, h, v) {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (yy >= 0 && xx >= 0 && yy < g.length && xx < g[0].length) g[yy][xx] = v;
    }
  }
}

function set(g, x, y, v) {
  if (y >= 0 && x >= 0 && y < g.length && x < g[0].length) g[y][x] = v;
}

function hpath(g, x, y, len, v) {
  fill(g, x, y, len, 1, v);
}

function vpath(g, x, y, len, v) {
  fill(g, x, y, 1, len, v);
}

function ring(map, tid) {
  fill(map.structures, 0, 0, map.w, 1, tid);
  fill(map.structures, 0, map.h - 1, map.w, 1, tid);
  fill(map.structures, 0, 0, 1, map.h, tid);
  fill(map.structures, map.w - 1, 0, 1, map.h, tid);
}

function house(map, x, y, w, { roof, doorDest, sign, signTid }) {
  const roofTid = roof || TID.kawara;
  fill(map.structures, x, y, w, 2, roofTid);
  fill(map.structures, x, y + 2, w, 1, TID.wall);
  const dx = x + Math.floor(w / 2);
  set(map.structures, dx, y + 2, TID.door);
  fill(map.ground, x - 1, y + 3, w + 2, 1, TID.cobble);
  if (sign) {
    set(map.structures, dx + 1, y + 3, signTid || TID.signShrine);
  }
  if (doorDest) {
    map.doors.push({ x: dx, y: y + 2, dest: doorDest, kind: "enter" });
  }
  return { doorX: dx, doorY: y + 2 };
}

function scatterTrees(map, spots, kind) {
  for (const [x, y] of spots) {
    map.props.push({ kind: kind || "treePine", x, y });
    set(map.structures, x + 1, y + 1, TID.wood);
    set(map.canopy, x, y, 1);
    set(map.canopy, x + 1, y, 1);
  }
}

function baseTown(opts) {
  const w = TOWN_W;
  const h = TOWN_H;
  const groundTid = opts.ground || TID.grass;
  const map = {
    id: opts.id,
    lessonId: opts.lessonId,
    title: opts.title,
    titleJp: opts.titleJp,
    titleHud: opts.titleHud || opts.titleJp,
    w,
    h,
    spawn: opts.spawn,
    shrine: opts.shrine,
    ground: grid(w, h, groundTid),
    structures: grid(w, h, TID.empty),
    canopy: grid(w, h, TID.empty),
    props: [],
    entities: [],
    doors: [],
    dungeon: false,
    interior: false
  };
  ring(map, TID.cliff);
  return map;
}

function interiorMap(opts) {
  const w = opts.w || 16;
  const h = opts.h || 12;
  const floor = opts.floorTid || TID.tatami;
  const map = {
    id: opts.id,
    lessonId: opts.lessonId,
    title: opts.title,
    titleJp: opts.titleJp,
    titleHud: opts.titleHud || opts.titleJp,
    w,
    h,
    spawn: opts.spawn,
    shrine: opts.shrine || opts.spawn,
    ground: grid(w, h, floor),
    structures: grid(w, h, TID.empty),
    canopy: grid(w, h, TID.empty),
    props: [],
    entities: opts.entities || [],
    doors: [],
    dungeon: false,
    interior: true,
    exit: opts.exit
  };
  ring(map, TID.wall);
  const dx = opts.spawn.x;
  const dy = h - 2;
  set(map.structures, dx, dy, TID.door);
  map.doors.push({
    x: dx, y: dy, dest: opts.exit.mapId,
    destX: opts.exit.x, destY: opts.exit.y, kind: "exit"
  });
  map.spawn = { x: dx, y: dy - 1 };
  return map;
}

function dungeonMap(opts) {
  const s = DUNGEON_SIZE;
  const map = {
    id: opts.id,
    lessonId: opts.lessonId,
    title: opts.title,
    titleJp: opts.titleJp,
    titleHud: opts.titleHud || opts.titleJp,
    w: s,
    h: s,
    spawn: opts.spawn,
    shrine: opts.spawn,
    ground: grid(s, s, TID.dungeonFloor),
    structures: grid(s, s, TID.dungeonWall),
    canopy: grid(s, s, TID.empty),
    props: [],
    entities: [],
    doors: [],
    dungeon: true,
    floor: opts.floor,
    interior: false
  };
  for (const r of opts.rooms) {
    fill(map.structures, r.x, r.y, r.w, r.h, TID.empty);
    fill(map.ground, r.x, r.y, r.w, r.h, TID.dungeonFloor);
  }
  for (const c of opts.corridors || []) {
    fill(map.structures, c.x, c.y, c.w, c.h, TID.empty);
    fill(map.ground, c.x, c.y, c.w, c.h, TID.dungeonFloor);
  }
  ring(map, TID.dungeonWall);
  return map;
}

function buildMeishi() {
  const map = baseTown({
    id: "meishi_village",
    lessonId: 1,
    title: "Meishi Village",
    titleJp: "名刺の村",
    titleHud: "名刺の村（第1課）",
    spawn: { x: 14, y: 16 },
    shrine: { x: 21, y: 6 }
  });
  fill(map.ground, 2, 2, 6, 5, TID.water);
  hpath(map.ground, 2, 16, 24, TID.cobble);
  vpath(map.ground, 14, 4, 13, TID.cobble);
  hpath(map.ground, 8, 10, 14, TID.cobble);
  vpath(map.ground, 8, 10, 7, TID.cobble);
  vpath(map.ground, 21, 6, 5, TID.cobble);
  hpath(map.ground, 18, 6, 6, TID.cobble);

  const shrine = house(map, 18, 3, 7, {
    roof: TID.kawara, doorDest: "meishi_shrine", sign: true, signTid: TID.signShrine
  });
  map.shrine = { x: shrine.doorX, y: shrine.doorY };
  house(map, 4, 11, 6, {
    roof: TID.kawara, doorDest: "meishi_shop", sign: true, signTid: TID.signShop
  });
  house(map, 18, 11, 6, {
    roof: TID.kawara, doorDest: "meishi_dojo", sign: true, signTid: TID.signDojo
  });
  fill(map.structures, 21, 15, 4, 2, TID.kawaraAo);
  fill(map.structures, 21, 17, 4, 1, TID.wall);
  set(map.structures, 23, 17, TID.door);
  set(map.structures, 24, 16, TID.signTower);
  map.doors.push({
    x: 23, y: 17, dest: "meishi_cellar_1", kind: "dungeon", needCrest: true
  });
  hpath(map.ground, 21, 18, 5, TID.cobble);
  vpath(map.ground, 23, 16, 3, TID.cobble);

  map.props.push({ kind: "torii", x: 13, y: 7 });
  scatterTrees(map, [
    [2, 7], [5, 7], [9, 3], [11, 3], [25, 4], [25, 8],
    [2, 13], [10, 13], [15, 13], [25, 12], [3, 17], [9, 17]
  ], "treePine");
  fill(map.ground, 12, 9, 3, 2, TID.flower);
  fill(map.ground, 15, 11, 2, 2, TID.flower);
  set(map.structures, 12, 10, TID.signShrine);
  map.entities = [
    { id: "noticeboard", kind: "notice", x: 12, y: 10, who: "npc", name: "掲示板",
      line: "名刺の村へようこそ。祠・道場・店は建物の扉から入る。調べるで看板を読む。" },
    { id: "npc_yamada", kind: "npc", x: 11, y: 11, who: "npc", name: "山田さん", line: "これは　ほん　です。" },
    { id: "npc_miller", kind: "npc", x: 13, y: 11, who: "npc", name: "ミラーさん", line: "わたしは　マイク・ミラー　です。" },
    { id: "npc_sato", kind: "npc", x: 16, y: 9, who: "npc", name: "佐藤さん", line: "あのひとは　せんせい　です。" },
    { id: "gatekeeper", kind: "gatekeeper", x: 14, y: 18, who: "nao", name: "門番カゲ名詞", line: "名詞を極めぬ者は通さぬ。" }
  ];
  return map;
}

function buildKizashi() {
  const map = baseTown({
    id: "kizashi_sky_watch",
    lessonId: 43,
    title: "Kizashi Sky-Watch",
    titleJp: "きざしの見張り台",
    titleHud: "きざしの見張り台（第43課）",
    spawn: { x: 6, y: 16 },
    shrine: { x: 21, y: 5 },
    ground: TID.stone
  });
  fill(map.ground, 1, 1, map.w - 2, map.h - 2, TID.stone);
  fill(map.ground, 2, 2, 5, 4, TID.water);
  hpath(map.ground, 2, 16, 24, TID.cobble);
  vpath(map.ground, 6, 5, 12, TID.cobble);
  hpath(map.ground, 6, 9, 16, TID.cobble);
  vpath(map.ground, 20, 5, 5, TID.cobble);

  const shrine = house(map, 18, 2, 7, {
    roof: TID.kawaraAo, doorDest: "kizashi_shrine", sign: true, signTid: TID.signShrine
  });
  map.shrine = { x: shrine.doorX, y: shrine.doorY };
  house(map, 9, 10, 6, {
    roof: TID.kawaraAo, doorDest: "kizashi_dojo", sign: true, signTid: TID.signDojo
  });
  house(map, 2, 10, 6, {
    roof: TID.kawara, doorDest: "kizashi_shop", sign: true, signTid: TID.signShop
  });
  fill(map.structures, 16, 2, 2, 4, TID.spire);
  fill(map.structures, 15, 4, 5, 2, TID.kawaraAo);
  fill(map.structures, 15, 6, 5, 1, TID.wall);
  set(map.structures, 17, 6, TID.door);
  set(map.structures, 18, 6, TID.signTower);
  map.doors.push({
    x: 17, y: 6, dest: "stormfront_1", kind: "dungeon", needCrest: true
  });
  hpath(map.ground, 15, 7, 6, TID.cobble);
  vpath(map.ground, 17, 6, 4, TID.cobble);

  map.props.push({ kind: "torii", x: 5, y: 6 });
  scatterTrees(map, [
    [10, 3], [12, 3], [24, 8], [24, 12], [10, 14], [22, 14], [3, 17], [12, 17], [20, 17]
  ], "treeMaple");
  set(map.structures, 8, 9, TID.signTower);
  map.entities = [
    { id: "noticeboard", kind: "notice", x: 8, y: 9, who: "npc", name: "掲示板",
      line: "きざしの見張り台。Vます＋そうです。いい→よさそうです。Stormfront Spire：降将フリソウ。" },
    { id: "watcher_a", kind: "npc", x: 7, y: 12, who: "npc", name: "見張り", line: "あしたは　あめが　ふりそうです。" },
    { id: "watcher_b", kind: "npc", x: 5, y: 14, who: "npc", name: "ソラ", line: "ちょっと　行って来ます。" },
    { id: "watcher_c", kind: "npc", x: 11, y: 9, who: "npc", name: "ヒナ", line: "この空は　よさそうです。" },
    { id: "furisou", kind: "boss", x: 17, y: 8, who: "nao", name: "降将フリソウ", line: "空が　降りそうです……！" }
  ];
  return map;
}

function shrineInterior(id, lessonId, titleJp, exit, line) {
  const map = interiorMap({
    id, lessonId, title: titleJp, titleJp, titleHud: titleJp,
    w: 16, h: 12, floorTid: TID.tatami,
    spawn: { x: 8, y: 9 },
    exit
  });
  fill(map.ground, 6, 3, 4, 3, TID.wood);
  set(map.structures, 8, 3, TID.altar);
  set(map.ground, 8, 5, TID.rula);
  map.shrine = { x: 8, y: 3 };
  map.entities = [
    { id: "altar", kind: "shrine", x: 8, y: 3, who: "npc", name: "祠", line: line || "四段の鍛錬の祠です。" }
  ];
  return map;
}

function dojoInterior(id, lessonId, titleJp, exit) {
  const map = interiorMap({
    id, lessonId, title: titleJp, titleJp, titleHud: titleJp,
    w: 16, h: 12, floorTid: TID.floor,
    spawn: { x: 8, y: 9 },
    exit
  });
  fill(map.ground, 3, 3, 10, 4, TID.wood);
  map.entities = [
    { id: "nao", kind: "dojo", x: 8, y: 4, who: "nao", name: "直人先生", line: "ギルド道場へようこそ。" }
  ];
  return map;
}

function shopInterior(id, lessonId, titleJp, exit) {
  const map = interiorMap({
    id, lessonId, title: titleJp, titleJp, titleHud: titleJp,
    w: 16, h: 12, floorTid: TID.floor,
    spawn: { x: 8, y: 9 },
    exit
  });
  fill(map.structures, 2, 2, 5, 2, TID.wood);
  fill(map.structures, 9, 2, 5, 2, TID.wood);
  map.entities = [
    { id: "mart", kind: "mart", x: 4, y: 4, who: "npc", name: "よろず屋", line: "やくそうは 8G です。" },
    { id: "inn", kind: "inn", x: 11, y: 4, who: "npc", name: "宿屋", line: "休むと HP が全快します。" }
  ];
  return map;
}

function buildMeishiCellar1() {
  const map = dungeonMap({
    id: "meishi_cellar_1",
    lessonId: 1,
    title: "Meishi Cellar 1",
    titleJp: "名刺の地下 1",
    floor: 1,
    spawn: { x: 4, y: 3 },
    rooms: [
      { x: 2, y: 2, w: 6, h: 6 },
      { x: 12, y: 3, w: 8, h: 7 },
      { x: 4, y: 14, w: 8, h: 7 },
      { x: 15, y: 14, w: 7, h: 7 }
    ],
    corridors: [
      { x: 7, y: 4, w: 6, h: 2 },
      { x: 5, y: 7, w: 2, h: 8 },
      { x: 11, y: 16, w: 5, h: 2 },
      { x: 16, y: 9, w: 2, h: 6 }
    ]
  });
  set(map.structures, 3, 3, TID.stairs);
  set(map.structures, 18, 17, TID.stairs);
  set(map.structures, 15, 5, TID.chest);
  set(map.structures, 6, 16, TID.chest);
  map.doors.push({ x: 3, y: 3, dest: "meishi_village", destX: 23, destY: 18, kind: "exit" });
  map.doors.push({ x: 18, y: 17, dest: "meishi_cellar_2", kind: "enter" });
  map.entities = [
    { id: "chest_a", kind: "chest", x: 15, y: 5, name: "宝箱", line: "やくそうを手に入れた。" },
    { id: "chest_b", kind: "chest", x: 6, y: 16, name: "宝箱", line: "Gold +5" }
  ];
  return map;
}

function buildMeishiCellar2() {
  const map = dungeonMap({
    id: "meishi_cellar_2",
    lessonId: 1,
    title: "Meishi Cellar 2",
    titleJp: "名刺の地下 2",
    floor: 2,
    spawn: { x: 17, y: 17 },
    rooms: [
      { x: 3, y: 3, w: 7, h: 7 },
      { x: 13, y: 4, w: 8, h: 6 },
      { x: 8, y: 13, w: 10, h: 8 }
    ],
    corridors: [
      { x: 9, y: 6, w: 5, h: 2 },
      { x: 16, y: 9, w: 2, h: 6 }
    ]
  });
  set(map.structures, 18, 17, TID.stairs);
  set(map.structures, 5, 5, TID.chest);
  map.doors.push({ x: 18, y: 17, dest: "meishi_cellar_1", destX: 18, destY: 17, kind: "exit" });
  map.entities = [
    { id: "chest_c", kind: "chest", x: 5, y: 5, name: "宝箱", line: "Gold +8" }
  ];
  return map;
}

function buildStorm1() {
  const map = dungeonMap({
    id: "stormfront_1",
    lessonId: 43,
    title: "Stormfront Spire 1",
    titleJp: "嵐の尖塔 1",
    floor: 1,
    spawn: { x: 5, y: 20 },
    rooms: [
      { x: 2, y: 16, w: 7, h: 6 },
      { x: 12, y: 12, w: 9, h: 8 },
      { x: 3, y: 3, w: 8, h: 7 },
      { x: 14, y: 3, w: 7, h: 6 }
    ],
    corridors: [
      { x: 8, y: 18, w: 6, h: 2 },
      { x: 16, y: 9, w: 2, h: 5 },
      { x: 10, y: 6, w: 5, h: 2 },
      { x: 5, y: 9, w: 2, h: 8 }
    ]
  });
  set(map.structures, 4, 20, TID.stairs);
  set(map.structures, 17, 5, TID.stairs);
  set(map.structures, 14, 14, TID.chest);
  map.doors.push({ x: 4, y: 20, dest: "kizashi_sky_watch", destX: 17, destY: 7, kind: "exit" });
  map.doors.push({ x: 17, y: 5, dest: "stormfront_2", kind: "enter" });
  map.entities = [
    { id: "chest_s1", kind: "chest", x: 14, y: 14, name: "宝箱", line: "やくそうを手に入れた。" }
  ];
  return map;
}

function buildStorm2() {
  const map = dungeonMap({
    id: "stormfront_2",
    lessonId: 43,
    title: "Stormfront Spire 2",
    titleJp: "嵐の尖塔 2",
    floor: 2,
    spawn: { x: 16, y: 18 },
    rooms: [
      { x: 8, y: 8, w: 10, h: 10 },
      { x: 3, y: 16, w: 6, h: 5 },
      { x: 15, y: 16, w: 6, h: 5 }
    ],
    corridors: [
      { x: 8, y: 18, w: 8, h: 2 }
    ]
  });
  set(map.structures, 17, 18, TID.stairs);
  set(map.ground, 13, 12, TID.rula);
  map.doors.push({ x: 17, y: 18, dest: "stormfront_1", destX: 17, destY: 5, kind: "exit" });
  map.entities = [
    { id: "furisou", kind: "boss", x: 13, y: 11, who: "nao", name: "降将フリソウ", line: "よさそうな　兆しでは　ない。" }
  ];
  return map;
}

export const MAPS = {
  meishi_village: buildMeishi(),
  meishi_shrine: shrineInterior("meishi_shrine", 1, "名刺の祠", { mapId: "meishi_village", x: 21, y: 6 }, "四段の鍛錬の祠です。"),
  meishi_dojo: dojoInterior("meishi_dojo", 1, "名刺の道場", { mapId: "meishi_village", x: 21, y: 14 }),
  meishi_shop: shopInterior("meishi_shop", 1, "名刺の店", { mapId: "meishi_village", x: 7, y: 14 }),
  meishi_cellar_1: buildMeishiCellar1(),
  meishi_cellar_2: buildMeishiCellar2(),
  kizashi_sky_watch: buildKizashi(),
  kizashi_shrine: shrineInterior("kizashi_shrine", 43, "きざしの祠", { mapId: "kizashi_sky_watch", x: 21, y: 5 }, "兆しの祠。四段鍛錬。"),
  kizashi_dojo: dojoInterior("kizashi_dojo", 43, "きざしの道場", { mapId: "kizashi_sky_watch", x: 12, y: 13 }),
  kizashi_shop: shopInterior("kizashi_shop", 43, "きざしの店", { mapId: "kizashi_sky_watch", x: 5, y: 13 }),
  stormfront_1: buildStorm1(),
  stormfront_2: buildStorm2()
};

export function mapById(id) {
  return MAPS[id] || MAPS.meishi_village;
}

export function walkable(map, x, y) {
  if (!map || x < 0 || y < 0 || x >= map.w || y >= map.h) return false;
  const s = map.structures[y][x];
  const g = map.ground[y][x];
  if (BLOCK.has(s)) return false;
  if (g === TID.water) return false;
  return true;
}

export function bfsPath(map, from, to) {
  if (!walkable(map, to.x, to.y)) return [];
  if (from.x === to.x && from.y === to.y) return [];
  const key = (x, y) => x + "," + y;
  const q = [{ x: from.x, y: from.y }];
  const prev = new Map();
  prev.set(key(from.x, from.y), null);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (q.length) {
    const cur = q.shift();
    if (cur.x === to.x && cur.y === to.y) break;
    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const k = key(nx, ny);
      if (prev.has(k) || !walkable(map, nx, ny)) continue;
      prev.set(k, cur);
      q.push({ x: nx, y: ny });
    }
  }
  if (!prev.has(key(to.x, to.y))) return [];
  const path = [];
  let cur = { x: to.x, y: to.y };
  while (cur) {
    path.push(cur);
    cur = prev.get(key(cur.x, cur.y));
  }
  path.reverse();
  path.shift();
  return path;
}

export function facingOf(dx, dy) {
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "right" : "left";
  if (dy < 0) return "up";
  return "down";
}

export function entityAt(map, x, y) {
  return (map.entities || []).find(e => e.x === x && e.y === y) || null;
}

export function doorAt(map, x, y) {
  return (map.doors || []).find(d => d.x === x && d.y === y) || null;
}

export function facingTile(x, y, facing) {
  if (facing === "up") return { x, y: y - 1 };
  if (facing === "down") return { x, y: y + 1 };
  if (facing === "left") return { x: x - 1, y };
  return { x: x + 1, y };
}

function camFor(map, visX, visY) {
  const maxX = Math.max(0, map.w * TILE - VIEW_W);
  const maxY = Math.max(0, map.h * TILE - VIEW_H);
  const camX = Math.max(0, Math.min(maxX, visX * TILE - VIEW_W / 2 + TILE / 2));
  const camY = Math.max(0, Math.min(maxY, visY * TILE - VIEW_H / 2 + 8));
  return { camX, camY };
}

export function createWorldRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  ctx.imageSmoothingEnabled = false;

  function draw(map, view) {
    if (!map) return;
    const visX = view.visX != null ? view.visX : view.x;
    const visY = view.visY != null ? view.visY : view.y;
    const { camX, camY } = camFor(map, visX, visY);
    const frame = (view.now && Math.floor(view.now / 400) % 2) || 0;
    const walkFrame = view.walkFrame || 0;

    const x0 = Math.max(0, Math.floor(camX / TILE) - 1);
    const y0 = Math.max(0, Math.floor(camY / TILE) - 1);
    const x1 = Math.min(map.w, Math.ceil((camX + VIEW_W) / TILE) + 1);
    const y1 = Math.min(map.h, Math.ceil((camY + VIEW_H) / TILE) + 1);

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        blitTile(ctx, map.ground[y][x], x * TILE - camX, y * TILE - camY, frame);
      }
    }
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const s = map.structures[y][x];
        if (s && s !== TID.empty) {
          blitTile(ctx, s, x * TILE - camX, y * TILE - camY, frame);
        }
      }
    }

    const sprites = [];
    for (const p of map.props || []) {
      sprites.push({
        y: p.y * TILE + 24,
        draw() {
          blitProp(ctx, p.kind, p.x * TILE - camX, p.y * TILE - camY);
        }
      });
    }
    for (const e of map.entities || []) {
      sprites.push({
        y: e.y * TILE + 16,
        draw() {
          const dx = e.x * TILE - camX;
          const dy = e.y * TILE - camY - 8;
          blitChibi(ctx, e.who || "npc", "down", 0, dx, dy);
        }
      });
    }
    sprites.push({
      y: visY * TILE + 16,
      draw() {
        const dx = Math.round(visX * TILE - camX);
        const dy = Math.round(visY * TILE - camY - 8);
        blitChibi(ctx, "hero", view.facing || "down", walkFrame, dx, dy);
      }
    });
    sprites.sort((a, b) => a.y - b.y);
    for (const s of sprites) s.draw();

    if (view.fade && view.fade > 0) {
      ctx.fillStyle = `rgba(0,0,0,${Math.min(1, view.fade)})`;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
  }

  return {
    draw,
    canvasToTile(clientX, clientY, view, map) {
      const rect = canvas.getBoundingClientRect();
      const sx = VIEW_W / rect.width;
      const sy = VIEW_H / rect.height;
      const visX = view.visX != null ? view.visX : view.x;
      const visY = view.visY != null ? view.visY : view.y;
      const { camX, camY } = camFor(map, visX, visY);
      const x = Math.floor(((clientX - rect.left) * sx + camX) / TILE);
      const y = Math.floor(((clientY - rect.top) * sy + camY) / TILE);
      return { x, y };
    },
    async preload() {
      await loadAtlas();
    }
  };
}

export { loadAtlas };
