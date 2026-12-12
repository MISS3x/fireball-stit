import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { glowMaterial } from './fx';

/**
 * Ukázka ovladačů Meta Quest 3 (Touch Plus) v tutoriálu: model se pomalu kývá,
 * vybraná tlačítka svítí červeně a sama se mačkají. Modely jsou z otevřené knihovny
 * WebXR Input Profiles (stejný zdroj, ze kterého three.js běžně načítá ovladače), načítají se za běhu.
 * Bez internetu se nic nestane – zůstane kreslená karta.
 */
const BASE = 'https://cdn.jsdelivr.net/npm/@webxr-input-profiles/assets@1.0/dist/profiles/meta-quest-touch-plus/';

export type PadSide = 'left' | 'right';
/** Kořenové uzly tlačítek v modelu (podle profilu ovladače). */
export type PadPart = 'xr_standard_trigger' | 'a_button' | 'b_button' | 'x_button' | 'y_button';

type MeshInfo = { mesh: THREE.Mesh; normal: THREE.Material; hl: THREE.MeshStandardMaterial; parts: Set<string> };
type Press = { value: THREE.Object3D; min: THREE.Object3D; max: THREE.Object3D; phase: number };
type Pad = { root: THREE.Object3D; meshes: MeshInfo[]; glows: Map<string, THREE.Sprite>; presses: Map<string, Press> };

const PARTS: PadPart[] = ['xr_standard_trigger', 'a_button', 'b_button', 'x_button', 'y_button'];

export class PadDemo extends THREE.Group {
  private pads: Partial<Record<PadSide, Pad>> = {};
  private sides: PadSide[] = [];
  private parts: PadPart[] = [];
  private t = 0;

  constructor(private scaleTo = 3.2) {
    super();
    const loader = new GLTFLoader();
    for (const side of ['left', 'right'] as PadSide[]) {
      loader.load(BASE + side + '.glb', (gltf) => this.setup(side, gltf.scene), undefined, () => {});
    }
  }

  private setup(side: PadSide, root: THREE.Object3D): void {
    const pad: Pad = { root, meshes: [], glows: new Map(), presses: new Map() };
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const parts = new Set<string>();
      for (let p: THREE.Object3D | null = m; p; p = p.parent) if ((PARTS as string[]).includes(p.name)) parts.add(p.name);
      const normal = (m.material as THREE.MeshStandardMaterial).clone();
      normal.transparent = true; // kreslí se až po průhledné kartě menu → je vidět přes ni
      normal.depthWrite = true;
      normal.emissive.set(0x555555); // trochu vlastního svitu, aby byl vidět i v noci
      normal.emissiveMap = normal.map;
      const hl = normal.clone();
      hl.color.set(0xff3030);
      hl.emissive.set(0xff1a1a);
      hl.map = null;
      hl.emissiveMap = null;
      m.material = normal;
      m.renderOrder = 61;
      pad.meshes.push({ mesh: m, normal, hl, parts });
    });
    PARTS.forEach((name, i) => {
      const value = root.getObjectByName(`${name}_pressed_value`);
      const min = root.getObjectByName(`${name}_pressed_min`);
      const max = root.getObjectByName(`${name}_pressed_max`);
      if (!value || !min || !max) return;
      pad.presses.set(name, { value, min, max, phase: i * 0.9 });
      const glow = new THREE.Sprite(glowMaterial(0xff2a2a, 0.85));
      glow.scale.setScalar(name === 'xr_standard_trigger' ? 0.05 : 0.035);
      glow.renderOrder = 62;
      glow.visible = false;
      value.add(glow);
      pad.glows.set(name, glow);
    });
    root.scale.setScalar(this.scaleTo);
    this.pads[side] = pad;
    this.add(root);
    this.apply();
  }

  /** Které ovladače ukázat a která tlačítka rozsvítit. */
  show(sides: PadSide[], parts: PadPart[] = ['xr_standard_trigger']): void {
    this.sides = sides;
    this.parts = parts;
    this.apply();
  }

  private apply(): void {
    const top = !this.parts.includes('xr_standard_trigger'); // tlačítka nahoře → ukázat shora
    for (const side of ['left', 'right'] as PadSide[]) {
      const pad = this.pads[side];
      if (!pad) continue;
      pad.root.visible = this.sides.includes(side);
      const two = this.sides.length > 1;
      pad.root.position.set(two ? (side === 'left' ? -0.15 : 0.15) : 0, two ? -0.03 : 0, 0);
      pad.root.scale.setScalar(this.scaleTo * (two ? 0.72 : 0.85));
      pad.root.userData.top = top;
      for (const mi of pad.meshes) mi.mesh.material = this.parts.some((p) => mi.parts.has(p)) ? mi.hl : mi.normal;
      for (const [name, glow] of pad.glows) glow.visible = (this.parts as string[]).includes(name);
    }
  }

  update(dt: number): void {
    if (!this.visible || !this.sides.length) return;
    this.t += dt;
    for (const side of this.sides) {
      const pad = this.pads[side];
      if (!pad) continue;
      const sway = Math.sin(this.t * 0.9) * 0.3;
      if (pad.root.userData.top) {
        // pohled shora na tlačítka (ovladač míří špičkou od hráče)
        pad.root.rotation.set(1.05, sway * 0.5, 0, 'YXZ');
      } else {
        // bokem k hráči, špičkou doprava (ke kartě s ohněm / štítem)
        pad.root.rotation.set(1.0, (side === 'right' ? -1.7 : -2.0) + sway * 0.5, 0, 'YXZ');
      }
      for (const part of this.parts) {
        const pr = pad.presses.get(part);
        if (!pr) continue;
        const press = Math.pow(Math.max(0, Math.sin(this.t * 3.2 - pr.phase)), 0.6);
        pr.value.position.lerpVectors(pr.min.position, pr.max.position, press);
        pr.value.quaternion.slerpQuaternions(pr.min.quaternion, pr.max.quaternion, press);
        for (const mi of pad.meshes) if (mi.parts.has(part)) mi.hl.emissiveIntensity = 0.6 + 1.6 * press;
      }
    }
  }
}
