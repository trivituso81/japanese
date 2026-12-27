/**
 * 16×16 tile overworld. Canvas 320×180, integer 2×, pixelated.
 * BFS tap-to-walk, WASD/arrows, coarse D-pad.
 */

export const TILE = 16;
export const VIEW_W = 320;
export const VIEW_H = 180;
export const MAP_SIZE = 16;

export const T = Object.freeze({
  grass: 0, path: 1, wall: 2, water: 3, floor: 4, shrine: 5,
  door: 6, stairs: 7, wood: 8, notice: 9, flower: 10, stone: 11,
  roof: 12, dojo: 13, spire: 14
});

const WALK = new Set([T.grass, T.path, T.floor, T.shrine, T.door, T.stairs, T.flower, T.stone, T.dojo, T.wood]);

const TILE_FILES = {
  [T.grass]: "grass", [T.path]: "path", [T.wall]: "wall", [T.water]: "water",
  [T.floor]: "floor", [T.shrine]: "shrine", [T.door]: "door", [T.stairs]: "stairs",
  [T.wood]: "wood", [T.notice]: "notice", [T.flower]: "flower", [T.stone]: "stone",
  [T.roof]: "roof", [T.dojo]: "dojo", [T.spire]: "spire"
};

function row(s) {
  return s.split("").map(ch => {
    const map = {
      "#": T.wall, ".": T.grass, "p": T.path, "w": T.water, "f": T.floor,
      "S": T.shrine, "D": T.door, "s": T.stairs, "m": T.wood, "n": T.notice,
      "*": T.flower, "k": T.stone, "r": T.roof, "J": T.dojo, "P": T.spire
    };
    return map[ch] == null ? T.grass : map[ch];
  });
}

