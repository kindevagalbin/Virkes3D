/**
 * Projektdata och måttmatematik. Ingen DOM och ingen Three.js, så allt här kan
 * testas direkt i Node.
 *
 * Koordinater (mm): X = bredd åt höger, Y = höjd uppåt, Z = djup framåt.
 * En delens lokala axlar: längd längs X, tjocklek längs Y, bredd längs Z.
 * En orörd del ligger alltså platt på golvet.
 *
 * Position (x, y, z) är delens hörn längst till vänster, längst ned och längst
 * bak EFTER rotation. Därför betyder y = 0 alltid "står på golvet".
 */

// Nyckeln har kvar appens första namn så att redan sparade ritningar inte försvinner.
export const STORAGE_KEY = "mobelritaren.projekt.v1";
export const TYPES = { skiva: "Skivmaterial", regel: "Regel/Virke" };
export const LIMITS = { dimMin: 1, dimMax: 10000, posMax: 20000, maxParts: 500, stockMax: 200, stockRows: 6 };

export const DEFAULT_SETTINGS = {
  woodWaste: 10, // % spill på virke
  sheetWaste: 15, // % spill på skivor
  sheetLength: 2440,
  sheetWidth: 1220,
  step: 5, // mm, för draghandtag och plus/minus
  showDims: true,
};

/** Avrundar till hundradels mm så att flyttalsfel aldrig syns eller sparas. */
export const round = (v) => Math.round(v * 100) / 100 + 0;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/* ---------- Tal ---------- */

/** Läser "1 250,5" och "1250.5". Returnerar NaN om texten inte är ett tal. */
export function parseNumber(text) {
  const s = String(text).replace(/\s/g, "").replace(",", ".").replace("−", "-");
  return /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : NaN;
}

/** Tal för inmatningsfält: decimalkomma men inga tusentalsmellanrum. */
export const formatInput = (v) => String(round(v)).replace(".", ",");

/** Tal för visning, t.ex. 1 250,5. */
export const formatNumber = (v, decimals = 2, minDecimals = 0) =>
  v.toLocaleString("sv-SE", { maximumFractionDigits: decimals, minimumFractionDigits: minDecimals });

/* ---------- Geometri ---------- */

/** Vinkeln omräknad till 0–360°. */
export const turn = (deg) => ((deg % 360) + 360) % 360;
// Exakta heltal för 0/90/180/270°, så att raka möbler aldrig får avrundningsfel.
const COS = { 0: 1, 90: 0, 180: -1, 270: 0 };
const SIN = { 0: 0, 90: 1, 180: 0, 270: -1 };
const cos = (deg) => COS[turn(deg)] ?? Math.cos((deg * Math.PI) / 180);
const sin = (deg) => SIN[turn(deg)] ?? Math.sin((deg * Math.PI) / 180);
const tan = (deg) => (Math.abs(deg) === 45 ? Math.sign(deg) : Math.tan((deg * Math.PI) / 180));
const mul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));

/** Rotationsmatris Rx·Ry·Rz, samma ordning som Three.js Euler "XYZ". */
export function rotationMatrix({ rx, ry, rz }) {
  const X = [[1, 0, 0], [0, cos(rx), -sin(rx)], [0, sin(rx), cos(rx)]];
  const Y = [[cos(ry), 0, sin(ry)], [0, 1, 0], [-sin(ry), 0, cos(ry)]];
  const Z = [[cos(rz), -sin(rz), 0], [sin(rz), cos(rz), 0], [0, 0, 1]];
  return mul(mul(X, Y), Z);
}

/*
 * Kapvinklar. Ände A ligger vid lokalt −X och ände B vid +X. Varje ände har en
 * vinkel över bredden (W) och en över tjockleken (T), räknat från ett rakt kap.
 * Samma tecken i båda ändar ger speglade kap (tavelram), olika tecken ger
 * parallella kap. Längden är alltid längsta måttet, spets till spets.
 */
export const CUT_KEYS = ["cutAW", "cutAT", "cutBW", "cutBT"];
export const CUT_MAX = 75;

/** Hur långt in från längsta spetsen änden ligger vid (y, z) på tvärsnittet. */
function cutInset(part, end, y, z) {
  const w = tan(part[end > 0 ? "cutBW" : "cutAW"]);
  const t = tan(part[end > 0 ? "cutBT" : "cutAT"]);
  return (Math.abs(w) * part.width) / 2 - w * z + (Math.abs(t) * part.thickness) / 2 - t * y;
}

