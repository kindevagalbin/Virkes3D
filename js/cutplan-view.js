/** Fliken Kapskiss: det man köper i panelen, skivorna uppifrån i stället för 3D-vyn. */
import { LIMITS, formatNumber as f, round } from "./model.js";
import { el, materialTitle } from "./cutlist-view.js";
import { numberField, toast, isMobile, setDrawer } from "./ui.js";
import { planMaterials, planFor, editPlan, placedSize, snapPlace, turnPiece } from "./cutplan.js";

const $ = (selector) => document.querySelector(selector);
const PAD = 14, HEAD = 26, WOOD_HEIGHT = 42;
const ZOOMS = [1, 1.5, 2.2, 3.2];
const DIRECTIONS = [["langs", "Längs"], ["tvars", "Tvärs"], ["fri", "Blandat"]];
let grainId = 0; // varje bild behöver ett eget mönster, annars tappas det i utskriften

function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/* ---------- Ritning (skärm och utskrift) ---------- */

/** Text som får plats i rutan. Den följer delens längd, så att det syns hur delen är vriden. */
function pieceLabel(piece, isWood, w, h, turned) {
  const name = `${piece.nr} ${piece.name}`;
  const dims = isWood ? f(piece.length) : `${f(piece.length)} × ${f(piece.width)}`;
  const wide = (text) => text.length * 7.2 + 8;
  for (const lines of [[name, dims], [name], [String(piece.nr)]]) {
    const needW = Math.max(...lines.map(wide)), needH = lines.length * 16 + 2;
    const flatFits = needW <= w && needH <= h, uprightFits = needW <= h && needH <= w;
    if (!flatFits && !uprightFits) continue;
    const flat = turned ? !uprightFits : flatFits;
    const text = svgEl("text", { transform: `translate(${w / 2} ${h / 2})${flat ? "" : " rotate(-90)"}` });
    lines.forEach((line, i) => text.append(svgEl("tspan", { x: 0, y: (i - (lines.length - 1) / 2) * 16, class: i ? "dims" : null }, line)));
    return text;
  }
  return "";
}

