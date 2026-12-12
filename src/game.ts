import * as THREE from 'three';
import { glowMaterial, glowTexture, KIND_INFO, KINDS, type Kind, type Particles, type Sfx } from './fx';
import { animateCreature, creatureSkin, makeCreature, SPECIES, SPECIES_R, type Creature } from './creatures';
import type { WorldMode } from './world';

/** Ladění obtížnosti – vše na jednom místě. Dvojice = [level 1, level 10], mezi nimi lineárně. */
export const CFG = {
  maxHp: 100,
  /** Poškození cílovou barvou roste s levelem: × (1 + damageGrowth × (level − 1)). Základ a léčení určuje obtížnost. */
  damageGrowth: 0.08,
  levels: 10,
  /** Délka jednoho levelu (s). */
  levelTime: 40,
  /** Pauza mezi levely (s); posledních `countdown` s velký odpočet. */
  breakTime: 10,
  countdown: 3,
  /** Jak často se mění cílová barva (s). */
  targetPeriod: 12,
  /** Podíl příšer cílové barvy (zbytek léčí). */
  targetShare: 0.5,
  modes: {
    // sloup: přilétají z dálky nad krajinou (větší, ať jsou vidět)
    vr: { dist: [30, 45], height: [-6, 12], speed: [4, 12], interval: [1.8, 0.3], size: 2.5 },
    // AR: blíž a pomaleji (virtuální – projdou zdí)
    ar: { dist: [10, 14], height: [0.4, 3.2], speed: [2, 6.5], interval: [1.8, 0.3], size: 1.2 },
  } satisfies Record<WorldMode, { dist: number[]; height: number[]; speed: number[]; interval: number[]; size: number }>,
  fireSpeed: 32,
  fireCooldown: 0.16,
  fireLife: 3,
  /** Body za zásah cíle (× level × combo). */
  scoreKill: 10,
  scoreWrong: -5,
  /** Bonus za dokončený level (× level). */
  scoreLevel: 100,
  maxEnemies: 60,
  /** Štít: max. 5 s držení, dobití za 5 s, po vyčerpání znovu až od 50 %. */
  shieldDrain: 1 / 5,
  shieldRecharge: 1 / 5,
  shieldUnlock: 0.5,
  /** Zbraň: zásobník 20 ran, dobíjení (rány/s, jen když nestřílíš). */
  ammoMax: 20,
  ammoRegen: 3,
  /** Držení spouště / pěsti: po `autoDelay` s začne dávka (kulomet), rána každých `autoInterval` s. */
  autoDelay: 0.2,
  autoInterval: 0.2,
};

/** Odkud přilétají příšery: 120 = jen zepředu (výseč 120° kolem směru, kam hráč koukal při startu), 360 = ze všech stran. */
export type SpawnArc = 120 | 360;

export type Difficulty = 'easy' | 'normal' | 'hard' | 'hardcore' | 'ultimate';
export const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard', 'hardcore', 'ultimate'];
/**
 * Obtížnosti: dmg = zásah cílovou barvou (HP, level 1), heal = zásah jinou barvou (+HP),
 * spawn = násobek intervalu příšer (víc = méně příšer), speed = násobek rychlosti.
 */
export const DIFF: Record<Difficulty, { name: string; color: string; dmg: number; heal: number; spawn: number; speed: number; all?: boolean }> = {
  easy: { name: 'LEHKÁ', color: '#3ce07a', dmg: 0.6, heal: 0.18, spawn: 1.2, speed: 0.85 },
  normal: { name: 'STŘEDNÍ', color: '#ffd633', dmg: 0.8, heal: 0.12, spawn: 1, speed: 1 },
  hard: { name: 'TĚŽKÁ', color: '#ff8a2a', dmg: 1.2, heal: 0.05, spawn: 0.92, speed: 1.1 },
  hardcore: { name: 'HARDCORE', color: '#ff3347', dmg: 2, heal: 0.01, spawn: 0.85, speed: 1.2 },
  // ULTIMATE: zraňují všechny příšery, nic neléčí – musíš střílet úplně všechno
  ultimate: { name: 'ULTIMATE', color: '#c06bff', dmg: 0.6, heal: 0, spawn: 1.15, speed: 1, all: true },
};
export const levelDamage = (diff: Difficulty, level: number) => DIFF[diff].dmg * (1 + CFG.damageGrowth * (level - 1));

/**
 * Vyváženost: kolik procent cílových příšer musí hráč zastavit (sestřelit / odrazit štítem),
 * aby přežil všech 10 levelů, i když pochytá všechny léčivé. Musí vyjít ≥ 50 %.
 */
