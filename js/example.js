/** Exempelmöbel: nattduksbord 450 × 380 × 550 mm där alla delar passar exakt. */
import { normalizeProject } from "./model.js";

const SIDE = { rx: 0, ry: 0, rz: 90 }; // längden uppåt, tjockleken i sidled
const FRONT = { rx: 90, ry: 0, rz: 0 }; // bredden uppåt, tjockleken i djupled

export const exampleProject = () =>
  normalizeProject({
    name: "Nattduksbord",
    finish: "ek",
    parts: [
      { name: "Sida vänster", type: "skiva", length: 532, width: 362, thickness: 18, x: 0, y: 0, z: 0, ...SIDE },
      { name: "Sida höger", type: "skiva", length: 532, width: 362, thickness: 18, x: 432, y: 0, z: 0, ...SIDE },
      { name: "Toppskiva", type: "skiva", length: 450, width: 380, thickness: 18, x: 0, y: 532, z: 0 },
      { name: "Botten", type: "skiva", length: 414, width: 362, thickness: 18, x: 18, y: 45, z: 0 },
      { name: "Hylla", type: "skiva", length: 414, width: 350, thickness: 18, x: 18, y: 310, z: 12 },
      { name: "Front", type: "skiva", length: 446, width: 200, thickness: 18, x: 2, y: 330, z: 362, ...FRONT },
      { name: "Rygg", type: "skiva", length: 414, width: 469, thickness: 12, x: 18, y: 63, z: 0, ...FRONT },
      { name: "Sockelregel fram", type: "regel", length: 414, width: 45, thickness: 45, x: 18, y: 0, z: 300 },
      { name: "Sockelregel bak", type: "regel", length: 414, width: 45, thickness: 45, x: 18, y: 0, z: 12 },
    ],
  });
