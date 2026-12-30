import test from "node:test";
import assert from "node:assert/strict";
import {
  Store, normalizePart, normalizeProject, extents, partBounds, totalBounds, resizePart, snapMove, moveGroup, measure, mirrorPart, worldCorners, corners, partCenter, levelCut, cutsFit, endName,
  parseNumber, formatInput, nextName, loadSaved, STORAGE_KEY,
} from "../js/model.js";
import { buildCutlist, cutText } from "../js/cutlist.js";
import { exampleProject } from "../js/example.js";
import { planMaterials, planFor, editPlan, snapPlace, turnPiece } from "../js/cutplan.js";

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
  assert.deepEqual(snapMove([part], [other], [604, null, 152], opts), [600, 0, 150]); // vänsterkant mot högerkant
  assert.deepEqual(snapMove([part], [other], [-97, 21, null], opts), [-100, 18, 0]); // högerkant mot vänsterkant, ovanpå
  assert.deepEqual(snapMove([part], [], [33, -40, null], opts), [35, 0, 0]); // inte genom golvet
  assert.deepEqual(snapMove([board({ y: -50 })], [], [0, -40, null], opts), [0, -40, 0]);
});

const near = (a, b, eps = 0.02) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const world = (p) => { const c = partCenter(p); return corners(p).map((q) => q.map((v, i) => v + c[i])); };

test("lutning: lägsta hörnet hamnar på Y och yttermåtten stämmer", () => {
  const p = board({ type: "regel", length: 1000, width: 45, thickness: 45, rz: 30, x: 5, y: 7 });
  near(Math.min(...world(p).map((c) => c[1])), 7);
  near(Math.min(...world(p).map((c) => c[0])), 5);
  near(extents(p)[1], 1000 * 0.5 + 45 * Math.cos(Math.PI / 6));
  assert.deepEqual(extents(board({ rz: -270 })), [18, 500, 300]);
  assert.equal(normalizePart({ rx: 12.5 }).rx, 12.5);
});

test("vågrätt och lodrätt kap blir plana i alla lutningar", () => {
  for (const rx of [0, 12, -20]) for (const ry of [0, 35, 90]) for (const rz of [75, 90, 100, -80, 260]) {
    const p = board({ type: "regel", length: 800, width: 70, thickness: 45, rx, ry, rz });
    assert.ok(levelCut(p, 1, "vågrätt") && levelCut(p, -1, "vågrätt"));
    const ys = world(p).map((c) => c[1]).sort((a, b) => a - b);
    near(ys[0], ys[3], 0.05); near(ys[4], ys[7], 0.05); near(ys[0], 0);
  }
  const brace = board({ type: "regel", length: 600, width: 45, thickness: 45, rz: 45 });
  assert.ok(levelCut(brace, 1, "lodrätt") && levelCut(brace, -1, "vågrätt"));
  const xs = world(brace).slice(4).map((c) => c[0]);
  for (const x of xs) near(x, xs[0], 0.05);
  assert.equal(levelCut(board(), 1, "vågrätt"), false);
});

test("ändra längd på lutande, snedkapad del: andra änden ligger still", () => {
  const p = board({ rz: 70, rx: 10, cutAW: 30, cutBT: -20, x: 1, y: 2, z: 3 });
  const before = world(p).slice(0, 4);
  resizePart(p, "length", 700, 1);
  world(p).slice(0, 4).forEach((c, i) => c.forEach((v, j) => near(v, before[i][j])));
  assert.equal(p.length, 700);
});