export function balance(diff: Difficulty): { spawns: number; targets: number; healMax: number; mustStop: number } {
  let spawns = 0, dmgAll = 0;
  const m = CFG.modes.vr, d = DIFF[diff];
  for (let l = 0; l < CFG.levels; l++) {
    const iv = THREE.MathUtils.lerp(m.interval[0], m.interval[1], l / (CFG.levels - 1)) * d.spawn;
    const n = CFG.levelTime / iv;
    spawns += n;
    dmgAll += n * (d.all ? 1 : CFG.targetShare) * levelDamage(diff, l + 1);
  }
  const targets = spawns * (d.all ? 1 : CFG.targetShare);
  const healMax = (spawns - targets) * d.heal;
  const mustStop = 1 - (CFG.maxHp + healMax) / dmgAll;
  return { spawns: Math.round(spawns), targets: Math.round(targets), healMax: Math.round(healMax), mustStop };
}

interface Enemy {
  kind: Kind;
  c: Creature;
  glow: THREE.Sprite;
  vel: THREE.Vector3;
  prev: THREE.Vector3;
  /** Poloměr pro kolize (m) – podle druhu a měřítka režimu. */
  r: number;
  still: boolean;
  /** Kolik zásahů ještě vydrží (cílové příšery ve vyšších levelech 2–3). */
  hp: number;
}

interface Fireball {
  obj: THREE.Group;
  vel: THREE.Vector3;
  prev: THREE.Vector3;
  life: number;
}

export interface GameEvents {
  hurt(): void;
  heal(): void;
  block(): void;
  kill(correct: boolean): void;
  target(kind: Kind): void;
  /** Začátek levelu (n = 1…10). */
  level(n: number): void;
  /** Level dokončen → pauza. */
  levelDone(n: number): void;
  /** Odpočet před dalším levelem (3, 2, 1). */
  countdown(n: number): void;
  over(won: boolean): void;
}

export type GameState = 'menu' | 'play' | 'over';
/** Fáze uvnitř hry: boj, nebo pauza mezi levely. */
export type Phase = 'fight' | 'break';

/** Sdílená geometrie a materiály fireballu. */
const FIRE: { core?: { geo: THREE.BufferGeometry; mat: THREE.Material; glow: THREE.SpriteMaterial; shellGeo: THREE.BufferGeometry; shellMat: THREE.Material; hot: THREE.SpriteMaterial } } = {};

const WHITE = new THREE.Color(1, 1, 1);

export class Game {
  state: GameState = 'menu';
  diff: Difficulty = 'easy';
  arc: SpawnArc = 120;
  /** Násobek počtu příšer (globální nastavení): ×1, ×1,5, ×2, ×3. */
  enemyCount = 1;
  /** Směr „dopředu“ (yaw hlavy při startu hry) – střed výseče 120°. */
  frontYaw = 0;
  phase: Phase = 'fight';
  hp = CFG.maxHp;
  score = 0;
  combo = 0;
  /** Sestřelené cílové příšery v této hře (rodinná statistika). */
  kills = 0;
  /** Rekord zvlášť pro každou obtížnost. */
  best = Number(localStorage.getItem('fireball-best-normal') ?? localStorage.getItem('fireball-best') ?? 0);

  setDifficulty(d: Difficulty): void {
    this.diff = d;
    this.best = Number(localStorage.getItem(`fireball-best-${d}`) ?? 0);
    this.version++;
  }
  time = 0;
  level = 1;
  levelLeft = CFG.levelTime;
  breakLeft = 0;
  won = false;
  target: Kind = 'red';
  targetLeft = CFG.targetPeriod;
  /** 0 = den, 1 = noc – v noci příšery víc září. */
  night = 0;
  /** Čítač pro HUD (zvýší se při každé změně stavu). */
  version = 0;

  private enemies: Enemy[] = [];
  private fireballs: Fireball[] = [];
  /** Malé „kouzelné“ ohnivé střely, které vylétnou ze sestřelené příšery do všech stran. */
  private sparks: { obj: THREE.Sprite; vel: THREE.Vector3; life: number; max: number; color: THREE.Color; buzz: number; k: number }[] = [];
  private sparkMats = new Map<Kind, THREE.SpriteMaterial>();
  private spawnT = 1;
  private cooldown = 0;
  private mode: WorldMode = 'vr';
  private mats: Record<Kind, { on: THREE.MeshLambertMaterial; off: THREE.MeshLambertMaterial }>;
  private glows: Record<Kind, { on: THREE.SpriteMaterial; off: THREE.SpriteMaterial }>;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private inv = new THREE.Matrix4();

  constructor(private scene: THREE.Scene, private particles: Particles, private sfx: Sfx, private ev: GameEvents) {
    const mk = (kind: Kind, on: boolean) => new THREE.MeshLambertMaterial({
      map: creatureSkin(), color: KIND_INFO[kind].color, vertexColors: true,
      emissive: KIND_INFO[kind].color, emissiveIntensity: on ? 0.9 : 0.15, emissiveMap: creatureSkin(), toneMapped: false,
    });
    this.mats = Object.fromEntries(KINDS.map((k) => [k, { on: mk(k, true), off: mk(k, false) }])) as Game['mats'];
    this.glows = Object.fromEntries(KINDS.map((k) => [k, { on: glowMaterial(KIND_INFO[k].color, 0.85), off: glowMaterial(KIND_INFO[k].color, 0.22) }])) as Game['glows'];
  }

