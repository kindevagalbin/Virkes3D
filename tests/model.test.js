import test from "node:test";
import assert from "node:assert/strict";
import {
  Store, normalizePart, normalizeProject, extents, partBounds, totalBounds, resizePart, snapMove,
  parseNumber, formatInput, nextName, loadSaved, STORAGE_KEY,
} from "../js/model.js";
import { buildCutlist } from "../js/cutlist.js";
import { exampleProject } from "../js/example.js";

const board = (over = {}) => normalizePart({ name: "A", type: "skiva", length: 500, width: 300, thickness: 18, ...over });
const angles = [0, 90, 180, 270];

test("tal: svenskt och engelskt format", () => {
  assert.equal(parseNumber("1 250,5"), 1250.5);
  assert.equal(parseNumber("−12.5"), -12.5);
  for (const bad of ["", "-", "1,2,3", "abc", "1e5"]) assert.ok(Number.isNaN(parseNumber(bad)), bad);
  assert.equal(formatInput(12.5), "12,5");
  assert.equal(formatInput(-0), "0");
});

test("rotation: yttermått för vanliga lägen", () => {
  assert.deepEqual(extents(board()), [500, 18, 300]);
  assert.deepEqual(extents(board({ rz: 90 })), [18, 500, 300]);
  assert.deepEqual(extents(board({ rx: 90 })), [500, 300, 18]);
  assert.deepEqual(extents(board({ ry: 90 })), [300, 18, 500]);
  assert.deepEqual(extents(board({ ry: 90, rz: 90 })), [300, 500, 18]);
});

test("ändra storlek: motsatt kant ligger still i alla 64 lägen", () => {
  for (const rx of angles) for (const ry of angles) for (const rz of angles) for (const end of [1, -1]) for (const key of ["length", "width"]) {
    const part = board({ rx, ry, rz, x: 10, y: 20, z: 30 });
    const before = partBounds(part);
    resizePart(part, key, part[key] + 140, end);
    const after = partBounds(part);
    const moved = [...before.min.map((v, i) => after.min[i] - v), ...before.max.map((v, i) => after.max[i] - v)].filter(Boolean);
    assert.equal(moved.length, 1, `${rx}/${ry}/${rz}/${end}/${key}`);
    assert.equal(Math.abs(moved[0]), 140);
  }
});

test("flytta: snäpper mot kanter och golv, annars mot steg", () => {
  const other = board({ x: 100, y: 0, z: 0 }); // x 100–600, y 0–18, z 0–300
  const part = board({ length: 200, width: 50 });
  const opts = { step: 5, threshold: 8 };
  assert.deepEqual(snapMove(part, [other], [604, null, 152], opts), [600, 0, 150]); // vänsterkant mot högerkant
  assert.deepEqual(snapMove(part, [other], [-97, 21, null], opts), [-100, 18, 0]); // högerkant mot vänsterkant, ovanpå
  assert.deepEqual(snapMove(part, [], [33, -40, null], opts), [35, 0, 0]); // inte genom golvet
  assert.deepEqual(snapMove(board({ y: -50 }), [], [0, -40, null], opts), [0, -40, 0]);
});

test("exempelmöbeln: rätt yttermått, inga delar går in i varandra och ingen svävar", () => {
  const { parts } = exampleProject();
  assert.deepEqual(totalBounds(parts), { min: [0, 0, 0], max: [450, 550, 380], size: [450, 550, 380] });
  const boxes = parts.map((p) => ({ name: p.name, ...partBounds(p) }));
  const overlap = (a, b, i) => Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]);
  for (const a of boxes) {
    let touches = a.min[1] === 0;
    for (const b of boxes) {
      if (a === b) continue;
      const o = [0, 1, 2].map((i) => overlap(a, b, i));
      assert.ok(!o.every((v) => v > 0), `${a.name} går in i ${b.name}`);
      if (o.every((v) => v >= 0) && o.filter((v) => v > 0).length === 2) touches = true;
    }
    assert.ok(touches, `${a.name} svävar`);
  }
});

test("kaplista: lika delar slås ihop, vänt virke är samma dimension", () => {
  const settings = { woodWaste: 10, sheetWaste: 15, sheetLength: 2440, sheetWidth: 1220 };
  const wood = (length, width, thickness, name) => normalizePart({ type: "regel", length, width, thickness, name });
  const groups = buildCutlist([
    wood(1000, 70, 45, "Ben"), wood(1000, 45, 70, "Ben 2"), wood(500, 70, 45, "Slå"),
    board({ name: "Sida vänster" }), board({ name: "Sida höger" }), board({ thickness: 12 }),
  ], settings);
  assert.equal(groups.length, 3);
  const reg = groups.find((g) => g.type === "regel");
  assert.deepEqual(reg.rows.map((r) => [r.count, r.names.join()]), [[2, "Ben,Ben 2"], [1, "Slå"]]);
  assert.equal(reg.net, 2.5);
  assert.ok(Math.abs(reg.gross - 2.75) < 1e-9);
  const s18 = groups.find((g) => g.type === "skiva" && g.thickness === 18);
  assert.equal(s18.rows[0].count, 2);
  assert.ok(Math.abs(s18.net - 0.3) < 1e-9);
  assert.equal(s18.sheets, 1);
});

test("kaplista: antal skivor och för stora delar", () => {
  const settings = { woodWaste: 10, sheetWaste: 0, sheetLength: 2440, sheetWidth: 1220 };
  const full = board({ length: 2440, width: 1220 });
  assert.equal(buildCutlist([full], settings)[0].sheets, 1);
  assert.equal(buildCutlist([full], { ...settings, sheetWaste: 15 })[0].sheets, 2);
  assert.deepEqual(buildCutlist([full], settings)[0].tooBig, []);
  assert.deepEqual(buildCutlist([board({ name: "Lång", length: 2500 })], settings)[0].tooBig, ["Lång"]);
});

test("import: skräpdata rättas, fel fil avvisas", () => {
  assert.throws(() => normalizeProject({ foo: 1 }), /möbelritning/);
  assert.throws(() => normalizeProject(null), /möbelritning/);
  const p = normalizeProject({ parts: [{ id: "a", length: -5, width: "12,5", rx: 450, x: NaN }, { id: "a" }, null] });
  assert.equal(p.parts[0].length, 1);
  assert.equal(p.parts[0].width, 12.5);
  assert.equal(p.parts[0].rx, 90);
  assert.equal(p.parts[0].x, 0);
  assert.equal(new Set(p.parts.map((x) => x.id)).size, 3);
});

test("ångra, gör om och autosparning", () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const store = new Store(undefined, storage);
  store.addPart("regel");
  store.update(() => (store.selected.length = 700), false);
  store.update(() => (store.selected.length = 710), false);
  store.commit();
  store.duplicateSelected();
  assert.deepEqual(store.project.parts.map((p) => p.name), ["Regel", "Regel 2"]);
  store.undo();
  assert.equal(store.project.parts[0].length, 710);
  store.undo();
  assert.equal(store.project.parts[0].length, 600);
  store.redo();
  assert.equal(store.project.parts[0].length, 710);
  assert.deepEqual(loadSaved(storage), store.project);
  data.set(STORAGE_KEY, "{trasig");
  assert.equal(loadSaved(storage), null);
});

test("namn på kopior", () => {
  assert.equal(nextName("Ben", [{ name: "Ben" }, { name: "Ben 2" }]), "Ben 3");
});