/** Ändens läge längs delens längdaxel vid (y, z), räknat från delens mitt. */
export function endX(part, end, y, z) {
  const a = -part.length / 2 + cutInset(part, -1, y, z);
  const b = part.length / 2 - cutInset(part, 1, y, z);
  if (a > b) return (a + b) / 2; // kapen korsar varandra: låt dem mötas
  return end > 0 ? b : a;
}

/** Får båda kapen plats på längden utan att korsa varandra? */
export const cutsFit = (part) =>
  [-1, 1].every((sy) => [-1, 1].every((sz) => {
    const y = (sy * part.thickness) / 2, z = (sz * part.width) / 2;
    return cutInset(part, -1, y, z) + cutInset(part, 1, y, z) < part.length;
  }));

/** Delens åtta verkliga hörn efter kapning och rotation, räknat från mitten. */
export function corners(part) {
  const m = rotationMatrix(part);
  const list = [];
  for (const end of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const y = (sy * part.thickness) / 2, z = (sz * part.width) / 2;
    const x = endX(part, end, y, z);
    list.push(m.map((r) => r[0] * x + r[1] * y + r[2] * z));
  }
  return list;
}

/** Delens lägsta hörnkoordinater räknat från mitten. */
function lowest(part) {
  const list = corners(part);
  return [0, 1, 2].map((i) => Math.min(...list.map((c) => c[i])));
}

/** Delens yttermått längs X, Y och Z efter kapning och rotation. */
export function extents(part) {
  const list = corners(part);
  return [0, 1, 2].map((i) => round(Math.max(...list.map((c) => c[i])) - Math.min(...list.map((c) => c[i]))));
}

/** Var delens mitt ligger i rummet. */
export function partCenter(part) {
  const low = lowest(part);
  return [part.x - low[0], part.y - low[1], part.z - low[2]];
}

export function partBounds(part) {
  const min = [part.x, part.y, part.z];
  return { min, max: extents(part).map((e, i) => round(e + min[i])) };
}

/** Yttermått för flera delar, eller null om listan är tom. */
export function totalBounds(parts) {
  if (!parts.length) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    const b = partBounds(part);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], b.min[i]);
      max[i] = Math.max(max[i], b.max[i]);
    }
  }
  return { min, max, size: max.map((v, i) => round(v - min[i])) };
}

/** Riktningen i rummet som ett mått följer, som enhetsvektor. */
export function dimDirection(part, key) {
  const local = ["length", "thickness", "width"].indexOf(key);
  return rotationMatrix(part).map((row) => row[local]);
}

/**
 * Ändrar ett mått (key = "length" eller "width") genom att flytta ena kanten
 * (end = +1 eller −1 längs måttets egen axel). Motsatt kant ligger still.
 */
export function resizePart(part, key, value, end) {
  const next = round(clamp(value, LIMITS.dimMin, LIMITS.dimMax));
  const shift = ((next - part[key]) / 2) * end;
  const direction = dimDirection(part, key);
  const center = partCenter(part).map((c, i) => c + direction[i] * shift);
  part[key] = next;
  const low = lowest(part);
  ["x", "y", "z"].forEach((axis, i) => (part[axis] = round(center[i] + low[i])));
}

/** Vad änden heter för den som tittar på möbeln, t.ex. "nedre". */
export function endName(part, end) {
  const d = dimDirection(part, "length").map((v) => v * end);
  const axis = d.reduce((best, v, i) => (Math.abs(v) > Math.abs(d[best]) + 1e-6 ? i : best), 0);
  return [["vänster", "höger"], ["nedre", "övre"], ["bakre", "främre"]][axis][d[axis] > 0 ? 1 : 0];
}

/**
 * Kapar en ände så att snittet blir vågrätt (mot golv/skiva) eller lodrätt
 * (mot vägg/stolpe) med delens nuvarande lutning. Returnerar false om delen
 * ligger så att det inte går.
 */