  /** Obtížnost 0 (level 1) … 1 (level 10). */
  get difficulty(): number {
    return (this.level - 1) / (CFG.levels - 1);
  }

  start(mode: WorldMode, startLevel = 1): void {
    this.clear(false);
    this.mode = mode;
    this.state = 'play';
    this.hp = CFG.maxHp;
    this.score = 0;
    this.combo = 0;
    this.kills = 0;
    this.time = 0;
    this.won = false;
    this.beginLevel(THREE.MathUtils.clamp(Math.round(startLevel), 1, CFG.levels));
  }

  setMode(mode: WorldMode): void {
    this.mode = mode;
  }

  private beginLevel(n: number): void {
    this.level = n;
    this.phase = 'fight';
    this.levelLeft = CFG.levelTime;
    this.spawnT = 1.2;
    const others = KINDS.filter((k) => k !== this.target);
    if (!this.ultimate) this.setTarget(n === 1 ? KINDS[Math.floor(Math.random() * KINDS.length)] : others[Math.floor(Math.random() * others.length)]);
    this.ev.level(n);
    this.version++;
  }

  /** Vystřelit fireball (nekonečno, jen krátký rozestup). */
  fire(origin: THREE.Vector3, dir: THREE.Vector3): boolean {
    if (this.state !== 'play' || this.cooldown > 0) return false;
    this.cooldown = CFG.fireCooldown;
    // „brutální“ fireball: bílé jádro, rotující ohnivý plášť z kostek, dvojitá záře
    const obj = new THREE.Group();
    FIRE.core ??= {
      geo: new THREE.BoxGeometry(0.13, 0.13, 0.13),
      mat: new THREE.MeshBasicMaterial({ color: 0xfff4c0, toneMapped: false }),
      glow: glowMaterial(0xff6a10, 1),
      shellGeo: new THREE.BoxGeometry(0.22, 0.22, 0.22),
      shellMat: new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
      hot: glowMaterial(0xffe28a, 0.9),
    };
    const core = new THREE.Mesh(FIRE.core.geo, FIRE.core.mat);
    core.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    const shell = new THREE.Mesh(FIRE.core.shellGeo, FIRE.core.shellMat);
    shell.rotation.set(Math.random() * 3, 0, Math.random() * 3);
    core.add(shell);
    const glow = new THREE.Sprite(FIRE.core.glow);
    glow.scale.setScalar(0.8);
    const hot = new THREE.Sprite(FIRE.core.hot);
    hot.scale.setScalar(0.32);
    obj.add(core, glow, hot);
    // výšleh u hůlky: oheň + kouzelné jiskry
    this.particles.emit(origin, new THREE.Color(1, 0.55, 0.12), 16, 2.6, 0.32);
    this.particles.emit(origin, new THREE.Color(0.75, 0.45, 1), 8, 1.6, 0.5);
    obj.position.copy(origin);
    this.scene.add(obj);
    this.fireballs.push({ obj, vel: dir.clone().normalize().multiplyScalar(CFG.fireSpeed), prev: origin.clone(), life: CFG.fireLife });
    this.sfx.shoot();
    return true;
  }

  /** Krok hry. `head` = poloha hlavy, `shield` = aktivní (zvednutý) štít nebo null. */
  update(dt: number, head: THREE.Vector3, shield: THREE.Object3D | null): void {
    this.cooldown = Math.max(0, this.cooldown - dt);
    const now = performance.now() / 1000;
    // cílová barva pulzuje; v noci všichni víc září
    const pulse = (0.8 + 0.35 * Math.sin(now * 7)) * (1 + 0.5 * this.night);
    for (const k of KINDS) {
      this.mats[k].on.emissiveIntensity = pulse;
      this.mats[k].off.emissiveIntensity = 0.12 + 0.4 * this.night;
      this.glows[k].off.opacity = 0.2 + 0.4 * this.night;
    }
    this.updateFireballs(dt);
    this.updateSparks(dt);
    if (this.state !== 'play') {
      for (const e of this.enemies) this.animateEnemy(e, dt, now, head);
      return;
    }
    this.time += dt;

    if (this.phase === 'break') {
      const before = Math.ceil(this.breakLeft);
      this.breakLeft -= dt;
      const after = Math.ceil(this.breakLeft);
      if (after !== before && after <= CFG.countdown && after > 0) this.ev.countdown(after);
      if (this.breakLeft <= 0) this.beginLevel(this.level + 1);
      this.version++;
      return;
    }

    // konec levelu → bonus, pauza (nebo výhra po posledním)
    this.levelLeft -= dt;
    if (this.levelLeft <= 0) {
      this.score += CFG.scoreLevel * this.level;
      this.clear(true);
      if (this.level >= CFG.levels) return this.gameOver(true);
      this.phase = 'break';
      this.breakLeft = CFG.breakTime;
      this.ev.levelDone(this.level);
      this.version++;
      return;
    }
    if (!this.ultimate) this.targetLeft -= dt;
    if (!this.ultimate && this.targetLeft <= 3 && Math.ceil(this.targetLeft) !== Math.ceil(this.targetLeft + dt)) this.sfx.tick();
    if (this.targetLeft <= 0) {
      const others = KINDS.filter((k) => k !== this.target);
      this.setTarget(others[Math.floor(Math.random() * others.length)]);
    }

    const m = CFG.modes[this.mode];
    const d = this.difficulty;
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.enemies.length < CFG.maxEnemies * this.enemyCount) {
      this.spawnT = (THREE.MathUtils.lerp(m.interval[0], m.interval[1], d) * DIFF[this.diff].spawn * (0.7 + Math.random() * 0.6)) / this.enemyCount;
      this.spawn(head, THREE.MathUtils.lerp(m.speed[0], m.speed[1], d) * DIFF[this.diff].speed * (0.85 + Math.random() * 0.3));
    }

