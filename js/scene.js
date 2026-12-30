/**
 * 3D-vyn. 1 enhet i scenen = 1 mm, så inga omräkningar kan ge fel mått.
 * Ritar bara om när något ändrats (sparar batteri).
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { extents, corners, partCenter, dimDirection, endX, CUT_KEYS, worldCorners, measure, totalBounds, formatNumber } from "./model.js";
import { finishKey, finishMaterial, finishOf, TEXTURE_MM } from "./finishes.js";

const ACCENT = "#1257b8";
const INK = "#26343c";
const RULER = "#a3280f";
const BACKGROUND = "#e4e9ea";
const FOV = 35;
const END_ON = 0.97; // axeln pekar nästan rakt mot kameran

// Riktning från möbeln mot kameran.
const VIEWS = {
  perspektiv: { dir: [0.75, 0.55, 1], ortho: false },
  framifran: { dir: [0, 0, 1], ortho: true },
  sida: { dir: [1, 0, 0], ortho: true },
  ovanifran: { dir: [0, 1, 0.0001], ortho: true }, // pytteliten Z ger "framsidan nedåt"
};

export function createScene(container, { onSelect, onResize, onMove: onMovePart, onDragEnd, onPlace, onCamera, getInsets }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  const pixelRatio = () => Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(pixelRatio());
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false; // skuggan räknas bara om när delar ändras
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-label", "3D-vy av möbeln");
  container.prepend(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);

  /* ---------- Ljus ---------- */
  scene.add(new THREE.HemisphereLight("#ffffff", "#d6d6d4", 2.4));
  const sun = new THREE.DirectionalLight("#fffaf2", 1.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 2;
  scene.add(sun, sun.target);

  /* ---------- Golv: 100 mm-rutor, tydligare linje varje meter, 10 mm vid inzoomning ---------- */
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.ShadowMaterial({ opacity: 0.16, depthWrite: false }),
  );
  floor.receiveShadow = true;
  floor.position.y = -0.5;
  scene.add(floor);

  const makeGrid = (size, step, color, opacity) => {
    const grid = new THREE.GridHelper(size, Math.round(size / step), color, color);
    Object.assign(grid.material, { transparent: true, opacity, depthWrite: false });
    grid.position.y = -0.5;
    return grid;
  };
  const fineGrid = makeGrid(1200, 10, "#7f959e", 0.3);
  scene.add(fineGrid);
  let floorGrids = [];
  let floorSize = 0;
  function sizeFloor(needed) {
    const size = Math.max(4000, Math.ceil(needed / 2000) * 2000);
    if (size === floorSize) return;
    floorSize = size;
    for (const g of floorGrids) { scene.remove(g); g.dispose(); }
    floorGrids = [makeGrid(size, 100, "#8ea1a9", 0.55), makeGrid(size, 1000, "#5f757f", 0.7)];
    scene.add(...floorGrids);
    floor.scale.set(size, 1, size);
  }
  sizeFloor(0);

  // Nollpunkten: korta axlar i origo (X röd, Y grön, Z blå).
  const origin = new THREE.AxesHelper(150);
  origin.setColors("#c43d2b", "#3b8a3e", "#2a66c8");
  scene.add(origin);

  /* ---------- Kameror och kontroller ---------- */
  const perspective = new THREE.PerspectiveCamera(FOV, 1, 10, 120000);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 120000);
  let camera = perspective;
  let view = "perspektiv";
  let orthoHalfHeight = 500;
  let autoFit = true; // tills användaren själv flyttar kameran
  let width = 1, height = 1;

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.minDistance = 60;
  controls.maxDistance = 40000;
  controls.minZoom = 0.05;
  controls.maxZoom = 60;
  controls.addEventListener("change", requestRender);

  let dragMode = null; // null, "flytta", "storlek" eller "mat"
  let locked = false;

  /** Stoppar kamerans efterglidning direkt, utan att bilden hoppar. */
  function stopGlide() {
    const position = camera.position.clone(), target = controls.target.clone(), { zoom } = camera;
    controls.enableDamping = false;
    controls.update(); // tömmer kvarvarande rörelse
    controls.enableDamping = true;
    camera.position.copy(position);
    controls.target.copy(target);
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    controls.update();
  }

  /** Ställer kameran så att hela lådan syns från riktningen dir. */
  function fitCamera(cam, dir, box, aspect, fillX, fillY) {
    const d = new THREE.Vector3(...dir).normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(d).normalize();
    const up = d.clone().cross(right);
    const center = box.getCenter(new THREE.Vector3());
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    let dist = 200, halfHeight = 50;
    for (let i = 0; i < 8; i++) {
      const c = new THREE.Vector3(
        i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z,
      ).sub(center);
      const x = Math.abs(c.dot(right)), y = Math.abs(c.dot(up)), z = c.dot(d);
      dist = Math.max(dist, z + y / (tanV * fillY), z + x / (tanV * aspect * fillX));
      halfHeight = Math.max(halfHeight, y / fillY, x / (fillX * aspect));
    }
    if (cam.isPerspectiveCamera) {
      cam.aspect = aspect;
    } else {
      dist = 30000;
      cam.zoom = 1;
      setOrthoFrustum(cam, halfHeight, aspect);
    }
    cam.position.copy(center).addScaledVector(d, dist);
    cam.lookAt(center);
    cam.updateProjectionMatrix();
    return { center, halfHeight };
  }
  function setOrthoFrustum(cam, half, aspect) {
    cam.top = half; cam.bottom = -half;
    cam.right = half * aspect; cam.left = -half * aspect;
  }

  function modelBox() {
    const b = totalBounds(parts);
    return b
      ? new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))
      : new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(600, 400, 400));
  }

  function fit(dir) {
    // Bibehåll nuvarande vinkel om ingen riktning anges.
    const direction = dir ?? camera.position.clone().sub(controls.target).toArray();
    // Knapparna ligger ovanpå vyn: centrera möbeln i den fria ytan mellan dem.
    const { top, bottom } = getInsets();
    const free = Math.max(0.3, (height - top - bottom) / height);
    for (const cam of [perspective, ortho]) cam.setViewOffset(width, height, 0, (bottom - top) / 2, width, height);
    const { center, halfHeight } = fitCamera(camera, direction, modelBox(), width / height, 0.7, free * 0.8);
    orthoHalfHeight = halfHeight;
    controls.target.copy(center);
    controls.update();
    autoFit = true;
    requestRender();
  }

  function setView(name) {
    view = name;
    camera = VIEWS[name].ortho ? ortho : perspective;
    controls.object = camera;
    fit(VIEWS[name].dir);
  }

  /* ---------- Delar ---------- */
  let parts = [];
  let group = []; // alla markerade delar
  let selected = null; // den markerade delen när det bara är en
  let showDims = true;
  let rulers = [];
  let pending = null;
  const meshes = new Map(); // id → mesh

  /** Låda med ådring längs delens längd, i verklig skala. */
  function partGeometry(part) {
    const g = new THREE.BoxGeometry(part.length, part.thickness, part.width);
    const pos = g.attributes.position, uv = g.attributes.uv, normal = g.attributes.normal;
    let hash = 0; // olika utsnitt av ådringen per del
    for (const ch of part.id) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
    for (let i = 0; i < pos.count; i++) {
      // Flytta ändarnas hörn till kapsnittet. Alla sidor förblir plana.
      pos.setX(i, endX(part, Math.sign(pos.getX(i)), pos.getY(i), pos.getZ(i)));
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const isEnd = Math.abs(normal.getX(i)) > 0.5;
      const isFlat = Math.abs(normal.getY(i)) > 0.5;
      const along = isEnd ? z * 0.4 : x;
      const across = isFlat ? z : y;
      uv.setXY(i, along / TEXTURE_MM.along + hash / 997, across / TEXTURE_MM.across + hash / 313);
    }
    g.computeVertexNormals(); // snedkapade ändar har ny riktning
    return g;
  }

  function sync({ project, selectedIds, rulers: nextRulers, pendingPlace }) {
    rulers = nextRulers;
    pending = pendingPlace;
    const countChanged = project.parts.length !== parts.length;
    parts = project.parts;
    group = parts.filter((p) => selectedIds.includes(p.id));
    selected = group.length === 1 ? group[0] : null;
    showDims = project.settings.showDims;

    const alive = new Set(parts.map((p) => p.id));
    for (const [id, mesh] of meshes) {
      if (alive.has(id)) continue;
      disposePart(mesh);
      scene.remove(mesh);
      meshes.delete(id);
    }
    for (const part of parts) {
      let mesh = meshes.get(part.id);
      if (!mesh) {
        mesh = new THREE.Mesh();
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.userData.id = part.id;
        mesh.geometry.dispose();
        mesh.add(new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial()));
        meshes.set(part.id, mesh);
        scene.add(mesh);
      }
      const shape = `${part.length}|${part.width}|${part.thickness}|${CUT_KEYS.map((key) => part[key])}`;
      if (mesh.userData.shape !== shape) {
        mesh.userData.shape = shape;
        mesh.geometry.dispose();
        mesh.geometry = partGeometry(part);
        mesh.children[0].geometry.dispose();
        mesh.children[0].geometry = new THREE.EdgesGeometry(mesh.geometry);
      }
      mesh.position.set(...partCenter(part));
      mesh.rotation.set(...[part.rx, part.ry, part.rz].map(THREE.MathUtils.degToRad), "XYZ");
      paint(mesh, finishKey(part, project), group.includes(part));
    }

    const box = modelBox();
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    const center = box.getCenter(new THREE.Vector3());
    sizeFloor(2.5 * Math.max(...[box.min.x, box.max.x, box.min.z, box.max.z].map(Math.abs)));
    sun.target.position.copy(center);
    sun.position.copy(center).add(new THREE.Vector3(0.35, 1.25, 0.6).multiplyScalar(radius * 2));
    const cam = sun.shadow.camera;
    cam.left = cam.bottom = -radius * 1.3;
    cam.right = cam.top = radius * 1.3;
    cam.near = 1;
    cam.far = radius * 6;
    cam.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;

    if (countChanged && autoFit) fit();
    requestRender();
  }

  function paint(mesh, finish, isSelected) {
    mesh.userData.finish = finish;
    mesh.material = finishMaterial(finish, isSelected);
    mesh.children[0].material.color.set(isSelected ? ACCENT : finishOf(finish).edge);
  }
  function disposePart(mesh) {
    mesh.geometry.dispose();
    mesh.children[0].geometry.dispose();
    mesh.children[0].material.dispose();
  }

  /* ---------- Pilar på markerad del ---------- */
  const overlayMaterial = (color) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true });
  /** Pil som pekar längs +Y; storleken är i bildpunkter och skalas vid ritning. */
  function makeHandle(spec, color) {
    const group = new THREE.Group();
    const arrow = (grow, fill, order) => {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.42 + grow, 0.75 + grow * 2.2, 20), overlayMaterial(fill));
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.15 + grow, 0.15 + grow, 0.5 + grow, 12), overlayMaterial(fill));
      cone.position.y = 0.75;
      stem.position.y = 0.2;
      cone.renderOrder = stem.renderOrder = order;
      group.add(cone, stem);
    };
    arrow(0.08, "#ffffff", 20); // vit kontur så att pilen syns mot alla träslag
    arrow(0, color, 21);
    group.visible = false;
    scene.add(group);
    return { ...spec, group, base: new THREE.Vector3(), dir: new THREE.Vector3() };
  }
  const handles = [
    // Storlek: båda ändarna av längden, och för skivor även bredden.
    ...["length", "width"].flatMap((key) => [1, -1].map((end) => makeHandle({ mode: "storlek", key, end }, ACCENT))),
    // Flytta: en pil per riktning i samma färger som axlarna.
    ...["#b93524", "#2f7a33", "#1f5bbd"].map((color, axis) => makeHandle({ mode: "flytta", axis }, color)),
  ];
  const coarse = window.matchMedia("(pointer: coarse)");

  /** Hur många mm en bildpunkt motsvarar vid en punkt i scenen. */
  function mmPerPixel(point, cam, pixelHeight) {
    if (cam.isOrthographicCamera) return (cam.top - cam.bottom) / cam.zoom / pixelHeight;
    const depth = point.clone().applyMatrix4(cam.matrixWorldInverse).z;
    return (2 * Math.max(1, -depth) * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / pixelHeight;
  }
  /** Riktningen från punkten mot kameran. */
  const toCamera = (point, cam) =>
    cam.isOrthographicCamera
      ? new THREE.Vector3(0, 0, 1).transformDirection(cam.matrixWorld)
      : cam.position.clone().sub(point).normalize();

  function updateHandles() {
    const bounds = totalBounds(group);
    for (const h of handles) {
      h.group.visible = h.mode === dragMode
        && (h.mode === "flytta" ? group.length > 0 : Boolean(selected) && !(h.key === "width" && selected.type === "regel"));
      if (!h.group.visible) continue;
      if (h.mode === "flytta") {
        h.dir.set(0, 0, 0).setComponent(h.axis, 1);
        h.base
          .set(...bounds.min.map((v, i) => v + bounds.size[i] / 2))
          .addScaledVector(h.dir, bounds.size[h.axis] / 2);
      } else {
        // Storlekspilarna följer delens egen lutning.
        const reach = h.key === "length" ? Math.abs(endX(selected, h.end, 0, 0)) : selected.width / 2;
        h.dir.set(...dimDirection(selected, h.key)).multiplyScalar(h.end);
        h.base.set(...partCenter(selected)).addScaledVector(h.dir, reach);
      }
      const mm = mmPerPixel(h.base, camera, height);
      h.group.position.copy(h.base).addScaledVector(h.dir, 4 * mm);
      h.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), h.dir);
      h.group.scale.setScalar(mm * (coarse.matches ? 32 : 28));
      h.group.visible = Math.abs(h.dir.dot(toCamera(h.base, camera))) < END_ON;
      h.group.updateMatrixWorld();
    }
  }

  /* ---------- Måttlinjer för hela möbeln ---------- */
  const dimLines = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(18 * 3), 3)),
    new THREE.LineBasicMaterial({ color: INK }),
  );
  dimLines.frustumCulled = false;
  scene.add(dimLines);
  const makeLabel = (color = INK) => {
    const cnv = document.createElement("canvas");
    cnv.width = 256; cnv.height = 72;
    const texture = new THREE.CanvasTexture(cnv);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
    sprite.renderOrder = 10;
    scene.add(sprite);
    return { cnv, texture, sprite, color, text: "" };
  };
  const dimLabels = [0, 1, 2].map(() => makeLabel());
  function setLabel(label, text) {
    if (label.text === text) return;
    label.text = text;
    const ctx = label.cnv.getContext("2d");
    ctx.clearRect(0, 0, 256, 72);
    ctx.font = "600 42px system-ui, sans-serif";
    const w = Math.min(252, ctx.measureText(text).width + 36);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.roundRect(128 - w / 2, 4, w, 64, 12);
    ctx.fill();
    ctx.fillStyle = label.color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 128, 38);
    label.texture.needsUpdate = true;
  }

  function updateDims(cam, pixelHeight, scale) {
    const b = showDims ? totalBounds(parts) : null;
    dimLines.visible = Boolean(b);
    for (const l of dimLabels) l.sprite.visible = Boolean(b);
    if (!b) return;
    const center = new THREE.Vector3(...b.min).add(new THREE.Vector3(...b.max)).multiplyScalar(0.5);
    const mm = mmPerPixel(center, cam, pixelHeight) * scale;
    const facing = toCamera(center, cam);
    const off = 24 * mm;
    // Rakt från sidan läggs linjerna under möbeln, annars på golvet bredvid.
    const low = Math.abs(facing.y) < 0.2;
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
    const y = low ? y0 - off : y0;
    const segments = [
      { a: [x0, y, low ? z1 : z1 + off], b: [x1, y, low ? z1 : z1 + off], tick: low ? [0, 1, 0] : [0, 0, 1] },
      { a: [x0 - off, y0, z1], b: [x0 - off, y1, z1], tick: [1, 0, 0] },
      { a: [low ? x1 : x1 + off, y, z0], b: [low ? x1 : x1 + off, y, z1], tick: low ? [0, 1, 0] : [1, 0, 0] },
    ];
    // Från sidan (X mot kameran) måste höjdmåttet förskjutas i djupled i stället.
    if (Math.abs(facing.x) > 0.9) {
      segments[1] = { a: [x1, y0, z1 + off], b: [x1, y1, z1 + off], tick: [0, 0, 1] };
    }
    const attr = dimLines.geometry.attributes.position;
    segments.forEach((s, i) => {
      const endOn = Math.abs(facing.getComponent(i)) > END_ON;
      const label = dimLabels[i];
      label.sprite.visible = !endOn;
      const a = new THREE.Vector3(...s.a), c = new THREE.Vector3(...s.b);
      const t = new THREE.Vector3(...s.tick).multiplyScalar(6 * mm);
      const points = endOn ? Array(6).fill(a) : [a, c, a.clone().sub(t), a.clone().add(t), c.clone().sub(t), c.clone().add(t)];
      points.forEach((p, j) => attr.setXYZ(i * 6 + j, p.x, p.y, p.z));
      label.sprite.position.copy(a).add(c).multiplyScalar(0.5);
      const labelMm = mmPerPixel(label.sprite.position, cam, pixelHeight) * scale;
      label.sprite.scale.set(80 * labelMm, 22.5 * labelMm, 1);
      setLabel(label, `${formatNumber(b.size[i], 1)} mm`);
    });
    attr.needsUpdate = true;
  }

  /* ---------- Linjaler ---------- */
  // Hörnindex (se corners() i model.js) för lådans sidor i BoxGeometrys ordning.
  const FACES = [[4, 5, 7, 6], [0, 1, 3, 2], [2, 3, 7, 6], [0, 1, 5, 4], [1, 3, 7, 5], [0, 2, 6, 4]];
  const rulerViews = []; // återanvänds mellan bilder
  const overlayMesh = (geometry, order) => {
    const mesh = new THREE.Mesh(geometry, overlayMaterial(RULER));
    mesh.renderOrder = order;
    return mesh;
  };
  function rulerView(i) {
    if (!rulerViews[i]) {
      const line = overlayMesh(new THREE.CylinderGeometry(1, 1, 1, 8), 7);
      const dots = [0, 1].map(() => overlayMesh(new THREE.SphereGeometry(1, 14, 10), 8));
      const label = makeLabel(RULER);
      label.sprite.renderOrder = 11;
      scene.add(line, ...dots);
      rulerViews[i] = { line, dots, label };
    }
    return rulerViews[i];
  }
  const outline = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: RULER, depthTest: false, transparent: true }),
  );
  outline.renderOrder = 9;
  outline.frustumCulled = false;
  scene.add(outline);

  const shapeOf = (place) => {
    const part = parts.find((p) => p.id === place?.id);
    if (!part) return null;
    const all = worldCorners(part);
    const center = partCenter(part);
    return { points: place.idx.map((i) => new THREE.Vector3(...all[i])), tap: new THREE.Vector3(...place.offset.map((v, i) => v + center[i])) };
  };

  function updateRulers(cam, pixelHeight, scale, withPending = true) {
    const start = withPending ? shapeOf(pending) : null;
    const measures = rulers.map((r) => measure(parts, r));
    // Konturen av första trycket, tills linjalen är klar.
    const thin = [];
    if (start) start.points.forEach((p, i) => thin.push(p, start.points[(i + 1) % start.points.length]));
    outline.visible = thin.length > 0;
    if (outline.visible) {
      outline.geometry.dispose();
      outline.geometry = new THREE.BufferGeometry().setFromPoints(thin);
    }
    // Hjälplinjer från den första delen ut till måttet, som på en måttsatt ritning.
    const guides = measures.filter((m) => m && Math.hypot(...m.anchor.map((v, i) => v - m.from[i])) > 0.5);
    const lines = measures.map((m) => m && {
      from: new THREE.Vector3(...m.from), to: new THREE.Vector3(...m.to), text: `${formatNumber(m.distance, 1)} mm`,
    });
    if (start) {
      const at = start.points.length === 1 ? start.points[0] : start.tap;
      lines.push({ from: at, to: at, text: null });
    }
    for (const m of guides) lines.push({ from: new THREE.Vector3(...m.anchor), to: new THREE.Vector3(...m.from), text: null, guide: true });
    for (let i = 0; i < Math.max(lines.length, rulerViews.length); i++) {
      const { line, dots, label } = rulerView(i);
      const m = lines[i];
      const length = m ? m.from.distanceTo(m.to) : 0;
      line.visible = length > 0.01;
      for (const dot of dots) dot.visible = Boolean(m);
      label.sprite.visible = Boolean(m?.text);
      if (!m) continue;
      const middle = m.from.clone().add(m.to).multiplyScalar(0.5);
      const mm = mmPerPixel(middle, cam, pixelHeight) * scale;
      if (line.visible) {
        line.position.copy(middle);
        line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), m.to.clone().sub(m.from).normalize());
        const thickness = (m.guide ? 0.6 : 1.4) * mm;
        line.scale.set(thickness, length, thickness);
      }
      dots.forEach((dot, j) => {
        dot.position.copy(j ? m.to : m.from);
        dot.scale.setScalar((m.guide && j ? 1 : 4.5) * mm);
      });
      if (!m.text) continue;
      setLabel(label, m.text);
      // Etiketten ligger strax ovanför linjen så att korta mått inte täcks.
      label.sprite.position.copy(middle).add(new THREE.Vector3(0, 18 * mm, 0).applyQuaternion(cam.quaternion));
      label.sprite.scale.set(88 * mm, 24.75 * mm, 1);
    }
  }

  /** Hörnet, kanten eller ytan man trycker på. Hörn och kanter har företräde nära pekaren. */
  function placeAt(point, isTouch) {
    const hitAt = (dx, dy) => {
      aim({ x: point.x + dx, y: point.y + dy });
      return raycaster.intersectObjects([...meshes.values()], false)[0];
    };
    const direct = hitAt(0, 0);
    if (direct) return placeOn(direct, point, isTouch).place;
    if (!isTouch) return null;
    // Fingret hamnade precis utanför: ta den kant runt omkring som ligger närmast.
    let best = null;
    for (let i = 0; i < 12; i++) {
      const hit = hitAt(12 * Math.cos((i * Math.PI) / 6), 12 * Math.sin((i * Math.PI) / 6));
      const found = hit && placeOn(hit, point, isTouch);
      if (found && (!best || found.d < best.d)) best = found;
    }
    return best && best.place;
  }

  /** Stället på den träffade ytan, och hur många bildpunkter bort närmaste kant ligger. */
  function placeOn(hit, point, isTouch) {
    const part = parts.find((p) => p.id === hit.object.userData.id);
    const face = FACES[Math.floor(hit.faceIndex / 2)];
    const all = worldCorners(part).map((c) => new THREE.Vector3(...c));
    const at = new THREE.Vector2(point.x, point.y);
    const screen = face.map((i) => {
      const p = all[i].clone().project(camera);
      return new THREE.Vector2(((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height);
    });
    const nearest = (list) => list.reduce((a, b) => (b.d < a.d ? b : a));
    const corner = nearest(face.map((idx, i) => ({ idx: [idx], d: at.distanceTo(screen[i]), spot: all[idx] })));
    const edge = nearest(face.map((idx, i) => {
      const j = (i + 1) % 4;
      const ab = screen[j].clone().sub(screen[i]);
      const t = ab.lengthSq() ? THREE.MathUtils.clamp(at.clone().sub(screen[i]).dot(ab) / ab.lengthSq(), 0, 1) : 0;
      return { idx: [idx, face[j]], d: at.distanceTo(screen[i].clone().addScaledVector(ab, t)), spot: all[idx].clone().lerp(all[face[j]], t) };
    }));
    // Hörnet vinner bara om det ligger nästan lika nära som kanten, annars tar smala delar fel sida.
    const chosen = corner.d <= Math.min(isTouch ? 18 : 9, edge.d + (isTouch ? 7 : 4)) ? corner
      : edge.d <= (isTouch ? 20 : 10) ? edge
      : { idx: face, spot: hit.point };
    const center = partCenter(part);
    return { d: edge.d, place: { id: part.id, idx: chosen.idx, offset: chosen.spot.toArray().map((v, i) => v - center[i]) } };
  }

  /* ---------- Ritning ---------- */
  let frame = 0;
  function requestRender() {
    if (!frame) frame = requestAnimationFrame(render);
  }
  function render() {
    frame = 0;
    controls.update(); // skickar "change" och begär en ny bild så länge kameran glider
    camera.updateMatrixWorld();
    updateHandles();
    updateDims(camera, height, 1);
    updateRulers(camera, height, 1);
    const mm = mmPerPixel(controls.target, camera, height);
    fineGrid.visible = mm < 0.8;
    fineGrid.position.x = Math.round(controls.target.x / 100) * 100;
    fineGrid.position.z = Math.round(controls.target.z / 100) * 100;
    renderer.render(scene, camera);
    onCamera(camera);
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    width = w; height = h;
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(w, h);
    for (const cam of [perspective, ortho]) cam.clearViewOffset();
    perspective.aspect = w / h;
    perspective.updateProjectionMatrix();
    setOrthoFrustum(ortho, orthoHalfHeight, w / h);
    ortho.updateProjectionMatrix();
    if (autoFit) fit();
    // Rita direkt: storleksändringen tömmer canvasen och skulle annars blinka.
    cancelAnimationFrame(frame);
    render();
  }

  /* ---------- Pekare: markera, flytta del och dra i handtag ---------- */
  const raycaster = new THREE.Raycaster();
  const pointers = new Set();
  let tap = null;
  let drag = null;
  let pendingMove = null; // nedtryckt på delen men inte flyttad än

  const localPoint = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  function aim({ x, y }) {
    raycaster.setFromCamera(new THREE.Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), camera);
  }

  /** Närmaste handtag inom träffytan. Mäts på skärmen så att ytan alltid är lika stor. */
  function handleAt(point, isTouch, onBody) {
    // Mindre träffyta ovanpå själva delen, annars går korta delar inte att flytta.
    let best = null, bestDistance = onBody ? (isTouch ? 22 : 14) : isTouch ? 34 : 18;
    for (const h of handles) {
      if (!h.group.visible) continue;
      const middle = new THREE.Vector3(0, 0.55, 0).applyMatrix4(h.group.matrixWorld).project(camera);
      const d = Math.hypot(((middle.x + 1) / 2) * width - point.x, ((1 - middle.y) / 2) * height - point.y);
      if (d < bestDistance) { best = h; bestDistance = d; }
    }
    return best;
  }

  /** Var längs dragaxeln pekaren är, i mm från startpunkten. */
  function axisOffset(point, base, dir) {
    aim(point);
    const { origin: o, direction } = raycaster.ray;
    const w = base.clone().sub(o);
    const b = dir.dot(direction);
    const denominator = 1 - b * b;
    return denominator < 1e-4 ? null : (b * direction.dot(w) - dir.dot(w)) / denominator;
  }

  /** Var på de markerade delarna pekaren träffar, eller null. Pekskärm får lite marginal. */
  function bodyAt(point, isTouch) {
    if (dragMode !== "flytta" || !group.length) return null;
    const offsets = [[0, 0]];
    if (isTouch) for (let i = 0; i < 8; i++) offsets.push([14 * Math.cos((i * Math.PI) / 4), 14 * Math.sin((i * Math.PI) / 4)]);
    for (const [dx, dy] of offsets) {
      aim({ x: point.x + dx, y: point.y + dy });
      const hit = raycaster.intersectObjects([...meshes.values()], false)[0];
      if (hit && group.some((p) => p.id === hit.object.userData.id)) return hit;
    }
    return null;
  }

  /** Förbereder flytt i den yta man tog tag i: ovansida = längs golvet, framsida = i sidled och höjd. */
  function prepareMove(hit, point, id) {
    aim(point);
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).toArray().map(Math.abs);
    const d = raycaster.ray.direction.toArray().map(Math.abs);
    let axis = n.indexOf(Math.max(...n));
    if (d[axis] < 0.2) axis = d.indexOf(Math.max(...d)); // ytan ses nästan från kanten
    const move = { id, axis, level: hit.point.getComponent(axis), from: totalBounds(group).min };
    move.start = planePoint(point, move);
    return move.start && move;
  }
  function planePoint(point, { axis, level }) {
    aim(point);
    const { origin: o, direction } = raycaster.ray;
    const t = (level - o.getComponent(axis)) / direction.getComponent(axis);
    return Number.isFinite(t) && t > 0 ? o.clone().addScaledVector(direction, t) : null;
  }

  const onDown = (e) => {
    pointers.add(e.pointerId);
    const point = localPoint(e);
    const isTouch = e.pointerType !== "mouse";
    // I dra-läge på pekskärm får ett finger inte vrida kameran; två fingrar zoomar som vanligt.
    controls.enableRotate = !((dragMode === "flytta" || dragMode === "storlek") && isTouch && group.length);
    tap = pointers.size === 1 && e.button === 0 ? { id: e.pointerId, ...point, isTouch } : null;
    if (pointers.size > 1) pendingMove = null; // två fingrar = zooma
    if (drag || pointers.size > 1 || e.button !== 0) return;
    const body = bodyAt(point, isTouch);
    const h = handleAt(point, isTouch, Boolean(body));
    if (!h) {
      // Flytten börjar först när pekaren rört sig, så att ett tryck fortfarande är ett tryck.
      pendingMove = body && prepareMove(body, point, e.pointerId);
      if (pendingMove && !isTouch) controls.enabled = false;
      return;
    }
    const base = h.base.clone(), dir = h.dir.clone();
    const offset = axisOffset(point, base, dir);
    if (offset === null) return;
    drag = { id: e.pointerId, handle: h, base, dir, offset, size: selected?.[h.key], from: totalBounds(group).min };
    tap = null;
    stopGlide();
    controls.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = "grabbing";
  };
  /** Snäpper inom 9 bildpunkter, men högst 15 mm så att små skärmar inte blir för grova. */
  const snapDistance = (at) => Math.min(15, 9 * mmPerPixel(at, camera, height));
  const isBeyondTap = (point) => Math.hypot(point.x - tap.x, point.y - tap.y) > (tap.isTouch ? 10 : 4);

  const onMove = (e) => {
    const point = localPoint(e);
    if (pendingMove && e.pointerId === pendingMove.id && tap && isBeyondTap(point)) {
      drag = { ...pendingMove, move: true };
      pendingMove = tap = null;
      stopGlide();
      controls.enabled = false;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "grabbing";
    }
    if (drag?.move) {
      const now = e.pointerId === drag.id && planePoint(point, drag);
      if (!now) return;
      const target = drag.from.map((v, i) => (i === drag.axis ? null : v + now.getComponent(i) - drag.start.getComponent(i)));
      onMovePart(target, snapDistance(now));
      return;
    }
    if (drag) {
      if (e.pointerId !== drag.id) return;
      const offset = axisOffset(point, drag.base, drag.dir);
      if (offset === null) return;
      const { handle } = drag;
      const moved = offset - drag.offset;
      if (handle.mode === "storlek") onResize(handle.key, drag.size + moved, handle.end);
      else onMovePart(drag.from.map((v, i) => (i === handle.axis ? v + moved : null)), snapDistance(drag.base));
      return;
    }
    if (tap && isBeyondTap(point)) {
      tap = null;
    }
    if (pointers.size && !tap && !locked) autoFit = false;
    if (!pointers.size && e.pointerType === "mouse") {
      const body = bodyAt(point, false);
      canvas.style.cursor = handleAt(point, false, Boolean(body)) ? "grab" : body ? "move" : dragMode === "mat" ? "crosshair" : "";
    }
  };
  const onUp = (e) => {
    pointers.delete(e.pointerId);
    if (drag && e.pointerId === drag.id) {
      drag = null;
      controls.enabled = !locked;
      canvas.style.cursor = "";
      onDragEnd();
      return;
    }
    if (pendingMove?.id === e.pointerId) {
      pendingMove = null;
      controls.enabled = !locked;
    }
    if (tap && e.pointerId === tap.id && e.type === "pointerup" && dragMode === "mat") {
      onPlace(placeAt(tap, tap.isTouch));
    } else if (tap && e.pointerId === tap.id && e.type === "pointerup") {
      aim(tap);
      const hit = raycaster.intersectObjects([...meshes.values()], false)[0];
      onSelect(hit ? hit.object.userData.id : null, e.ctrlKey || e.metaKey || e.shiftKey);
    }
    tap = null;
  };
  // Capture: vi måste hinna före OrbitControls.
  canvas.addEventListener("pointerdown", onDown, { capture: true });
  canvas.addEventListener("pointermove", onMove, { capture: true });
  canvas.addEventListener("pointerup", onUp, { capture: true });
  canvas.addEventListener("pointercancel", onUp, { capture: true });
  canvas.addEventListener("wheel", () => { if (!locked) autoFit = false; }, { passive: true });
  canvas.addEventListener("webglcontextrestored", () => {
    renderer.shadowMap.needsUpdate = true;
    requestRender();
  });

  /* ---------- Stillbild ---------- */
  /**
   * Ritar möbeln i valfri upplösning mot vit bakgrund och returnerar en PNG.
   * viewName null = samma vinkel som användaren ser just nu.
   */
  function snapshot(viewName, w, h, textScale = 1) {
    const v = viewName ? VIEWS[viewName] : null;
    const dir = v ? v.dir : camera.position.clone().sub(controls.target).toArray();
    const isOrtho = v ? v.ortho : camera.isOrthographicCamera;
    const cam = isOrtho
      ? new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 120000)
      : new THREE.PerspectiveCamera(FOV, 1, 10, 120000);
    fitCamera(cam, dir, modelBox(), w / h, 0.88 - 0.2 * textScale, 0.92 - 0.12 * textScale);
    cam.updateMatrixWorld();

    const hidden = [...(isOrtho ? [floor] : []), origin, fineGrid, ...floorGrids, ...handles.map((x) => x.group)];
    const before = hidden.map((o) => o.visible);
    const dimsBefore = showDims;
    hidden.forEach((o) => (o.visible = false));
    showDims = true;
    scene.background.set("#ffffff");
    const marked = group.map((p) => meshes.get(p.id));
    for (const mesh of marked) paint(mesh, mesh.userData.finish, false);
    updateDims(cam, h, (h / 420) * textScale);
    updateRulers(cam, h, (h / 420) * textScale, false);
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    renderer.render(scene, cam);
    const url = canvas.toDataURL("image/png"); // måste ske direkt efter render

    for (const mesh of marked) paint(mesh, mesh.userData.finish, true);
    hidden.forEach((o, i) => (o.visible = before[i]));
    showDims = dimsBefore;
    scene.background.set(BACKGROUND);
    resize();
    return url;
  }

  new ResizeObserver(resize).observe(container);
  resize();
  setView("perspektiv");

  return {
    sync, setView, snapshot,
    fit: () => fit(),
    /** Visar hela möbeln om någon markerad del hamnat utanför bild. */
    reveal() {
      camera.updateMatrixWorld();
      const { top, bottom } = getInsets();
      const points = group.flatMap((part) => {
        const center = partCenter(part);
        return corners(part).map((c) => c.map((v, i) => v + center[i]));
      });
      const visible = points.every((c) => {
        const p = new THREE.Vector3(...c).project(camera);
        const y = ((1 - p.y) / 2) * height;
        return Math.abs(p.x) <= 1 && p.z < 1 && y >= top && y <= height - bottom;
      });
      if (!visible) fit();
    },
    get view() { return view; },
    get lengthIsEndOn() {
      return Boolean(selected) && dragMode === "storlek" && !handles.some((h) => h.key === "length" && h.group.visible);
    },
    setDragMode(mode) { dragMode = mode; controls.enableRotate = true; requestRender(); },
    setLocked(on) { locked = on; controls.enabled = !on; if (on) stopGlide(); },
    /** Skärmposition för en punkt i rummet (används av webbläsartesterna). */
    screenPoint: (...xyz) => {
      const p = new THREE.Vector3(...xyz).project(camera);
      return [((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height];
    },
    /** Skärmposition för handtagen (används av webbläsartesterna). */
    handlePositions: () =>
      handles.filter((h) => h.group.visible).map((h) => {
        const p = new THREE.Vector3(0, 0.55, 0).applyMatrix4(h.group.matrixWorld).project(camera);
        return { key: h.key, end: h.end, axis: h.axis, x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height };
      }),
  };
}