/** Ritar alla skivor/reglar och, underst, delarna som inte är utlagda. */
function drawPlan(material, plan, width, { active = null, boards = plan.boards, unplaced = plan.unplaced } = {}) {
  const isWood = material.type === "regel";
  const inner = width - 2 * PAD;
  const loose = unplaced.map((piece) => {
    const [l, w] = placedSize(piece, plan.turnedOf(piece));
    return { piece, l, w };
  });
  const scale = inner / Math.max(...plan.boards.map((b) => b.length), ...plan.unplaced.map((p) => placedSize(p, plan.turnedOf(p))[0]));
  const high = (mm) => (isWood ? WOOD_HEIGHT : mm * scale);
  const svg = svgEl("svg", { class: "plan-svg", width });
  const spots = [];
  let y = PAD;
  const grain = `adring-${++grainId}`;
  svg.append(svgEl("defs", {}, svgEl("pattern", { id: grain, width: 90, height: 14, patternUnits: "userSpaceOnUse" },
    svgEl("path", { class: "grain", d: "M0 3H58M70 3H90M0 8H22M34 8H90M0 12H74" }))));
  const grainRect = (attrs) => svgEl("rect", { ...attrs, fill: `url(#${grain})`, stroke: "none", "pointer-events": "none" });

  const drawPiece = (piece, l, w, x, top) => {
    const pw = l * scale, ph = high(w);
    const node = svgEl("g", {
      class: `piece${plan.conflicts.has(piece.id) ? " conflict" : ""}${piece.id === active ? " active" : ""}`,
      transform: `translate(${x} ${top})`, "data-id": piece.id, tabindex: 0, role: "button",
      "aria-pressed": String(piece.id === active),
      "aria-label": `${piece.nr} ${piece.name}, ${f(piece.length)} × ${f(piece.width)} mm`,
    }, svgEl("rect", { class: "wood", width: pw, height: ph }), grainRect({ width: pw, height: ph }),
    pieceLabel(piece, isWood, pw, ph, plan.turnedOf(piece)));
    svg.append(node);
  };

  for (const board of boards) {
    const h = high(board.width);
    const kind = isWood ? "Regel" : "Skiva";
    svg.append(
      svgEl("text", { class: "board-title", x: PAD, y: y + 12 },
        `${kind} ${plan.boards.indexOf(board) + 1} av ${plan.boards.length}: ${f(board.length)}${isWood ? "" : ` × ${f(board.width)}`} mm`),
      svgEl("rect", { class: "board", x: PAD, y: y + HEAD - 4, width: board.length * scale, height: h }),
      grainRect({ x: PAD, y: y + HEAD - 4, width: board.length * scale, height: h }));
    const top = y + HEAD - 4;
    spots.push({ board, x: PAD, y: top, w: board.length * scale, h });
    for (const o of plan.laid) if (o.board === board) drawPiece(o.piece, o.l, o.w, PAD + o.place.x * scale, top + (isWood ? 0 : o.place.y * scale));
    y += HEAD + h + 12;
  }

  if (loose.length) {
    svg.append(svgEl("text", { class: "board-title missing", x: PAD, y: y + 16 }, `Inte utlagda (${loose.length} st)`));
    y += 28;
    let x = PAD, rowHeight = 0;
    for (const { piece, l, w } of loose) {
      if (x > PAD && x + l * scale > width - PAD) { x = PAD; y += rowHeight + 8; rowHeight = 0; }
      drawPiece(piece, l, w, x, y);
      x += l * scale + 8;
      rowHeight = Math.max(rowHeight, high(w));
    }
    y += rowHeight + PAD;
  }
  // Markerad del ritas överst.
  const top = svg.querySelector(".active");
  if (top) svg.append(top);
  svg.setAttribute("height", y);
  svg.setAttribute("viewBox", `0 0 ${width} ${y}`);
  return { svg, spots, scale };
}

/* ---------- Räcker det? ---------- */
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function verdict(material, plan) {
  const isWood = material.type === "regel";
  if (plan.fits) {
    const spare = plan.boards.length - new Set(plan.laid.map((o) => o.board)).size;
    return `Räcker. ${material.pieces.length === 1 ? "Delen" : `Alla ${material.pieces.length} delar`} får plats.`
      + (spare ? ` ${isWood ? plural(spare, "regel", "reglar") : plural(spare, "skiva", "skivor")} används inte.` : "");
  }
  if (plan.turnHelps) return `${plan.tooBig.map((p) => p.name).join(", ")} får bara plats om ${plan.tooBig.length > 1 ? "de" : "den"} vrids. Tryck på delen på skissen och välj Vrid.`;
  if (plan.tooBig.length) return `Räcker inte. ${plan.tooBig.map((p) => p.name).join(", ")} är större än ${isWood ? "reglarna" : "skivorna"} du köper.`;
  if (plan.need > plan.have) return `Räcker inte. Det saknas ${f(Math.max(0.01, plan.need - plan.have), 2)} ${isWood ? "m" : "m²"} material.`;
  if (plan.isAuto) return `${plural(plan.unplaced.length, "del fick", "delar fick")} inte plats, trots att ${isWood ? "längden" : "ytan"} räcker på pappret.`;
  return [
    plan.unplaced.length ? `${plural(plan.unplaced.length, "del är", "delar är")} inte utlagda.` : "",
    plan.conflicts.size ? `${plural(plan.conflicts.size, "del ligger", "delar ligger")} för tätt, på varandra eller utanför.` : "",
  ].filter(Boolean).join(" ");
}
/** Kort läge i materiallistan. "Inte klar" = materialet kan räcka, men skissen behöver ordnas. */
const shortVerdict = (plan) =>
  plan.fits ? "Räcker" : plan.isAuto || plan.tooBig.length || plan.need > plan.have ? "Räcker inte" : "Inte klar";