    if (shield) shield.updateMatrixWorld();
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      e.prev.copy(e.c.group.position);
      this.animateEnemy(e, dt, now, head);
      const p = e.c.group.position;
      // štít: průchod plochou štítu (i rychlé příšery – mezi snímky)
      if (shield && this.hitsShield(shield, e)) {
        this.particles.emit(p, new THREE.Color(0x7fe8ff), 36, 4.5, 0.5);
        this.remove(i);
        this.sfx.block();
        this.ev.block();
        continue;
      }
      // hráč: svislý válec od hlavy dolů ~1 m
      const dy = THREE.MathUtils.clamp(p.y, head.y - 1.0, head.y + 0.1);
      if (Math.hypot(p.x - head.x, p.y - dy, p.z - head.z) < 0.2 + e.r * 0.7) {
        const isTarget = this.isTarget(e.kind);
        this.remove(i);
        if (isTarget) {
          this.hp = Math.max(0, this.hp - levelDamage(this.diff, this.level));
          this.combo = 0;
          this.sfx.hurt();
          this.ev.hurt();
        } else {
          this.hp = Math.min(CFG.maxHp, this.hp + DIFF[this.diff].heal);
          this.sfx.heal();
          this.ev.heal();
        }
        this.version++;
        if (this.hp <= 0) return this.gameOver(false);
        continue;
      }
      // proletěl kolem → pryč
      if (this.tmp.subVectors(p, head).dot(e.vel) > e.vel.length() * 3) this.remove(i);
    }
  }

  private animateEnemy(e: Enemy, dt: number, now: number, head: THREE.Vector3): void {
    const g = e.c.group;
    if (!e.still) {
      g.position.addScaledVector(e.vel, dt);
      g.lookAt(this.tmp.copy(g.position).add(e.vel));
    } else g.lookAt(head);
    animateCreature(e.c, now);
    const on = this.state === 'play' && this.isTarget(e.kind);
    const mat = on ? this.mats[e.kind].on : this.mats[e.kind].off;
    e.c.body.material = mat;
    e.c.wings[0].material = mat;
    e.c.wings[1].material = mat;
    e.glow.material = on ? this.glows[e.kind].on : this.glows[e.kind].off;
    const glow = on ? 1.4 + 0.25 * Math.sin(now * 8) : 0.8;
    e.glow.scale.setScalar(glow * (1 + 1.3 * this.night));
  }

  private hitsShield(shield: THREE.Object3D, e: Enemy): boolean {
    this.inv.copy(shield.matrixWorld).invert();
    const s = shield.getWorldScale(this.tmp).x || 1;
    const a = this.tmp.copy(e.prev).applyMatrix4(this.inv);
    const b = this.tmp2.copy(e.c.group.position).applyMatrix4(this.inv);
    const pad = (e.r * 0.5) / s;
    const thick = e.r / s + 0.03;
    if (Math.abs(b.z) < thick && shieldContains(b.x, b.y, pad)) return true;
    if (Math.sign(a.z) === Math.sign(b.z)) return false;
    const t = a.z / (a.z - b.z);
    return shieldContains(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, pad);
  }

  private updateFireballs(dt: number): void {
    for (let i = this.fireballs.length - 1; i >= 0; i--) {
      const f = this.fireballs[i];
      f.prev.copy(f.obj.position);
      f.obj.position.addScaledVector(f.vel, dt);
      f.obj.children[0].rotation.x += dt * 9;
      f.obj.children[0].rotation.y += dt * 5;
      f.life -= dt;
      // ohon: hustý oheň + občas fialová kouzelná jiskra
      this.particles.emit(f.obj.position, new THREE.Color(1, 0.35 + Math.random() * 0.45, 0.05), 5, 0.9, 0.45);
      if (Math.random() < 0.5) this.particles.emit(f.obj.position, new THREE.Color(0.8, 0.5, 1), 1, 1.4, 0.6);
      let hit = -1;
      for (let j = 0; j < this.enemies.length; j++) {
        const e = this.enemies[j];
        if (segSphere(f.prev, f.obj.position, e.c.group.position, e.r + 0.1)) { hit = j; break; }
      }
      if (hit >= 0) {
        const e = this.enemies[hit];
        const correct = this.state === 'play' && this.isTarget(e.kind);
        // odolnější příšera: zásah ji jen „naťukne“ (záblesk + jiskry), padne až po posledním
        if (correct && e.hp > 1) {
          e.hp--;
          this.particles.emit(e.c.group.position, new THREE.Color(KIND_INFO[e.kind].color), 25, 4, 0.5);
          this.particles.emit(e.c.group.position, WHITE, 12, 3, 0.3);
          this.burst(e.c.group.position, e.kind, 8, e.r);
          e.c.group.scale.multiplyScalar(0.88); // zmenší se – je vidět, že dostala zásah
          this.sfx.hit();
          // fireball se spotřeboval
          f.obj.removeFromParent();
          this.fireballs.splice(i, 1);
          continue;
        }
        this.particles.emit(e.c.group.position, new THREE.Color(KIND_INFO[e.kind].color), correct ? 60 : 25, correct ? 6 : 3, 0.8);
        this.particles.emit(e.c.group.position, new THREE.Color(1, 0.6, 0.2), 30, 4, 0.6);
        // jako souboj kouzelníků: z příšery vystřelí do všech stran malé ohnivé střely v její barvě
        this.burst(e.c.group.position, e.kind, correct ? 42 : 21, e.r);
        this.remove(hit);
        if (this.state === 'play') {
          if (correct) {
            this.combo++;
            this.kills++;
            this.score += Math.round(CFG.scoreKill * this.level * (1 + Math.min(this.combo, 20) * 0.1));
            this.sfx.boom();
          } else {
            this.combo = 0;
            this.score = Math.max(0, this.score + CFG.scoreWrong * this.level);
            this.sfx.wrong();
          }
          this.ev.kill(correct);
          this.version++;
        }
      }
      if (hit >= 0 || f.life <= 0) {
        f.obj.removeFromParent();
        this.fireballs.splice(i, 1);
      }
    }
  }

  private burst(at: THREE.Vector3, kind: Kind, n: number, radius: number): void {
    let mat = this.sparkMats.get(kind);
    if (!mat) { mat = glowMaterial(KIND_INFO[kind].color, 1); this.sparkMats.set(kind, mat); }
    const color = new THREE.Color(KIND_INFO[kind].color);
    const k = Math.max(1, radius * 1.6); // větší příšery (VR) → delší výlet
    for (let i = 0; i < n; i++) {
      const obj = new THREE.Sprite(mat);
      obj.scale.setScalar(0.35 * k);
      obj.position.copy(at);
      this.scene.add(obj);
      // víc do stran (zploštělý směr), různé rychlosti
      const dir = new THREE.Vector3().randomDirection();
      dir.y *= 0.45;
      const vel = dir.normalize().multiplyScalar((3 + Math.random() * 7) * k);
      vel.y += 1.2 * k;
      obj.scale.setScalar((0.2 + Math.random() * 0.25) * k);
      const life = 0.9 + Math.random() * 1.1;
      this.sparks.push({ obj, vel, life, max: life, color, buzz: 18 + Math.random() * 22, k });
    }
  }

  private updateSparks(dt: number): void {
    const drag = Math.pow(0.35, dt);
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.particles.emit(s.obj.position, s.color, 4, 1.5, 0.35); // malé „pufnutí“ na konci
        s.obj.removeFromParent();
        this.sparks.splice(i, 1);
        continue;
      }
      s.vel.multiplyScalar(drag);
      s.vel.y -= 2.5 * dt;
      // „zmatené včely“: náhodné kličkování do stran
      s.vel.x += (Math.random() * 2 - 1) * s.buzz * s.k * dt;
      s.vel.y += (Math.random() * 2 - 1) * s.buzz * 0.6 * s.k * dt;
      s.vel.z += (Math.random() * 2 - 1) * s.buzz * s.k * dt;
      s.obj.position.addScaledVector(s.vel, dt);
      s.obj.scale.setScalar(s.obj.scale.x * Math.pow(0.6, dt));
      // ohon v barvě příšery + bílé jiskřičky
      if (Math.random() < 0.6) this.particles.emit(s.obj.position, s.color, 1, 0.3, 0.45);
      if (Math.random() < 0.15) this.particles.emit(s.obj.position, WHITE, 1, 0.5, 0.3);
    }
  }

  private add(kind: Kind, pos: THREE.Vector3, vel: THREE.Vector3, size: number, still = false): void {
    const species = SPECIES[Math.floor(Math.random() * SPECIES.length)];
    const c = makeCreature(species, this.mats[kind].off);
    c.group.position.copy(pos);
    c.group.scale.setScalar(size);
    const glow = new THREE.Sprite(this.glows[kind].off);
    glow.renderOrder = 4;
    c.group.add(glow);
    this.scene.add(c.group);
    this.enemies.push({ kind, c, glow, vel, prev: pos.clone(), r: SPECIES_R[species] * size, still, hp: still ? 1 : this.enemyHits() });
  }

  private spawn(head: THREE.Vector3, speed: number): void {
    const m = CFG.modes[this.mode];
    const kind = this.ultimate ? KINDS[Math.floor(Math.random() * KINDS.length)] : Math.random() < CFG.targetShare ? this.target : KINDS.filter((k) => k !== this.target)[Math.floor(Math.random() * 2)];
    const yaw = this.frontYaw + THREE.MathUtils.degToRad((Math.random() * 2 - 1) * (this.arc / 2));
    const dist = THREE.MathUtils.lerp(m.dist[0], m.dist[1], Math.random());
    const pos = new THREE.Vector3(head.x - Math.sin(yaw) * dist, THREE.MathUtils.lerp(m.height[0], m.height[1], Math.random()), head.z - Math.cos(yaw) * dist);
    // míří na hráče (hlava až hrudník, s malým rozptylem)
    const aim = head.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.4, -Math.random() * 0.6, (Math.random() - 0.5) * 0.4));
    this.add(kind, pos, aim.sub(pos).normalize().multiplyScalar(speed), m.size);
  }

  /**
   * Kolik zásahů vydrží cílová příšera: level 1–4 jeden, od levelu 5 dva,
   * od levelu 8 na Těžké / Hardcore / Ultimate tři.
   */
  enemyHits(): number {
    if (this.level >= 8 && (this.diff === 'hard' || this.diff === 'hardcore' || this.diff === 'ultimate')) return 3;
    return this.level >= 5 ? 2 : 1;
  }

  /** Pauza mezi levely: přeskočit rovnou na odpočet 3-2-1. */
  skipBreak(): boolean {
    if (this.state !== 'play' || this.phase !== 'break' || this.breakLeft <= CFG.countdown) return false;
    this.breakLeft = CFG.countdown + 0.001;
    this.version++;
    return true;
  }

  /** Je to příšera, kterou se má střílet? (ULTIMATE: všechny) */
  isTarget(kind: Kind): boolean {
    return !!DIFF[this.diff].all || kind === this.target;
  }

  get ultimate(): boolean {
    return !!DIFF[this.diff].all;
  }

  private setTarget(kind: Kind): void {
    this.target = kind;
    this.targetLeft = CFG.targetPeriod;
    this.sfx.target();
    this.ev.target(kind);
    this.version++;
  }

  private remove(i: number): void {
    this.enemies[i].c.group.removeFromParent();
    this.enemies.splice(i, 1);
  }

  private gameOver(won: boolean): void {
    this.state = 'over';
    this.won = won;
    this.clear(true);
    if (this.score > this.best) {
      this.best = this.score;
      localStorage.setItem(`fireball-best-${this.diff}`, String(this.best));
    }
    this.sfx.over();
    this.ev.over(won);
    this.version++;
  }

  /** Odstranit příšery (volitelně s výbuchem). */
  clear(explode: boolean): void {
    for (const sp of this.sparks) sp.obj.removeFromParent();
    this.sparks.length = 0;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      if (explode) this.particles.emit(this.enemies[i].c.group.position, new THREE.Color(KIND_INFO[this.enemies[i].kind].color), 20, 3, 0.7);
      this.remove(i);
    }
  }

  /** Ukázkové příšery v menu (visí ve vzduchu, mávají křídly a koukají na hráče). */
  showcase(head: THREE.Vector3, yaw: number, dist: number): void {
    this.clear(false);
    KINDS.forEach((kind, i) => {
      const a = yaw + (i - 1) * 0.3;
      const pos = new THREE.Vector3(head.x - Math.sin(a) * dist, head.y - 0.62, head.z - Math.cos(a) * dist);
      this.add(kind, pos, new THREE.Vector3(), 0.55, true);
      this.enemies[this.enemies.length - 1].r = 0; // nelze sestřelit
    });
  }
}

