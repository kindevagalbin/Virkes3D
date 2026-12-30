/**
 * Kapskiss: räknar ut om det köpta materialet räcker och var delarna får plats.
 * Rena beräkningar utan DOM.
 *
 * Varje material (t.ex. "skiva:18" eller "regel:45x95") har rader med det man
 * köper. places är null så länge appen lägger ut delarna själv; så fort man
 * flyttar en del sparas allas lägen och ändras bara av användaren.
 */
import { materialOf, compareMaterials } from "./cutlist.js";
import { round, LIMITS } from "./model.js";

const WOOD_LENGTHS = [3600, 4200, 4800, 5400];
const EPS = 0.01;

/** Alla material i ritningen med sina delar, numrerade i ordning. */
export function planMaterials(parts) {
  const found = new Map();
  for (const part of parts) {
    const m = materialOf(part);
    if (!found.has(m.key)) found.set(m.key, { ...m, pieces: [] });
    const { pieces } = found.get(m.key);
    pieces.push({ id: part.id, nr: pieces.length + 1, name: part.name.trim() || "Namnlös del", length: part.length, width: m.wide });
  }
  return [...found.values()].sort(compareMaterials);
}

/** Mått på delen som den ligger på skivan. */
export const placedSize = (piece, turned) => (turned ? [piece.width, piece.length] : [piece.length, piece.width]);

/** Raderna man köper → en post per skiva/regel. */
const expand = (stock, material) =>
  stock.flatMap((s) => Array.from({ length: s.count }, (_, n) => ({
    stock: s.id, n, length: s.length, width: material.type === "regel" ? material.width : s.width,
  })));

/* ---------- Automatisk utläggning ---------- */

/** Virke: bara längden spelar roll. Ger Map id → plats; delar som inte får plats saknas. */
function packWood(pieces, boards, kerf) {
  const sorted = [...pieces].sort((a, b) => b.length - a.length);
  const pack = (choose) => {
    const left = boards.map((b) => b.length + kerf);
    const picks = sorted.map((p) => {
      const i = choose(left, p.length + kerf);
      if (i >= 0) left[i] -= p.length + kerf;
      return i;
    });
    return picks;
  };
  // Trängsta regeln där delen får plats; helst en som redan är påbörjad.
  let picks = pack((left, need) => {
    let best = -1;
    left.forEach((space, i) => { if (space + EPS >= need && (best < 0 || space < left[best])) best = i; });
    return best;
  });
  if (picks.includes(-1)) picks = searchWood(sorted, boards, kerf) ?? picks;
  const at = boards.map(() => 0);
  const places = new Map();
  sorted.forEach((p, i) => {
    const b = picks[i];
    if (b < 0) return;
    places.set(p.id, { stock: boards[b].stock, n: boards[b].n, x: round(at[b]), y: 0, turned: false });
    at[b] += p.length + kerf;
  });
  return places;
}

/** Provar sig fram till en utläggning där allt får plats, med ett tak på antalet försök. */
function searchWood(sorted, boards, kerf) {
  const left = boards.map((b) => b.length + kerf);
  const need = sorted.map((p) => p.length + kerf);
  if (need.reduce((a, b) => a + b, 0) > left.reduce((a, b) => a + b, 0) + EPS) return null;
  const picks = [];
  let tries = 20000;
  const go = (i) => {
    if (i === need.length) return true;
    if (--tries < 0) return false;
    const seen = new Set();
    for (let b = 0; b < left.length; b++) {
      if (left[b] + EPS < need[i] || seen.has(left[b])) continue;
      seen.add(left[b]);
      left[b] -= need[i];
      picks[i] = b;
      if (go(i + 1)) return true;
      left[b] += need[i];
    }
    return false;
  };
  return go(0) ? picks : null;
}

const ORDERS = [
  (p) => p.length * p.width,
  (p) => Math.max(p.length, p.width),
  (p) => p.width * 1e5 + p.length,
  (p) => p.length * 1e5 + p.width,
];
const FITS = [
  (r, w, h) => Math.min(r.w - w, r.h - h),
  (r, w, h) => r.w * r.h - w * h,
  (r) => r.y * 1e5 + r.x,
];
const SPLITS = [
  (r, w, h) => r.w - w < r.h - h,
  () => true,
  () => false,
];

/**
 * Skivor: provar flera ordningar och tar den bästa. Varje snitt går rakt igenom
 * biten man sågar i, så att skissen går att såga med sänksåg eller klyvsåg.
 */