const usage = (material, plan) => {
  const unit = material.type === "regel" ? "m" : "m²";
  return `Delarna tar ${f(plan.need, 2, 2)} av ${f(plan.have, 2, 2)} ${unit} (${f((plan.need / plan.have) * 100, 0)} %).`;
};

/** Kapskissen i utskriften. */
export function renderPrintPlan(container, project) {
  const nodes = planMaterials(project.parts).map((material) => {
    const plan = planFor(project, material);
    // En bild per skiva, så att ingen skiva delas av en sidbrytning.
    const images = plan.boards.map((board) => drawPlan(material, plan, 740, { boards: [board], unplaced: [] }).svg);
    if (plan.unplaced.length) images.push(drawPlan(material, plan, 740, { boards: [] }).svg);
    return el("div", { className: "cut-group" },
      el("h3", {}, materialTitle(material)),
      el("p", {}, `${verdict(material, plan)} ${usage(material, plan)}`),
      ...images,
      el("p", { className: "hint" }, material.pieces.map((p) => `${p.nr} ${p.name} ${f(p.length)}\u00a0×\u00a0${f(p.width)}`).join(", ")));
  });
  container.replaceChildren(...nodes, el("p", { className: "hint" }, `Mellan delarna finns ${f(project.cutPlan.kerf)} mm för sågspåret.`));
}