function segSphere(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, r: number): boolean {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz || 1e-9;
  const t = THREE.MathUtils.clamp(((c.x - a.x) * abx + (c.y - a.y) * aby + (c.z - a.z) * abz) / len2, 0, 1);
  const dx = a.x + abx * t - c.x, dy = a.y + aby * t - c.y, dz = a.z + abz * t - c.z;
  return dx * dx + dy * dy + dz * dz < r * r;
}

// ------------------------------------------------------------------ štít

/** Rozměry štítu (m): erbový tvar – rovný horní okraj, boky se stáčejí do špičky. */
export const SHIELD = { w: 0.46, h: 0.58 };
const SHOULDER = 0.1; // výška nad středem, odkud se boky zužují

/** Poloviční šířka štítu ve výšce y (střed štítu = 0); mimo štít −1. */
export function shieldHalfWidth(y: number): number {
  const { w, h } = SHIELD;
  if (y > h / 2 || y < -h / 2) return -1;
  if (y >= SHOULDER) return w / 2;
  const t = (SHOULDER - y) / (SHOULDER + h / 2); // 0 u ramene … 1 ve špičce
  return (w / 2) * Math.pow(Math.cos((t * Math.PI) / 2), 0.75);
}

export function shieldContains(x: number, y: number, pad: number): boolean {
  const hw = shieldHalfWidth(THREE.MathUtils.clamp(y, -SHIELD.h / 2, SHIELD.h / 2));
  const yIn = y <= SHIELD.h / 2 + pad && y >= -SHIELD.h / 2 - pad;
  return yIn && Math.abs(x) <= hw + pad;
}


