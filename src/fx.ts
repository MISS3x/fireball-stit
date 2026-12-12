import * as THREE from 'three';

// ------------------------------------------------------------ záře (sprite)

let glowTex: THREE.Texture | null = null;
/** Měkká kulatá záře pro sprity a částice. */
export function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.7)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

export function glowMaterial(color: number, opacity = 1): THREE.SpriteMaterial {
  return new THREE.SpriteMaterial({
    map: glowTexture(), color, opacity, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false,
  });
}

// ---------------------------------------------------------------- částice

/** Pool jiskřiček (výbuchy, ohon fireballu, záblesk štítu) – jeden draw call. */
export class Particles {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private vel: Float32Array;
  private base: Float32Array;
  private life: Float32Array;
  private max: Float32Array;
  private next = 0;

  constructor(private n = 2000) {
    this.pos = new Float32Array(n * 3).fill(1e5);
    this.col = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.base = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n).fill(1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.09, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  /** `lift` = počáteční rychlost nahoru (např. kouzelné jiskry stoupající vzhůru). */
  emit(p: THREE.Vector3, color: THREE.Color, count: number, speed: number, life = 0.6, spread = 1, lift = 0): void {
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.n;
      const v = new THREE.Vector3().randomDirection().multiplyScalar(speed * (0.3 + Math.random() * 0.7) * spread);
      v.y += lift;
      this.pos.set([p.x, p.y, p.z], i * 3);
      this.vel.set([v.x, v.y, v.z], i * 3);
      this.base.set([color.r, color.g, color.b], i * 3);
      this.life[i] = this.max[i] = life * (0.6 + Math.random() * 0.4);
    }
  }