/* ---------- Fliken ---------- */
export function initCutPlan(store) {
  const canvas = $("#plan-canvas"), panel = $("#plan-panel");
  let key = null; // valt material
  let active = null; // vald del
  let zoom = 0;
  let fields = [], fieldsFor = "";
  let drawing = null, drag = null;

  const visible = () => document.body.dataset.tab === "kapskiss";
  const commit = () => { store.commit(); store.emit(); };
  const current = () => {
    const materials = planMaterials(store.project.parts);
    const material = materials.find((m) => m.key === key) ?? materials[0] ?? null;
    key = material?.key ?? null;
    return { materials, material };
  };
  const button = (text, onclick, className = "") => el("button", { type: "button", className, onclick }, text);
  const edit = (fn, done = true) => store.update((p) => {
    const { material } = current();
    fn(editPlan(p, material), material);
  }, done);

  /* Panelen */
  const materialList = el("div", { className: "plan-materials" });
  const stockBox = el("div", { className: "tool-group" });
  const verdictBox = el("div", { className: "tool-group", role: "status" });
  const common = [
    numberField({
      label: "Sågspår", min: 0, max: 20, commit, getStep: () => 1,
      get: () => store.project.cutPlan.kerf,
      set: (v, c) => store.update((p) => (p.cutPlan.kerf = v), c),
    }),
  ];
  const directions = DIRECTIONS.map(([value, label]) => {
    const b = button(label, () => {
      edit((entry) => { entry.direction = value; entry.turns = {}; entry.places = null; });
      toast(value === "fri" ? "Delarna vrids så att de tar minst plats." : `Alla delar ligger ${value === "langs" ? "längs med" : "tvärs över"} ådringen.`);
    });
    b.value = value;
    return b;
  });
  const directionBox = el("div", { className: "tool-group" },
    el("div", { className: "direction-buttons", role: "group", ariaLabel: "Delarnas riktning mot ådringen" }, ...directions),
    el("p", { className: "hint" }, "Längs: delarnas längd följer ådringen, som går längs skivans längd. Tryck på en del på skissen för att vrida bara den. Blandat sparar material men ger ådring åt olika håll."));
  const content = el("div", { className: "tool-group" },
    materialList, verdictBox,
    el("h3", {}, "Det här köper du"), stockBox,
    el("h3", {}, "Riktning och utläggning"), directionBox,
    button("Lägg ut automatiskt", () => {
      const { material } = current();
      if (!material) return;
      if (store.project.cutPlan.materials[material.key]?.places) edit((entry) => (entry.places = null));
      toast("Delarna är utlagda automatiskt.");
    }),
    common[0].node,
    el("p", { className: "hint" }, "Dra delarna på skissen för att lägga dem själv. De fäster mot kanter och lämnar plats för sågspåret. Delar med kapvinkel ritas med sin största längd."));
  const empty = el("p", { className: "hint" }, "Kapskissen ritas när du har lagt till delar.");
  panel.append(empty, content);

  function buildFields(material, stock) {
    const signature = `${material.key}|${stock.map((s) => s.id)}`;
    if (signature === fieldsFor) return;
    fieldsFor = signature;
    const isWood = material.type === "regel";
    fields = [];
    const row = (s, i) => {
      const make = (prop, label, unit, min, max, step) => {
        const field = numberField({
          label, unit, min, max, commit, getStep: () => step,
          get: () => planFor(store.project, current().material).stock.find((x) => x.id === s.id)?.[prop] ?? min,
          set: (v, c) => edit((entry) => {
            const target = entry.stock.find((x) => x.id === s.id);
            if (target) target[prop] = prop === "count" ? Math.round(v) : v;
          }, c),
        });
        fields.push(field);
        return field.node;
      };
      return el("div", { className: "stock-row" },
        make("count", "Antal", "st", 1, LIMITS.stockMax, 1),
        make("length", isWood ? "Regelns längd" : "Skivans längd", "mm", 10, LIMITS.dimMax, isWood ? 300 : 10),
        isWood ? null : make("width", "Skivans bredd", "mm", 10, LIMITS.dimMax, 10),
        i ? button("Ta bort raden", () => edit((entry) => (entry.stock = entry.stock.filter((x) => x.id !== s.id))), "danger") : null);
    };
    stockBox.replaceChildren(...stock.map(row),
      stock.length < LIMITS.stockRows
        ? button(isWood ? "Lägg till en annan längd" : "Lägg till ett annat format", () => edit((entry) => {
            const last = entry.stock.at(-1);
            const id = "abcdefghijkl".split("").find((c) => !entry.stock.some((x) => x.id === c));
            entry.stock.push({ ...last, id, count: 1 });
          }))
        : "");
  }

  /* Skissen */
  function draw(material, plan) {
    const hadFocus = canvas.contains(document.activeElement);
    const width = Math.floor(canvas.clientWidth * ZOOMS[zoom]);
    if (width < 40) return;
    drawing = { ...drawPlan(material, plan, width, { active }), material, plan };
    canvas.replaceChildren(drawing.svg);
    if (hadFocus && active) canvas.querySelector(".active")?.focus({ preventScroll: true });
  }

  function refresh() {
    if (!visible() || drag) return;
    const { materials, material } = current();
    empty.hidden = Boolean(material);
    content.hidden = !material;
    $("#plan-title").textContent = material ? materialTitle(material) : "Kapskiss";
    const piece = material?.pieces.find((p) => p.id === active) ?? null;
    if (!piece) active = null;
    $("#plan-chip").hidden = !piece;
    $("#plan-tip").hidden = true;
    if (!material) {
      drawing = null;
      canvas.replaceChildren(el("p", { className: "plan-empty" }, "Lägg till delar under fliken Delar, så visas skivorna och reglarna här."));
      return;
    }
    const plan = planFor(store.project, material);
    materialList.replaceChildren(...materials.map((m) => {
      const own = m === material ? plan : planFor(store.project, m);
      const b = button("", () => { key = m.key; active = null; canvas.scrollTop = 0; refresh(); });
      b.append(el("strong", {}, materialTitle(m)), el("span", { className: own.fits ? "ok" : "missing" }, shortVerdict(own)));
      b.setAttribute("aria-pressed", String(m === material));
      return b;
    }));
    verdictBox.replaceChildren(
      el("p", { className: `verdict ${plan.fits ? "ok" : "missing"}` }, verdict(material, plan)),
      el("p", { className: "hint" }, usage(material, plan)),
      plan.suggested && plan.suggested !== plan.stock[0].count
        ? button(`Ändra till ${plan.suggested} st ${f(plan.stock[0].length)}${material.type === "regel" ? "" : ` × ${f(plan.stock[0].width)}`} mm`, () => edit((entry) => (entry.stock[0].count = plan.suggested)), "primary")
        : "");
    buildFields(material, plan.stock);
    for (const x of [...fields, ...common]) x.sync();
    const isSheet = material.type === "skiva";
    directionBox.hidden = !isSheet;
    for (const b of directions) b.setAttribute("aria-pressed", String(b.value === plan.direction));
    $("#plan-tip").hidden = Boolean(piece);
    $("#plan-tip").textContent = isSheet ? "Tryck på en del för att vrida den, eller dra den dit du vill." : "Dra delarna dit du vill ha dem.";
    if (piece) {
      $("#plan-chip strong").textContent = `${piece.nr} ${piece.name}`;
      $("#plan-chip span").textContent = `${f(piece.length)} × ${f(piece.width)} mm`;
      $("#plan-turn").hidden = material.type === "regel";
      $("#plan-aside").hidden = plan.unplaced.includes(piece);
    }
    draw(material, plan);
  }

  /** Skriver delens nya läge. place = null lägger undan den. */
  function put(id, change) {
    store.update((p) => {
      const { material } = current();
      const entry = editPlan(p, material, { freeze: true });
      entry.places[id] = change(entry.places[id] ?? { stock: null, n: 0, x: 0, y: 0, turned: planFor(p, material).turnedOf({ id }) });
    });
  }
  const aside = (id) => put(id, (place) => ({ ...place, stock: null, n: 0, x: 0, y: 0 }));
  function turn(id) {
    const { material } = drawing;
    if (material.type === "regel") return;
    let fits = true;
    store.update((p) => (fits = turnPiece(p, material, id)));
    if (!fits) toast("Delen är vriden, men det finns ingen ledig plats för den åt det hållet.");
    canvas.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }

  /* Dra med finger eller mus */
  // iOS läser inte touch-action inuti en SVG, så rullningen stoppas här i stället.
  canvas.addEventListener("touchstart", (e) => { if (e.target.closest?.(".piece")) e.preventDefault(); }, { passive: false });
  canvas.addEventListener("pointerdown", (e) => {
    const node = e.target.closest?.(".piece");
    if (!node || drag || e.button) return;
    e.preventDefault();
    const box = node.getBoundingClientRect(), svgBox = drawing.svg.getBoundingClientRect();
    const id = node.dataset.id;
    const piece = drawing.material.pieces.find((p) => p.id === id);
    drag = {
      id, piece, node, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false, target: null,
      grabX: e.clientX - box.left, grabY: e.clientY - box.top,
      turned: drawing.plan.turnedOf(piece), threshold: (e.pointerType === "touch" ? 14 : 8) / drawing.scale, svgBox,
    };
    canvas.setPointerCapture(e.pointerId);
  });
  function follow() {
    const { scale, spots, plan, material, svg } = drawing;
    const box = svg.getBoundingClientRect();
    const isWood = material.type === "regel";
    const [l, w] = placedSize(drag.piece, drag.turned);
    let x = drag.x - box.left - drag.grabX, y = drag.y - box.top - drag.grabY;
    const pw = l * scale, ph = isWood ? WOOD_HEIGHT : w * scale;
    const cx = x + pw / 2, cy = y + ph / 2, slack = 24;
    const spot = spots.find((s) => cx > s.x - slack && cx < s.x + s.w + slack && cy > s.y - slack && cy < s.y + s.h + slack);
    drag.target = null;
    if (spot) {
      drag.target = snapPlace(plan, store.project.cutPlan.kerf, drag.piece, {
        stock: spot.board.stock, n: spot.board.n, turned: drag.turned,
        x: (x - spot.x) / scale, y: isWood ? 0 : (y - spot.y) / scale,
      }, drag.threshold);
      x = spot.x + drag.target.x * scale;
      y = spot.y + (isWood ? 0 : drag.target.y * scale);
    }
    drag.node.setAttribute("transform", `translate(${x} ${y})`);
    drag.node.classList.toggle("outside", !spot);
  }
  /** Rullar skissen när man drar en del mot över- eller underkanten. */
  function autoScroll() {
    if (!drag?.moved) return;
    const box = canvas.getBoundingClientRect();
    const speed = drag.y < box.top + 36 ? -7 : drag.y > box.bottom - 36 ? 7 : 0;
    if (speed) { canvas.scrollTop += speed; follow(); }
    requestAnimationFrame(autoScroll);
  }
  canvas.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
      drag.moved = true;
      drag.node.classList.add("dragging");
      drawing.svg.append(drag.node);
      requestAnimationFrame(autoScroll);
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    follow();
  });
  const finish = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const { id, moved, target } = drag;
    drag = null;
    active = id;
    if (!moved || cancelled) return refresh();
    if (target) put(id, () => target);
    else aside(id);
  };
  canvas.addEventListener("pointerup", (e) => finish(e, false));
  canvas.addEventListener("pointercancel", (e) => finish(e, true));
  canvas.addEventListener("click", (e) => {
    if (e.target.closest?.(".piece") || e.detail === 0 || !active) return;
    active = null;
    refresh();
  });
  canvas.addEventListener("keydown", (e) => {
    const id = e.target.closest?.(".piece")?.dataset.id;
    if (!id || e.ctrlKey || e.metaKey) return;
    const step = store.project.settings.step;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (e.key === "Enter" || e.key === " ") { active = id; refresh(); }
    else if (e.key.toLowerCase() === "r") { active = id; turn(id); }
    else if (e.key === "Delete" || e.key === "Backspace") { active = id; aside(id); }
    else if (arrows[e.key] && drawing.plan.laid.some((o) => o.piece.id === id)) {
      active = id;
      const { material, plan } = drawing;
      const [dx, dy] = arrows[e.key];
      put(id, (place) => snapPlace(plan, 0, material.pieces.find((p) => p.id === id),
        { ...place, x: round(place.x + dx), y: material.type === "regel" ? 0 : round(place.y + dy) }, 0));
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });

  $("#plan-turn").addEventListener("click", () => active && turn(active));
  $("#plan-aside").addEventListener("click", () => active && aside(active));
  const setZoom = (next) => {
    zoom = Math.max(0, Math.min(ZOOMS.length - 1, next));
    $("#plan-out").disabled = zoom === 0;
    $("#plan-in").disabled = zoom === ZOOMS.length - 1;
    refresh();
  };
  $("#plan-in").addEventListener("click", () => setZoom(zoom + 1));
  $("#plan-out").addEventListener("click", () => setZoom(zoom - 1));
  setZoom(0);

  store.subscribe(refresh);
  new MutationObserver(refresh).observe(document.body, { attributeFilter: ["data-tab"] });
  let lastWidth = 0;
  new ResizeObserver(() => {
    if (canvas.clientWidth === lastWidth) return;
    lastWidth = canvas.clientWidth;
    refresh();
  }).observe(canvas);
  // Större skiss på telefon: panelen fälls ihop, fliken fäller ut den igen.
  $("#plan-expand").addEventListener("click", () => setDrawer(document.body.dataset.drawer === "closed" ? "half" : "closed"));
  new MutationObserver(() => {
    $("#plan-expand").textContent = document.body.dataset.drawer === "closed" ? "Visa mått" : "Större skiss";
  }).observe(document.body, { attributeFilter: ["data-drawer"] });
  isMobile.addEventListener("change", refresh);
}
