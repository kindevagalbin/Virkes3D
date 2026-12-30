/** Ytbehandlingar och en enkel ritad trästruktur (inga bildfiler behövs). */
import * as THREE from "three";

// grain = ådringens färg (null = täckande färg), edge = kantlinjernas färg.
export const FINISHES = {
  furu: { label: "Obehandlad furu", base: "#e6c795", grain: "#bb8a4d", edge: "#6e4f28" },
  ek: { label: "Obehandlad ek", base: "#cfae7e", grain: "#97713f", edge: "#58401f" },
  brunek: { label: "Brun ek", base: "#94683f", grain: "#5b3a1e", edge: "#2f1d0e" },
  valnot: { label: "Valnöt", base: "#68432b", grain: "#371f12", edge: "#1c0f08" },
  vit: { label: "Vitmålad", base: "#f3f2ee", grain: null, edge: "#83868a" },
  svart: { label: "Svart", base: "#2a2a2b", grain: null, edge: "#8f9296" },
  antracit: { label: "Antracit", base: "#4b5157", grain: null, edge: "#b3b9be" },
};

export const finishOf = (key) => FINISHES[key] ?? FINISHES.furu;

/** Vilken yta delen faktiskt visas med. */
export const finishKey = (part, project) => {
  const key = part.finish ?? project.finish;
  return key in FINISHES ? key : "furu";
};

export const TEXTURE_MM = { along: 900, across: 260 }; // så stor yta täcker en ruta

/** Ritar ådring längs X. Mönstret går jämnt upp i kanterna så att det kan upprepas. */
function woodTexture({ base, grain }) {
  const W = 1024, H = 512;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  let seed = 7; // fast frö: samma ådring varje gång
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  ctx.strokeStyle = grain;
  for (let i = 0; i < 95; i++) {
    const y0 = random() * H;
    const amp = 2 + random() * 9;
    const waves = 1 + Math.floor(random() * 2);
    const phase = random() * Math.PI * 2;
    ctx.globalAlpha = 0.07 + random() * 0.24;
    ctx.lineWidth = 0.7 + random() * 3;
    for (const dy of [-H, 0, H]) {
      ctx.beginPath();
      for (let x = -8; x <= W + 8; x += 8) {
        const t = (x / W) * Math.PI * 2;
        ctx.lineTo(x, y0 + dy + Math.sin(t * waves + phase) * amp + Math.sin(t * 3 + phase * 2) * amp * 0.25);
      }
      ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

const cache = new Map();

/** Material för en yta. Delas mellan alla delar med samma yta och markering. */
export function finishMaterial(key, selected) {
  const id = `${key}:${selected}`;
  if (!cache.has(id)) {
    const f = finishOf(key);
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.8,
      metalness: 0,
      polygonOffset: true, // skjuter ytan bakåt så att kantlinjerna syns rent
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    if (f.grain) material.map = cache.get(`${key}:${!selected}`)?.map ?? woodTexture(f);
    else material.color.set(f.base);
    if (selected) {
      material.emissive.set("#1257b8");
      material.emissiveIntensity = 0.13;
    }
    cache.set(id, material);
  }
  return cache.get(id);
}