  update(dt: number): void {
    const drag = Math.pow(0.12, dt);
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const j = i * 3;
      if (this.life[i] <= 0) { this.pos[j + 1] = 1e5; this.col.fill(0, j, j + 3); continue; }
      this.vel[j] *= drag; this.vel[j + 1] = this.vel[j + 1] * drag - 1.5 * dt; this.vel[j + 2] *= drag;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      const f = this.life[i] / this.max[i];
      this.col[j] = this.base[j] * f; this.col[j + 1] = this.base[j + 1] * f; this.col[j + 2] = this.base[j + 2] * f;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ zvuky

/** Jednoduché syntetické zvuky (WebAudio, bez souborů). */
export class Sfx {
  private ctx: AudioContext | null = null;

  /** Volat z uživatelské akce (klik / start XR). */
  unlock(): void {
    this.ctx ??= new AudioContext();
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /**
   * „Kostičkový“ šum: vzorek se drží několik kroků (sample & hold) → hrubý, 8bitový zvuk
   * jako lámání bloků. Filtr může klouzat z f0 na f1.
   */
  private crunch(dur: number, vol: number, f0: number, f1 = f0, hold = 6, type: BiquadFilterType = 'lowpass', delay = 0): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + delay;
    const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
    const d = buf.getChannelData(0);
    let v = 0;
    for (let i = 0; i < d.length; i++) {
      if (i % hold === 0) v = Math.random() * 2 - 1;
      d[i] = Math.round(v * 6) / 6; // hrubé kroky = 8bit
    }
    const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = buf;
    f.type = type;
    f.Q.value = type === 'bandpass' ? 2.5 : 0.7;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(c.destination);
    src.start(t);
  }

  /** Krátké „pling“ jako hudební blok (trojúhelník + oktáva). */
  private pling(f: number, vol: number, delay = 0, dur = 0.35): void {
    this.tone('triangle', f, f, dur, vol, delay);
    this.tone('sine', f * 2, f * 2, dur * 0.5, vol * 0.35, delay);
  }

  private rnd(f: number, spread = 0.12): number { return f * (1 - spread + Math.random() * spread * 2); }

  /** Třpyt: rychlé arpeggio vysokých tónů z pentatoniky (kouzlo). */
  private shimmer(base: number, n: number, vol: number, delay = 0, step = 0.035): void {
    const scale = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2, 3];
    for (let i = 0; i < n; i++) {
      const f = base * scale[Math.floor(Math.random() * scale.length)];
      this.tone('sine', f, f * 1.01, 0.22, vol * (1 - i / (n + 2)), delay + i * step);
    }
  }

  /** Hladký „vžum“ (šum bez kostičkování) s klouzavým filtrem. */
  private whoosh(dur: number, vol: number, f0: number, f1: number, delay = 0): void {
    this.crunch(dur, vol, f0, f1, 1, 'bandpass', delay);
  }

  // výstřel: kouzelné „vžum“ + hluboký ohnivý řev + třpyt
  shoot(): void {
    this.whoosh(0.32, 0.38, 600, 4200);
    this.tone('sawtooth', this.rnd(110), 55, 0.25, 0.07);
    this.tone('triangle', this.rnd(660), 1320, 0.12, 0.05);
    this.shimmer(this.rnd(1400, 0.1), 3, 0.035, 0.04, 0.03);
  }
  // výbuch příšery: ohnivý buch + magický dozvuk
  boom(): void {
    this.crunch(0.8, 0.5, 1800, 90, 10);
    this.tone('sine', 120, 35, 0.5, 0.22);
    this.whoosh(0.5, 0.2, 3000, 300, 0.02);
    this.shimmer(1046, 5, 0.04, 0.08, 0.05);
  }
  // zásah odolné příšery (ještě nepadla): kovové „ťuk“ + jiskra
  hit(): void { this.tone('square', this.rnd(700), 350, 0.08, 0.06); this.crunch(0.08, 0.25, 2500, 900, 4, 'bandpass'); this.shimmer(1800, 1, 0.03); }
  // zásah špatné barvy: rozladěný kouzelný tón
  wrong(): void { this.tone('triangle', 300, 220, 0.25, 0.08); this.tone('triangle', 318, 230, 0.25, 0.06); }
  // zranění: temný úder + klesající disonance
  hurt(): void {
    this.tone('sawtooth', 180, 70, 0.35, 0.1);
    this.tone('sawtooth', 191, 74, 0.35, 0.07);
    this.crunch(0.22, 0.25, 600, 150, 8);
  }
  // léčení: harfové cinknutí nahoru
  heal(): void { [1, 5 / 4, 3 / 2].forEach((k, i) => this.pling(this.rnd(880, 0.05) * k, 0.05, i * 0.05, 0.4)); }
  // štít zablokoval: magický gong + jiskry
  block(): void {
    this.tone('sine', 520, 500, 0.6, 0.12);
    this.tone('sine', 1310, 1290, 0.45, 0.05);
    this.crunch(0.12, 0.25, 3500, 1200, 3, 'bandpass');
    this.shimmer(2000, 3, 0.03, 0.03);
  }
  // nová cílová barva: zvonkohra
  target(): void { [784, 988, 1175, 1568].forEach((f, i) => this.pling(f, 0.08, i * 0.07, 0.5)); }
  tick(): void { this.pling(1760, 0.05, 0, 0.12); }
  // konec hry: pomalý sestup v moll
  over(): void { [440, 392, 349, 262].forEach((f, i) => { this.tone('triangle', f, f * 0.98, 0.6, 0.08, i * 0.3); this.tone('sine', f / 2, f / 2, 0.6, 0.05, i * 0.3); }); }
  // klik: kouzelný klik
  click(): void { this.tone('triangle', 1200, 1600, 0.06, 0.06); this.shimmer(2400, 1, 0.025, 0.02); }
  // level hotový: harfové glissando + fanfára
  level(): void {
    [523, 587, 659, 784, 880, 1047, 1175, 1319].forEach((f, i) => this.pling(f, 0.06, i * 0.045, 0.45));
    [523, 659, 784].forEach((f) => this.tone('triangle', f, f, 0.8, 0.04, 0.4));
  }
  count(): void { this.pling(880, 0.12, 0, 0.3); this.shimmer(1760, 2, 0.02, 0.02); }
  go(): void { this.whoosh(0.5, 0.25, 400, 5000); [1047, 1319, 1568].forEach((f) => this.pling(f, 0.07, 0.05, 0.6)); }
  // prázdný zásobník: vyčerpaná magie (dutý pšouk)
  empty(): void { this.tone('sine', 300, 120, 0.15, 0.08); this.whoosh(0.1, 0.1, 800, 300); }
}

// ------------------------------------------------------ barvy nepřátel

/** Nepřátelé se rozlišují barvou (příšerky jsou různé: dráček, čertík, přízrak). */
export type Kind = 'blue' | 'red' | 'green';
export const KINDS: Kind[] = ['blue', 'red', 'green'];
export const KIND_INFO: Record<Kind, { name: string; color: number; css: string }> = {
  blue: { name: 'MODRÉ', color: 0x3a9dff, css: '#3a9dff' },
  red: { name: 'ČERVENÉ', color: 0xff3347, css: '#ff3347' },
  green: { name: 'ZELENÉ', color: 0x33ff77, css: '#33ff77' },
};

/** Ikona barvy na plátno (HUD, menu): svítící hlavička příšerky s rohy a očima. */
export function drawKind(g: CanvasRenderingContext2D, kind: Kind, x: number, y: number, r: number, alpha = 1): void {
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = KIND_INFO[kind].css;
  g.shadowColor = KIND_INFO[kind].css;
  g.shadowBlur = r * 0.7;
  g.beginPath();
  g.arc(x, y + r * 0.1, r * 0.8, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(x - r * 0.65, y - r * 0.3); g.lineTo(x - r * 0.75, y - r * 1.05); g.lineTo(x - r * 0.25, y - r * 0.6);
  g.moveTo(x + r * 0.65, y - r * 0.3); g.lineTo(x + r * 0.75, y - r * 1.05); g.lineTo(x + r * 0.25, y - r * 0.6);
  g.fill();
  g.shadowBlur = 0;
  g.fillStyle = '#fff6b0';
  g.beginPath(); g.ellipse(x - r * 0.3, y, r * 0.16, r * 0.22, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(x + r * 0.3, y, r * 0.16, r * 0.22, 0, 0, Math.PI * 2); g.fill();
  g.restore();
}

// ------------------------------------------------------------ plátno → panel

export interface PanelButton { id: string; x: number; y: number; w: number; h: number; label: string; color?: string; active?: boolean }

/** Pixelové písmo (malé plátno se zvětšuje s ostrými pixely → „pixel art“). */
export const PIX_FONT = (px: number, weight = 700) => `${weight} ${px}px "Courier New", ui-monospace, monospace`;

/**
 * Rovinný panel s plátnem (HUD, menu, lišta). Plátno je v nízkém rozlišení a textura se
 * zvětšuje bez vyhlazení → pixel art. Tlačítka v pixelech plátna, zásah podle UV.
 */
export class Panel extends THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  readonly canvas = document.createElement('canvas');
  readonly g: CanvasRenderingContext2D;
  readonly tex: THREE.CanvasTexture;
  buttons: PanelButton[] = [];
  hover: string | null = null;

  constructor(width: number, height: number, px = 320) {
    super(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
    this.canvas.width = px;
    this.canvas.height = Math.round(px * (height / width));
    this.g = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.magFilter = THREE.NearestFilter;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.generateMipmaps = false;
    this.material.map = this.tex;
    this.renderOrder = 60;
  }

  buttonAt(uv: THREE.Vector2 | undefined): string | null {
    if (!uv) return null;
    const x = uv.x * this.canvas.width, y = (1 - uv.y) * this.canvas.height;
    return this.buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.id ?? null;
  }

  /** Tlačítka jako pixelové kartičky (najetí = rozsvícení). */
  drawButtons(): void {
    const g = this.g;
    for (const b of this.buttons) {
      const on = this.hover === b.id;
      const col = b.color ?? '#ff8a2a';
      pixelCard(g, b.x, b.y, b.w, b.h, on || b.active ? col : 'rgba(10,16,28,0.78)', col, on ? 3 : 2);
      g.fillStyle = on || b.active ? '#111' : '#fff';
      g.font = PIX_FONT(Math.round(b.h * 0.42));
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(b.label, Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2 + 1));
    }
    this.tex.needsUpdate = true;
  }
}

/** Pixelová kartička: obdélník se „schodovitými“ rohy, rámeček a světlejší horní hrana. */
export function pixelCard(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string, border: string, bw = 2): void {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  const c = 3; // velikost schodku v rohu
  const path = (i: number) => {
    g.beginPath();
    g.moveTo(x + c * 2 + i, y + i); g.lineTo(x + w - c * 2 - i, y + i);
    g.lineTo(x + w - c * 2 - i, y + c + i); g.lineTo(x + w - c - i, y + c + i); g.lineTo(x + w - c - i, y + c * 2 + i);
    g.lineTo(x + w - i, y + c * 2 + i); g.lineTo(x + w - i, y + h - c * 2 - i);
    g.lineTo(x + w - c - i, y + h - c * 2 - i); g.lineTo(x + w - c - i, y + h - c - i); g.lineTo(x + w - c * 2 - i, y + h - c - i);
    g.lineTo(x + w - c * 2 - i, y + h - i); g.lineTo(x + c * 2 + i, y + h - i);
    g.lineTo(x + c * 2 + i, y + h - c - i); g.lineTo(x + c + i, y + h - c - i); g.lineTo(x + c + i, y + h - c * 2 - i);
    g.lineTo(x + i, y + h - c * 2 - i); g.lineTo(x + i, y + c * 2 + i);
    g.lineTo(x + c + i, y + c * 2 + i); g.lineTo(x + c + i, y + c + i); g.lineTo(x + c * 2 + i, y + c + i);
    g.closePath();
  };
  path(0);
  g.fillStyle = border;
  g.fill();
  path(bw);
  g.fillStyle = fill;
  g.fill();
  // světlá linka nahoře (lesk)
  g.fillStyle = 'rgba(255,255,255,0.14)';
  g.fillRect(x + c * 2, y + bw + 1, w - c * 4, 2);
}

export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