function packSheets(pieces, boards, kerf, canTurn) {
  const area = new Map(pieces.map((p) => [p.id, p.length * p.width]));
  let best = null;
  const orders = pieces.length > 120 ? ORDERS.slice(0, 2) : ORDERS;
  for (const order of orders) {
    const sorted = [...pieces].sort((a, b) => order(b) - order(a) || a.nr - b.nr);
    for (const fit of FITS) for (const split of SPLITS) {
      const places = packOnce(sorted, boards, kerf, canTurn, fit, split);
      const placed = [...places.keys()].reduce((sum, id) => sum + area.get(id), 0);
      const used = new Set([...places.values()].map((p) => `${p.stock}/${p.n}`)).size;
      if (!best || placed > best.placed + EPS || (placed > best.placed - EPS && used < best.used)) best = { places, placed, used };
    }
  }
  return best.places;
}

function packOnce(sorted, boards, kerf, canTurn, fit, split) {
  const free = []; // lediga rektanglar på påbörjade skivor
  const unused = [...boards];
  const places = new Map();
  const find = (rects, piece) => {
    let hit = null;
    for (const r of rects) {
      for (const turned of canTurn && piece.length !== piece.width ? [false, true] : [false]) {
        const [l, w] = placedSize(piece, turned);
        if (l + kerf > r.w + EPS || w + kerf > r.h + EPS) continue;
        const score = fit(r, l + kerf, w + kerf);
        if (!hit || score < hit.score) hit = { r, turned, score, w: l + kerf, h: w + kerf };
      }
    }
    return hit;
  };
  for (const piece of sorted) {
    let hit = find(free, piece);
    for (let i = 0; !hit && i < unused.length; i++) {
      // Sågspåret behövs inte utanför skivans kant, därför är ytan ett sågspår större.
      const whole = { board: unused[i], x: 0, y: 0, w: unused[i].length + kerf, h: unused[i].width + kerf };
      hit = find([whole], piece);
      if (hit) { unused.splice(i, 1); free.push(whole); }
    }
    if (!hit) continue;
    const { r, w, h } = hit;
    places.set(piece.id, { stock: r.board.stock, n: r.board.n, x: round(r.x), y: round(r.y), turned: hit.turned });
    const across = split(r, w, h);
    free.splice(free.indexOf(r), 1,
      { board: r.board, x: r.x + w, y: r.y, w: r.w - w, h: across ? h : r.h },
      { board: r.board, x: r.x, y: r.y + h, w: across ? r.w : w, h: r.h - h });
  }
  return places;
}

const cache = new Map();
function autoPack(material, stock, kerf, keepGrain) {
  const key = JSON.stringify([material.key, material.pieces.map((p) => [p.id, p.length, p.width]), stock, kerf, keepGrain]);
  if (cache.has(key)) return cache.get(key);
  const run = (rows) => material.type === "regel"
    ? packWood(material.pieces, expand(rows, material), kerf)
    : packSheets(material.pieces, expand(rows, material), kerf, !keepGrain);
  let result = run(stock);
  // Första raden sist: samma ordning som när antalet räknas ut nedan.
  if (stock.length > 1 && result.size < material.pieces.length) {
    const other = run([...stock.slice(1), stock[0]]);
    if (other.size > result.size) result = other;
  }
  if (cache.size > 60) cache.clear();
  cache.set(key, result);
  return result;
}

const fitsOn = (piece, board, canTurn) =>
  [false, true].some((turned) => {
    if (turned && !canTurn) return false;
    const [l, w] = placedSize(piece, turned);
    return l <= board.length + EPS && w <= board.width + EPS;
  });

/** Hur många av första raden som behövs för att allt ska få plats, eller null om det inte går. */
function countNeeded(material, stock, kerf, keepGrain) {
  const [first, ...rest] = stock;
  const all = material.pieces.length;
  const canTurn = material.type === "skiva" && !keepGrain;
  const kinds = expand(stock.map((s) => ({ ...s, count: 1 })), material);
  if (material.pieces.some((p) => !kinds.some((b) => fitsOn(p, b, canTurn)))) return null;
  if (material.type === "skiva") {
    const rows = [...rest, { ...first, count: Math.min(all, LIMITS.stockMax) }];
    const places = autoPack(material, rows, kerf, keepGrain);
    if (places.size < all) return null;
    return Math.max(1, ...[...places.values()].filter((p) => p.stock === first.id).map((p) => p.n + 1));
  }
  const total = material.pieces.reduce((sum, p) => sum + p.length + kerf, 0) - rest.reduce((sum, s) => sum + s.count * (s.length + kerf), 0);
  for (let count = Math.max(1, Math.ceil((total - EPS) / (first.length + kerf))); count <= Math.min(all, LIMITS.stockMax); count++) {
    if (autoPack(material, [{ ...first, count }, ...rest], kerf, keepGrain).size === all) return count;
  }
  return null;
}

/* ---------- Hela planen för ett material ---------- */