export function levelCut(part, end, kind) {
  const m = rotationMatrix(part);
  const along = dimDirection(part, "length");
  const normal = kind === "vågrätt" ? [0, 1, 0] : [along[0], 0, along[2]];
  const n = [0, 1, 2].map((j) => m[0][j] * normal[0] + m[1][j] * normal[1] + m[2][j] * normal[2]);
  if (Math.abs(n[0]) < 0.01) return false;
  const degrees = (slope) => round((Math.atan(slope * end) * 180) / Math.PI);
  const w = degrees(-n[2] / n[0]), t = degrees(-n[1] / n[0]);
  if (Math.max(Math.abs(w), Math.abs(t)) > CUT_MAX) return false;
  part[end > 0 ? "cutBW" : "cutAW"] = w;
  part[end > 0 ? "cutBT" : "cutAT"] = t;
  return true;
}

/**
 * Var en grupp av en eller flera delar hamnar när den dras till target
 * [x, y, z] (gruppens lägsta hörn). Ytterkanterna snäpper mot andra delars
 * kanter och golvet inom threshold mm, annars mot jämna steg. Axlar som är
 * null i target rörs inte.
 */
export function snapMove(moving, others, target, { step, threshold }) {
  const { min: current, size } = totalBounds(moving);
  const bounds = others.map(partBounds);
  return target.map((wanted, i) => {
    if (wanted === null) return current[i];
    let best = Math.round(wanted / step) * step;
    let distance = threshold;
    const edges = bounds.flatMap((b) => [b.min[i], b.max[i]]);
    if (i === 1) edges.push(0);
    for (const edge of edges) {
      for (const candidate of [edge, edge - size[i]]) {
        const d = Math.abs(candidate - wanted);
        if (d < distance) { best = candidate; distance = d; }
      }
    }
    // En del som står på eller över golvet dras inte ned genom det.
    if (i === 1 && current[1] >= 0) best = Math.max(0, best);
    return round(clamp(best, -LIMITS.posMax, LIMITS.posMax));
  });
}

/** Flyttar en grupp så att dess lägsta hörn hamnar på [x, y, z]. Inbördes läge ändras inte. */
export function moveGroup(parts, position) {
  const { min } = totalBounds(parts);
  const delta = position.map((v, i) => v - min[i]);
  for (const part of parts) {
    ["x", "y", "z"].forEach((axis, i) => (part[axis] = round(part[axis] + delta[i])));
  }
  return delta.some(Boolean);
}

/**
 * Spegelbild av delar i ett lodrätt plan (axis 0 = sidled, 2 = djupled) vid
 * koordinaten middle. Lutning och kapvinklar speglas också.
 */
export function mirrorPart(part, axis, middle) {
  const key = "xyz"[axis];
  const next = { ...part, [key]: round(2 * middle - partBounds(part).max[axis]) };
  const straight = CUT_KEYS.every((k) => !part[k]);
  if (straight && [part.rx, part.ry, part.rz].every((v) => turn(v) % 90 === 0)) return next; // lådan är sin egen spegelbild
  next.ry = -part.ry + 0;
  if (axis === 0) {
    next.rz = -part.rz + 0;
    Object.assign(next, { cutAW: part.cutBW, cutAT: part.cutBT, cutBW: part.cutAW, cutBT: part.cutAT });
  } else {
    next.rx = -part.rx + 0;
    Object.assign(next, { cutAW: -part.cutAW + 0, cutBW: -part.cutBW + 0 });
  }
  return next;
}

/* ---------- Linjal ---------- */

/** Delens åtta hörn i rummet, i samma ordning som corners(). */
export function worldCorners(part) {
  const center = partCenter(part);
  return corners(part).map((c) => c.map((v, i) => v + center[i]));
}

const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const minus = (a, b) => add(a, b, -1);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist = (a, b) => Math.hypot(...minus(a, b));

function nearestOnSegment(p, a, b) {
  const d = minus(b, a);
  const length2 = dot(d, d);
  return length2 ? add(a, d, clamp(dot(minus(p, a), d) / length2, 0, 1)) : a;
}

/** Närmaste punkt på ett hörn (1 punkt), en kant (2) eller en plan yta (4 i ordning runt). */
function nearestOn(p, shape) {
  if (shape.length < 3) return nearestOnSegment(p, shape[0], shape.at(-1));
  const normal = cross(minus(shape[2], shape[0]), minus(shape[3], shape[1]));
  const n2 = dot(normal, normal);
  const sides = shape.map((a, i) => [a, shape[(i + 1) % shape.length]]);
  if (n2) {
    const q = add(p, normal, -dot(minus(p, shape[0]), normal) / n2);
    const turns = sides.map(([a, b]) => dot(cross(minus(b, a), minus(q, a)), normal));
    if (turns.every((t) => t >= -1e-6) || turns.every((t) => t <= 1e-6)) return q;
  }
  return sides
    .map(([a, b]) => nearestOnSegment(p, a, b))
    .reduce((best, q) => (dist(p, q) < dist(p, best) ? q : best));
}