/** Vzhled štítu: barva cíle, tříbarevný (ULTIMATE) nebo neutrální (menu). */
export type ShieldLook = Kind | 'tri' | null;

/**
 * Pixel-art štít ve stylu kostičkových her: 16 × 20 pixelů, železný lem, pole v barvě cíle
 * s „šumem“ (každý pixel trochu jiný odstín) a železná puklice uprostřed.
 */
function shieldPixelTexture(look: ShieldLook): THREE.CanvasTexture {
  const GW = 16, GH = 20, C = 8; // mřížka a velikost pixelu na plátně
  const c = document.createElement('canvas');
  c.width = GW * C; c.height = GH * C;
  const g = c.getContext('2d')!;
  const cellX = (i: number) => -SHIELD.w / 2 + ((i + 0.5) / GW) * SHIELD.w;
  const cellY = (j: number) => SHIELD.h / 2 - ((j + 0.5) / GH) * SHIELD.h;
  const inside = (i: number, j: number) =>
    i >= 0 && i < GW && j >= 0 && j < GH && Math.abs(cellX(i)) <= shieldHalfWidth(cellY(j)) + SHIELD.w / GW * 0.35;
  const rnd = (i: number, j: number) => { const v = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453; return v - Math.floor(v); };
  const shade = (hex: string, k: number) => {
    const col = new THREE.Color(hex).multiplyScalar(k);
    return `#${col.getHexString()}`;
  };
  const fieldColor = (i: number): string => {
    if (look === 'tri') return KIND_INFO[KINDS[Math.min(2, Math.floor((i / GW) * 3))]].css;
    if (look) return KIND_INFO[look].css;
    return '#8fb6c9';
  };
  for (let j = 0; j < GH; j++) {
    for (let i = 0; i < GW; i++) {
      if (!inside(i, j)) continue;
      const edge = !inside(i - 1, j) || !inside(i + 1, j) || !inside(i, j - 1) || !inside(i, j + 1);
      const r = rnd(i, j);
      let col: string;
      if (edge) {
        // železný lem: světlejší nahoře/vlevo, tmavší dole/vpravo
        col = shade('#b8c0c8', (j < GH / 2 && i < GW / 2 ? 1.05 : 0.78) * (0.9 + r * 0.15));
      } else {
        // pole v barvě + svislá prkénka (tmavší spáry) + šum
        const seam = i % 4 === 0 ? 0.78 : 1;
        col = shade(fieldColor(i), seam * (0.78 + r * 0.3));
      }
      g.fillStyle = col;
      g.fillRect(i * C, j * C, C, C);
    }
  }
  // železná puklice uprostřed (4 × 4) se světlým odleskem
  const bx = GW / 2 - 2, by = 7;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const corner = (i === 0 || i === 3) && (j === 0 || j === 3);
      if (corner) continue;
      g.fillStyle = i + j <= 2 ? '#eef2f6' : i + j >= 5 ? '#6f7882' : '#b8c0c8';
      g.fillRect((bx + i) * C, (by + j) * C, C, C);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}