/** Förslag tills användaren fyllt i vad som ska köpas. */
function defaultStock(material, { settings, cutPlan }) {
  const longest = Math.max(...material.pieces.map((p) => p.length));
  const row = material.type === "regel"
    ? { id: "a", length: WOOD_LENGTHS.find((l) => l >= longest) ?? longest, width: material.width, count: 1 }
    : { id: "a", length: settings.sheetLength, width: settings.sheetWidth, count: 1 };
  row.count = countNeeded(material, [row], cutPlan.kerf, cutPlan.keepGrain) ?? 1;
  return [row];
}

export function planFor(project, material) {
  const { kerf, keepGrain, materials } = project.cutPlan;
  const saved = materials[material.key];
  const stock = saved?.stock ?? defaultStock(material, project);
  const isAuto = !saved?.places;
  const boards = expand(stock, material);
  const byBoard = new Map(boards.map((b) => [`${b.stock}/${b.n}`, b]));

  const places = new Map();
  if (isAuto) for (const [id, place] of autoPack(material, stock, kerf, keepGrain)) places.set(id, place);
  else for (const p of material.pieces) if (Object.hasOwn(saved.places, p.id)) places.set(p.id, saved.places[p.id]);

  const boardOf = (id) => byBoard.get(`${places.get(id)?.stock}/${places.get(id)?.n}`);
  const unplaced = material.pieces.filter((p) => !boardOf(p.id));
  const laid = material.pieces.filter((p) => boardOf(p.id)).map((piece) => {
    const place = places.get(piece.id);
    const [l, w] = placedSize(piece, place.turned);
    return { piece, place, board: boardOf(piece.id), l, w };
  });

  /** Delar som sticker utanför, ligger på varandra eller saknar plats för sågspåret. */
  const conflicts = new Set();
  laid.forEach((a, i) => {
    if (a.place.x < -EPS || a.place.y < -EPS || a.place.x + a.l > a.board.length + EPS || a.place.y + a.w > a.board.width + EPS) conflicts.add(a.piece.id);
    for (const b of laid.slice(i + 1)) {
      if (a.board !== b.board) continue;
      const gapX = Math.max(a.place.x - b.place.x - b.l, b.place.x - a.place.x - a.l);
      const gapY = Math.max(a.place.y - b.place.y - b.w, b.place.y - a.place.y - a.w);
      if (gapX < kerf - EPS && gapY < kerf - EPS) { conflicts.add(a.piece.id); conflicts.add(b.piece.id); }
    }
  });

  const isWood = material.type === "regel";
  const size = (x) => (isWood ? x.length / 1000 : (x.length * x.width) / 1e6);
  const sum = (list) => list.reduce((total, x) => total + size(x), 0);
  const canTurn = !isWood && !keepGrain;
  const fits = !unplaced.length && !conflicts.size;
  return {
    stock, isAuto, boards, places, laid, unplaced, conflicts, fits,
    need: sum(material.pieces), have: sum(boards),
    tooBig: material.pieces.filter((p) => !boards.some((b) => fitsOn(p, b, canTurn))),
    // Bara när den automatiska utläggningen gått bet; annars är det placeringen som ska ändras.
    suggested: isAuto && unplaced.length ? countNeeded(material, stock, kerf, keepGrain) : null,
  };
}

/** Sparar det som visas just nu, så att en ändring kan göras i det. */
export function editPlan(project, material, { freeze = false } = {}) {
  const { materials } = project.cutPlan;
  const plan = planFor(project, material);
  const entry = (materials[material.key] ??= { stock: plan.stock.map((s) => ({ ...s })), places: null });
  if (freeze && !entry.places) entry.places = Object.fromEntries([...plan.places].map(([id, p]) => [id, { ...p }]));
  return entry;
}

/**
 * Fäster en del som dras mot kanterna på skivan och på andra delar (med plats
 * för sågspåret), och håller den innanför skivan.
 */
export function snapPlace(plan, kerf, piece, place, threshold) {
  const board = plan.boards.find((b) => b.stock === place.stock && b.n === place.n);
  const [l, w] = placedSize(piece, place.turned);
  const others = plan.laid.filter((o) => o.board === board && o.piece.id !== piece.id);
  const snap = (value, size, edge, side, length) => {
    const max = Math.max(0, edge - size);
    const spots = [0, max];
    for (const o of others) spots.push(o.place[side] + o[length] + kerf, o.place[side] - size - kerf, o.place[side], o.place[side] + o[length] - size);
    const near = spots.filter((s) => s >= -EPS && s <= max + EPS)
      .sort((a, b) => Math.abs(a - value) - Math.abs(b - value))[0];
    return round(Math.abs(near - value) <= threshold ? near : Math.min(max, Math.max(0, Math.round(value))));
  };
  return { ...place, x: snap(place.x, l, board.length, "x", "l"), y: snap(place.y, w, board.width, "y", "w") };
}
