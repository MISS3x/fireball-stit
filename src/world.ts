import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Výška sloupu (m) – hráč stojí na jeho vršku (y = 0), krajina je dole. */
export const PILLAR_HEIGHT = 140;

export type WorldMode = 'vr' | 'ar';
/** Denní doba: střídání (celý den za `DAY_SECONDS`), stále den, stále noc. */
export type TimeMode = 'cycle' | 'day' | 'night';
export const DAY_SECONDS = 240;

export function mulberry(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pixel-art textura 16 × 16 (šedé zrno), násobí se barvou kostky. Ostré pixely (Nearest). */
export function pixelTexture(seed: number, min = 0.78, edge = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d')!;
  const rnd = mulberry(seed);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      let v = min + rnd() * (1 - min);
      if (edge && (x === 0 || y === 0 || x === 15 || y === 15)) v *= 0.82; // tmavší okraj kostky
      const b = Math.round(v * 255);
      g.fillStyle = `rgb(${b},${b},${b})`;
      g.fillRect(x, y, 1, 1);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestMipmapLinearFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Kruhový gradient pro AR podložku (bílý střed → průhledný okraj). */
function padTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(256, 256, 10, 256, 256, 256);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.55, 'rgba(244,247,252,0.96)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 512, 512);
  g.strokeStyle = 'rgba(120,200,255,0.35)';
  for (const r of [80, 160, 236]) { g.lineWidth = r === 236 ? 6 : 2; g.beginPath(); g.arc(256, 256, r, 0, Math.PI * 2); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Kostka s UV podle skutečných rozměrů → pixel textura má na každé stěně stejnou hustotu (1 dlaždice = `tile` m). */
export function tiledBox(w: number, h: number, d: number, tile: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    const [su, sv] = ax > 0.5 ? [d, h] : ay > 0.5 ? [w, d] : [w, h];
    uv.setXY(i, (uv.getX(i) * su) / tile, (uv.getY(i) * sv) / tile);
  }
  return g;
}

/**
 * Prostředí hry (kostičkový styl, pixel art):
 * - VR: obloha (Sky) se dnem a nocí, kostičková krajina s řekou a stromy, která se ztrácí v mlze,
 *   kostičkové mraky, vysoký kamenný sloup Ø 2 m s plošinou z kostek.
 * - AR: jen bílá gradientová podložka pod nohama, kolem passthrough (skutečná místnost).
 */
export class World {
  readonly vr = new THREE.Group();
  readonly ar = new THREE.Group();
  /** 0 = den, 1 = noc (podle výšky slunce). */
  night = 0;
  /** Denní doba v hodinách (0–24). */
  hours = 10;
  timeMode: TimeMode = 'cycle';

  private sky = new Sky();
  private hemi = new THREE.HemisphereLight(0xdcefff, 0x4d7040, 1.4);
  private sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
  private sunDir = new THREE.Vector3();
  private stars: THREE.Points;
  private moon: THREE.Sprite;
  private clouds!: THREE.InstancedMesh;
  private cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.4 });
  private rimMat = new THREE.MeshBasicMaterial({ color: 0x7fd8ff, toneMapped: false });
  private fog = new THREE.Fog(0xc9def0, 160, 360); // okraj krajiny (~340 m) je už celý v mlze
  /** Opar na obzoru: pod obzorem plná barva mlhy, nad ním plynule mizí – krajina nemá ostrý okraj. */
  private haze = new THREE.Mesh(
    new THREE.SphereGeometry(4000, 48, 24),
    new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color() } },
      vertexShader: `varying float vY;
        void main() { vY = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 color; varying float vY;
        void main() { gl_FragColor = vec4(color, 1.0 - smoothstep(-0.02, 0.3, vY));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
    }),
  );

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer) {
    scene.add(this.hemi, this.sun);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 3;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.005;
    u.mieDirectionalG.value = 0.8;
    this.sky.scale.setScalar(5000);
    this.vr.add(this.sky);
    this.haze.renderOrder = -1;
    this.vr.add(this.haze);

    // hvězdy (čtverečky – pixel art) a měsíc
    const rnd = mulberry(3);
    const sp = new Float32Array(2500 * 3);
    for (let i = 0; i < 2500; i++) {
      const v = new THREE.Vector3(rnd() * 2 - 1, rnd() * 0.95 + 0.05, rnd() * 2 - 1).normalize().multiplyScalar(3000);
      sp.set([v.x, v.y, v.z], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2.5, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false }));
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTexture(), transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false }));
    this.moon.scale.setScalar(170);
    this.vr.add(this.stars, this.moon);

    this.makeTerrain();
    this.makeClouds();
    this.makePillar();
    const pad = new THREE.Mesh(
      new THREE.CircleGeometry(0.8, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: padTexture(), transparent: true, depthWrite: false, toneMapped: false }),
    );
    pad.position.y = 0.003;
    this.ar.add(pad);
    scene.add(this.vr, this.ar);
    this.setTime(this.hours);
  }

  setMode(mode: WorldMode): void {
    // AR = stejný kostičkový svět (sloup, krajina, mraky), jen bez oblohy → místo nebe je vidět passthrough
    const sky = mode === 'vr';
    this.sky.visible = sky;
    this.haze.visible = sky;
    this.stars.visible = sky;
    this.moon.visible = sky;
    this.vr.visible = true;
    this.ar.visible = false; // podložka už není potřeba – stojí se na vrcholu sloupu
    this.scene.fog = this.fog;
    this.setTime(this.hours);
  }

  setTimeMode(m: TimeMode): void {
    this.timeMode = m;
    if (m === 'day') this.setTime(12.5);
    if (m === 'night') this.setTime(0);
  }

  /** Slunce, obloha, světla, mlha, hvězdy podle hodiny. */
  setTime(h: number): void {
    this.hours = ((h % 24) + 24) % 24;
    // slunce: východ 6 h, poledne 12 h (výška 60°), západ 18 h
    const a = ((this.hours - 6) / 24) * Math.PI * 2;
    const el = Math.sin(a) * THREE.MathUtils.degToRad(60);
    const az = a + Math.PI * 0.8;
    this.sunDir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).normalize();
    const day = THREE.MathUtils.smoothstep(Math.sin(el), -0.12, 0.2);
    this.night = 1 - day;
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
    this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.sun.intensity = 2.6 * day;
    const warm = THREE.MathUtils.smoothstep(Math.sin(el), 0, 0.4);
    this.sun.color.setRGB(1, 0.6 + 0.35 * warm, 0.4 + 0.45 * warm);
    this.hemi.intensity = 0.5 + 0.9 * day; // v noci měsíční světlo – krajina zůstane čitelná
    this.hemi.color.setRGB(0.5 + 0.36 * day, 0.58 + 0.36 * day, 0.9 + 0.1 * day);
    this.cloudMat.emissiveIntensity = 0.05 + 0.4 * day;
    this.cloudMat.color.setScalar(0.3 + 0.7 * day);
    this.fog.color.setRGB(0.03 + 0.76 * day, 0.05 + 0.82 * day, 0.11 + 0.83 * day);
    (this.haze.material as THREE.ShaderMaterial).uniforms.color.value.copy(this.fog.color);
    this.rimMat.color.setRGB(0.5 + 0.2 * this.night, 0.85, 1);
    (this.stars.material as THREE.PointsMaterial).opacity = this.night;
    this.moon.material.opacity = this.night;
    this.moon.position.copy(this.sunDir).multiplyScalar(-2600);
    if (this.moon.position.y < 300) this.moon.position.y = 300 + this.night * 600;
    // fyzikální obloha je ve dne velmi jasná → nižší expozice (jen VR svět)
    this.renderer.toneMappingExposure = 0.5 - 0.12 * this.night;
  }

  update(dt: number): void {
    if (this.timeMode === 'cycle') this.setTime(this.hours + (24 / DAY_SECONDS) * dt);
    // kostičkové mraky plují (celá vrstva, dokola)
    this.clouds.position.x += dt * 2.5;
    if (this.clouds.position.x > 300) this.clouds.position.x -= 600;
  }

  // ------------------------------------------------------------ krajina

  /** Kostičková krajina: sloupce bloků 4 m (výška podle šumu), řeka s pískem, kámen a sníh na kopcích, stromy. */
  private makeTerrain(): void {
    const B = 4; // velikost bloku krajiny (m) – z výšky 140 m vypadá jako kostičkový svět
    const N = 170; // mřížka N × N kolem sloupu (~680 m), okraj se ztrácí v mlze
    const base = -PILLAR_HEIGHT;
    const riverZ = (x: number) => 70 + 55 * Math.sin(x * 0.009) + 18 * Math.sin(x * 0.031);
    const heightAt = (x: number, z: number) =>
      Math.round(2.6 * Math.sin(x * 0.021 + 1) * Math.cos(z * 0.018) + 1.8 * Math.sin((x + z) * 0.043) + 1.2 * Math.cos((x - z) * 0.07));
    type Cell = { x: number; z: number; top: number; color: number };
    const cells: Cell[] = [];
    const trees: { x: number; z: number; y: number }[] = [];
    const rnd = mulberry(5);
    const GRASS = [0x5dbb3f, 0x63c244, 0x57b23a, 0x6ac94a], SAND = 0xe2d29a, WATER = 0x3b8fe0, SNOW = 0xf2f6fa, STONE = 0x9a9a9a;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const x = (i - N / 2 + 0.5) * B, z = (j - N / 2 + 0.5) * B;
        if (Math.hypot(x, z) > (N / 2) * B) continue;
        const dr = Math.abs(z - riverZ(x));
        let top = heightAt(x, z);
        let color = GRASS[Math.floor(rnd() * GRASS.length)];
        if (dr < 12) { top = -3; color = WATER; } else if (dr < 22) { top = Math.min(top, -2); color = SAND; } else if (top >= 4) color = SNOW;
        else if (top >= 3) color = STONE;
        cells.push({ x, z, top, color });
        if (color !== WATER && color !== SAND && top < 3 && rnd() < 0.07) trees.push({ x: x + (rnd() - 0.5) * B * 0.5, z: z + (rnd() - 0.5) * B * 0.5, y: base + (top + 1) * B });
      }
    }
    // sloupec od dna (−5 bloků) po povrch, jedna instance na buňku; boky se pixelují podle výšky
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ map: pixelTexture(21, 0.8, true) }), cells.length);
    const o = new THREE.Object3D(), c = new THREE.Color();
    cells.forEach((p, i) => {
      const bottom = -5;
      const h = (p.top - bottom + 1) * B;
      o.position.set(p.x, base + bottom * B + h / 2 - B / 2, p.z);
      o.scale.set(B, h, B);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      mesh.setColorAt(i, c.set(p.color));
    });
    mesh.computeBoundingSphere();
    this.vr.add(mesh);

    // stromy z kostek: kmen 1 × 4, koruna 3 × 2 × 3 + vršek (blok 1,6 m), sloučené, barvy ve vrcholech
    const V = 1.6;
    const parts: THREE.BufferGeometry[] = [];
    const vbox = (x: number, y: number, z: number, w: number, h: number, d: number, col: number) => {
      const g = tiledBox(w * V, h * V, d * V, V).translate(x * V, y * V, z * V);
      const cc = new THREE.Color(col);
      const arr = new Float32Array(g.attributes.position.count * 3);
      for (let k = 0; k < g.attributes.position.count; k++) arr.set([cc.r, cc.g, cc.b], k * 3);
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      parts.push(g);
    };
    vbox(0, 2, 0, 1, 4, 1, 0x7a5432);
    vbox(0, 4.5, 0, 3, 2, 3, 0x3f9e3a);
    vbox(0, 6, 0, 1.8, 1, 1.8, 0x4bb043);
    const tm = new THREE.InstancedMesh(mergeGeometries(parts)!, new THREE.MeshLambertMaterial({ map: pixelTexture(33, 0.72, true), vertexColors: true }), trees.length);
    trees.forEach((t, i) => {
      o.position.set(t.x, t.y - B / 2, t.z);
      o.scale.setScalar(0.8 + rnd() * 0.5);
      o.rotation.y = Math.floor(rnd() * 4) * (Math.PI / 2);
      o.updateMatrix();
      tm.setMatrixAt(i, o.matrix);
      tm.setColorAt(i, c.setHSL(0.28 + rnd() * 0.06, 0.6, 0.55 + rnd() * 0.15));
    });
    tm.computeBoundingSphere();
    this.vr.add(tm);
  }

  /** Ploché kostičkové mraky (bloky 10 × 3 × 10 m) kolem i pod úrovní hráče. */
  private makeClouds(): void {
    const rnd = mulberry(7);
    const cells: THREE.Vector3[] = [];
    for (let k = 0; k < 42; k++) {
      const ang = rnd() * Math.PI * 2, dist = 70 + rnd() * 380;
      const cx = Math.round((Math.cos(ang) * dist) / 10), cz = Math.round((Math.sin(ang) * dist) / 10);
      const y = Math.round(-90 + rnd() * 140);
      const n = 6 + Math.floor(rnd() * 16);
      const set = new Set<string>(['0,0']);
      while (set.size < n) {
        const arr = [...set];
        const [a, b] = arr[Math.floor(rnd() * arr.length)].split(',').map(Number);
        const d = Math.floor(rnd() * 4);
        set.add(`${a + [1, -1, 0, 0][d]},${b + [0, 0, 1, -1][d]}`);
      }
      for (const s of set) {
        const [a, b] = s.split(',').map(Number);
        cells.push(new THREE.Vector3((cx + a) * 10, y, (cz + b) * 10));
      }
    }
    this.clouds = new THREE.InstancedMesh(new THREE.BoxGeometry(10, 3, 10), this.cloudMat, cells.length);
    const o = new THREE.Object3D();
    cells.forEach((p, i) => { o.position.copy(p); o.updateMatrix(); this.clouds.setMatrixAt(i, o.matrix); });
    this.clouds.frustumCulled = false;
    this.vr.add(this.clouds);
  }

  /** Kamenný sloup z bloků 0,5 m (kruh Ø 2 m) a plošina z bílých kostek se svítícím okrajem. */
  private makePillar(): void {
    const C = 0.5;
    const stone: THREE.BufferGeometry[] = [];
    const top: THREE.BufferGeometry[] = [];
    const rim: THREE.BufferGeometry[] = [];
    for (let i = -2; i < 2; i++) {
      for (let j = -2; j < 2; j++) {
        const x = (i + 0.5) * C, z = (j + 0.5) * C;
        if (Math.hypot(x, z) > 1) continue;
        stone.push(tiledBox(C, PILLAR_HEIGHT, C, C).translate(x, -PILLAR_HEIGHT / 2 - C, z));
        const edge = Math.hypot(Math.abs(x) + C / 2, Math.abs(z) + C / 2) > 1;
        (edge ? rim : top).push(tiledBox(C, C, C, C).translate(x, -C / 2, z));
      }
    }
    this.vr.add(
      new THREE.Mesh(mergeGeometries(stone)!, new THREE.MeshLambertMaterial({ map: pixelTexture(9, 0.7, true), color: 0xb0aca4 })),
      new THREE.Mesh(mergeGeometries(top)!, new THREE.MeshLambertMaterial({ map: pixelTexture(12, 0.88, true), color: 0xf4f4f0, emissive: 0x222222 })),
      new THREE.Mesh(mergeGeometries(rim)!, this.rimMat),
    );
  }
}

function moonTexture(): THREE.CanvasTexture {
  // pixelový měsíc se svatozáří
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const halo = g.createRadialGradient(64, 64, 10, 64, 64, 64);
  halo.addColorStop(0, 'rgba(255,255,240,0.8)');
  halo.addColorStop(0.3, 'rgba(220,230,255,0.3)');
  halo.addColorStop(1, 'rgba(200,210,255,0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#fffdf0';
  g.fillRect(48, 48, 32, 32);
  g.fillStyle = '#e8e4d0';
  g.fillRect(54, 54, 8, 8);
  g.fillRect(68, 66, 6, 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