export interface ShieldParts {
  group: THREE.Group;
  face: THREE.MeshBasicMaterial;
  rim: THREE.MeshBasicMaterial;
  flash: THREE.MeshBasicMaterial;
  /** Lišta many nad štítem (0–1) + barva (zamčeno = červená). */
  setMana(v: number, locked: boolean): void;
  /** Barva pole štítu: cíl, tříbarevný (ULTIMATE) nebo neutrální. */
  setLook(look: ShieldLook): void;
}

/** Holografický štít ve tvaru erbu, s lemem a lištou many nad sebou. Rovina XY, střed v počátku. */
export function makeShield(): ShieldParts {
  const group = new THREE.Group();
  // plochý 2D štít s pixelovou texturou (tvar dělá průhlednost textury)
  const geo = new THREE.PlaneGeometry(SHIELD.w, SHIELD.h);
  const looks = new Map<string, THREE.CanvasTexture>();
  const texFor = (look: ShieldLook) => {
    const key = look ?? 'none';
    let t = looks.get(key);
    if (!t) { t = shieldPixelTexture(look); looks.set(key, t); }
    return t;
  };
  const face = new THREE.MeshBasicMaterial({
    map: texFor(null), transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
  });
  const flash = new THREE.MeshBasicMaterial({
    color: 0xffffff, alphaMap: texFor(null), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const faceMesh = new THREE.Mesh(geo, face);
  const flashMesh = new THREE.Mesh(geo, flash);
  flashMesh.position.z = 0.002;
  // lem už je součástí pixelové textury – materiál zůstává kvůli API, mesh je skrytý
  const rim = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, toneMapped: false });
  const rimMesh = new THREE.Mesh(new THREE.BufferGeometry(), rim);
  rimMesh.visible = false;
  group.add(faceMesh, flashMesh, rimMesh);

  // lišta many nad štítem (kostičková: 10 dílků)
  const bar = new THREE.Group();
  bar.position.set(0, SHIELD.h / 2 + 0.05, 0.03);
  const BW = 0.3, BH = 0.028, SEG = 10;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(BW + 0.014, BH + 0.014), new THREE.MeshBasicMaterial({
    color: 0x0a1420, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
  }));
  bar.add(back);
  const segMats: THREE.MeshBasicMaterial[] = [];
  const segGeo = new THREE.PlaneGeometry(BW / SEG - 0.004, BH);
  for (let i = 0; i < SEG; i++) {
    const m = new THREE.MeshBasicMaterial({ color: 0x5fe3ff, transparent: true, side: THREE.DoubleSide, toneMapped: false });
    const s = new THREE.Mesh(segGeo, m);
    s.position.set(-BW / 2 + (i + 0.5) * (BW / SEG), 0, 0.002);
    s.renderOrder = 7;
    segMats.push(m);
    bar.add(s);
  }
  // ryska na 50 % (od kolika se štít po vyčerpání znovu zapne)
  const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.004, BH + 0.016), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, toneMapped: false }));
  mark.position.z = 0.004;
  mark.renderOrder = 8;
  bar.add(mark);
  group.add(bar);
  for (const o of [faceMesh, flashMesh, rimMesh, back]) o.renderOrder = 6;

  return {
    group, face, rim, flash,
    setMana(v, locked) {
      const col = locked ? 0xff4a3a : v < 0.25 ? 0xffc23a : 0x5fe3ff;
      segMats.forEach((m, i) => {
        const f = THREE.MathUtils.clamp(v * SEG - i, 0, 1);
        m.color.set(col);
        m.opacity = 0.12 + 0.88 * f;
      });
    },
    setLook(look) {
      const map = texFor(look);
      if (face.map !== map) { face.map = map; face.needsUpdate = true; }
    },
  };
}

