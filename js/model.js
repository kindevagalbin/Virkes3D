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
export const LIMITS = { dimMin: 1, dimMax: 10000, posMax: 20000, maxParts: 500 };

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

// Exakta heltal för 0/90/180/270° i stället för Math.cos/sin.
const COS = { 0: 1, 90: 0, 180: -1, 270: 0 };
const SIN = { 0: 0, 90: 1, 180: 0, 270: -1 };
const mul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));

/** Rotationsmatris Rx·Ry·Rz, samma ordning som Three.js Euler "XYZ". */
export function rotationMatrix({ rx, ry, rz }) {
  const X = [[1, 0, 0], [0, COS[rx], -SIN[rx]], [0, SIN[rx], COS[rx]]];
  const Y = [[COS[ry], 0, SIN[ry]], [0, 1, 0], [-SIN[ry], 0, COS[ry]]];
  const Z = [[COS[rz], -SIN[rz], 0], [SIN[rz], COS[rz], 0], [0, 0, 1]];
  return mul(mul(X, Y), Z);
}

/** Delens yttermått längs X, Y och Z efter rotation. */
export function extents(part) {
  const dims = [part.length, part.thickness, part.width];
  return rotationMatrix(part).map((row) => row.reduce((sum, m, j) => sum + Math.abs(m) * dims[j], 0));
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

/** Vilken världsaxel ett mått följer (0–2) och åt vilket håll (+1/−1). */
export function dimAxis(part, key) {
  const local = ["length", "thickness", "width"].indexOf(key);
  const column = rotationMatrix(part).map((row) => row[local]);
  const axis = column.findIndex((v) => v !== 0);
  return { axis, sign: column[axis] };
}

/**
 * Ändrar ett mått (key = "length" eller "width") genom att flytta ena kanten
 * (end = +1 eller −1 längs måttets egen axel). Motsatt kant ligger still.
 */
export function resizePart(part, key, value, end) {
  const next = round(clamp(value, LIMITS.dimMin, LIMITS.dimMax));
  const { axis, sign } = dimAxis(part, key);
  if (sign * end < 0) {
    const position = "xyz"[axis];
    part[position] = round(part[position] - (next - part[key]));
  }
  part[key] = next;
}

/**
 * Var en del hamnar när den dras till target [x, y, z]. Kanterna snäpper mot
 * andra delars kanter och golvet inom threshold mm, annars mot jämna steg.
 * Axlar som är null i target rörs inte.
 */
export function snapMove(part, others, target, { step, threshold }) {
  const size = extents(part);
  const current = [part.x, part.y, part.z];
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

/* ---------- Skapa och kontrollera data ---------- */

const PART_DEFAULTS = {
  regel: { name: "Regel", type: "regel", length: 600, width: 45, thickness: 45 },
  skiva: { name: "Skiva", type: "skiva", length: 600, width: 400, thickness: 18 },
};

const number = (v, fallback, lo, hi) => {
  const n = typeof v === "string" ? parseNumber(v) : v;
  return Number.isFinite(n) ? round(clamp(n, lo, hi)) : fallback;
};
const angle = (v) => (Number.isFinite(Number(v)) ? ((((Math.round(Number(v) / 90) * 90) % 360) + 360) % 360) : 0);

/** Gör om okänd indata till en giltig del. */
export function normalizePart(raw = {}) {
  const type = raw.type === "regel" ? "regel" : "skiva";
  const d = PART_DEFAULTS[type];
  const dim = (key) => number(raw[key], d[key], LIMITS.dimMin, LIMITS.dimMax);
  const pos = (key) => number(raw[key], 0, -LIMITS.posMax, LIMITS.posMax);
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    name: typeof raw.name === "string" ? raw.name.slice(0, 80) : d.name,
    type,
    length: dim("length"), width: dim("width"), thickness: dim("thickness"),
    x: pos("x"), y: pos("y"), z: pos("z"),
    rx: angle(raw.rx), ry: angle(raw.ry), rz: angle(raw.rz),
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
    this.selectedId = null;
    this.listeners = new Set();
    this.history = [JSON.stringify(project)];
    this.cursor = 0;
    this.saveFailed = false;
  }

  get selected() {
    return this.project.parts.find((p) => p.id === this.selectedId) ?? null;
  }
  get canUndo() { return this.cursor > 0; }
  get canRedo() { return this.cursor < this.history.length - 1; }

  subscribe(fn) { this.listeners.add(fn); }
  emit() { for (const fn of this.listeners) fn(this); }

  select(id) {
    if (id === this.selectedId) return;
    this.selectedId = id;
    this.emit();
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
    this.selectedId = null;
    this.commit();
    this.save();
    this.emit();
  }

  travel(delta) {
    this.commit();
    const target = this.cursor + delta;
    if (target < 0 || target >= this.history.length) return;
    this.cursor = target;
    this.project = JSON.parse(this.history[target]);
    if (!this.selected) this.selectedId = null;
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
    this.selectedId = part.id;
    this.update((p) => p.parts.push(part));
    return part;
  }

  duplicateSelected() {
    const source = this.selected;
    if (!source) return;
    const copy = normalizePart({
      ...source, id: null,
      name: nextName(source.name, this.project.parts),
      x: source.x + extents(source)[0] + 50,
    });
    this.selectedId = copy.id;
    this.update((p) => p.parts.splice(p.parts.indexOf(source) + 1, 0, copy));
  }

  removeSelected() {
    const part = this.selected;
    if (!part) return;
    this.selectedId = null;
    this.update((p) => p.parts.splice(p.parts.indexOf(part), 1));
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