test("kapvinklar: rimlighet, ändnamn och kaplista", () => {
  assert.ok(cutsFit(board({ cutAW: 30, cutBW: 30 })));
  assert.ok(!cutsFit(board({ length: 400, cutAW: 45, cutBW: 45 })));
  assert.deepEqual([endName(board(), 1), endName(board({ rz: 80 }), -1), endName(board({ ry: 90 }), -1)], ["höger", "nedre", "främre"]);
  const settings = { woodWaste: 0, sheetWaste: 0, sheetLength: 2440, sheetWidth: 1220 };
  const wood = (o) => normalizePart({ type: "regel", length: 500, width: 70, thickness: 45, ...o });
  const rows = (...p) => buildCutlist(p, settings)[0].rows;
  assert.equal(rows(wood({ cutAW: 45, cutBW: 45 }), wood({ cutAW: -45, cutBW: -45 })).length, 1); // samma ram, vänd
  assert.equal(rows(wood({ cutBW: 30 }), wood({ cutAW: 30 })).length, 1); // andra änden först
  assert.equal(rows(wood({ cutAW: 45, cutBW: 45 }), wood({ cutAW: 45, cutBW: -45 })).length, 2); // ram ≠ parallell
  assert.equal(rows(wood({ cutBW: 30 }), wood({ width: 45, thickness: 70, cutBT: 30 })).length, 1); // regel på högkant
  const text = (o) => cutText(rows(wood(o))[0].cuts, String);
  assert.equal(text({}), "");
  assert.equal(text({ cutAW: 45, cutBW: 45 }), "Kapas 45° / 45° över bredden, speglade");
  assert.equal(text({ cutAT: 10, cutBT: -10 }), "Kapas 10° / 10° över tjockleken, parallella");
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

test("flera delar: flyttas, dupliceras och tas bort som en grupp", () => {
  const store = new Store(exampleProject());
  const ids = store.project.parts.slice(0, 3).map((p) => p.id);
  store.select(ids);
  assert.equal(store.selected, null);
  const before = store.selection.map((p) => [p.x, p.y, p.z]);
  // Gruppens ytterkant snäpper, inte varje del för sig.
  const other = board({ x: 1000 });
  assert.deepEqual(snapMove(store.selection, [other], [546, null, null], { step: 5, threshold: 8 }), [550, 0, 0]);
  store.update(() => moveGroup(store.selection, [100, 20, 0]));
  store.selection.forEach((p, i) => assert.deepEqual([p.x, p.y, p.z], [before[i][0] + 100, before[i][1] + 20, before[i][2]]));
  store.undo();
  assert.deepEqual(store.selection.map((p) => [p.x, p.y, p.z]), before);

  store.duplicateSelected();
  assert.equal(store.project.parts.length, 12);
  assert.deepEqual(store.selection.map((p) => p.x), [500, 932, 500]); // samma inbördes läge
  assert.equal(new Set(store.project.parts.map((p) => p.name)).size, 12);
  store.removeSelected();
  assert.equal(store.project.parts.length, 9);
  store.undo();
  assert.equal(store.project.parts.length, 12);
  store.toggle(ids[0]);
  store.toggle(ids[1]);
  store.toggle(ids[0]);
  assert.equal(store.selected.id, ids[1]);
});

test("linjal: kortaste avstånd mellan kanter, ytor och hörn", () => {
  const a = board({ x: 0 }), b = board({ x: 620, y: 40, z: 50 }); // a: x 0–500, b: x 620–1120
  const place = (p, idx, offset = [0, 0, 0]) => ({ id: p.id, idx, offset });
  const right = [4, 5, 7, 6], left = [0, 1, 3, 2];
  const m = (pa, pb) => measure([a, b], { a: pa, b: pb });
  near(m(place(a, right), place(b, left)).distance, Math.hypot(120, 22)); // ytorna ligger 22 mm isär i höjd
  near(m(place(a, [6, 7]), place(b, [2, 3])).distance, Math.hypot(120, 40)); // överkant till överkant
  near(m(place(a, [7]), place(b, [3])).distance, Math.hypot(120, 40, 50));
  near(m(place(a, left), place(a, right)).distance, 500); // delens egen längd
  assert.equal(measure([a], { a: place(a, right), b: place(b, left) }), null);
});

test("linjal: skriv in avstånd flyttar rätt del, även från noll", () => {
  const store = new Store(exampleProject());
  const [left, right] = store.project.parts;
  // Insidan av vänster sida till insidan av höger (stående: tjockleken ligger i sidled).
  const inner = (p, x) => [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => Math.abs(worldCorners(p)[i][0] - x) < 0.01).sort((a, b) => a - b);
  const quad = ([a, b, c, d]) => [a, b, d, c];
  assert.equal(store.addPlace({ id: left.id, idx: quad(inner(left, 18)), offset: [0, 0, 0] }), null);
  assert.equal(store.addPlace({ id: right.id, idx: quad(inner(right, 432)), offset: [0, 0, 0] }).distance, 414);
  const [ruler] = store.rulers;
  store.setRulerDistance(ruler, 500);
  assert.deepEqual([right.x, right.y, right.z, left.x], [518, 0, 0, 0]);
  store.setRulerDistance(ruler, 0);
  assert.equal(right.x, 18);
  store.setRulerDistance(ruler, 414);
  assert.equal(right.x, 432);
  store.undo();
  assert.equal(measure(store.project.parts, ruler).distance, 0); // följer med vid ångra
});

test("spegelkopia: exakt spegelbild i alla lutningar och kap", () => {
  const sorted = (list) => list.map((c) => c.map((v) => Math.round(v * 10) / 10 + 0)).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  for (const axis of [0, 2]) for (const r of [{}, { rz: 90 }, { rz: 75 }, { rx: 20, ry: 35, rz: 110 }, { ry: 90, rz: 80 }]) {
    const p = board({ ...r, cutAW: 20, cutAT: -10, cutBW: 5, cutBT: 30, x: 12, y: 3, z: 40 });
    const want = worldCorners(p).map((c) => c.map((v, i) => (i === axis ? 400 - v : v)));
    const got = sorted(worldCorners(mirrorPart(p, axis, 200)));
    sorted(want).forEach((c, i) => c.forEach((v, j) => near(v, got[i][j], 0.11)));
  }
  const store = new Store(normalizeProject({ parts: [
    { name: "Topp", type: "skiva", length: 1000, width: 400, thickness: 28, y: 422 },
    { name: "Ben", type: "regel", length: 422, width: 45, thickness: 45, rz: 90, x: 80, z: 30 },
  ] }));
  store.select(store.project.parts[1].id);
  assert.equal(store.mirrorSelected(0), null);
  assert.deepEqual([store.selected.name, store.selected.x, store.selected.z, store.selected.rz], ["Ben 2", 1000 - 80 - 45, 30, 90]);
  store.select(store.project.parts.slice(1).map((p) => p.id));
  store.mirrorSelected(2);
  assert.deepEqual(store.selection.map((p) => [p.x, p.z]), [[80, 325], [875, 325]]);
  store.select(store.project.parts.map((p) => p.id));
  assert.equal(store.mirrorSelected(0), "ensam");
  store.select(store.project.parts[0].id);
  assert.equal(store.mirrorSelected(0), "mitten");
});

test("linjal: rakt mått flyttar bara i den riktningen, diagonal på samma del", () => {
  const store = new Store(normalizeProject({ parts: [
    { id: "t", name: "Topp", type: "skiva", length: 1000, width: 400, thickness: 28, y: 422 },
    { id: "b", name: "Ben", type: "regel", length: 422, width: 45, thickness: 45, rz: 90, x: 80 },
  ] }));
  // Topps överkant till benets vänstersida: 80 i sidled trots 28 mm höjdskillnad.
  const side = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => Math.abs(worldCorners(store.project.parts[1])[i][0] - 80) < 0.01);
  store.addPlace({ id: "t", idx: [2, 3], offset: [0, 0, 0] });
  assert.equal(store.addPlace({ id: "b", idx: [side[0], side[1], side[3], side[2]], offset: [0, 0, 0] }).distance, 80);
  store.setRulerDistance(store.rulers[0], 120);
  assert.deepEqual([store.project.parts[1].x, store.project.parts[1].y], [120, 0]);
  store.setRulerAlong(store.rulers[0], null);
  near(measure(store.project.parts, store.rulers[0]).distance, Math.hypot(120, 28));
  store.addPlace({ id: "t", idx: [2], offset: [0, 0, 0] });
  near(store.addPlace({ id: "t", idx: [7], offset: [0, 0, 0] }).distance, Math.hypot(1000, 400));
});

test("linjal: mellan delar som sitter ihop, från kanten närmast trycket", () => {
  const parts = normalizeProject({ parts: [
    { id: "t", name: "Topp", type: "skiva", length: 1000, width: 400, thickness: 28, y: 422 },
    { id: "b", name: "Ben", type: "regel", length: 422, width: 45, thickness: 45, rz: 90, x: 80, z: 355 },
  ] }).parts;
  const run = (a, b) => {
    const store = new Store(normalizeProject({ parts }));
    store.addPlace(a);
    const { distance } = store.addPlace(b);
    return [distance, store.rulers[0].along];
  };
  // Toppens långa framkant nära vänster ände → benets framsida, överst och närmast vänsterkanten.
  assert.deepEqual(run({ id: "t", idx: [3, 7], offset: [-480, 14, 200] }, { id: "b", idx: [1, 3, 7, 5], offset: [-15, 150, 22.5] }), [80, 0]);
  // Åt andra hållet, och från toppens hörn till lågt på benet.
  assert.deepEqual(run({ id: "b", idx: [1, 3, 7, 5], offset: [-15, 150, 22.5] }, { id: "t", idx: [3], offset: [-500, 14, 200] }), [80, 0]);
  assert.deepEqual(run({ id: "t", idx: [3], offset: [-500, 14, 200] }, { id: "b", idx: [1, 3, 7, 5], offset: [-15, -190, 22.5] }), [80, 0]);
  const across = measure(parts, { along: 0, a: { id: "t", idx: [3, 7], offset: [480, 14, 200] }, b: { id: "b", idx: [1, 3, 7, 5], offset: [15, 0, 22.5] } });
  assert.equal(across.distance, 1000 - 125); // högra änden till benets högra sida
});

/* ---------- Kapskiss ---------- */

const project = (parts, cutPlan) => normalizeProject({ parts, cutPlan });
const planOf = (p, i = 0) => planFor(p, planMaterials(p.parts)[i]);
const sheet = (name, length, width, extra) => ({ id: name, name, type: "skiva", length, width, thickness: 18, ...extra });
const beam = (name, length) => ({ id: name, name, type: "regel", length, width: 45, thickness: 95 });
const buy = (key, stock, extra) => ({ kerf: 3, materials: { [key]: { stock, places: null } }, ...extra });

test("kapskiss: virke räknar med sågspåret", () => {
  const parts = [beam("a", 1200), beam("b", 1200), beam("c", 1200)];
  const rows = (length, count = 1) => buy("regel:45x95", [{ length, count }]);
  assert.equal(planOf(project(parts, rows(3600))).fits, false); // 3 × 1200 + 2 sågspår = 3606
  assert.equal(planOf(project(parts, rows(3600))).suggested, 2);
  assert.equal(planOf(project(parts, rows(3606))).fits, true);
  assert.deepEqual(planOf(project(parts, rows(3606))).laid.map((o) => o.place.x), [0, 1203, 2406]);
  assert.equal(planOf(project(parts, { ...rows(3600), kerf: 0 })).fits, true);
});

test("kapskiss: hittar en delning som girig utläggning missar", () => {
  // Störst först ger 4+4 och 3+3+3, och en trea blir över. Rätt är 4+3+3 på båda.
  const parts = [400, 400, 300, 300, 300, 300].map((l, i) => beam(`r${i}`, l));
  assert.equal(planOf(project(parts, buy("regel:45x95", [{ length: 1000, count: 2 }], { kerf: 0 }))).fits, true);
});

test("kapskiss: skivor, vridning och fiberriktning", () => {
  const parts = [sheet("a", 600, 1000), sheet("b", 600, 1000)];
  const plan = (direction) => ({ kerf: 3, materials: { "skiva:18": { stock: [{ length: 2010, width: 600, count: 1 }], direction } } });
  assert.equal(planOf(project(parts, plan("fri"))).fits, true);
  assert.equal(planOf(project(parts, plan("tvars"))).fits, true);
  const grain = planOf(project(parts, plan())); // längs är förvalt: alla delar åt samma håll
  assert.equal(grain.turnHelps, true);
  assert.equal(grain.fits, false);
  assert.equal(grain.tooBig.length, 2);
  assert.equal(grain.suggested, null);
});

test("kapskiss: förslaget räcker alltid och inget ligger på något annat", () => {
  let seed = 7;
  const random = (lo, hi) => lo + ((seed = (seed * 16807) % 2147483647) % (hi - lo));
  for (let round = 0; round < 40; round++) {
    const parts = Array.from({ length: random(1, 30) }, (_, i) =>
      round % 2 ? beam(`p${i}`, random(80, 3600)) : sheet(`p${i}`, random(60, 1400), random(40, 1100)));
    const first = planOf(project(parts));
    assert.ok(first.fits, `omgång ${round}`);
    // En skiva för lite: förslaget ska ge samma svar som sedan verkligen räcker.
    const [row] = first.stock;
    const key = round % 2 ? "regel:45x95" : "skiva:18";
    const small = planOf(project(parts, buy(key, [{ ...row, count: Math.max(1, row.count - 1) }, { ...row, length: 900, count: 1 }])));
    if (!small.fits) {
      const fixed = planOf(project(parts, buy(key, [{ ...row, count: small.suggested }, { ...row, length: 900, count: 1 }])));
      assert.ok(fixed.fits, `omgång ${round} efter förslag`);
    }
  }
});

test("kapskiss: egna lägen sparas, krockar syns och nya delar hamnar bredvid", () => {
  const p = project([sheet("a", 600, 400), sheet("b", 600, 400)], buy("skiva:18", [{ length: 2440, width: 1220, count: 1 }]));
  const [material] = planMaterials(p.parts);
  const entry = editPlan(p, material, { freeze: true });
  entry.places.a = { stock: "a", n: 0, x: 0, y: 0, turned: false };
  entry.places.b = { ...entry.places.a, x: 601 };
  assert.deepEqual([...planOf(p).conflicts].sort(), ["a", "b"]); // bara 1 mm till sågspåret
  entry.places.b = snapPlace(planOf(p), 3, material.pieces[1], entry.places.b, 10);
  assert.equal(entry.places.b.x, 603);
  assert.equal(planOf(p).fits, true);
  const loaded = normalizeProject(JSON.parse(JSON.stringify({ ...p, parts: [...p.parts, sheet("c", 100, 100)] })));
  assert.deepEqual(loaded.cutPlan.materials["skiva:18"].places, entry.places);
  assert.deepEqual(planOf(loaded).unplaced.map((x) => x.id), ["c"]);
  assert.deepEqual(normalizeProject({ parts: [], cutPlan: { kerf: "x", materials: { "<b>": {}, "skiva:18": { stock: [] } } } }).cutPlan, { kerf: 3, materials: {} });
});

test("kapskiss: alla åt samma håll, och en del kan vridas utan att krocka", () => {
  const parts = Array.from({ length: 8 }, (_, i) => sheet(`p${i}`, 300 + i * 40, 500 - i * 30));
  const p = project(parts);
  const [material] = planMaterials(p.parts);
  assert.ok(planOf(p).laid.every((o) => o.place.turned === false));
  // Automatiskt läge: allt läggs om runt den vridna delen.
  assert.equal(turnPiece(p, material, "p3"), true);
  assert.deepEqual(planOf(p).laid.filter((o) => o.place.turned).map((o) => o.piece.id), ["p3"]);
  assert.equal(planOf(p).fits, true);
  // Eget läge: bara den vridna delen flyttas.
  editPlan(p, material, { freeze: true });
  const before = structuredClone(p.cutPlan.materials["skiva:18"].places);
  assert.equal(turnPiece(p, material, "p6"), true);
  const { places } = p.cutPlan.materials["skiva:18"];
  assert.equal(places.p6.turned, true);
  assert.deepEqual({ ...places, p6: null }, { ...before, p6: null });
  assert.equal(planOf(p).fits, true);
  // Vridningen ligger kvar när allt läggs ut automatiskt igen, och efter att ha sparats.
  const loaded = normalizeProject(JSON.parse(JSON.stringify(p)));
  loaded.cutPlan.materials["skiva:18"].places = null;
  assert.deepEqual(planOf(loaded).laid.filter((o) => o.place.turned).map((o) => o.piece.id).sort(), ["p3", "p6"]);
});