/**
 * Kouzelná hůlka v pravé ruce (kostičková, pixel art): tmavá rukojeť, světlejší dřík se zlatými kroužky
 * a na špičce zářící ohnivý krystal. Počátek skupiny = špička (odtud letí fireball), hůlka míří po −Z.
 */
export function makeOrb(): THREE.Group {
  const g = new THREE.Group();
  const V = 0.016; // velikost „voxelu“
  const box = new THREE.BoxGeometry(V, V, V);
  const mat = (c: number) => new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
  const parts: [number, number][] = [];
  // od špičky dozadu: krystal je zvlášť, pak kroužek, dřík, kroužek, rukojeť, hlavice
  const N = 18;
  for (let k = 1; k <= N; k++) {
    const col = k === 2 || k === 9 ? 0xffc23a // zlaté kroužky
      : k >= 12 ? (k % 2 ? 0x4a2c16 : 0x5a361b) // rukojeť (omotaná)
      : k === N ? 0xffc23a
      : (k % 2 ? 0x9a6a3a : 0x8a5c30); // dřík
    parts.push([k, col]);
  }
  const stick = new THREE.Group();
  for (const [k, col] of parts) {
    const m = new THREE.Mesh(box, mat(col));
    m.position.set(0, 0, k * V);
    // kroužky a hlavice o kousek tlustší
    if (col === 0xffc23a) m.scale.setScalar(1.35);
    stick.add(m);
  }
  g.add(stick);
  // krystal na špičce (otáčí se) – dvě kostičky přes sebe
  const core = new THREE.Group();
  core.name = 'core';
  const gem = new THREE.Mesh(new THREE.BoxGeometry(V * 1.8, V * 1.8, V * 1.8), mat(0xffe9a8));
  const gem2 = new THREE.Mesh(new THREE.BoxGeometry(V * 1.3, V * 2.6, V * 1.3), mat(0xff8a2a));
  gem.rotation.set(Math.PI / 4, 0, Math.PI / 4);
  core.add(gem, gem2);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color: 0xff7a1a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  }));
  glow.scale.setScalar(0.14);
  glow.name = 'glow';
  g.add(core, glow);
  return g;
}