/**
 * Ett ställe är { id, idx, offset }: delens id, vilka av dess hörn som bildar
 * hörnet/kanten/ytan man tryckte på, och trycket räknat från delens mitt.
 * Därför följer linjalen med när delarna flyttas.
 */
function locate(parts, place) {
  const part = parts.find((p) => p.id === place.id);
  if (!part) return null;
  const all = worldCorners(part);
  const shape = place.idx.map((i) => all[i]);
  return { shape, tap: nearestOn(add(partCenter(part), place.offset), shape) };
}

/**
 * Var stället ligger längs en axel. Går kanten eller ytan tvärs mot axeln är
 * svaret entydigt (sharp). Löper den längs axeln gäller den ände som ligger
 * närmast trycket, så att man alltid mäter från en verklig kant.
 */
function edgeAlong({ shape, tap }, axis) {
  const values = shape.map((p) => p[axis]);
  const lo = Math.min(...values), hi = Math.max(...values);
  const sharp = hi - lo < 0.01;
  const value = sharp || tap[axis] - lo <= hi - tap[axis] ? lo : hi;
  const [first, ...rest] = shape.filter((p) => Math.abs(p[axis] - value) < 0.01);
  return { value, sharp, point: sharp ? tap : nearestOnSegment(tap, first, rest.at(-1) ?? first) };
}

/**
 * Mäter mellan två ställen. ruler.along = 0, 1 eller 2 mäter rakt i sidled,
 * höjd eller djup; null ger kortaste avståndet (snett). Måttet går mellan from
 * och to, och anchor är stället på den första delen som from syftar rakt ut från.
 */
export function measure(parts, ruler) {
  const a = locate(parts, ruler.a), b = locate(parts, ruler.b);
  if (!a || !b) return null;
  if (Number.isInteger(ruler.along)) {
    const start = edgeAlong(a, ruler.along), stop = edgeAlong(b, ruler.along);
    const from = stop.point.map((v, i) => (i === ruler.along ? start.value : v));
    return { from, to: stop.point, anchor: start.point, distance: round(Math.abs(stop.value - start.value)) };
  }
  // Gå fram och tillbaka mellan formerna tills avståndet inte minskar mer.
  let from = a.tap, to = nearestOn(from, b.shape);
  for (let i = 0; i < 400; i++) {
    const before = dist(from, to);
    from = nearestOn(to, a.shape);
    to = nearestOn(from, b.shape);
    if (before - dist(from, to) < 1e-7) break;
  }
  return { from, to, anchor: from, distance: round(dist(from, to)) };
}

/**
 * Riktningen man troligen vill mäta: helst en där båda kanterna är entydiga,
 * sedan den längsta. Där delarna ligger an mot varandra finns inget avstånd
 * att mäta (det skulle bara ge den ena delens egen tjocklek).
 */
function likelyDirection(parts, ruler) {
  // Hörn till hörn på samma del är en diagonal.
  if (ruler.a.id === ruler.b.id && ruler.a.idx.length + ruler.b.idx.length === 2) return null;
  const a = locate(parts, ruler.a), b = locate(parts, ruler.b);
  const [boxA, boxB] = [ruler.a, ruler.b].map((place) => partBounds(parts.find((p) => p.id === place.id)));
  const touching = (axis) => ruler.a.id !== ruler.b.id
    && Math.min(Math.abs(boxA.max[axis] - boxB.min[axis]), Math.abs(boxB.max[axis] - boxA.min[axis])) < 0.5;
  return [0, 1, 2]
    .map((axis) => {
      const start = edgeAlong(a, axis), stop = edgeAlong(b, axis);
      const distance = Math.abs(stop.value - start.value);
      return { axis, distance, rank: distance < 0.5 ? -2 : touching(axis) ? -1 : start.sharp + stop.sharp };
    })
    .sort((p, q) => q.rank - p.rank || q.distance - p.distance)[0].axis;
}

/* ---------- Skapa och kontrollera data ---------- */