export const MAPS = {
  meishi_village: {
    id: "meishi_village",
    lessonId: 1,
    title: "Meishi Village",
    titleJp: "名詞の村",
    spawn: { x: 3, y: 8 },
    shrine: { x: 10, y: 6 },
    tiles: [
      row("################"),
      row("#wwww..rrrr....#"),
      row("#wwww..rDmr....#"),
      row("#pppppppD.r....#"),
      row("#p.....pmmD....#"),
      row("#p.n...pppppppp#"),
      row("#p.....*..S....#"),
      row("#p..***p.......#"),
      row("#ppppppp.......#"),
      row("#......p..s....#"),
      row("#......p.......#"),
      row("#......p...D...#"),
      row("#......pppppppp#"),
      row("#........**....#"),
      row("#..............#"),
      row("################")
    ],
    entities: [
      { id: "npc_yamada", kind: "npc", x: 4, y: 7, sprite: "npc", name: "山田さん", line: "これは　ほん　です。" },
      { id: "npc_miller", kind: "npc", x: 5, y: 7, sprite: "npc", name: "ミラーさん", line: "わたしは　マイク・ミラー　です。" },
      { id: "npc_sato", kind: "npc", x: 6, y: 7, sprite: "npc", name: "佐藤さん", line: "あのひとは　せんせい　です。" },
      { id: "noticeboard", kind: "notice", x: 3, y: 5, sprite: "notice", name: "掲示板", line: "名詞の村へようこそ。看板を読んで、祠で鍛えてください。" },
      { id: "mart", kind: "mart", x: 9, y: 2, sprite: "npc", name: "よろず屋", line: "道具屋は Phase 2 で開きます。" },
      { id: "inn", kind: "inn", x: 10, y: 4, sprite: "npc", name: "宿屋", line: "宿屋は Phase 2 です。今は祠で目が覚めます。" },
      { id: "shrine", kind: "shrine", x: 10, y: 6, sprite: "shrine", name: "祠", line: "四段の鍛錬の祠です。" },
      { id: "dungeon", kind: "dungeon", x: 10, y: 9, sprite: "stairs", name: "地下", dest: "meishi_cellar_1" },
      { id: "gatekeeper", kind: "gatekeeper", x: 11, y: 11, sprite: "kage", name: "門番カゲ名詞", line: "名詞を極めぬ者は通さぬ。" }
    ]
  },
  meishi_cellar_1: {
    id: "meishi_cellar_1",
    lessonId: 1,
    title: "Meishi Cellar 1",
    dungeon: true,
    floor: 1,
    spawn: { x: 2, y: 2 },
    shrine: { x: 2, y: 2 },
    tiles: [
      row("################"),
      row("#ffffffffff....#"),
      row("#f........f....#"),
      row("#f..kkkk..f....#"),
      row("#f..kssk..f....#"),
      row("#f..kkkk..f....#"),
      row("#f........f....#"),
      row("#ffffffffff....#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("################")
    ],
    entities: [
      { id: "up", kind: "stairs_up", x: 2, y: 2, sprite: "stairs", name: "地上", dest: "meishi_village", destX: 10, destY: 9 },
      { id: "down", kind: "dungeon", x: 8, y: 4, sprite: "stairs", name: "B2", dest: "meishi_cellar_2" }
    ]
  },
  meishi_cellar_2: {
    id: "meishi_cellar_2",
    lessonId: 1,
    title: "Meishi Cellar 2",
    dungeon: true,
    floor: 2,
    spawn: { x: 8, y: 8 },
    shrine: { x: 8, y: 8 },
    tiles: [
      row("################"),
      row("#..............#"),
      row("#..ffffffffff..#"),
      row("#..f........f..#"),
      row("#..f..kkkk..f..#"),
      row("#..f..k..k..f..#"),
      row("#..f..kkkk..f..#"),
      row("#..f........f..#"),
      row("#..ffffffffff..#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("################")
    ],
    entities: [
      { id: "up", kind: "stairs_up", x: 8, y: 8, sprite: "stairs", name: "B1", dest: "meishi_cellar_1", destX: 8, destY: 4 }
    ]
  },
  kizashi_sky_watch: {
    id: "kizashi_sky_watch",
    lessonId: 43,
    title: "Kizashi Sky-Watch",
    titleJp: "兆しのスカイウォッチ",
    spawn: { x: 4, y: 10 },
    shrine: { x: 12, y: 4 },
    tiles: [
      row("################"),
      row("#kkkk..PPPP....#"),
      row("#k..k..PssP....#"),
      row("#k..kppD..P....#"),
      row("#kkkkp.pppS....#"),
      row("#....p.J.......#"),
      row("#....ppp.......#"),
      row("#.**.p..mmD....#"),
      row("#....p..n......#"),
      row("#....pppppppp..#"),
      row("#....p.........#"),
      row("#....p.........#"),
      row("#....pppppppppp#"),
      row("#..............#"),
      row("#..............#"),
      row("################")
    ],
    entities: [
      { id: "watcher_a", kind: "npc", x: 3, y: 8, sprite: "npc", name: "見張り", line: "あしたは　あめが　ふりそうです。" },
      { id: "watcher_b", kind: "npc", x: 5, y: 10, sprite: "npc", name: "ソラ", line: "ちょっと　行って来ます。" },
      { id: "watcher_c", kind: "npc", x: 6, y: 8, sprite: "npc", name: "ヒナ", line: "この空は　よさそうです。" },
      { id: "noticeboard", kind: "notice", x: 8, y: 8, sprite: "notice", name: "掲示板", line: "Vます + そうです。いい → よさそうです。Vて来ます。Stormfront Spire: 降将フリソウ。" },
      { id: "mart", kind: "mart", x: 10, y: 7, sprite: "npc", name: "よろず屋", line: "道具屋は Phase 2 で開きます。" },
      { id: "inn", kind: "inn", x: 11, y: 7, sprite: "npc", name: "宿屋", line: "空の宿は Phase 2 です。" },
      { id: "shrine", kind: "shrine", x: 12, y: 4, sprite: "shrine", name: "祠", line: "兆しの祠。四段鍛錬。" },
      { id: "dojo", kind: "dojo", x: 7, y: 5, sprite: "nao", name: "直人先生", line: "ギルド道場へようこそ。" },
      { id: "dungeon", kind: "dungeon", x: 9, y: 2, sprite: "stairs", name: "Stormfront Spire", dest: "stormfront_1" },
      { id: "furisou", kind: "boss", x: 8, y: 2, sprite: "furisou", name: "降将フリソウ", line: "空が　降りそうです……！" }
    ]
  },
  stormfront_1: {
    id: "stormfront_1",
    lessonId: 43,
    title: "Stormfront Spire 1",
    dungeon: true,
    floor: 1,
    spawn: { x: 3, y: 12 },
    shrine: { x: 3, y: 12 },
    tiles: [
      row("################"),
      row("#kkkkkkkkkkkkkk#"),
      row("#k............k#"),
      row("#k..PPPPPP....k#"),
      row("#k..P....P....k#"),
      row("#k..P..s.P....k#"),
      row("#k..PPPPPP....k#"),
      row("#k............k#"),
      row("#k............k#"),
      row("#k............k#"),
      row("#k............k#"),
      row("#k............k#"),
      row("#k............k#"),
      row("#kkkkkkkkkkkkkk#"),
      row("#..............#"),
      row("################")
    ],
    entities: [
      { id: "up", kind: "stairs_up", x: 3, y: 12, sprite: "stairs", name: "地上", dest: "kizashi_sky_watch", destX: 9, destY: 2 },
      { id: "down", kind: "dungeon", x: 8, y: 5, sprite: "stairs", name: "Spire 2", dest: "stormfront_2" }
    ]
  },
  stormfront_2: {
    id: "stormfront_2",
    lessonId: 43,
    title: "Stormfront Spire 2",
    dungeon: true,
    floor: 2,
    spawn: { x: 8, y: 10 },
    shrine: { x: 8, y: 10 },
    tiles: [
      row("################"),
      row("#kkkkkkkkkkkkkk#"),
      row("#k............k#"),
      row("#k....PPPP....k#"),
      row("#k....P..P....k#"),
      row("#k....P..P....k#"),
      row("#k....PPPP....k#"),
      row("#k............k#"),
      row("#k............k#"),
      row("#k............k#"),
      row("#k............k#"),
      row("#kkkkkkkkkkkkkk#"),
      row("#..............#"),
      row("#..............#"),
      row("#..............#"),
      row("################")
    ],
    entities: [
      { id: "up", kind: "stairs_up", x: 8, y: 10, sprite: "stairs", name: "Spire 1", dest: "stormfront_1", destX: 8, destY: 5 },
      { id: "furisou", kind: "boss", x: 8, y: 5, sprite: "furisou", name: "降将フリソウ", line: "よさそうな　兆しでは　ない。" }
    ]
  }
};

export function mapById(id) {
  return MAPS[id] || MAPS.meishi_village;
}

export function walkable(map, x, y) {
  if (x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE) return false;
  const t = map.tiles[y][x];
  return WALK.has(t);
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

export function facingTile(x, y, facing) {
  if (facing === "up") return { x, y: y - 1 };
  if (facing === "down") return { x, y: y + 1 };
  if (facing === "left") return { x: x - 1, y };
  return { x: x + 1, y };
}

const imgCache = new Map();

function loadImg(src) {
  if (typeof Image === "undefined") return null;
  if (imgCache.has(src)) return imgCache.get(src);
  const im = new Image();
  im.src = src;
  imgCache.set(src, im);
  return im;
}

function tileSrc(name) {
  return new URL(`../../assets/quest/tiles/${name}.png`, import.meta.url).href;
}

function spriteSrc(name) {
  return new URL(`../../assets/quest/sprites/${name}.png`, import.meta.url).href;
}

function monsterSrc(name) {
  return new URL(`../../assets/quest/monsters/${name}.png`, import.meta.url).href;
}

const TILE_FILL = {
  [T.grass]: "#3d7a3a", [T.path]: "#c2a36b", [T.wall]: "#4a3b2f", [T.water]: "#2a6aa5",
  [T.floor]: "#6b5a4a", [T.shrine]: "#d4b45a", [T.door]: "#7a4a2a", [T.stairs]: "#8899aa",
  [T.wood]: "#8a5a32", [T.notice]: "#d8c07a", [T.flower]: "#4a8a4a", [T.stone]: "#7a8490",
  [T.roof]: "#8b2e2e", [T.dojo]: "#5a4a8a", [T.spire]: "#3a4a6a"
};

export function createWorldRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  ctx.imageSmoothingEnabled = false;
  return {
    draw(map, player, companions) {
      const camX = Math.max(0, Math.min(MAP_SIZE * TILE - VIEW_W, player.x * TILE - VIEW_W / 2 + TILE / 2));
      const camY = Math.max(0, Math.min(MAP_SIZE * TILE - VIEW_H, player.y * TILE - VIEW_H / 2 + TILE / 2));
      ctx.fillStyle = "#0d1a14";
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      for (let y = 0; y < MAP_SIZE; y++) {
        for (let x = 0; x < MAP_SIZE; x++) {
          const t = map.tiles[y][x];
          const dx = x * TILE - camX;
          const dy = y * TILE - camY;
          const name = TILE_FILES[t];
          const im = loadImg(tileSrc(name));
          if (im && im.complete && im.naturalWidth) ctx.drawImage(im, dx, dy, TILE, TILE);
          else {
            ctx.fillStyle = TILE_FILL[t] || "#385";
            ctx.fillRect(dx, dy, TILE, TILE);
          }
        }
      }
      for (const e of map.entities || []) {
        const dx = e.x * TILE - camX;
        const dy = e.y * TILE - camY - 2;
        const tileSprites = new Set(["notice", "shrine", "dojo", "stairs", "door", "path", "wood", "spire"]);
        const src = e.sprite === "furisou" || e.sprite === "kage"
          ? monsterSrc(e.sprite)
          : tileSprites.has(e.sprite)
            ? tileSrc(e.sprite)
            : spriteSrc(e.sprite || "npc");
        const im = loadImg(src);
        if (im && im.complete && im.naturalWidth) ctx.drawImage(im, dx, dy, TILE, TILE);
        else {
          ctx.fillStyle = "#e8d5a3";
          ctx.fillRect(dx + 3, dy + 2, 10, 12);
        }
      }
      const px = player.x * TILE - camX;
      const py = player.y * TILE - camY - 3;
      const hero = loadImg(spriteSrc("hero_" + (player.facing || "down")));
      if (hero && hero.complete && hero.naturalWidth) ctx.drawImage(hero, px, py, TILE, TILE);
      else {
        ctx.fillStyle = "#f2c14e";
        ctx.fillRect(px + 4, py + 2, 8, 12);
      }
      (companions || []).slice(0, 3).forEach((id, i) => {
        const im = loadImg(spriteSrc(id));
        const cx = px - 12 - i * 10;
        const cy = py + 4;
        if (im && im.complete && im.naturalWidth) ctx.drawImage(im, cx, cy, 12, 12);
      });
    },
    canvasToTile(clientX, clientY, player) {
      const rect = canvas.getBoundingClientRect();
      const sx = VIEW_W / rect.width;
      const sy = VIEW_H / rect.height;
      const camX = Math.max(0, Math.min(MAP_SIZE * TILE - VIEW_W, player.x * TILE - VIEW_W / 2 + TILE / 2));
      const camY = Math.max(0, Math.min(MAP_SIZE * TILE - VIEW_H, player.y * TILE - VIEW_H / 2 + TILE / 2));
      const x = Math.floor((clientX - rect.left) * sx + camX) / TILE;
      const y = Math.floor(((clientY - rect.top) * sy + camY) / TILE);
      return { x: Math.floor(x), y: Math.floor(y) };
    },
    preload() {
      Object.values(TILE_FILES).forEach(n => loadImg(tileSrc(n)));
      ["hero_down", "hero_up", "hero_left", "hero_right", "npc", "nao", "furi", "shiori", "hibiki"].forEach(n => loadImg(spriteSrc(n)));
      ["kage", "furisou", "slime"].forEach(n => loadImg(monsterSrc(n)));
    }
  };
}
