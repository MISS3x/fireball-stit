import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pixelTexture } from './world';

/**
 * Kostičkové příšerky (voxely, pixel art): dráček, čertík, přízrak v kápi.
 * Barvu (modrá / červená / zelená) dává materiál, odstíny jednotlivých částí jsou ve vrcholech.
 * Každá = 4 draw cally: tělo (sloučené), oči, levé a pravé křídlo / rukáv.
 * Dívají se ve směru +Z (Object3D.lookAt je natočí k hráči).
 */
export type Species = 'dragon' | 'devil' | 'wraith';
export const SPECIES: Species[] = ['dragon', 'devil', 'wraith'];
export const SPECIES_NAME: Record<Species, string> = { dragon: 'dráčci', devil: 'čertíci', wraith: 'přízraky' };
/** Poloměr pro kolize (m, měřítko 1). */
export const SPECIES_R: Record<Species, number> = { dragon: 0.3, devil: 0.27, wraith: 0.3 };

const VX = 0.06; // velikost voxelu (m)

interface Template {
  body: THREE.BufferGeometry;
  eyes: THREE.BufferGeometry;
  wing: THREE.BufferGeometry;
  /** Kloub křídla (pravé; levé je zrcadlově). */
  hinge: THREE.Vector3;
}

/** Sestavení z kvádrů ve voxelech: [x, y, z, w, h, d, odstín 0–1 (1 = plná barva), barva? (pevná, jinak bílá × materiál)]. */
type Vox = [number, number, number, number, number, number, number, number?];
function build(list: Vox[]): THREE.BufferGeometry {
  const parts = list.map(([x, y, z, w, h, d, shade, col]) => {
    const g = new THREE.BoxGeometry(w * VX, h * VX, d * VX).toNonIndexed();
    // UV: 1 voxel = 1/4 pixel textury → kostičkový vzor
    const n = g.attributes.normal, uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
      const [su, sv] = ax > 0.5 ? [d, h] : ay > 0.5 ? [w, d] : [w, h];
      uv.setXY(i, (uv.getX(i) * su) / 4, (uv.getY(i) * sv) / 4);
    }
    g.translate((x + w / 2) * VX, (y + h / 2) * VX, (z + d / 2) * VX);
    const c = new THREE.Color(col ?? 0xffffff).multiplyScalar(shade);
    const arr = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < g.attributes.position.count; i++) arr.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  });
  return mergeGeometries(parts)!;
}