const PART_DEFAULTS = {
  regel: { name: "Regel", type: "regel", length: 600, width: 45, thickness: 45 },
  skiva: { name: "Skiva", type: "skiva", length: 600, width: 400, thickness: 18 },
};

const number = (v, fallback, lo, hi) => {
  const n = typeof v === "string" ? parseNumber(v) : v;
  return Number.isFinite(n) ? round(clamp(n, lo, hi)) : fallback;
};
const angle = (v) => (Number.isFinite(Number(v)) ? round(Number(v) % 360) : 0);

/** Kapskissen: vad man köper av varje material och var delarna ligger. */
function normalizeCutPlan(raw) {
  const object = (v) => (v && typeof v === "object" ? v : {});
  const plan = object(raw);
  const materials = {};
  for (const [key, value] of Object.entries(object(plan.materials)).slice(0, 200)) {
    if (!/^(skiva:[\d.]+|regel:[\d.]+x[\d.]+)$/.test(key) || !Array.isArray(value?.stock) || !value.stock.length) continue;
    const stock = value.stock.slice(0, LIMITS.stockRows).map((s, i) => ({
      id: "abcdefghijkl"[i],
      length: number(s?.length, 2440, 10, LIMITS.dimMax),
      width: number(s?.width, 1220, 1, LIMITS.dimMax),
      count: Math.round(number(s?.count, 1, 1, LIMITS.stockMax)),
    }));
    // Raderna får nya id i ordning; delarnas lägen följer med.
    const ids = new Map(value.stock.slice(0, LIMITS.stockRows).map((s, i) => [s?.id, stock[i].id]));
    const places = value.places && typeof value.places === "object"
      ? Object.fromEntries(Object.entries(value.places).slice(0, LIMITS.maxParts).map(([id, p]) => [id, {
          stock: ids.get(p?.stock) ?? null,
          n: Math.round(number(p?.n, 0, 0, LIMITS.stockMax)),
          x: number(p?.x, 0, 0, LIMITS.dimMax), y: number(p?.y, 0, 0, LIMITS.dimMax),
          turned: p?.turned === true,
        }]))
      : null;
    const turns = Object.fromEntries(Object.entries(object(value.turns)).slice(0, LIMITS.maxParts).map(([id, t]) => [id, t === true]));
    const direction = ["langs", "tvars", "fri"].includes(value.direction) ? value.direction : "langs";
    materials[key] = { stock, places, direction, turns };
  }
  return { kerf: number(plan.kerf, 3, 0, 20), materials };
}

/** Gör om okänd indata till en giltig del. */
export function normalizePart(raw = {}) {
  const type = raw.type === "regel" ? "regel" : "skiva";
  const d = PART_DEFAULTS[type];
  const dim = (key) => number(raw[key], d[key], LIMITS.dimMin, LIMITS.dimMax);
  const cutAngle = (key) => number(raw[key], 0, -CUT_MAX, CUT_MAX);
  const pos = (key) => number(raw[key], 0, -LIMITS.posMax, LIMITS.posMax);
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    name: typeof raw.name === "string" ? raw.name.slice(0, 80) : d.name,
    type,
    length: dim("length"), width: dim("width"), thickness: dim("thickness"),
    x: pos("x"), y: pos("y"), z: pos("z"),
    rx: angle(raw.rx), ry: angle(raw.ry), rz: angle(raw.rz),
    ...Object.fromEntries(CUT_KEYS.map((key) => [key, cutAngle(key)])),
    finish: typeof raw.finish === "string" ? raw.finish : null, // null = samma som möbeln
  };
}

export function normalizeProject(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.parts)) {
    throw new Error("Filen är inte en möbelritning (listan med delar saknas).");
  }
  if (raw.parts.length > LIMITS.maxParts) {
    throw new Error(`Ritningen har fler än ${LIMITS.maxParts} delar.`);
  }
  const s = raw.settings && typeof raw.settings === "object" ? raw.settings : {};
  const d = DEFAULT_SETTINGS;
  const seen = new Set();
  return {
    version: 1,
    name: typeof raw.name === "string" ? raw.name.slice(0, 80) : "Min möbel",
    finish: typeof raw.finish === "string" ? raw.finish : "furu",
    parts: raw.parts.map((p) => {
      const part = normalizePart(p && typeof p === "object" ? p : {});
      if (seen.has(part.id)) part.id = newId();
      seen.add(part.id);
      return part;
    }),
    settings: {
      woodWaste: number(s.woodWaste, d.woodWaste, 0, 200),
      sheetWaste: number(s.sheetWaste, d.sheetWaste, 0, 200),
      sheetLength: number(s.sheetLength, d.sheetLength, 100, LIMITS.dimMax),
      sheetWidth: number(s.sheetWidth, d.sheetWidth, 100, LIMITS.dimMax),
      step: [1, 5, 10, 50].includes(s.step) ? s.step : d.step,
      showDims: s.showDims !== false,
    },
    cutPlan: normalizeCutPlan(raw.cutPlan),
  };
}

export const emptyProject = () => normalizeProject({ parts: [] });

/** "Ben" → "Ben 2", "Ben 2" → "Ben 3" (hoppar över namn som redan finns). */
export function nextName(name, parts) {
  const base = name.replace(/\s+\d+$/, "") || "Del";
  const taken = new Set(parts.map((p) => p.name));
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/* ---------- Lager: tillstånd, ångra/gör om och autosparning ---------- */

export class Store {
  constructor(project = emptyProject(), storage = null) {
    this.project = project;
    this.storage = storage;
    this.selectedIds = [];
    this.rulers = []; // hjälpmedel på skärmen: sparas inte och kan inte ångras
    this.pendingPlace = null; // första trycket på en ny linjal
    this.listeners = new Set();
    this.history = [JSON.stringify(project)];
    this.cursor = 0;
    this.saveFailed = false;
  }

  /** Alla markerade delar, i ritningens ordning. */
  get selection() {
    return this.project.parts.filter((p) => this.selectedIds.includes(p.id));
  }
  /** Den markerade delen när exakt en är markerad, annars null. */
  get selected() {
    const { selection } = this;
    return selection.length === 1 ? selection[0] : null;
  }
  get canUndo() { return this.cursor > 0; }
  get canRedo() { return this.cursor < this.history.length - 1; }

  subscribe(fn) { this.listeners.add(fn); }
  emit() { for (const fn of this.listeners) fn(this); }

  /** Markerar en del (id), flera (lista) eller ingen (null). */
  select(ids) {
    this.selectedIds = ids === null ? [] : [ids].flat();
    this.emit();
  }
  /** Lägger till eller tar bort en del ur markeringen. */
  toggle(id) {
    const { selectedIds } = this;
    this.select(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
  }

  /**
   * Ändrar projektet. Med commit = false (medan man skriver eller drar) syns
   * ändringen direkt men blir ett enda ångra-steg först vid commit().
   */
  update(fn, commit = true) {
    fn(this.project);
    if (commit) this.commit();
    this.save();
    this.emit();
  }

  commit() {
    const json = JSON.stringify(this.project);
    if (json === this.history[this.cursor]) return;
    this.history.splice(this.cursor + 1);
    this.history.push(json);
    if (this.history.length > 100) this.history.shift();
    this.cursor = this.history.length - 1;
  }

  replace(project) {
    this.commit();
    this.project = project;
    this.selectedIds = [];
    this.rulers = [];
    this.pendingPlace = null;
    this.commit();
    this.save();
    this.emit();
  }

  /** Som replace, men utan att den förra ritningen går att ångra tillbaka. */
  reset(project) {
    this.project = project;
    this.selectedIds = [];
    this.rulers = [];
    this.pendingPlace = null;
    this.history = [JSON.stringify(project)];
    this.cursor = 0;
    this.save();
    this.emit();
  }

  travel(delta) {
    this.commit();
    const target = this.cursor + delta;
    if (target < 0 || target >= this.history.length) return;
    this.cursor = target;
    this.project = JSON.parse(this.history[target]);
    this.selectedIds = this.selection.map((p) => p.id);
    this.save();
    this.emit();
  }
  undo() { this.travel(-1); }
  redo() { this.travel(1); }

  /* Delar */

  addPart(type) {
    const bounds = totalBounds(this.project.parts);
    const base = PART_DEFAULTS[type];
    const exists = this.project.parts.some((p) => p.name === base.name);
    const part = normalizePart({
      ...base,
      name: exists ? nextName(base.name, this.project.parts) : base.name,
      x: bounds ? bounds.max[0] + 100 : 0, // bredvid möbeln, aldrig inuti den
    });
    this.selectedIds = [part.id];
    this.update((p) => p.parts.push(part));
    return part;
  }

  /** Kopierar markerade delar som en grupp, till höger om möbeln så att inget döljs. */
  duplicateSelected() {
    const sources = this.selection;
    if (!sources.length) return;
    const { parts } = this.project;
    const shift = totalBounds(parts).max[0] + 50 - totalBounds(sources).min[0];
    const copies = [];
    for (const source of sources) {
      copies.push(normalizePart({
        ...source, id: null,
        name: nextName(source.name, [...parts, ...copies]),
        x: source.x + shift,
      }));
    }
    this.selectedIds = copies.map((c) => c.id);
    this.update((p) => p.parts.splice(p.parts.indexOf(sources.at(-1)) + 1, 0, ...copies));
  }

  removeSelected() {
    const gone = new Set(this.selection);
    if (!gone.size) return;
    this.selectedIds = [];
    this.update((p) => (p.parts = p.parts.filter((part) => !gone.has(part))));
  }

  /**
   * Kopierar markerade delar till andra sidan av resten av möbeln, med samma
   * avstånd till kanten. Returnerar ett felord om det inte går.
   */
  mirrorSelected(axis) {
    const sources = this.selection;
    const rest = totalBounds(this.project.parts.filter((p) => !sources.includes(p)));
    if (!rest) return "ensam";
    const middle = (rest.min[axis] + rest.max[axis]) / 2;
    const own = totalBounds(sources);
    if (Math.abs((own.min[axis] + own.max[axis]) / 2 - middle) < 0.5) return "mitten";
    const copies = [];
    for (const source of sources) {
      copies.push(normalizePart({
        ...mirrorPart(source, axis, middle), id: null,
        name: nextName(source.name, [...this.project.parts, ...copies]),
      }));
    }
    this.selectedIds = copies.map((c) => c.id);
    this.update((p) => p.parts.splice(p.parts.indexOf(sources.at(-1)) + 1, 0, ...copies));
    return null;
  }

  /* Linjaler */

  /** Första trycket minns stället, det andra skapar linjalen. Returnerar mätningen eller null. */
  addPlace(place) {
    const first = this.pendingPlace;
    if (!first || !this.project.parts.some((p) => p.id === first.id)) {
      this.pendingPlace = place;
      this.emit();
      return null;
    }
    const ruler = { id: newId(), a: first, b: place, along: null, direction: null };
    ruler.along = likelyDirection(this.project.parts, ruler);
    const result = measure(this.project.parts, ruler);
    this.pendingPlace = null;
    this.rulers = [...this.rulers, ruler].slice(-8);
    this.rememberDirection(ruler, result);
    this.emit();
    return result;
  }
  rememberDirection(ruler, { from, to, distance }) {
    if (distance > 0) ruler.direction = minus(to, from).map((v) => v / dist(from, to));
  }

  /** Flyttar delen i linjalens andra ände så att avståndet blir exakt. */
  setRulerDistance(ruler, distance, commit = true) {
    const { parts } = this.project;
    const now = measure(parts, ruler);
    if (!now || ruler.a.id === ruler.b.id) return false;
    this.rememberDirection(ruler, now);
    if (!ruler.direction) return false;
    // Är delen markerad tillsammans med andra följer hela gruppen med.
    const { selection, selectedIds } = this;
    const asGroup = selectedIds.includes(ruler.b.id) && !selectedIds.includes(ruler.a.id);
    const moving = asGroup ? selection : parts.filter((p) => p.id === ruler.b.id);
    const { min } = totalBounds(moving);
    this.update(() => moveGroup(moving, add(min, ruler.direction, distance - now.distance)), commit);
    return true;
  }

  setRulerAlong(ruler, along) {
    ruler.along = along;
    ruler.direction = null;
    this.emit();
  }

  removeRuler(ruler) {
    this.rulers = ruler ? this.rulers.filter((r) => r !== ruler) : [];
    if (!ruler) this.pendingPlace = null;
    this.emit();
  }

  /* Lagring */

  save() {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.project));
      this.saveFailed = false;
    } catch {
      this.saveFailed = true; // privat läge eller fullt; gränssnittet varnar
    }
  }
}

/** Läser senast sparade projekt. Trasig data ger null i stället för krasch. */
export function loadSaved(storage) {
  try {
    const json = storage?.getItem(STORAGE_KEY);
    return json ? normalizeProject(JSON.parse(json)) : null;
  } catch {
    return null;
  }
}