function makeTemplates(): Record<Species, Template> {
  const Y = 0xfff2a0, K = 0x050508, W = 0xffffff;
  return {
    // dráček: tělo, krk a hlava vpředu s čumákem, růžky, hřbetní ostny, ocas dozadu, netopýří křídla
    dragon: {
      body: build([
        [-2, -2, -3, 4, 3, 6, 1],
        [-1.5, 0, 2, 3, 2, 2, 0.95],
        [-2, 1, 3, 4, 3, 3, 1],
        [-1.5, 1, 6, 3, 2, 2, 0.85],
        [-1.5, 4, 3, 1, 2, 1, 0.6], [0.5, 4, 3, 1, 2, 1, 0.6],
        [-0.5, 1, -2, 1, 1, 1, 0.6], [-0.5, 1, 0, 1, 1, 1, 0.6],
        [-1.5, -1.5, -6, 3, 2, 3, 0.9], [-1, -1, -9, 2, 1.5, 3, 0.8], [-0.5, -0.5, -12, 1, 1, 3, 0.7],
        [-1.5, -0.5, -13, 3, 1, 1, 0.6],
        [-1.8, -3, 0, 1, 1.5, 1, 0.7], [0.8, -3, 0, 1, 1.5, 1, 0.7],
        [-1.5, 1, 7.5, 1, 0.5, 0.5, 1, K], [0.5, 1, 7.5, 1, 0.5, 0.5, 1, K],
      ]),
      eyes: build([[-2.05, 2.5, 4.5, 1, 1, 1, 1, Y], [1.05, 2.5, 4.5, 1, 1, 1, 1, Y]]),
      wing: build([
        [0, 0, -1, 3, 0.5, 4, 0.75], [3, 0, -1.5, 3, 0.5, 4, 0.7], [6, 0, -2, 2, 0.5, 3.5, 0.65],
        [0, 0.5, 2.5, 8, 0.5, 0.6, 0.5],
      ]),
      hinge: new THREE.Vector3(2 * VX, 0.5 * VX, 0),
    },
    // čertík: velká hlava s rohy, kulaté bříško, ocásek se šipkou, malá křídla, nožky
    devil: {
      body: build([
        [-2, -4, -1.5, 4, 4, 3, 0.95],
        [-2.5, 0, -2, 5, 5, 4.5, 1],
        [-3, 4, -1, 1, 2, 1, 0.55, 0x2a1a10], [2, 4, -1, 1, 2, 1, 0.55, 0x2a1a10],
        [-3.5, 5.5, -1, 1, 1.5, 1, 0.5, 0x2a1a10], [2.5, 5.5, -1, 1, 1.5, 1, 0.5, 0x2a1a10],
        [-0.5, 1.5, 2.5, 1, 1, 1, 0.85],
        [-1.5, 0.5, 2.5, 3, 0.6, 0.3, 1, K],
        [-0.5, -3, -3.5, 1, 1, 2, 0.8], [-0.5, -4, -5.5, 1, 1, 2, 0.75], [-1, -5, -6.5, 2, 2, 1, 0.6],
        [-1.8, -6, -0.5, 1.2, 2, 1.2, 0.7], [0.6, -6, -0.5, 1.2, 2, 1.2, 0.7],
      ]),
      eyes: build([[-1.8, 2.5, 2.4, 1.2, 1.2, 0.4, 1, Y], [0.6, 2.5, 2.4, 1.2, 1.2, 0.4, 1, Y]]),
      wing: build([[0, 0, -1, 2.5, 0.5, 2.5, 0.6], [2.5, 0, -1.5, 2, 0.5, 2, 0.55], [0, 0.5, 1.5, 4.5, 0.5, 0.5, 0.45]]),
      hinge: new THREE.Vector3(2 * VX, -1 * VX, -1.5 * VX),
    },
    // přízrak: dlouhý plášť s roztřepeným lemem, kápě, černá tvář se svítícíma očima, rukávy
    wraith: {
      body: build([
        [-3, -2, -2.5, 6, 4, 5, 0.9],
        [-3, -6, -2.5, 6, 4, 5, 0.8],
        [-3, -8, -2.5, 1.5, 2, 5, 0.7], [-1, -9, -2.5, 1.5, 3, 5, 0.7], [1, -8.5, -2.5, 1.5, 2.5, 5, 0.7], [2.2, -10, -2.5, 0.8, 4, 5, 0.65],
        [-3, 2, -3, 6, 5, 5.5, 1],
        [-1, 6.5, -3.5, 2, 1, 2, 0.85],
        [-2, 2.5, 2.4, 4, 3.5, 0.2, 1, K],
      ]),
      eyes: build([[-1.4, 3.6, 2.5, 0.9, 0.9, 0.3, 1, W], [0.5, 3.6, 2.5, 0.9, 0.9, 0.3, 1, W]]),
      wing: build([[0, -1, -1, 4, 2, 2, 0.75], [3.5, -2.5, -0.8, 1.5, 2, 1.6, 0.6]]),
      hinge: new THREE.Vector3(3 * VX, 1 * VX, 0),
    },
  };
}

let templates: Record<Species, Template> | null = null;
let skin: THREE.Texture | null = null;
/** Pixelová textura „kůže“ (sdílená); barvu příšerky dává `color` materiálu. */
export function creatureSkin(): THREE.Texture {
  return (skin ??= pixelTexture(41, 0.7, true));
}
const eyeMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

export interface Creature {
  group: THREE.Group;
  body: THREE.Mesh;
  wings: [THREE.Mesh, THREE.Mesh];
  species: Species;
  phase: number;
}

export function makeCreature(species: Species, bodyMat: THREE.Material): Creature {
  templates ??= makeTemplates();
  const t = templates[species];
  const group = new THREE.Group();
  const body = new THREE.Mesh(t.body, bodyMat);
  const eyes = new THREE.Mesh(t.eyes, eyeMat);
  const mk = (side: 1 | -1) => {
    const w = new THREE.Mesh(t.wing, bodyMat);
    w.position.set(t.hinge.x * side, t.hinge.y, t.hinge.z);
    w.scale.x = side;
    return w;
  };
  const wings: [THREE.Mesh, THREE.Mesh] = [mk(1), mk(-1)];
  group.add(body, eyes, ...wings);
  return { group, body, wings, species, phase: Math.random() * 10 };
}

/** Mávání křídly / vlnění rukávů a lehké pohupování. */
export function animateCreature(c: Creature, t: number): void {
  const p = t + c.phase;
  if (c.species === 'wraith') {
    const a = 0.3 * Math.sin(p * 3);
    c.wings[0].rotation.z = a;
    c.wings[1].rotation.z = -a; // levá strana je zrcadlená (scale.x = −1)
    c.group.children[0].rotation.z = 0.06 * Math.sin(p * 2);
  } else {
    const flap = 0.15 + 0.75 * Math.sin(p * (c.species === 'devil' ? 16 : 11));
    c.wings[0].rotation.z = flap;
    c.wings[1].rotation.z = -flap;
  }
}
