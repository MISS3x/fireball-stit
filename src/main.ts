import * as THREE from 'three';
import { XRHandModelFactory } from 'three/examples/jsm/webxr/XRHandModelFactory.js';
import { World, type TimeMode, type WorldMode } from './world';
import { Particles, Panel, PIX_FONT, Sfx, drawKind, pixelCard, KIND_INFO, KINDS } from './fx';
import { PadDemo } from './padDemo';
import { Music } from './music';
import { balance, CFG, DIFF, DIFFICULTIES, Game, makeOrb, type Difficulty, type SpawnArc } from './game';

/**
 * FIREBALL ŠTÍT – XR demo pro Meta Quest 3 (kostičkový styl, pixel art).
 * Stojíš na místě a v každé ruce máš kouzelnou hůlku: každá spoušť (pěst) střílí fireballs, každá hůlka má vlastní náboje.
 * HUD ukazuje, jakou barvu příšer střílet; ostatní barvy léčí. 10 levelů, mezi nimi pauza s odpočtem.
 * Režimy: AR (stejný svět, jen místo oblohy passthrough) / VR (sloup nad kostičkovou krajinou) – přepínání i za běhu.
 */

// ------------------------------------------------------------------ scéna

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(0.6);
document.body.prepend(renderer.domElement);

/** Vyšla nová verze hry (viz checkUpdate) → tlačítka UPDATE blikají. Nahoře, protože lišty se kreslí už při startu. */
let updateReady = false;
/** Verze, která právě běží (z buildu); „dev“ = lokální vývoj → nekontroluje se. */
const VERSION = __BUILD__.version;
let newVersion = '';
let updateDismissed = false; // „později“ → velké tlačítko zmizí (malá blikají dál)
const blinkOn = () => Math.floor(performance.now() / 450) % 2 === 0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.03, 6000);
camera.rotation.order = 'YXZ';
camera.position.set(0, 1.6, 0);
scene.add(camera);

const world = new World(scene, renderer);
const particles = new Particles(9000);
scene.add(particles.points);
const sfx = new Sfx();
const music = new Music();
// hudba se smí spustit až po akci uživatele (klik, klávesa, start brýlí)
for (const ev of ['pointerdown', 'keydown'] as const) addEventListener(ev, () => music.start(), true);
for (const d of DIFFICULTIES) console.info(`[fireball] ${DIFF[d].name}: nutno zastavit ${Math.round(balance(d).mustStop * 100)} % cílových příšer`, balance(d));

// záblesk přes celé zorné pole (zásah / léčení)
const flash = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 12), new THREE.MeshBasicMaterial({
  color: 0xff2020, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, toneMapped: false,
}));
flash.renderOrder = 100;
camera.add(flash);
let flashA = 0;
function doFlash(color: number, a: number): void {
  flash.material.color.set(color);
  flashA = Math.max(flashA, a);
}

/** Dvě hůlky – v levé i pravé ruce. Krystal a záře svítí barvou, kterou je teď potřeba střílet. */
type Side = 'left' | 'right';
const SIDES: Side[] = ['left', 'right'];
const orbs: Record<Side, THREE.Group> = { left: makeOrb(), right: makeOrb() };
/** Dřík obou hůlek (bez zlatých kroužků a rukojeti) – barví se barvou, kterou je potřeba střílet. */
const WOOD = new Map([[0x9a6a3a, 1], [0x8a5c30, 0.8]]); // původní barva dřeva → odstín
const wandShaft: { mat: THREE.MeshBasicMaterial; shade: number }[] = [];
for (const o of Object.values(orbs)) {
  o.traverse((m) => {
    const mat = (m as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
    const shade = mat?.color ? WOOD.get(mat.color.getHex()) : undefined;
    if (mat && shade !== undefined) wandShaft.push({ mat: (m as THREE.Mesh).material = mat.clone(), shade });
  });
}
let wandFlash = 0; // záblesk hůlek při změně cílové barvy

const game = new Game(scene, particles, sfx, {
  hurt: () => { doFlash(0xff2020, 0.45); pulse('left', 0.6, 60); pulse('right', 0.6, 60); },
  heal: () => { doFlash(0x30ff80, 0.14); healSparkle(); },
  block: () => {}, // štít ve hře není
  kill: (ok) => { if (!ok) doFlash(0xffaa00, 0.12); },
  target: () => { wandFlash = 1; }, // hůlky blesknou novou cílovou barvou
  level: (n) => {
    if (game.ultimate) showBanner(`LEVEL ${n}`, 'MUSÍŠ STŘÍLET VŠECHNO!', DIFF.ultimate.color);
    else showBanner(`LEVEL ${n}`, n === 1 ? `HRAJE ${playerName(settings.player)}!` : 'RYCHLEJI A VÍC!', '#ffb347');
    if (n > 1) sfx.go();
  },
  levelDone: (n) => { showBanner(`LEVEL ${n} ✔`, 'PAUZA · SPOUŠŤ = HNED DÁL', '#5fe3ff'); sfx.level(); },
  countdown: (n) => { showBanner(String(n), `LEVEL ${game.level + 1}`, '#ffffff'); sfx.count(); },
  over: (won) => {
    familyRecord = recordFamily();
    if (won) showBanner('VÍTĚZSTVÍ!', `SKÓRE ${game.score}`, '#ffd633');
    showMenu();
  },
});

// ------------------------------------------------ lišty dole (zbraň, HP, level)

/**
 * Pruh v zorném poli (připnutý k pohledu): náboje levé hůlky, HP, čas levelu + skóre, náboje pravé hůlky.
 * Co střílet, ukazuje barva krystalů na hůlkách a barva lišty LV.
 */
// statistika napevno nahoře v zorném poli, hned pod horní lištou (neujíždí, nepřekáží)
const STATS_H = 0.034; // nahoře tenká linka levelu, pod ní nábojnice L | HP | nábojnice P
const STATS_W = 0.74;
const stats = new Panel(STATS_W, STATS_H, 740); // 1 px = 1 mm → viditelné pixely
stats.visible = false;
camera.add(stats);
/**
 * Pod pruhem: koho střílet – ikona červené, zelené nebo modré příšery (ULTIMATE = všechny tři).
 * Je to dítě pruhu → v brýlích i v okně sedí vždy přesně pod ním a je vidět jen během hry.
 */
const TARGET_W = 0.6, TARGET_H = 0.07;
const targetPanel = new Panel(TARGET_W, TARGET_H, 1200);
targetPanel.position.set(0, -STATS_H / 2 - 0.004 - TARGET_H / 2, 0);
targetPanel.renderOrder = 61;
stats.add(targetPanel);
let targetKey = '';
function drawTarget(): void {
  // rekord (pro aktuální obtížnost): když ho právě překonáváš, roste se skóre
  const record = Math.max(game.best, game.score), newRecord = game.score > game.best && game.best > 0;
  const key = `${game.ultimate ? 'all' : game.target}|${game.score}|${record}|${newRecord}`;
  if (key === targetKey) return;
  targetKey = key;
  const g = targetPanel.g, W = targetPanel.canvas.width, H = targetPanel.canvas.height;
  g.clearRect(0, 0, W, H);
  // bez pozadí: velké ikony příšer + nápis v cílové barvě s tmavým obrysem
  const kinds = game.ultimate ? KINDS : [game.target];
  const color = game.ultimate ? DIFF.ultimate.color : KIND_INFO[game.target].css;
  const label = game.ultimate ? 'STŘÍLEJ VŠECHNY' : `STŘÍLEJ ${KIND_INFO[game.target].name}`;
  const r = 34, step = r * 2 + 14;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.font = PIX_FONT(34, 900);
  const tw = g.measureText(label).width;
  const rec = newRecord ? `★ NOVÝ REKORD ${record}` : `★ REKORD ${record}`;
  const sc = `SKÓRE ${game.score}`;
  g.font = PIX_FONT(28, 900);
  const rw = g.measureText(rec).width, sw = g.measureText(sc).width;
  g.font = PIX_FONT(34, 900);
  const total = kinds.length * step - 14 + 18 + tw + 34 + sw + 30 + rw;
  let x = (W - total) / 2 + r;
  for (const k of kinds) { drawKind(g, k, x, H / 2, r); x += step; }
  x += 18 - 14 - r;
  g.lineWidth = 7;
  g.strokeStyle = 'rgba(0,0,0,0.9)';
  g.strokeText(label, x, H / 2 + 2);
  g.fillStyle = color;
  g.fillText(label, x, H / 2 + 2);
  // vedle: tvoje skóre a rekord – vždy vidět
  x += tw + 34;
  g.font = PIX_FONT(28, 900);
  g.strokeText(sc, x, H / 2 + 2);
  g.fillStyle = '#ffffff';
  g.fillText(sc, x, H / 2 + 2);
  x += sw + 30;
  g.strokeText(rec, x, H / 2 + 2);
  g.fillStyle = newRecord ? '#ffffff' : '#ffd633';
  g.fillText(rec, x, H / 2 + 2);
  targetPanel.tex.needsUpdate = true;
}
let statsT = 0;

function drawStats(): void {
  drawTarget();
  const g = stats.g, W = stats.canvas.width, H = stats.canvas.height;
  g.clearRect(0, 0, W, H);
  // bez rámečku a pozadí – vše volně visí ve vzduchu (text i ikony mají tmavý obrys)
  const outline = (text: string, x: number, y: number, color: string, align: CanvasTextAlign) => {
    g.textAlign = align;
    g.strokeStyle = 'rgba(0,0,0,0.9)';
    g.lineWidth = 3;
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  };
  g.textBaseline = 'middle';
  g.font = PIX_FONT(10, 900);

  // ---- nahoře přes celou šířku: tenká linka levelu (časovač) + LV 4/10 a zbývající čas
  const brk = game.phase === 'break';
  const f = THREE.MathUtils.clamp(brk ? 1 - game.breakLeft / CFG.breakTime : 1 - game.levelLeft / CFG.levelTime, 0, 1);
  const lvColor = brk ? '#5fe3ff' : game.ultimate ? DIFF.ultimate.color : KIND_INFO[game.target].css;
  const topY = 6;
  const lvText = `LV ${game.level}/${CFG.levels}`, tText = brk ? `PAUZA ${Math.ceil(game.breakLeft)} s` : `${Math.ceil(game.levelLeft)} s`;
  const lvW = g.measureText(lvText).width + 8, tW = g.measureText(tText).width + 8;
  outline(lvText, 4, topY, lvColor, 'left');
  outline(tText, W - 4, topY, '#ffffff', 'right');
  const lx = 4 + lvW, lw = W - 8 - lvW - tW;
  g.fillStyle = 'rgba(0,0,0,0.85)';
  g.fillRect(lx - 1, topY - 2, lw + 2, 4);
  g.fillStyle = 'rgba(40,52,74,0.8)';
  g.fillRect(lx, topY - 1, lw, 2);
  g.fillStyle = lvColor;
  g.fillRect(lx, topY - 1, Math.round(lw * f), 2);

  // ---- dole: nábojnice L | HP (uprostřed, širší) | nábojnice P
  const rowY = 14, rowH = H - rowY - 1, midY = rowY + rowH / 2;
  const hpW = Math.round(W * 0.36), sideW = Math.floor((W - hpW - 24) / 2);
  /** Malá pixelová nábojnice: mosazné tělo, měděná špička; vystřelená = jen tmavý obrys. */
  const shell = (x: number, full: boolean, low: boolean) => {
    const w = 4, h = rowH - 4, y0 = rowY + 2;
    g.fillStyle = 'rgba(0,0,0,0.85)';
    g.fillRect(x - 1, y0 - 1, w + 2, h + 2);
    if (!full) { g.fillStyle = 'rgba(60,74,102,0.6)'; g.fillRect(x, y0, w, h); return; }
    g.fillStyle = low ? '#ff4a3a' : '#e0a83a';
    g.fillRect(x, y0 + 3, w, h - 3);
    g.fillStyle = '#ffe08a';
    g.fillRect(x, y0 + 3, 1, h - 3); // odlesk
    g.fillStyle = low ? '#ff8a7a' : '#c8643a';
    g.fillRect(x + 1, y0, w - 2, 1);
    g.fillRect(x, y0 + 1, w, 2);
  };
  const shells = (side: Side, x0: number, label: string, rightAlign: boolean) => {
    const n = Math.floor(guns[side].ammo), low = n < 4;
    g.font = PIX_FONT(10, 900);
    const labW = g.measureText(label).width + 6;
    const step = Math.min(7, Math.floor((sideW - labW) / CFG.ammoMax));
    const used = step * CFG.ammoMax;
    // levá strana: popisek vlevo, nábojnice zleva; pravá: zrcadlově (vystřelené vždy na vnější straně)
    const sx = rightAlign ? x0 + sideW - labW - used : x0 + labW;
    outline(label, rightAlign ? x0 + sideW : x0, midY, '#ffffff', rightAlign ? 'right' : 'left');
    for (let k = 0; k < CFG.ammoMax; k++) {
      const full = rightAlign ? k < n : k >= CFG.ammoMax - n;
      shell(sx + k * step + 1, full, low);
    }
  };
  shells('left', 0, 'L', false);
  shells('right', W - sideW, 'P', true);
  // HP uprostřed
  const hx = Math.round((W - hpW) / 2), seg = CFG.maxHp / 5, sg = 1;
  g.font = PIX_FONT(10, 900);
  const hl = g.measureText('HP').width + 6;
  outline('HP', hx, midY, '#ffffff', 'left');
  const bx = hx + hl, cw = Math.floor((hpW - hl - (seg - 1) * sg) / seg), bw = seg * cw + (seg - 1) * sg;
  const by = rowY + 1, bh = rowH - 2;
  g.fillStyle = 'rgba(0,0,0,0.85)';
  g.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
  g.fillStyle = 'rgba(40,52,74,0.75)';
  g.fillRect(bx, by, bw, bh);
  g.fillStyle = game.hp > 50 ? '#3ce07a' : game.hp > 25 ? '#ffc23a' : '#ff4a3a';
  const full = Math.floor((THREE.MathUtils.clamp(game.hp, 0, CFG.maxHp) / CFG.maxHp) * seg + 1e-6);
  for (let k = 0; k < full; k++) g.fillRect(bx + k * (cw + sg), by, cw, bh);
  g.font = PIX_FONT(9, 900);
  outline(String(Math.ceil(game.hp)), bx + bw - 3, midY, '#ffffff', 'right');
  stats.tex.needsUpdate = true;
}

// ---------------------------------------------------------- zbraň (náboje)

/**
 * Dvě hůlky, každá s vlastními náboji. Spoušť / pěst: stisk = 1 rána; držení → po chvíli dávka; max 20 ran, dobíjí se.
 * Hůlka, která zrovna nestřílí, se dobíjí.
 */
interface Gun { ammo: number; down: boolean; holdT: number; autoT: number; hand: Hand | null; emptyT: number; aim: number; kick: number; lastShot: number; sparkT: number }
const newGun = (): Gun => ({ ammo: CFG.ammoMax, down: false, holdT: 0, autoT: 0, hand: null, emptyT: 0, aim: 0, kick: 0, lastShot: 0, sparkT: 0 });
const guns: Record<Side, Gun> = { left: newGun(), right: newGun() };
function shoot(side: Side): void {
  const w = guns[side];
  if (w.ammo < 1) {
    if (w.emptyT <= 0) { sfx.empty(); w.emptyT = 0.4; }
    return;
  }
  if (fireFrom(side, w.hand)) w.ammo -= 1;
}
function triggerDown(side: Side, hand: Hand | null): void {
  if (game.state !== 'play' || zonePaused()) return;
  // pauza mezi levely: spoušť ji přeskočí (rovnou odpočet)
  if (game.phase === 'break') { if (game.skipBreak()) sfx.click(); return; }
  Object.assign(guns[side], { down: true, holdT: 0, autoT: 0, hand });
  shoot(side);
}
function triggerUp(side: Side): void {
  guns[side].down = false;
}
function updateWeapons(dt: number): void {
  for (const side of SIDES) {
    const w = guns[side];
    w.emptyT -= dt;
    if (w.down && game.state === 'play') {
      w.holdT += dt;
      if (w.holdT >= CFG.autoDelay) {
        w.autoT -= dt;
        if (w.autoT <= 0) { shoot(side); w.autoT = CFG.autoInterval; }
      }
    } else w.ammo = Math.min(CFG.ammoMax, w.ammo + CFG.ammoRegen * dt);
  }
}

// ------------------------------------------- nápis přes pohled (levely, odpočet)

const banner = new Panel(0.9, 0.3, 240);
banner.position.set(0, 0.04, -1.3);
banner.visible = false;
camera.add(banner);
let bannerT = 0;
function showBanner(big: string, small: string, color: string): void {
  const g = banner.g, W = banner.canvas.width, H = banner.canvas.height;
  g.clearRect(0, 0, W, H);
  pixelCard(g, 20, 6, W - 40, H - 12, 'rgba(8,12,22,0.6)', color, 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.font = PIX_FONT(30, 900);
  g.fillText(big, W / 2, H * 0.42);
  g.fillStyle = '#fff';
  g.font = PIX_FONT(11, 700);
  g.fillText(small, W / 2, H * 0.78);
  banner.tex.needsUpdate = true;
  banner.visible = true;
  bannerT = 1.6;
}

// ------------------------------------------------------------------ menu

const menu = new Panel(1.3, 0.92, 360);
scene.add(menu);
/** ⟳ UPDATE vlevo nahoře na kartě menu (vlastní plátno → bliká, když je nová verze, bez překreslování menu). */
const MENU_PX = 1.3 / 360; // metry na pixel plátna menu
const menuUpdate = new Panel(70 * MENU_PX, 26 * MENU_PX, 140);
menuUpdate.position.set(-0.65 + (6 + 35) * MENU_PX, 0.46 - (11 + 13) * MENU_PX, 0.002);
menuUpdate.renderOrder = 61;
menu.add(menuUpdate);
function drawMenuUpdate(): void {
  const g = menuUpdate.g, W = menuUpdate.canvas.width, H = menuUpdate.canvas.height;
  g.clearRect(0, 0, W, H);
  const lit = updateReady ? blinkOn() : false;
  menuUpdate.buttons = [{ id: 'update', label: updateReady ? '⟳ NOVÁ!' : '⟳ UPDATE', color: '#3ce07a', active: lit, x: 1, y: 1, w: W - 2, h: H - 2 }];
  menuUpdate.drawButtons();
}

/** Kdo hraje (rodina). */
type PlayerId = 'adam' | 'eva' | 'vilik' | 'tata' | 'mama';
const PLAYERS: { id: PlayerId; name: string; color: string }[] = [
  { id: 'adam', name: 'ADÁMEK', color: '#3a9dff' },
  { id: 'eva', name: 'EVA', color: '#ff6ad5' },
  { id: 'vilik', name: 'VILÍK', color: '#3ce07a' },
  { id: 'tata', name: 'TATÍNEK', color: '#ffb347' },
  { id: 'mama', name: 'MAMINKA', color: '#c06bff' },
];
const playerName = (id: PlayerId) => PLAYERS.find((p) => p.id === id)?.name ?? '';

let statsOpen = false; // velký přehled rodinné statistiky v menu
const STATS_SCALE = 1.7; // přehled je větší než běžné menu (i písmo v něm)
/** Otevře / zavře velký přehled; ostatní menu a lišty se po dobu přehledu skryjí. */
/** V brýlích je menu velké okno v prostoru nad podlahou (zvětšené), přehled statistiky ještě větší. */
const MENU_XR_SCALE = 1.6, STATS_XR_SCALE = 1.3;
function menuScale(): number {
  return renderer.xr.isPresenting ? MENU_XR_SCALE * (statsOpen ? STATS_XR_SCALE : 1) : statsOpen ? STATS_SCALE : 1;
}
function setStatsOpen(open: boolean): void {
  statsOpen = open;
  if (renderer.xr.isPresenting) placeMenuPending = true; // větší okno → znovu usadit nad podlahu
  else menu.scale.setScalar(menuScale());
  if (open) toggleFamily(false);
  bar.visible = !open && renderer.xr.isPresenting;
  for (const el of document.querySelectorAll<HTMLElement>('.bar, .help')) el.style.visibility = open ? 'hidden' : '';
  drawMenu();
}
let tutorialStep = 0; // 0 uvítání · 1 pravá ruka · 2 levá ruka · 3 tlačítka A/B/X · 4 co střílet
const TUTORIAL_LAST = 4;
// skutečný ovladač Quest 3 v tutoriálu (vlevo na kartě)
const padDemo = new PadDemo(3.2);
padDemo.position.set(-0.27, 0.07, 0.12);
menu.add(padDemo);

/** Pixelová ohnivá koule. */
function drawFireball(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const c = Math.max(2, Math.round(r / 5));
  for (let i = -r; i <= r; i += c) {
    for (let j = -r; j <= r; j += c) {
      const d = Math.hypot(i, j) / r;
      if (d > 1) continue;
      g.fillStyle = d < 0.35 ? '#fff6b0' : d < 0.6 ? '#ffd633' : d < 0.82 ? '#ff8a2a' : '#e8361e';
      g.fillRect(Math.round(x + i - c / 2), Math.round(y + j - c / 2), c, c);
    }
  }
}

/** Pixelový krystal hůlky (kosočtverec) – ukazuje, jakou barvu střílet. */
function drawGem(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  const p = Math.max(2, Math.round(r / 5));
  for (let dy = -r; dy <= r; dy += p) {
    const hw = r - Math.abs(dy);
    for (let dx = -hw; dx <= hw; dx += p) {
      const edge = Math.abs(dx) + Math.abs(dy) > r - p * 1.5;
      g.fillStyle = edge ? '#000' : dx + dy < -r / 3 ? '#ffffff' : color;
      g.fillRect(Math.round(x + dx - p / 2), Math.round(y + dy - p / 2), p, p);
    }
  }
}

/** Pixelová pěst (holá ruka). */
function drawFist(g: CanvasRenderingContext2D, x: number, y: number, c: number, mirror = false): void {
  const rows = [
    '..XXXXXXX..',
    '.XoXoXoXoX.',
    '.XoXoXoXoXX',
    'XXXXXXXXXoX',
    'XoooooooXoX',
    'XoooooooooX',
    '.XooooooooX',
    '..XoooooX..',
    '..XXXXXXX..',
  ];
  const w = rows[0].length;
  rows.forEach((row, j) => {
    for (let i = 0; i < w; i++) {
      const ch = row[mirror ? w - 1 - i : i];
      if (ch === '.') continue;
      g.fillStyle = ch === 'X' ? '#3a2416' : '#f2b98a';
      g.fillRect(Math.round(x + (i - w / 2) * c), Math.round(y + (j - rows.length / 2) * c), c, c);
    }
  });
}

/** Rozložení tlačítek hráčů v 1. kroku menu. */
function playerButtonsGeom(W: number): { p: (typeof PLAYERS)[number]; x: number; w: number }[] {
  const gap = 4, x0 = 28, w = (W - 56 - gap * (PLAYERS.length - 1)) / PLAYERS.length;
  return PLAYERS.map((p, i) => ({ p, x: x0 + i * (w + gap), w }));
}

/** Velký přehled rodiny: pořadí, sestřelené příšery, skóre, nejvyšší level, počet her. */
function drawFamilyBig(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  pixelCard(g, x, y, w, h, 'rgba(8,12,22,0.8)', '#ffd633', 2);
  const cols = [x + 12, x + w * 0.52, x + w * 0.68, x + w * 0.84, x + w - 10];
  g.font = PIX_FONT(11, 900);
  g.fillStyle = '#8fa2c0';
  g.textAlign = 'left';
  g.fillText('HRÁČ', cols[0], y + 13);
  g.textAlign = 'right';
  ['PŘÍŠERY', 'SKÓRE', 'LEVEL', 'HRY'].forEach((t, i) => g.fillText(t, cols[i + 1], y + 13));
  const rows = [...PLAYERS].sort((a, b) => (family[b.id]?.kills ?? 0) - (family[a.id]?.kills ?? 0));
  const rh = (h - 26) / rows.length;
  rows.forEach((p, i) => {
    const ry = y + 26 + rh * i + rh / 2 + 1;
    const f = family[p.id];
    if (p.id === settings.player) {
      g.fillStyle = 'rgba(255,255,255,0.1)';
      g.fillRect(x + 4, ry - rh / 2 + 2, w - 8, rh - 4);
    }
    g.textAlign = 'left';
    g.fillStyle = i === 0 && (f?.kills ?? 0) > 0 ? '#ffd633' : '#8fa2c0';
    g.font = PIX_FONT(15, 900);
    g.fillText(i === 0 && (f?.kills ?? 0) > 0 ? '🏆' : `${i + 1}.`, cols[0], ry);
    g.fillStyle = p.color;
    g.font = PIX_FONT(18, 900);
    g.fillText(p.name, cols[0] + 28, ry);
    g.textAlign = 'right';
    g.fillStyle = '#fff';
    g.font = PIX_FONT(20, 900);
    g.fillText(String(f?.kills ?? 0), cols[1], ry);
    g.fillStyle = '#ffd633';
    g.font = PIX_FONT(15, 900);
    g.fillText(String(f?.score ?? 0), cols[2], ry);
    g.fillStyle = '#5fe3ff';
    g.fillText(f?.level ? `${f.level}/${CFG.levels}` : '–', cols[3], ry);
    g.fillStyle = '#c9d6ee';
    g.fillText(String(f?.games ?? 0), cols[4], ry);
  });
  g.textAlign = 'center';
}

/** Tabulka rodiny seřazená podle sestřelených příšer. */
function drawFamily(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  pixelCard(g, x, y, w, h, 'rgba(8,12,22,0.66)', '#ffd633', 2);
  g.fillStyle = '#ffd633';
  g.font = PIX_FONT(10, 900);
  g.textAlign = 'center';
  g.fillText('RODINA', x + w / 2, y + 14);
  const rows = [...PLAYERS].sort((a, b) => (family[b.id]?.kills ?? 0) - (family[a.id]?.kills ?? 0));
  rows.forEach((p, i) => {
    const ry = y + 34 + i * 20;
    if (p.id === settings.player) {
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.fillRect(x + 4, ry - 9, w - 8, 18);
    }
    g.textAlign = 'left';
    g.fillStyle = p.color;
    g.font = PIX_FONT(9, 900);
    g.fillText(`${i + 1}. ${p.name}`, x + 8, ry);
    g.textAlign = 'right';
    g.fillStyle = '#fff';
    g.fillText(String(family[p.id]?.kills ?? 0), x + w - 44, ry);
    g.fillStyle = '#ffd633';
    g.font = PIX_FONT(8, 900);
    g.fillText(`★${family[p.id]?.score ?? 0}`, x + w - 6, ry);
  });
  g.textAlign = 'center';
}

function drawMenu(): void {
  const g = menu.g, W = menu.canvas.width, H = menu.canvas.height;
  const over = game.state === 'over';
  g.clearRect(0, 0, W, H);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // titulek
  // na začátku a po hře je vedle titulku tlačítko STATISTIKA (jen cíleným kliknutím paprskem / myší)
  const statsBtn = over || tutorialStep === 0 || statsOpen;
  const tx0 = 82, tx1 = statsBtn ? W - 122 : W - 40; // vlevo je ⟳ UPDATE
  pixelCard(g, tx0, 4, tx1 - tx0, 40, 'rgba(8,12,22,0.7)', '#ff8a2a', 2);
  g.fillStyle = '#ffb347';
  g.font = PIX_FONT(statsBtn ? 17 : 20, 900);
  g.fillText(statsOpen ? '🏆 RODINA' : over ? (game.won ? '★ VÍTĚZSTVÍ ★' : 'KONEC HRY') : '🔥 FIREBALL ŠTÍT', (tx0 + tx1) / 2, 25);
  if (statsOpen) {
    // velký přehled rodinné statistiky; zavírá se ZAVŘÍT nebo kteroukoli spouští
    drawFamilyBig(g, 10, 50, W - 20, H - 50 - 42);
    menu.buttons = [
      { id: 'stats', label: '🏆 STATISTIKA', color: '#ffd633', active: true, x: W - 116, y: 11, w: 94, h: 26 },
      { id: 'close', label: '✕ ZAVŘÍT', x: W / 2 - 65, y: H - 38, w: 130, h: 34 },
    ];
    padDemo.show([]);
    menu.drawButtons();
    drawVersion(g, W, H);
    return;
  }
  if (over) {
    // vlevo výsledek hry, vpravo rodinná statistika
    pixelCard(g, 24, 52, 150, 134, 'rgba(8,12,22,0.66)', '#3c4a66', 2);
    const pc = PLAYERS.find((p) => p.id === settings.player)!;
    g.fillStyle = pc.color;
    g.font = PIX_FONT(11, 900);
    g.fillText(pc.name, 99, 66);
    g.fillStyle = '#ffd633';
    g.font = PIX_FONT(17, 900);
    g.fillText(`SKÓRE ${game.score}`, 99, 88);
    g.fillStyle = '#fff';
    g.font = PIX_FONT(10, 900);
    g.fillText(`Sestřeleno: ${game.kills}`, 99, 110);
    g.font = PIX_FONT(9);
    g.fillText(`Level ${game.level}/${CFG.levels} · ${Math.floor(game.time / 60)}:${String(Math.floor(game.time % 60)).padStart(2, '0')}`, 99, 127);
    g.fillStyle = '#ffd633';
    g.font = PIX_FONT(10, 900);
    if (familyRecord) g.fillText('🏆 NOVÝ REKORD!', 99, 150);
    else g.fillText(`Tvůj rekord: ${family[settings.player]?.kills ?? 0}`, 99, 150);
    g.fillStyle = '#8fa2c0';
    g.font = PIX_FONT(8, 900);
    g.fillText(DIFF[game.diff].name, 99, 172);
    drawFamily(g, 182, 52, W - 206, 134);
  } else if (tutorialStep === 0) {
    // 1/5 – uvítání + kdo hraje (hráče vybereš ťuknutím, pravá spoušť = DÁL)
    pixelCard(g, 24, 52, W - 48, 134, 'rgba(8,12,22,0.66)', '#ffd633', 2);
    g.fillStyle = '#ffd633';
    g.font = PIX_FONT(13, 900);
    g.fillText('VÍTEJTE V NAŠÍ HŘE!', W / 2, 66);
    g.fillStyle = '#fff';
    g.font = PIX_FONT(10, 900);
    g.fillText('KDO HRAJE?', W / 2, 82);
    // pod tlačítky hráčů: jejich rekord (sestřelené příšery a skóre)
    playerButtonsGeom(W).forEach(({ p, x, w }) => {
      const best = family[p.id];
      drawKind(g, 'red', x + w / 2 - 12, 141, 5);
      g.fillStyle = '#fff';
      g.font = PIX_FONT(9, 900);
      g.textAlign = 'left';
      g.fillText(String(best?.kills ?? 0), x + w / 2 - 4, 142);
      g.textAlign = 'center';
      g.fillStyle = '#ffd633';
      g.font = PIX_FONT(8, 900);
      g.fillText(`★${best?.score ?? 0}`, x + w / 2, 158);
    });
    g.fillStyle = '#8fa2c0';
    g.font = PIX_FONT(8, 900);
    g.fillText('RODINNÁ STATISTIKA: nejvíc sestřelených příšer', W / 2, 176);
  } else if (tutorialStep === 1 || tutorialStep === 2) {
    // 2/4 pravá ruka, 3/4 levá ruka – vlevo se točí skutečný ovladač se svítící spouští
    const right = tutorialStep === 1;
    const col = right ? '#ff8a2a' : '#5fe3ff';
    pixelCard(g, 24, 52, W - 48, 134, 'rgba(8,12,22,0.66)', col, 2);
    g.fillStyle = col;
    g.font = PIX_FONT(14, 900);
    g.fillText(right ? 'PRAVÁ RUKA' : 'LEVÁ RUKA', W / 2, 68);
    // vpravo: co to dělá (obrázek)
    drawFireball(g, 268, 112, 22);
    g.fillStyle = '#fff';
    g.font = PIX_FONT(13, 900);
    g.fillText('OHEŇ!', 268, 152);
    g.font = PIX_FONT(18, 900);
    g.fillText('➜', 200, 112);
    // dole pod ovladačem: nebo pěst
    g.fillStyle = '#c9d6ee';
    g.font = PIX_FONT(9, 900);
    g.fillText('nebo', 86, 172);
    drawFist(g, 124, 172, 2, !right);
  } else if (tutorialStep === 3) {
    // 4/5 – tlačítka: X obtížnost (levý), A den/noc, B AR/VR (pravý)
    pixelCard(g, 24, 52, W - 48, 134, 'rgba(8,12,22,0.66)', '#ffd633', 2);
    g.fillStyle = '#ffd633';
    g.font = PIX_FONT(13, 900);
    g.fillText('TLAČÍTKA', W / 2, 68);
    const key = (x: number, y: number, k: string, text: string, color: string) => {
      g.fillStyle = '#ff3030';
      g.fillRect(x - 9, y - 9, 18, 18);
      g.fillStyle = '#fff';
      g.font = PIX_FONT(11, 900);
      g.fillText(k, x, y + 1);
      g.fillStyle = color;
      g.font = PIX_FONT(9, 900);
      g.fillText(text, x, y + 20);
    };
    key(46, 140, 'X', 'OBTÍŽNOST', DIFF[game.diff].color);
    key(104, 140, 'Y', '120°/360°', '#c9d6ee');
    key(W - 112, 140, 'A', '☀ DEN/☾ NOC', '#ffd633');
    key(W - 46, 140, 'B', 'AR/VR', '#5fe3ff');
    g.fillStyle = '#c9d6ee';
    g.font = PIX_FONT(8, 900);
    g.fillText('levý', 75, 92);
    g.fillText('pravý', W - 79, 92);
  } else {
    // 5/5 – co střílet
    pixelCard(g, 24, 52, W - 48, 134, 'rgba(8,12,22,0.66)', '#ffb347', 2);
    g.fillStyle = '#ffb347';
    g.font = PIX_FONT(13, 900);
    g.fillText('CO STŘÍLET?', W / 2, 68);
    if (game.ultimate) {
      // ULTIMATE: hůlky svítí všemi barvami = všechny příšery
      KINDS.forEach((k, i) => drawGem(g, 74 + i * 18, 112, 9, KIND_INFO[k].css));
      g.fillStyle = '#fff';
      g.font = PIX_FONT(18, 900);
      g.fillText('=', 128, 112);
      KINDS.forEach((k, i) => drawKind(g, k, 162 + i * 34, 114, 12));
      drawFireball(g, 275, 112, 10);
      g.fillStyle = '#3ce07a';
      g.font = PIX_FONT(22, 900);
      g.fillText('✔', 306, 112);
      g.fillStyle = DIFF.ultimate.color;
      g.font = PIX_FONT(10, 900);
      g.fillText('ULTIMATE: MUSÍŠ STŘÍLET VŠECHNO!', W / 2, 150);
    } else {
      // krystal hůlky svítí barvou → střílej příšery stejné barvy
      drawGem(g, 92, 112, 14, KIND_INFO.red.css);
      g.fillStyle = '#fff';
      g.font = PIX_FONT(18, 900);
      g.fillText('=', 140, 112);
      drawKind(g, 'red', 185, 114, 16);
      drawFireball(g, 245, 112, 11);
      g.fillStyle = '#3ce07a';
      g.font = PIX_FONT(22, 900);
      g.fillText('✔', 290, 112);
      g.fillStyle = '#fff';
      g.font = PIX_FONT(10, 900);
      g.fillText('Střílej barvu, kterou svítí hůlky!', W / 2, 150);
    }
    g.fillStyle = '#ffd633';
    g.font = PIX_FONT(9);
    g.fillText(`Rekord: ${game.best}`, W / 2, 172);
  }
  const xr = renderer.xr.isPresenting;
  const bw = xr ? 110 : 130, bh = 40, by = H - bh - 10, gap = 8;
  const main = over || tutorialStep >= TUTORIAL_LAST
    ? { id: 'start', label: over ? '▶ ZNOVU' : '▶ START' }
    : { id: 'next', label: '▶ DÁL' };
  const row: { id: string; label: string; color?: string }[] = [];
  if (!over && tutorialStep > 0) row.push({ id: 'back', label: '◀ ZPĚT', color: '#8fa2c0' });
  row.push(main);
  if (xr) row.push({ id: 'exit', label: '✕ KONEC', color: '#8fa2c0' });
  const x0 = W / 2 - (row.length * bw + (row.length - 1) * gap) / 2;
  menu.buttons = row.map((b, i) => ({ ...b, x: x0 + i * (bw + gap), y: by, w: bw, h: bh }));
  if (statsBtn) menu.buttons.push({ id: 'stats', label: '🏆 STATISTIKA', color: '#ffd633', x: W - 116, y: 11, w: 94, h: 26 });
  if (!over && tutorialStep === 0) {
    for (const { p, x, w } of playerButtonsGeom(W)) {
      menu.buttons.push({ id: `p:${p.id}`, label: p.name, color: p.color, active: settings.player === p.id, x, y: 93, w, h: 26 });
    }
  }
  if (!over) {
    g.fillStyle = '#8fa2c0';
    g.font = PIX_FONT(8, 900);
    g.fillText(`${tutorialStep + 1} / ${TUTORIAL_LAST + 1}`, W / 2, by - 6);
  }
  if (over || tutorialStep === 0 || tutorialStep === TUTORIAL_LAST) padDemo.show([]);
  else if (tutorialStep === 1) padDemo.show(['right']);
  else if (tutorialStep === 2) padDemo.show(['left']);
  else padDemo.show(['left', 'right'], ['x_button', 'y_button', 'a_button', 'b_button']);
  // ovladač vlevo na kartě (ruce), u tlačítek uprostřed karty
  padDemo.position.set(tutorialStep === 3 ? 0 : -0.25, tutorialStep === 3 ? 0.1 : 0.05, 0.12);
  menu.drawButtons();
  drawVersion(g, W, H);
}
/** Číslo verze vpravo dole na kartě menu. */
function drawVersion(g: CanvasRenderingContext2D, W: number, H: number): void {
  g.textAlign = 'right';
  g.textBaseline = 'bottom';
  g.font = PIX_FONT(7, 700);
  g.fillStyle = 'rgba(143,162,192,0.8)';
  g.fillText(VERSION, W - 6, H - 2);
  menu.tex.needsUpdate = true;
}

let menuShownAt = 0;
/** Hlavní tlačítko menu: DÁL, START nebo ZNOVU. */
const backMenuButton = () => menu.buttons.find((b) => b.id === 'back' || b.id === 'close')?.id ?? null;
const mainMenuButton = () => menu.buttons.find((b) => b.id === 'next' || b.id === 'start' || b.id === 'close')?.id ?? null;
function showMenu(): void {
  menu.visible = true;
  menuShownAt = performance.now();
  stats.visible = false;
  placeMenuPending = true;
  drawMenu();
  drawMenuUpdate();
}

function headPose(): { pos: THREE.Vector3; yaw: number } {
  const pos = camera.getWorldPosition(new THREE.Vector3());
  const d = camera.getWorldDirection(new THREE.Vector3());
  return { pos, yaw: Math.atan2(-d.x, -d.z) };
}

let placeMenuPending = true;
function placeMenu(): void {
  const { pos, yaw } = headPose();
  const s = menuScale();
  menu.scale.setScalar(s);
  if (renderer.xr.isPresenting) {
    // velké okno v prostoru: spodní hrana kousek nad podlahou, natočené k hlavě
    const dist = 2.3 + (statsOpen ? 0.4 : 0);
    const h = 0.92 * s;
    const y = 0.3 + h / 2;
    menu.position.set(pos.x - Math.sin(yaw) * dist, y, pos.z - Math.cos(yaw) * dist);
    menu.lookAt(pos.x, pos.y, pos.z);
    // ukázkové příšerky poletují nad oknem
    if (game.state === 'menu') game.showcase(new THREE.Vector3(pos.x, 0.3 + h + 0.3 + 0.62, pos.z), yaw, dist + 0.3);
    placeBar(pos, yaw);
  } else {
    // okno prohlížeče: menu se vejde na šířku i mezi horní lištu a nápovědu (úzké / nízké okno → dál)
    const top = document.querySelector('.bar')?.getBoundingClientRect().bottom ?? 0;
    const helpEl = document.querySelector('.help');
    const bottom = helpEl && getComputedStyle(helpEl).visibility !== 'hidden' ? innerHeight - helpEl.getBoundingClientRect().top : 0;
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), tanH = tanV * camera.aspect;
    const freeH = Math.max(0.3, (innerHeight - top - bottom - 16) / innerHeight); // volná část výšky okna
    const w = 1.3 * s, h = 0.92 * s;
    const dist = Math.max(1.7, (w / 2) * 1.06 / tanH, (h / 2) * 1.04 / (tanV * freeH));
    // střed menu do středu volného pásu mezi lištami
    const cy = 1 - ((top + (innerHeight - bottom)) / 2 / innerHeight) * 2; // NDC (−1 … 1)
    const y = pos.y + 0.02 + cy * tanV * dist;
    menu.position.set(pos.x - Math.sin(yaw) * dist, y, pos.z - Math.cos(yaw) * dist);
    menu.lookAt(pos.x, y, pos.z);
    if (game.state === 'menu') game.showcase(pos, yaw, dist + 0.9);
  }
  placeMenuPending = false;
}

/**
 * Servisní lišta a EXIT VR v brýlích: leží napevno na zemi pod hráčem (nepřipnuté k pohledu).
 * Horní hrana textu míří od hráče → čte se při pohledu dolů.
 */
function placeBar(pos: THREE.Vector3, yaw: number): void {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  for (const [panel, dist] of [[bar, 0.62], [exitPanel, 0.2]] as const) {
    panel.rotation.order = 'YXZ';
    panel.rotation.set(-Math.PI / 2, yaw, 0);
    panel.position.set(pos.x + fx * dist, 0.015, pos.z + fz * dist);
  }
}

function startGame(): void {
  sfx.unlock();
  sfx.click();
  menu.visible = false;
  stats.visible = true;
  for (const side of SIDES) Object.assign(guns[side], newGun());
  game.frontYaw = headPose().yaw;
  game.enemyCount = settings.count;
  game.start(worldMode, settings.startLevel);
  // střed hrací zóny = kde hráč stojí při startu
  const { pos } = headPose();
  zone.center.set(pos.x, 0, pos.z);
  zone.state = 'in';
}

/**
 * Hranice hrací zóny (jen v brýlích): kdo během hry odejde dál než OUT od místa startu, tomu se hra zastaví
 * a přepne do průhledu (vidí skutečný pokoj, VR svět zmizí). Na zemi svítí zelený kruh = kam se vrátit.
 * Po návratu do kruhu (IN) odpočet 3-2-1 a hra pokračuje v původním režimu.
 */
const ZONE_OUT = 0.8, ZONE_IN = 0.35;
const zone = {
  center: new THREE.Vector3(),
  state: 'in' as 'in' | 'out' | 'count',
  mode: 'vr' as WorldMode, // režim před pauzou
  countT: 0,
};
const zoneRing = new THREE.Mesh(
  new THREE.RingGeometry(ZONE_IN - 0.06, ZONE_IN, 40).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x3ce07a, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, toneMapped: false }),
);
zoneRing.renderOrder = 95;
zoneRing.visible = false;
scene.add(zoneRing);
/** Hra stojí (mimo zónu nebo během odpočtu návratu). */
const zonePaused = () => zone.state !== 'in';
function updateZone(dt: number, xr: boolean): void {
  if (!xr || game.state !== 'play') {
    if (zone.state !== 'in') { zone.state = 'in'; zoneRing.visible = false; }
    return;
  }
  const { pos } = headPose();
  const d = Math.hypot(pos.x - zone.center.x, pos.z - zone.center.z);
  if (zone.state === 'in' && d > ZONE_OUT) {
    zone.state = 'out';
    zone.mode = worldMode;
    for (const side of SIDES) triggerUp(side);
    if (renderer.xr.getEnvironmentBlendMode() === 'alpha-blend') setWorld('ar'); // průhled do skutečného pokoje
    sfx.empty();
    pulse('left', 0.8, 120); pulse('right', 0.8, 120);
  }
  if (zone.state === 'out') {
    zoneRing.visible = true;
    zoneRing.position.set(zone.center.x, 0.02, zone.center.z);
    zoneRing.material.opacity = 0.55 + 0.4 * Math.sin(performance.now() / 160);
    if (bannerT < 0.3) showBanner('PAUZA', 'VRAŤ SE DO ZELENÉHO KRUHU', '#3ce07a');
    if (d < ZONE_IN) { zone.state = 'count'; zone.countT = 3; showBanner('3', 'POKRAČUJEME…', '#ffffff'); sfx.count(); }
  } else if (zone.state === 'count') {
    if (d > ZONE_OUT) { zone.state = 'out'; return; } // zase odešel
    const before = Math.ceil(zone.countT);
    zone.countT -= dt;
    const now = Math.ceil(zone.countT);
    if (now !== before && now > 0) { showBanner(String(now), 'POKRAČUJEME…', '#ffffff'); sfx.count(); }
    if (zone.countT <= 0) {
      zone.state = 'in';
      zoneRing.visible = false;
      setWorld(zone.mode);
      showBanner('HRAJ!', '', '#ffb347');
      sfx.go();
    }
  }
}

// ------------------------------------------------------- lišta připnutá k pohledu

/** Servisní lišta (jen v brýlích): vypadá stejně jako HTML lišta v prohlížeči, leží na zemi – viz placeBar(). */
const BAR_W = 1.3, BAR_XR_H = 0.4;
const bar = new Panel(BAR_W, BAR_XR_H, 1300); // 1 px = 1 mm
bar.visible = false;
scene.add(bar);
/** Tlačítko EXIT VR – na zemi přímo pod hráčem. */
const exitPanel = new Panel(0.4, 0.14, 400);
exitPanel.visible = false;
scene.add(exitPanel);
function drawExit(): void {
  const g = exitPanel.g, W = exitPanel.canvas.width, H = exitPanel.canvas.height;
  g.clearRect(0, 0, W, H);
  exitPanel.buttons = [{ id: 'exit', label: '✕ EXIT VR', x: 0, y: 0, w: W, h: H }];
  htmlButton(g, 4, 4, W - 8, H - 8, '✕ EXIT VR', { bg: '#ff3347', border: '#ffb0b8', color: '#fff', hover: exitPanel.hover === 'exit', font: 44 });
  exitPanel.tex.needsUpdate = true;
}

/** Rodinná statistika – tlačítko 🏆 v servisní liště. V brýlích velké okno v prostoru nad podlahou, na počítači pod lištou. */
const FAMILY_H = 0.17;
const FAMILY_XR_SCALE = 5.5;
const familyPanel = new Panel(0.26, FAMILY_H, 200);
familyPanel.visible = false;
camera.add(familyPanel);
function toggleFamily(show = !familyPanel.visible): void {
  familyPanel.visible = show;
  if (show && renderer.xr.isPresenting) {
    const { pos, yaw } = headPose();
    const dist = 2.2, h = FAMILY_H * FAMILY_XR_SCALE;
    scene.add(familyPanel);
    familyPanel.scale.setScalar(FAMILY_XR_SCALE);
    familyPanel.position.set(pos.x - Math.sin(yaw) * dist, 0.3 + h / 2, pos.z - Math.cos(yaw) * dist);
    familyPanel.lookAt(pos);
  } else if (show && familyPanel.parent !== camera) {
    camera.add(familyPanel);
    layoutHud();
  }
  if (show) {
    const g = familyPanel.g;
    g.clearRect(0, 0, familyPanel.canvas.width, familyPanel.canvas.height);
    drawFamily(g, 0, 0, familyPanel.canvas.width, familyPanel.canvas.height);
    familyPanel.tex.needsUpdate = true;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-family]')) b.classList.toggle('primary', show);
  drawBar();
}

function layoutHud(): void {
  if (renderer.xr.isPresenting) {
    // k pohledu je připnutý jen pruh HP / náboje / level – kousek nad středem výhledu
    stats.scale.setScalar(1);
    stats.position.set(0, 0.17, -0.86);
    stats.rotation.x = -0.2; // natočený k očím
  } else {
    // náhled: přesně pod HTML lištou a stejně široká jako ona
    const top = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.9;
    const k = (top * 2) / innerHeight; // metry na pixel ve vzdálenosti 0,9 m
    const r = document.querySelector('.bar')?.getBoundingClientRect();
    const w = r ? r.width * k : STATS_W;
    const sc = w / STATS_W;
    stats.scale.setScalar(sc);
    stats.position.set(0, top - ((r?.bottom ?? 60) + 4) * k - (STATS_H * sc) / 2, -0.9);
    stats.rotation.x = 0;
    familyPanel.scale.setScalar(sc);
    familyPanel.position.set(0, top - ((r?.bottom ?? 60) + 4) * k - (STATS_H + 0.01 + FAMILY_H / 2) * sc, -0.9);
    familyPanel.rotation.x = 0;
  }
}
layoutHud();
addEventListener('resize', layoutHud);
addEventListener('load', layoutHud);
void document.fonts?.ready.then(layoutHud);
setTimeout(layoutHud, 800);
/** Tlačítko ve stylu HTML lišty (.bar button): ostré rohy, rámeček 2 px, vnitřní stín, Courier New tučně. */
interface HtmlBtnStyle { bg?: string; border?: string; color?: string; hover?: boolean; font?: number }
function htmlButton(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string, st: HtmlBtnStyle = {}): void {
  const k = 2; // 1 CSS px = 2 px plátna
  const primary = !!st.bg;
  if (st.bg === 'tri') {
    ['#3a9dff', '#ff3347', '#33ff77'].forEach((c, i) => { g.fillStyle = c; g.fillRect(x + (w * i) / 3, y, w / 3 + 1, h); });
  } else {
    g.fillStyle = st.bg ?? 'rgba(8,12,22,0.55)';
    g.fillRect(x, y, w, h);
  }
  // vnitřní stín: světlo vlevo nahoře, tma vpravo dole
  g.fillStyle = 'rgba(255,255,255,0.12)';
  if (!primary) { g.fillRect(x, y, w, 2 * k); g.fillRect(x, y, 2 * k, h); } else { g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(x, y, w, k); g.fillRect(x, y, k, h); }
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.fillRect(x, y + h - 2 * k, w, 2 * k);
  g.fillRect(x + w - 2 * k, y, 2 * k, h);
  g.strokeStyle = st.hover ? '#ffffff' : st.border ?? '#3c4a66';
  g.lineWidth = (st.hover ? 3 : 2) * k;
  g.strokeRect(x + g.lineWidth / 2, y + g.lineWidth / 2, w - g.lineWidth, h - g.lineWidth);
  g.font = PIX_FONT(st.font ?? 26, 900);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const color = st.color ?? (primary ? '#111' : '#fff');
  if (color !== '#111') { g.fillStyle = '#000'; g.fillText(label, x + w / 2 + k, y + h / 2 + k); }
  g.fillStyle = color;
  g.fillText(label, x + w / 2, y + h / 2);
}

/** Barvy aktivních tlačítek – stejné jako CSS .bar button.primary v index.html. */
const DIFF_CSS: Record<Difficulty, HtmlBtnStyle> = {
  easy: { bg: '#3ce07a', border: '#b8ffd0' },
  normal: { bg: '#ffd633', border: '#fff3a0' },
  hard: { bg: '#ff8a2a', border: '#ffd29a' },
  hardcore: { bg: '#ff3347', border: '#ffb0b8', color: '#fff' },
  ultimate: { bg: 'tri', border: '#e6c8ff', color: '#fff' }, // modrá | červená | zelená jako v CSS
};
const PRIMARY: HtmlBtnStyle = { bg: '#ff8a2a', border: '#ffd29a' };

function drawBar(): void {
  const g = bar.g, W = bar.canvas.width, H = bar.canvas.height;
  g.clearRect(0, 0, W, H);
  const tm = world.timeMode;
  const canAR = renderer.xr.isPresenting && renderer.xr.getEnvironmentBlendMode() === 'alpha-blend';
  type Item = { id: string; label: string; st?: HtmlBtnStyle } | 'sep' | 'title';
  const on = (active: boolean, st: HtmlBtnStyle = PRIMARY) => (active ? st : undefined);
  // stejné skupiny a texty jako HTML lišta v prohlížeči, jen rozdělené do 3 řádků (ať jsou na zemi čitelné)
  const rows: Item[][] = [
    ['title', 'sep',
      ...(canAR ? [{ id: 'ar', label: 'AR (bez nebe)', st: on(worldMode === 'ar') }] : []),
      { id: 'vr', label: 'VR svět (sloup)', st: on(worldMode === 'vr') }, 'sep',
      { id: 'update', label: '⟳ Update' },
      { id: 'music', label: '♪ Hudba', st: on(settings.music) }],
    [{ id: 'day', label: '☀ Den', st: on(tm === 'day', { bg: '#ffd633', border: '#fff3a0' }) },
      { id: 'night', label: '☾ Noc', st: on(tm === 'night', { bg: '#ffd633', border: '#fff3a0' }) },
      { id: 'cycle', label: '⟳ Změna', st: on(tm === 'cycle', { bg: '#ffd633', border: '#fff3a0' }) }, 'sep',
      { id: 'count', label: `👾 Příšer ×${String(settings.count).replace('.', ',')}` },
      { id: 'startlv', label: `▶ Start LV ${settings.startLevel}` }, 'sep',
      { id: 'family', label: '🏆 Rodina', st: on(familyPanel.visible) }],
    [{ id: 'arc:120', label: '◠ 120°', st: on(game.arc === 120) },
      { id: 'arc:360', label: '◯ 360°', st: on(game.arc === 360) }, 'sep',
      ...DIFFICULTIES.map((d) => ({ id: `diff:${d}`, label: DIFF[d].name, st: on(game.diff === d, DIFF_CSS[d]) }))],
  ];
  // podklad lišty: tmavý, oranžový rámeček 2 px + tmavý obrys a stín (jako .bar)
  const k = 2, pad = 8 * k;
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(4 * k, 4 * k, W - 4 * k, H - 4 * k);
  g.fillStyle = 'rgba(8,12,22,0.9)';
  g.fillRect(0, 0, W - 4 * k, H - 4 * k);
  g.strokeStyle = '#ff8a2a';
  g.lineWidth = 2 * k;
  g.strokeRect(2 * k + k, 2 * k + k, W - 4 * k - 6 * k, H - 4 * k - 6 * k);
  const innerW = W - 4 * k - pad * 2, rowH = (H - 4 * k - pad * 2) / rows.length;
  const gap = 6 * k, padX = 9 * k, btnH = rowH - 6 * k, font = 26;
  bar.buttons = [];
  rows.forEach((row, r) => {
    g.font = PIX_FONT(font, 900);
    const widths = row.map((it) => it === 'sep' ? 2 * k
      : it === 'title' ? (g.font = PIX_FONT(30, 900), g.measureText('🔥 FIREBALL ŠTÍT').width + 4 * k + (g.font = PIX_FONT(18, 700), g.measureText(VERSION).width + 8 * k))
      : (g.font = PIX_FONT(font, 900), g.measureText(it.label.toUpperCase()).width + padX * 2));
    const total = widths.reduce((a, b) => a + b, 0) + gap * (row.length - 1);
    const sc = Math.min(1, innerW / total); // kdyby se řádek nevešel, tlačítka se rovnoměrně zúží
    let x = 2 * k + pad + (innerW - total * sc) / 2;
    const y = 2 * k + pad + r * rowH + (rowH - btnH) / 2;
    row.forEach((it, i) => {
      const w = widths[i] * sc;
      if (it === 'sep') { g.fillStyle = '#3c4a66'; g.fillRect(x, y + btnH * 0.15, w, btnH * 0.7); }
      else if (it === 'title') {
        g.font = PIX_FONT(30, 900);
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillStyle = '#000';
        g.fillText('🔥 FIREBALL ŠTÍT', x + 2 * k, y + btnH / 2 + 2 * k);
        g.fillStyle = '#ffb347';
        g.fillText('🔥 FIREBALL ŠTÍT', x, y + btnH / 2);
        const tw = g.measureText('🔥 FIREBALL ŠTÍT').width;
        g.font = PIX_FONT(18, 700);
        g.fillStyle = '#8fa2c0';
        g.fillText(VERSION, x + tw + 8 * k, y + btnH / 2 + 2);
      } else {
        const st = it.id === 'update' && updateReady && blinkOn() ? { bg: '#3ce07a', border: '#b8ffd0' } : it.st;
        const label = it.id === 'update' && updateReady ? '⟳ Nová verze!' : it.label;
        htmlButton(g, x, y, w, btnH, label.toUpperCase(), { ...st, hover: bar.hover === it.id, font: Math.round(font * Math.min(1, sc + 0.05)) });
        bar.buttons.push({ id: it.id, label: it.label, x, y, w, h: btnH });
      }
      x += w + gap * sc;
    });
  });
  bar.tex.needsUpdate = true;
}

function uiAction(id: string | null): boolean {
  if (!id) return false;
  sfx.unlock();
  sfx.click();
  if (statsOpen && (id === 'close' || id === 'next' || id === 'back' || id === 'start' || id === 'stats')) {
    setStatsOpen(false); // přehled zavře ZAVŘÍT i kterákoli spoušť
    return true;
  }
  if (id === 'stats') { setStatsOpen(true); return true; }
  if (id === 'start') startGame();
  if (id.startsWith('p:')) {
    // výběr hráče rovnou posune tutoriál dál
    settings.player = id.slice(2) as PlayerId;
    saveSettings();
    tutorialStep = 1;
    drawMenu();
  }
  if (id === 'next' || id === 'back') { tutorialStep = THREE.MathUtils.clamp(tutorialStep + (id === 'next' ? 1 : -1), 0, TUTORIAL_LAST); drawMenu(); }
  if (id === 'exit') void renderer.xr.getSession()?.end();
  if (id === 'update') void updateGame();
  if (id === 'later') updateDismissed = true;
  if (id === 'music') setMusic(!settings.music);
  if (id === 'day' || id === 'night' || id === 'cycle') setTimeMode(id);
  if (id === 'ar' || id === 'vr') {
    setWorld(id);
    settings.world = id;
    saveSettings();
    if (!renderer.xr.isPresenting) previewMode = id;
  }
  if (id === 'arc') setArc(game.arc === 120 ? 360 : 120);
  if (id.startsWith('arc:')) setArc(Number(id.slice(4)) as SpawnArc);
  if (id.startsWith('diff:')) setDifficulty(id.slice(5) as Difficulty);
  if (id === 'time') {
    const order: TimeMode[] = ['day', 'night', 'cycle'];
    setTimeMode(order[(order.indexOf(world.timeMode) + 1) % order.length]);
  }
  if (id === 'count') setCount(COUNTS[(COUNTS.indexOf(settings.count) + 1) % COUNTS.length]);
  if (id === 'startlv') setStartLevel((settings.startLevel % CFG.levels) + 1);
  if (id === 'family') toggleFamily();
  if (id === 'diff') setDifficulty(DIFFICULTIES[(DIFFICULTIES.indexOf(game.diff) + 1) % DIFFICULTIES.length]);
  return true;
}

function setTimeMode(m: TimeMode): void {
  world.setTimeMode(m);
  settings.time = m;
  saveSettings();
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-time]')) b.classList.toggle('primary', b.dataset.time === m);
  drawBar();
}

/** Počet příšer (násobek) – platí hned, i během hry. */
function setCount(c: number): void {
  settings.count = c;
  game.enemyCount = c;
  saveSettings();
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-count]')) b.textContent = `👾 Příšer ×${String(c).replace('.', ',')}`;
  drawBar();
}

/** Od kterého levelu začíná nová hra (ať se nemusí pokaždé hrát od jedničky). */
function setStartLevel(n: number): void {
  settings.startLevel = n;
  saveSettings();
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-startlv]')) b.textContent = `▶ Start LV ${n}`;
  drawBar();
  if (menu.visible) drawMenu();
}

function setArc(a: SpawnArc): void {
  game.arc = a;
  settings.arc = a;
  saveSettings();
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-arc]')) b.classList.toggle('primary', Number(b.dataset.arc) === a);
  drawBar();
}

function setDifficulty(d: Difficulty): void {
  game.setDifficulty(d);
  settings.diff = d;
  saveSettings();
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-diff]')) b.classList.toggle('primary', b.dataset.diff === d);
  drawBar();
  if (menu.visible) drawMenu();
}

// --------------------------------------------------------------- režimy

/**
 * Nastavení hry – uložené trvale v úložišti aplikace (localStorage = soubor v profilu prohlížeče
 * / nainstalované aplikace). Přežije zavření hry i restart brýlí; smaže se jen smazáním dat webu
 * nebo odinstalací. Výchozí: 120°, lehká, střídání dne a noci, VR svět.
 */
type Settings = { time: TimeMode; diff: Difficulty; arc: SpawnArc; world: WorldMode; player: PlayerId; count: number; startLevel: number; music: boolean };
/** Násobky počtu příšer, které jde nastavit. */
const COUNTS = [1, 1.5, 2, 3];
const SETTINGS_KEY = 'fireball-settings';
function loadSettings(): Settings {
  const def: Settings = { time: 'cycle', diff: 'easy', arc: 120, world: 'vr', player: 'adam', count: 1, startLevel: 1, music: true };
  let saved: Partial<Settings> = {};
  try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>; } catch { /* poškozený záznam → výchozí */ }
  // starší verze ukládaly každou volbu zvlášť
  const old = (k: string) => localStorage.getItem(`fireball-${k}`) ?? undefined;
  const time = saved.time ?? (old('time') as TimeMode | undefined);
  const diff = saved.diff ?? (old('diff') as Difficulty | undefined);
  const arc = saved.arc ?? (old('arc') ? (Number(old('arc')) as SpawnArc) : undefined);
  return {
    time: time && ['day', 'night', 'cycle'].includes(time) ? time : def.time,
    diff: diff && DIFFICULTIES.includes(diff) ? diff : def.diff,
    arc: arc === 120 || arc === 360 ? arc : def.arc,
    world: saved.world === 'ar' || saved.world === 'vr' ? saved.world : def.world,
    player: PLAYERS.some((p) => p.id === saved.player) ? (saved.player as PlayerId) : def.player,
    count: COUNTS.includes(saved.count ?? 0) ? saved.count! : def.count,
    startLevel: Number.isInteger(saved.startLevel) && saved.startLevel! >= 1 && saved.startLevel! <= CFG.levels ? saved.startLevel! : def.startLevel,
    music: saved.music !== false,
  };
}
const settings = loadSettings();
music.enabled = settings.music;
/** ♪ Hudba zap / vyp (uloží se). */
function setMusic(on: boolean): void {
  settings.music = on;
  saveSettings();
  music.setEnabled(on);
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-music]')) b.classList.toggle('primary', on);
  drawBar();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-music]')) {
  b.classList.toggle('primary', settings.music);
  b.onclick = () => { sfx.unlock(); sfx.click(); setMusic(!settings.music); b.blur(); };
}
function saveSettings(): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* úložiště nedostupné */ }
}

/** Rodinná statistika: nejlepší výsledek každého hráče (nejvíc sestřelených příšer, nejvyšší skóre, level). */
type FamilyBest = { kills: number; score: number; level: number; games?: number };
const FAMILY_KEY = 'fireball-family';
const family: Partial<Record<PlayerId, FamilyBest>> = (() => {
  try { return JSON.parse(localStorage.getItem(FAMILY_KEY) ?? '{}') as Partial<Record<PlayerId, FamilyBest>>; } catch { return {}; }
})();
/** Zapíše výsledek dohrané hry; vrací true, když hráč překonal svůj rekord (sestřelených). */
function recordFamily(): boolean {
  const cur = family[settings.player] ?? { kills: 0, score: 0, level: 0 };
  const better = game.kills > cur.kills;
  family[settings.player] = {
    kills: Math.max(cur.kills, game.kills),
    score: Math.max(cur.score, game.score),
    level: Math.max(cur.level, game.won ? CFG.levels : game.level),
    games: (cur.games ?? 0) + 1,
  };
  try { localStorage.setItem(FAMILY_KEY, JSON.stringify(family)); } catch { /* úložiště nedostupné */ }
  return better;
}
let familyRecord = false;

let worldMode: WorldMode = 'vr';
function setWorld(mode: WorldMode): void {
  worldMode = mode;
  world.setMode(mode);
  game.setMode(mode);
  // náhled AR na počítači: tmavé „pokojové“ pozadí místo passthrough
  scene.background = mode === 'ar' && !renderer.xr.isPresenting ? new THREE.Color(0x2b2f36) : null;
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-preview]')) b.classList.toggle('primary', b.dataset.preview === mode);
  drawBar();
}
setWorld(settings.world);
setTimeMode(settings.time);
setArc(settings.arc);
setDifficulty(settings.diff);
setCount(settings.count);
setStartLevel(settings.startLevel);

// --------------------------------------------------------- ovladače (XR)

interface Hand {
  ray: THREE.Group;
  grip: THREE.Group;
  line: THREE.Line;
  source: XRInputSource | null;
  /** Tento stisk spouště patřil tlačítku (UI), ne hře. */
  ui: boolean;
  /** Sledování rukou: kostra ruky a stav pěsti. */
  handSpace: THREE.XRHandSpace;
  fist: boolean;
  /**
   * Kotva pro hůlku / štít. U ovladače = grip; u holých rukou three.js grip nepočítá (zůstane skrytý),
   * proto ji stavíme z dlaně (kloub ruky) a směru paprsku – viz updateAnchors().
   */
  anchor: THREE.Group;
}
const hands: Hand[] = [];
const handFactory = new XRHandModelFactory();
const handModels: THREE.Object3D[] = [];

/**
 * Pěst z kostry ruky, nezávisle na velikosti ruky (děti i dospělí): pro 4 prsty poměr
 * vzdálenost špičky od zápěstí / vzdálenost kloubu prstu od zápěstí. Natažený prst ~1,9, sevřený ~1,0–1,2.
 * Pěst = aspoň 3 prsty pod prahem. Hystereze, ať pěst „necvaká“. null = ruka se nesleduje.
 */
const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;
function detectFist(h: Hand): boolean | null {
  const j = h.handSpace.joints;
  const wrist = j['wrist'];
  if (!h.source?.hand || !wrist?.visible) return null;
  const limit = h.fist ? 1.5 : 1.35;
  let curled = 0, n = 0;
  for (const f of FINGERS) {
    const tip = j[`${f}-finger-tip`], base = j[`${f}-finger-phalanx-proximal`];
    if (!tip?.visible || !base?.visible) continue;
    const ratio = tip.position.distanceTo(wrist.position) / Math.max(0.01, base.position.distanceTo(wrist.position));
    n++;
    if (ratio < limit) curled++;
  }
  if (n < 3) return null;
  return curled >= 3;
}
const raycaster = new THREE.Raycaster();
const tmpM = new THREE.Matrix4();

function aimRay(h: Hand): void {
  tmpM.identity().extractRotation(h.ray.matrixWorld);
  raycaster.ray.origin.setFromMatrixPosition(h.ray.matrixWorld);
  raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tmpM);
}
/** Tlačítko pod paprskem (menu nebo připnutá lišta). */
function uiUnder(): { panel: Panel; id: string } | null {
  for (const panel of [updatePop, bar, exitPanel, menuUpdate, menu]) {
    if (!panel.visible || (panel === menuUpdate && !menu.visible)) continue;
    const id = panel.buttonAt(raycaster.intersectObject(panel, false)[0]?.uv);
    if (id) return { panel, id };
  }
  return null;
}

for (let i = 0; i < 2; i++) {
  const ray = renderer.xr.getController(i);
  const grip = renderer.xr.getControllerGrip(i);
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
    new THREE.LineBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.7, toneMapped: false }),
  );
  line.scale.z = 3;
  ray.add(line);
  const handSpace = renderer.xr.getHand(i);
  const handModel = handFactory.createHandModel(handSpace, 'spheres');
  handModels.push(handModel);
  handSpace.add(handModel);
  scene.add(handSpace);
  const anchor = new THREE.Group();
  anchor.matrixAutoUpdate = false;
  anchor.visible = false;
  scene.add(anchor);
  const hand: Hand = { ray, grip, line, source: null, ui: false, handSpace, fist: false, anchor };
  ray.addEventListener('connected', (e) => {
    hand.source = (e as unknown as { data: XRInputSource }).data;
    attachHands();
  });
  ray.addEventListener('disconnected', () => { hand.source = null; hand.fist = false; attachHands(); });
  // ovladač: spoušť; holé ruce: jen pěst (štípnutí se ignoruje, ať se pěst a štípnutí nepletou) – viz smyčka
  ray.addEventListener('selectstart', () => { if (!hand.source?.hand) pressStart(hand); });
  ray.addEventListener('selectend', () => { if (!hand.source?.hand) pressEnd(hand); });
  scene.add(ray, grip);
  hands.push(hand);
}

/**
 * Stisk spouště / sevření pěsti: tlačítko pod paprskem → klik; v tutoriálu pravá = DÁL / START, levá = ZPĚT;
 * po konci hry pravá až po 1 s (ať se nespustí omylem); ve hře obě ruce střílí, každá ze své hůlky.
 */
function pressStart(hand: Hand): void {
  sfx.unlock();
  aimRay(hand);
  hand.ui = uiAction(uiUnder()?.id ?? null);
  if (!hand.ui && game.state === 'menu' && menu.visible) {
    hand.ui = uiAction(isShieldHand(hand) ? backMenuButton() : mainMenuButton());
  } else if (!hand.ui && game.state === 'over' && menu.visible && !isShieldHand(hand) && performance.now() - menuShownAt > 1000) {
    hand.ui = uiAction(mainMenuButton());
  }
  if (hand.ui || game.state !== 'play') return;
  triggerDown(sideOf(hand), hand);
}
function pressEnd(hand: Hand): void {
  const ui = hand.ui;
  hand.ui = false;
  if (ui) return;
  const side = sideOf(hand);
  if (guns[side].hand === hand) triggerUp(side);
}

const byHand = (h: XRHandedness) => hands.find((x) => x.source?.handedness === h);
const isShieldHand = (h: Hand) => h.source?.handedness === 'left'; // levá ruka (v menu = ZPĚT)
const sideOf = (h: Hand): Side => (h.source?.handedness === 'left' ? 'left' : 'right');

/** Hůlka do každé ruky (podle handedness ovladače / ruky); míří vždy rovně dopředu ve směru ruky. */
function attachHands(): void {
  if (!renderer.xr.isPresenting) return;
  for (const side of SIDES) {
    const h = byHand(side), o = orbs[side];
    if (h) {
      h.anchor.add(o);
      o.position.set(0, 0.01, -0.17); // špička hůlky před rukou, rukojeť v dlani
      o.rotation.set(0, 0, 0);
    } else o.removeFromParent();
  }
}

/**
 * Každý snímek: kotva = grip ovladače, nebo (holé ruce) samotná ruka – poloha dlaně a natočení ruky.
 * Osy u ruky: −Z = směr ruky (zápěstí → klouby prstů), +Y = strana palce.
 * Hůlka tak míří vždy rovně dopředu ve směru ruky a fireball letí přesně tam.
 */
const jW = new THREE.Vector3(), jK = new THREE.Vector3(), jI = new THREE.Vector3(), jP = new THREE.Vector3(), jPalm = new THREE.Vector3();
const axX = new THREE.Vector3(), axY = new THREE.Vector3(), axZ = new THREE.Vector3(), ancRot = new THREE.Matrix4();
function updateAnchors(): void {
  for (const h of hands) {
    let ok = false;
    if (h.source?.hand) {
      const j = h.handSpace.joints;
      const wrist = j['wrist'], knuckle = j['middle-finger-phalanx-proximal'];
      const index = j['index-finger-phalanx-proximal'], pinky = j['pinky-finger-phalanx-proximal'];
      const palm = j['middle-finger-metacarpal'];
      if (wrist?.visible && knuckle?.visible && index?.visible && pinky?.visible) {
        h.handSpace.updateMatrixWorld(true);
        wrist.getWorldPosition(jW);
        knuckle.getWorldPosition(jK);
        index.getWorldPosition(jI);
        pinky.getWorldPosition(jP);
        if (palm?.visible) palm.getWorldPosition(jPalm); else jPalm.lerpVectors(jW, jK, 0.5);
        axZ.subVectors(jW, jK).normalize(); // +Z dozadu → −Z míří ve směru ruky
        axY.subVectors(jI, jP); // přes klouby ke straně palce
        axY.addScaledVector(axZ, -axY.dot(axZ)).normalize();
        axX.crossVectors(axY, axZ).normalize();
        ancRot.makeBasis(axX, axY, axZ);
        h.anchor.matrix.copy(ancRot).setPosition(jPalm);
        ok = true;
      }
    } else if (h.source && h.grip.visible) {
      h.grip.updateMatrixWorld(true);
      h.anchor.matrix.copy(h.grip.matrixWorld);
      ok = true;
    }
    h.anchor.visible = ok;
    if (ok) h.anchor.matrixWorldNeedsUpdate = true;
  }
}

/**
 * Automatická kontrola nové verze: každou minutu (a při návratu do okna) se stáhne index.html z odkazu bez cache
 * a porovná se jméno sestaveného skriptu (assets/index-<hash>.js). Jiné jméno = vyšla nová verze → UPDATE bliká.
 * Při vývoji (vite dev, bez assets/) se nekontroluje.
 */
for (const el of document.querySelectorAll<HTMLElement>('[data-ver]')) el.textContent = VERSION;
async function checkUpdate(): Promise<void> {
  if (__BUILD__.sha === 'dev' || VERSION.endsWith('.dev') || updateReady) return;
  try {
    const url = new URL('./version.json', location.href);
    url.searchParams.set('t', String(Date.now()));
    const remote = (await (await fetch(url, { cache: 'no-store' })).json()) as typeof __BUILD__;
    if (remote?.sha && (remote.sha !== __BUILD__.sha || remote.version !== VERSION)) {
      newVersion = remote.version;
      onUpdateReady();
    }
  } catch { /* offline / chybí soubor – zkusí se příště */ }
}
function onUpdateReady(): void {
  updateReady = true;
  console.info('[fireball] vyšla nová verze hry');
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-update]')) {
    b.hidden = false;
    if (b.closest('[data-update-pop]')) continue;
    b.classList.add('update-ready');
    if (!b.closest('.intro')) b.textContent = '⟳ Nová verze!';
  }
  const t = document.querySelector<HTMLElement>('[data-update-text]');
  if (t) t.textContent = `⟳ VYŠLA NOVÁ VERZE ${newVersion} (máš ${VERSION})`;
  drawUpdatePop();
  if (renderer.xr.isPresenting) placeUpdatePop();
  else if (popEl && wantUpdatePop()) popEl.hidden = false; // hned, nečeká na snímek
  if (game.state !== 'play') showBanner('NOVÁ VERZE!', 'KLIKNI NA ⟳ UPDATE', '#3ce07a');
  drawBar();
  drawMenuUpdate();
}
setTimeout(() => void checkUpdate(), 4000);
setInterval(() => void checkUpdate(), 60_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void checkUpdate(); });

/** Velké tlačítko nové verze v brýlích: panel v prostoru před hráčem (nad oknem menu, blíž). */
const updatePop = new Panel(1.1, 0.4, 550);
updatePop.renderOrder = 62;
updatePop.visible = false;
scene.add(updatePop);
function drawUpdatePop(): void {
  const g = updatePop.g, W = updatePop.canvas.width, H = updatePop.canvas.height;
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(8,12,22,0.94)';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = '#3ce07a';
  g.lineWidth = 6;
  g.strokeRect(3, 3, W - 6, H - 6);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#3ce07a';
  g.font = PIX_FONT(22, 900);
  g.fillText(`⟳ VYŠLA NOVÁ VERZE ${newVersion}`, W / 2, 34);
  g.fillStyle = '#8fa2c0';
  g.font = PIX_FONT(13, 700);
  g.fillText(`máš ${VERSION}`, W / 2, 58);
  const lit = blinkOn();
  const bx = 40, by = 76, bw = W - 80, bh = 80;
  htmlButton(g, bx, by, bw, bh, '⟳ AKTUALIZOVAT HRU', lit || updatePop.hover === 'update'
    ? { bg: '#3ce07a', border: '#b8ffd0', hover: updatePop.hover === 'update', font: 34 }
    : { border: '#3ce07a', color: '#3ce07a', font: 34 });
  const lx = W / 2 - 80, ly = H - 44, lw = 160, lh = 32;
  htmlButton(g, lx, ly, lw, lh, 'POZDĚJI', { hover: updatePop.hover === 'later', font: 16 });
  updatePop.buttons = [{ id: 'update', label: '', x: bx, y: by, w: bw, h: bh }, { id: 'later', label: '', x: lx, y: ly, w: lw, h: lh }];
  updatePop.tex.needsUpdate = true;
}
function placeUpdatePop(): void {
  const { pos, yaw } = headPose();
  const dist = 1.5;
  updatePop.position.set(pos.x - Math.sin(yaw) * dist, pos.y + 0.05, pos.z - Math.cos(yaw) * dist);
  updatePop.lookAt(pos);
}
/** Kdy je velké tlačítko vidět: je nová verze, hráč neřekl „později“ a zrovna se nehraje. */
const wantUpdatePop = () => updateReady && !updateDismissed && game.state !== 'play';

/** UPDATE hry přímo z brýlí: ukončí XR a načte stránku znovu z odkazu (bez cache); po načtení zkusí XR obnovit. */
async function updateGame(): Promise<void> {
  try { sessionStorage.setItem('fireball-resume-xr', worldMode); } catch { /* nevadí */ }
  showBanner('UPDATE…', 'NAČÍTÁM NOVOU VERZI', '#3ce07a');
  try { await renderer.xr.getSession()?.end(); } catch { /* nevadí */ }
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((regs ?? []).map((r) => r.update().catch(() => {})));
    for (const k of (await caches?.keys?.()) ?? []) await caches.delete(k);
  } catch { /* nevadí */ }
  const url = new URL(location.href);
  url.searchParams.set('v', String(Date.now()));
  location.replace(url.toString());
}

/**
 * Hůlky: vždy míří rovně dopředu (v brýlích ve směru ruky, na počítači ke středu zaměřovače),
 * při výstřelu cuknou (zpětný ráz) a jiskří. Krystal a záře mají barvu, kterou je potřeba střílet.
 */
const DESK_WAND: Record<Side, THREE.Vector3> = { left: new THREE.Vector3(-0.24, -0.2, -0.72), right: new THREE.Vector3(0.24, -0.2, -0.72) };
const AIM_POINT = new THREE.Vector3(0, 0, -40); // střed zaměřovače (v prostoru kamery)
const FWD = new THREE.Vector3(0, 0, -1);
const tipPos = new THREE.Vector3(), tmpDir = new THREE.Vector3();
const SPARK_GOLD = new THREE.Color(1, 0.8, 0.3), SPARK_FIRE = new THREE.Color(1, 0.45, 0.1);
const tint = new THREE.Color(), WAND_IDLE = new THREE.Color(0xff8a2a), WOOD_COLOR = new THREE.Color(0x9a6a3a), WHITE = new THREE.Color(1, 1, 1);
function updateWands(dt: number, xr: boolean): void {
  // barva cíle: ULTIMATE střídá všechny tři
  const playing = game.state === 'play';
  if (!playing) tint.copy(WAND_IDLE); // mimo hru: dřevěná hůlka, oranžový krystal
  else if (game.ultimate) tint.set(KIND_INFO[KINDS[Math.floor(performance.now() / 400) % KINDS.length]].css);
  else tint.set(KIND_INFO[game.target].css);
  wandFlash = Math.max(0, wandFlash - dt * 3);
  for (const { mat, shade } of wandShaft) mat.color.copy(playing ? tint : WOOD_COLOR).multiplyScalar(shade).lerp(WHITE, wandFlash * 0.5);
  for (const side of SIDES) {
    const w = guns[side], o = orbs[side];
    const firing = w.down || performance.now() - w.lastShot < 350;
    w.aim += ((firing ? 1 : 0) - w.aim) * (1 - Math.pow(0.0005, dt));
    w.kick *= Math.pow(0.002, dt);
    const core = o.getObjectByName('core')!, glow = o.getObjectByName('glow') as THREE.Sprite;
    ((core.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.copy(tint);
    glow.material.color.copy(tint).lerp(WHITE, wandFlash * 0.6);
    glow.scale.setScalar(0.13 + 0.025 * Math.sin(performance.now() / 90) + 0.12 * w.kick + 0.05 * w.aim + 0.1 * wandFlash);
    core.rotation.y += dt * 3;
    if (!o.parent) continue;
    if (!xr) {
      // počítač: obě hůlky z dolních rohů míří přímo do středu zaměřovače
      o.position.copy(DESK_WAND[side]);
      tmpDir.subVectors(AIM_POINT, o.position).normalize();
      o.quaternion.setFromUnitVectors(FWD, tmpDir);
      o.position.addScaledVector(tmpDir, -0.05 * w.kick);
    } else {
      // v ruce: rovně dopředu ve směru ruky, jen zpětný ráz
      o.position.set(0, 0.01, -0.17 + 0.035 * w.kick);
      o.rotation.set(-0.3 * w.kick, 0, 0);
    }
    // jiskry ze špičky: v klidu občas, při střelbě hustě oheň + barva cíle
    w.sparkT -= dt;
    if (w.sparkT <= 0) {
      o.getWorldPosition(tipPos);
      if (firing) {
        particles.emit(tipPos, SPARK_FIRE, 2, 0.8, 0.35);
        particles.emit(tipPos, tint, 1, 0.9, 0.55);
        w.sparkT = 0.03;
      } else {
        particles.emit(tipPos, Math.random() < 0.5 ? SPARK_GOLD : tint, 1, 0.25, 0.7);
        w.sparkT = 0.12;
      }
    }
  }
}

/** Léčení: kolem hráče stoupá spirála zelených a zlatých kouzelných jiskřiček. */
const HEAL_GREEN = new THREE.Color(0.3, 1, 0.5), HEAL_GOLD = new THREE.Color(1, 0.85, 0.35);
function healSparkle(): void {
  const head = camera.getWorldPosition(new THREE.Vector3());
  const fwd = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
  const yaw0 = Math.atan2(fwd.x, fwd.z);
  for (let i = 0; i < 16; i++) {
    const a = yaw0 + (i / 16) * Math.PI * 2;
    const r = 0.45 + Math.random() * 0.15;
    const p = new THREE.Vector3(head.x + Math.sin(a) * r, head.y - 0.7 + (i / 16) * 0.6, head.z + Math.cos(a) * r);
    particles.emit(p, i % 2 ? HEAL_GREEN : HEAL_GOLD, 2, 0.25, 0.9, 1, 1.4);
  }
}

/** Odkud a kam letí fireball z hůlky (stejné pro výstřel i zaměřovač). */
function aimOf(side: Side, hand: Hand | null, origin: THREE.Vector3, dir: THREE.Vector3): void {
  const o = orbs[side];
  if (o.parent) o.getWorldPosition(origin);
  else if (hand) hand.ray.getWorldPosition(origin);
  else camera.getWorldPosition(origin);
  if (hand) {
    // holá ruka: tam, kam míří hůlka v ruce; ovladač – podle paprsku
    const aim = hand.source?.hand && hand.anchor.visible ? hand.anchor : hand.ray;
    dir.set(0, 0, -1).applyQuaternion(aim.getWorldQuaternion(new THREE.Quaternion()));
  } else {
    // počítač: z hůlky ke středu zaměřovače
    dir.copy(camera.getWorldPosition(new THREE.Vector3()).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(40)).sub(origin));
  }
  dir.normalize();
}
function fireFrom(side: Side, hand: Hand | null): boolean {
  const origin = new THREE.Vector3(), dir = new THREE.Vector3();
  aimOf(side, hand, origin, dir);
  const ok = game.fire(origin, dir);
  const w = guns[side];
  if (ok) { w.kick = 1; w.lastShot = performance.now(); }
  if (ok && hand) pulse(hand.source?.handedness ?? side, 0.35, 30);
  return ok;
}

/**
 * Zaměřovač pro každou hůlku (v brýlích): pixelový kříž v dálce ve směru výstřelu + slabý paprsek ze špičky.
 * Levá = modrý kosočtverec, pravá = oranžový kříž – ať jdou rozlišit a míří se oběma rukama zvlášť.
 */
const RETICLE_DIST = 7; // m
function reticleTexture(side: Side): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const col = side === 'left' ? '#5fe3ff' : '#ff9a2a';
  const px = (x: number, y: number, color: string) => { g.fillStyle = color; g.fillRect(x, y, 2, 2); };
  const pts: [number, number][] = [];
  if (side === 'left') {
    for (let i = 0; i <= 10; i += 2) pts.push([16 + i, 6 + i], [16 - i, 6 + i], [16 + i, 26 - i], [16 - i, 26 - i]); // kosočtverec
  } else {
    for (let i = 4; i <= 12; i += 2) pts.push([16 + i, 16], [16 - i, 16], [16, 16 + i], [16, 16 - i]); // kříž s mezerou uprostřed
  }
  for (const [x, y] of pts) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) px(x + dx, y + dy, '#000'); // obrys
  for (const [x, y] of pts) px(x, y, col);
  px(15, 15, '#fff');
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const reticles = Object.fromEntries(SIDES.map((side) => {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: reticleTexture(side), transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
  sp.renderOrder = 90;
  sp.visible = false;
  const beam = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
    new THREE.LineBasicMaterial({ color: side === 'left' ? 0x5fe3ff : 0xff9a2a, transparent: true, opacity: 0.35, toneMapped: false }),
  );
  beam.visible = false;
  scene.add(sp, beam);
  return [side, { sp, beam }];
})) as unknown as Record<Side, { sp: THREE.Sprite; beam: THREE.Line }>;
const rOrigin = new THREE.Vector3(), rDir = new THREE.Vector3();
function updateReticles(xr: boolean): void {
  for (const side of SIDES) {
    const { sp, beam } = reticles[side];
    const hand = byHand(side) ?? null;
    const on = xr && game.state === 'play' && !!hand && !!orbs[side].parent && (hand.anchor.visible || hand.ray.visible);
    sp.visible = beam.visible = on;
    if (!on) continue;
    aimOf(side, hand, rOrigin, rDir);
    sp.position.copy(rOrigin).addScaledVector(rDir, RETICLE_DIST);
    sp.scale.setScalar(RETICLE_DIST * 0.05); // stále stejně velký v zorném poli
    beam.position.copy(rOrigin);
    beam.quaternion.setFromUnitVectors(FWD, rDir);
    beam.scale.z = 2.5;
  }
}

function pulse(handedness: XRHandedness, intensity: number, ms: number): void {
  const gp = byHand(handedness)?.source?.gamepad as (Gamepad & { hapticActuators?: { pulse(v: number, d: number): void }[] }) | undefined;
  gp?.hapticActuators?.[0]?.pulse(intensity, ms);
}

renderer.xr.addEventListener('sessionstart', () => {
  sfx.unlock();
  music.start();
  layoutHud();
  setWorld(xrStartMode);
  bar.visible = true;
  exitPanel.visible = true;
  drawExit();
  attachHands();
  game.state = 'menu';
  game.clear(false);
  showMenu();
});
renderer.xr.addEventListener('sessionend', () => {
  setWorld(previewMode);
  camera.position.set(0, 1.6, 0);
  attachDesktop();
  bar.visible = false;
  exitPanel.visible = false;
  toggleFamily(false);
  camera.add(familyPanel);
  familyPanel.scale.setScalar(1);
  familyPanel.rotation.set(0, 0, 0);
  layoutHud();
  for (const side of SIDES) triggerUp(side);
  game.state = 'menu';
  game.clear(false);
  showMenu();
});

// tlačítka Hrát v AR / VR – obojí jako AR relace (pokud jde), VR = neprůhledný svět → přepínání za běhu
let xrStartMode: WorldMode = 'ar';
const note = document.querySelector<HTMLElement>('[data-note]')!;
async function setupXR(): Promise<void> {
  const xr = navigator.xr;
  if (!xr) { note.textContent = window.isSecureContext ? 'WebXR není k dispozici – jen náhled' : 'XR vyžaduje HTTPS'; return; }
  const arOk = await xr.isSessionSupported('immersive-ar').catch(() => false);
  const vrOk = await xr.isSessionSupported('immersive-vr').catch(() => false);
  for (const mode of ['ar', 'vr'] as const) {
    const btn = document.querySelector<HTMLButtonElement>(`[data-xr=${mode}]`)!;
    btn.hidden = !(arOk || (mode === 'vr' && vrOk));
    if (!btn.hidden) document.querySelector<HTMLElement>('[data-enter-xr]')?.removeAttribute('hidden');
    layoutHud();
    btn.onclick = async () => {
      sfx.unlock();
      xrStartMode = mode;
      try {
        const s = await xr.requestSession(arOk ? 'immersive-ar' : 'immersive-vr', {
          requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'],
        });
        await renderer.xr.setSession(s);
      } catch (err) {
        console.error(err);
        note.textContent = 'Spuštění XR selhalo';
      }
    };
  }
  // po UPDATE z brýlí: prohlížeč (Meta Quest Browser) může dovolit vrátit se rovnou do XR
  let resume: string | null = null;
  try { resume = sessionStorage.getItem('fireball-resume-xr'); sessionStorage.removeItem('fireball-resume-xr'); } catch { /* nevadí */ }
  if (resume === 'ar' || resume === 'vr') {
    showBanner('NOVÁ VERZE ✔', 'KLIKNI NA 🥽 HRÁT V BRÝLÍCH', '#3ce07a');
    xr.addEventListener('sessiongranted', () => {
      if (intro) intro.hidden = true;
      document.querySelector<HTMLButtonElement>(`[data-xr=${resume}]`)?.click();
    });
  }
}
void setupXR();

// ------------------------------------------------------ náhled v prohlížeči

let previewMode: WorldMode = settings.world;
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-preview]')) {
  b.onclick = () => {
    previewMode = b.dataset.preview as WorldMode;
    setWorld(previewMode);
    settings.world = previewMode;
    saveSettings();
    game.state = 'menu';
    game.clear(false);
    showMenu();
  };
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-time]')) b.onclick = () => setTimeMode(b.dataset.time as TimeMode);
document.querySelector<HTMLButtonElement>('[data-count]')!.onclick = () => { sfx.unlock(); sfx.click(); setCount(COUNTS[(COUNTS.indexOf(settings.count) + 1) % COUNTS.length]); };
document.querySelector<HTMLButtonElement>('[data-startlv]')!.onclick = () => { sfx.unlock(); sfx.click(); setStartLevel((settings.startLevel % CFG.levels) + 1); };
/** Celá obrazovka v prohlížeči (tlačítko v liště nebo klávesa F). */
function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => {});
}
/** Úvodní obrazovka: VSTOUPIT DO HRY = celá obrazovka + zvuk; HRÁT V BRÝLÍCH = rovnou XR (je-li k dispozici). */
const intro = document.querySelector<HTMLElement>('[data-intro]');
function enterGame(): void {
  if (!intro || intro.hidden) return;
  intro.hidden = true;
  sfx.unlock();
  sfx.click();
  if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
}
document.querySelector<HTMLButtonElement>('[data-enter]')?.addEventListener('click', enterGame);

/** Pixel-art animace na černé úvodní obrazovce: hvězdy, jiskry, štít, hůlka, létající fireballs a příšerky. */
(function introArt(): void {
  const cv = document.querySelector<HTMLCanvasElement>('[data-intro-art]');
  const g = cv?.getContext('2d');
  if (!cv || !g || !intro) return;
  const W = cv.width, H = cv.height;
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  const stars = Array.from({ length: 70 }, () => ({ x: rnd(0, W) | 0, y: rnd(0, H * 0.75) | 0, p: rnd(0, 6) }));
  const embers = Array.from({ length: 40 }, () => ({ x: rnd(0, W), y: rnd(0, H), v: rnd(6, 18), c: Math.random() }));
  // kostičkový golem jako ve hře: hranatá hlava, ruce do stran, nohy
  const MON = ['...XXXX...', '...oXXo...', '...XXXX...', 'XXXXXXXXXX', 'X..XXXX..X', 'X..XXXX..X', '...X..X...', '...X..X...'];
  const monColors = [['#3a9dff', '#0b2a55'], ['#ff3347', '#4a0a12'], ['#3ce07a', '#0b3d1e']];
  const shots: { x: number; y: number; vx: number; vy: number }[] = [];
  let next = 0.6, last = performance.now();
  const monster = (x: number, y: number, k: number) => {
    const [body, eye] = monColors[k];
    MON.forEach((row, j) => [...row].forEach((ch, i) => {
      if (ch === '.') return;
      g.fillStyle = ch === 'o' ? eye : body;
      g.fillRect(Math.round(x + i * 2), Math.round(y + j * 2), 2, 2);
    }));
  };
  const frame = (now: number) => {
    if (intro.hidden) return; // po vstupu do hry animace skončí
    const dt = Math.min(0.05, (now - last) / 1000), t = now / 1000;
    last = now;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    for (const s of stars) {
      const a = 0.35 + 0.65 * Math.max(0, Math.sin(t * 1.7 + s.p));
      g.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
      g.fillRect(s.x, s.y, 1, 1);
    }
    // jiskry stoupají zespodu
    for (const e of embers) {
      e.y -= e.v * dt;
      if (e.y < -2) { e.y = H + 2; e.x = rnd(0, W); }
      g.fillStyle = e.c < 0.5 ? '#ff8a2a' : e.c < 0.8 ? '#ffd633' : '#e8361e';
      g.globalAlpha = Math.min(1, e.y / H + 0.2);
      g.fillRect(Math.round(e.x + Math.sin(t * 2 + e.c * 9) * 2), Math.round(e.y), 1, 1);
    }
    g.globalAlpha = 1;
    // pixelová zem
    for (let x = 0; x < W; x += 4) {
      const h = 6 + Math.round(3 * Math.sin(x * 0.07) + 2 * Math.sin(x * 0.19));
      g.fillStyle = '#1d3a14';
      g.fillRect(x, H - h, 4, h);
      g.fillStyle = '#3c7a26';
      g.fillRect(x, H - h, 4, 2);
    }
    // hůlka vlevo (zrcadlově) i vpravo
    const lx = 48, ly = 128 + Math.round(Math.sin(t * 1.4) * 2);
    for (let k = 0; k < 14; k++) { g.fillStyle = k % 4 === 3 ? '#ffd633' : '#7a4a22'; g.fillRect(lx - k, ly + k * 2, 2, 2); }
    g.fillStyle = Math.sin(t * 8 + 1) > 0 ? '#fff6b0' : '#ffd633';
    g.fillRect(lx - 2, ly - 2, 4, 4);
    const wx = 272, wy = 128 + Math.round(Math.sin(t * 1.8) * 2);
    for (let k = 0; k < 14; k++) { g.fillStyle = k % 4 === 3 ? '#ffd633' : '#7a4a22'; g.fillRect(wx + k, wy + k * 2, 2, 2); }
    g.fillStyle = Math.sin(t * 8) > 0 ? '#fff6b0' : '#ffd633';
    g.fillRect(wx - 2, wy - 2, 4, 4);
    // fireballs z hůlky na příšerky
    next -= dt;
    if (next <= 0) {
      next = rnd(0.35, 0.8);
      if (Math.random() < 0.5) shots.push({ x: wx, y: wy, vx: rnd(-150, -90), vy: rnd(-50, -15) });
      else shots.push({ x: lx, y: ly, vx: rnd(90, 150), vy: rnd(-50, -15) });
    }
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i];
      s.x += s.vx * dt; s.y += s.vy * dt;
      for (let k = 1; k <= 4; k++) { g.fillStyle = k < 3 ? '#ff8a2a' : '#e8361e'; g.globalAlpha = 1 - k * 0.2; g.fillRect(Math.round(s.x - s.vx * 0.012 * k), Math.round(s.y - s.vy * 0.012 * k), 2, 2); }
      g.globalAlpha = 1;
      drawFireball(g, s.x, s.y, 5);
      if (s.x < -10 || s.y < -10 || s.x > W + 10) shots.splice(i, 1);
    }
    // tři příšerky poletují nahoře
    for (let k = 0; k < 3; k++) monster(70 + k * 70 + Math.sin(t * 0.9 + k * 2) * 18, 22 + Math.sin(t * 1.6 + k) * 6 + (k === 1 ? 8 : 0), k);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();
document.querySelector<HTMLButtonElement>('[data-enter-xr]')?.addEventListener('click', () => {
  if (intro) intro.hidden = true;
  document.querySelector<HTMLButtonElement>(`[data-xr=${settings.world}]`)?.click();
});
// Enter na úvodní obrazovce jen vstoupí do hry (neposune tutoriál)
addEventListener('keydown', (e) => {
  if (intro && !intro.hidden && (e.code === 'Enter' || e.code === 'Space')) { e.preventDefault(); e.stopImmediatePropagation(); enterGame(); }
}, true);
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-fullscreen]')) b.onclick = () => { sfx.unlock(); sfx.click(); toggleFullscreen(); b.blur(); };
document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement;
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-fullscreen]')) {
    b.textContent = on ? '⛶ Zmenšit' : '⛶ Celá obrazovka';
    b.classList.toggle('primary', on);
  }
  setTimeout(layoutHud, 50);
});
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-update]')) b.addEventListener('click', () => void updateGame());
document.querySelector<HTMLButtonElement>('[data-update-later]')?.addEventListener('click', () => { sfx.click(); updateDismissed = true; });
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-family]')) b.onclick = () => { sfx.unlock(); sfx.click(); toggleFamily(); };
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-arc]')) b.onclick = () => { sfx.unlock(); sfx.click(); setArc(Number(b.dataset.arc) as SpawnArc); };
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-diff]')) b.onclick = () => { sfx.unlock(); sfx.click(); setDifficulty(b.dataset.diff as Difficulty); };

/** Na počítači: hůlky v levém a pravém dolním rohu, obě míří do středu zaměřovače (viz updateWands). */
function attachDesktop(): void {
  camera.add(orbs.left, orbs.right);
}
attachDesktop();

const look = { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0 };
const ndc = (e: MouseEvent) => new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -((e.clientY / innerHeight) * 2 - 1));
addEventListener('pointermove', (e) => {
  if (renderer.xr.isPresenting) return;
  const p = ndc(e);
  // v menu se kamera neotáčí – myší se míří na tlačítka (rozhlížení jen během hry)
  if (!menu.visible) {
    look.tYaw = -p.x * Math.PI; // šířka okna = celých 360° (okraje = otočení o 180° doleva / doprava)
    look.tPitch = p.y * 0.55 + 0.05;
  }
  if (menu.visible) {
    raycaster.setFromCamera(p, camera);
    const upd = menuUpdate.buttonAt(raycaster.intersectObject(menuUpdate, false)[0]?.uv);
    if (upd !== menuUpdate.hover) { menuUpdate.hover = upd; drawMenuUpdate(); }
    const id = upd ? null : menu.buttonAt(raycaster.intersectObject(menu, false)[0]?.uv);
    if (id !== menu.hover) { menu.hover = id; drawMenu(); }
  }
});
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
// mousedown/mouseup (ne pointer*): hlásí každé tlačítko zvlášť → jde střílet oběma hůlkami naráz (levé + pravé tl.)
renderer.domElement.addEventListener('mousedown', (e) => {
  if (renderer.xr.isPresenting) return;
  sfx.unlock();
  if (e.button === 2 && game.state === 'menu') { uiAction(backMenuButton()); return; } // tutoriál: pravé tl. = ZPĚT
  if (e.button === 2) return triggerDown('left', null); // pravé tl. = levá hůlka
  if (game.state !== 'play') {
    raycaster.setFromCamera(ndc(e), camera);
    const id = menuUpdate.buttonAt(raycaster.intersectObject(menuUpdate, false)[0]?.uv) ?? menu.buttonAt(raycaster.intersectObject(menu, false)[0]?.uv);
    // tutoriál: klik kamkoli = DÁL / START
    uiAction(id ?? (game.state === 'menu' && e.button === 0 ? mainMenuButton() : null));
    return;
  }
  if (e.button === 0) triggerDown('right', null); // levé tl. = pravá hůlka
});
addEventListener('mouseup', (e) => {
  if (e.button === 2) triggerUp('left');
  else if (e.button === 0) triggerUp('right');
});
addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.repeat) triggerDown('left', null); // mezerník = levá hůlka
  if (e.code === 'KeyF' && !e.repeat && !renderer.xr.isPresenting) toggleFullscreen();
  if (e.code === 'Enter' && game.state === 'play' && game.skipBreak()) sfx.click();
  // simulace tlačítek ovladače v prohlížeči: A = den/noc/změna, B = AR/VR, X = obtížnost
  if (!e.repeat && !renderer.xr.isPresenting) {
    if (e.code === 'KeyA') {
      const order: TimeMode[] = ['day', 'night', 'cycle'];
      uiAction(order[(order.indexOf(world.timeMode) + 1) % order.length]);
    }
    if (e.code === 'KeyB') uiAction(worldMode === 'ar' ? 'vr' : 'ar');
    if (e.code === 'KeyX') uiAction('diff');
    if (e.code === 'KeyY' || e.code === 'KeyZ') uiAction('arc'); // Z = Y na české klávesnici
  }
  if (e.code === 'Enter' && game.state !== 'play' && !renderer.xr.isPresenting) {
    if (game.state === 'menu' && tutorialStep < TUTORIAL_LAST) uiAction('next');
    else startGame();
  }
});
addEventListener('keyup', (e) => { if (e.code === 'Space') triggerUp('left'); });
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  if (menu.visible && !renderer.xr.isPresenting) placeMenuPending = true; // menu se přizpůsobí oknu
});

// ---------------------------------------------------------------- smyčka

const clock = new THREE.Clock();
const head = new THREE.Vector3();
let lastBlink = false;
const popEl = document.querySelector<HTMLElement>('[data-update-pop]');
const padPrev = { a: false, b: false, x: false, y: false };

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const xr = renderer.xr.isPresenting;

  if (!xr) {
    // náhled: plynulé rozhlížení myší
    const k = 1 - Math.pow(0.002, dt);
    look.yaw += (look.tYaw - look.yaw) * k;
    look.pitch += (look.tPitch - look.pitch) * k;
    camera.rotation.set(look.pitch, look.yaw, 0);
  } else {
    // holé ruce: všechno ovládá pěst – obě střílí (v menu levá = ZPĚT, pravá = DÁL), pěst na tlačítko = klik
    for (const h of hands) {
      const fist = detectFist(h);
      if (fist === null) {
        if (h.fist) { h.fist = false; pressEnd(h); } // ruka se ztratila → pustit (nestřílí dál)
        continue;
      }
      if (fist === h.fist) continue;
      h.fist = fist;
      if (fist) pressStart(h); else pressEnd(h);
    }
    for (const m of handModels) m.visible = worldMode === 'vr'; // v AR jsou vidět skutečné ruce
    updateAnchors(); // hůlky v rukou (ovladač i holé ruce)
    // tlačítka na pravém ovladači: A = den / noc / změna, B = AR / VR
    const gp = byHand('right')?.source?.gamepad;
    const a = !!gp?.buttons[4]?.pressed, b = !!gp?.buttons[5]?.pressed;
    if (a && !padPrev.a) {
      const order: TimeMode[] = ['day', 'night', 'cycle'];
      uiAction(order[(order.indexOf(world.timeMode) + 1) % order.length]);
      pulse('right', 0.3, 25);
    }
    if (b && !padPrev.b && renderer.xr.getEnvironmentBlendMode() === 'alpha-blend') {
      uiAction(worldMode === 'ar' ? 'vr' : 'ar');
      pulse('right', 0.3, 25);
    }
    // levý ovladač: X = obtížnost
    const lgp = byHand('left')?.source?.gamepad;
    const x = !!lgp?.buttons[4]?.pressed, y = !!lgp?.buttons[5]?.pressed;
    // Y = odkud létají příšery (120° zepředu / 360° kolem dokola)
    if (y && !padPrev.y) {
      uiAction('arc');
      pulse('left', 0.3, 25);
    }
    if (x && !padPrev.x) {
      uiAction('diff');
      pulse('left', 0.3, 25);
    }
    padPrev.a = a; padPrev.b = b; padPrev.x = x; padPrev.y = y;
  }
  updateWeapons(dt);

  camera.updateMatrixWorld();
  if (placeMenuPending) placeMenu();
  padDemo.update(dt);
  camera.getWorldPosition(head);

  // paprsky: v menu oba; ve hře jen když míříš na tlačítko (jinak zaměřovače hůlek)
  let menuHover: string | null = null, barHover: string | null = null, exitHover: string | null = null, updHover: string | null = null, popHover: string | null = null;
  for (const h of hands) {
    if (!h.source) continue;
    aimRay(h);
    const ui = uiUnder();
    if (ui?.panel === menu) menuHover ??= ui.id;
    if (ui?.panel === bar) barHover ??= ui.id;
    if (ui?.panel === exitPanel) exitHover ??= ui.id;
    if (ui?.panel === menuUpdate) updHover ??= ui.id;
    if (ui?.panel === updatePop) popHover ??= ui.id;
    const playing = game.state === 'play';
    // holé ruce ve hře: paprsek pryč – míří hůlka sama (fireball letí ve směru ruky)
    h.line.visible = !playing || !!ui; // ve hře míří zaměřovače hůlek
    h.line.scale.z = playing && !ui ? 1.2 : 3;
    (h.line.material as THREE.LineBasicMaterial).opacity = playing && !ui ? 0.25 : 0.7;
  }
  if (xr && menuHover !== menu.hover && menu.visible) { menu.hover = menuHover; drawMenu(); }
  if (xr && barHover !== bar.hover) { bar.hover = barHover; drawBar(); }
  if (xr && exitHover !== exitPanel.hover) { exitPanel.hover = exitHover; drawExit(); }
  if (xr && updHover !== menuUpdate.hover) { menuUpdate.hover = updHover; drawMenuUpdate(); }
  if (xr && popHover !== updatePop.hover) { updatePop.hover = popHover; drawUpdatePop(); }

  game.night = world.night;
  updateZone(dt, xr);
  if (!zonePaused()) game.update(dt, head, null); // mimo zónu hra stojí
  world.update(dt);
  particles.update(dt);
  if (world.timeMode === 'cycle' && Math.random() < 0.01) drawBar();
  if (updateReady) {
    // velké tlačítko: v brýlích panel v prostoru, v prohlížeči přes obrazovku (ne během hry, ne po „později“)
    const pop = wantUpdatePop();
    if (xr && pop && !updatePop.visible) placeUpdatePop();
    updatePop.visible = xr && pop;
    if (popEl && popEl.hidden !== (xr || !pop)) popEl.hidden = xr || !pop;
    if (blinkOn() !== lastBlink) {
      lastBlink = blinkOn();
      if (menu.visible) drawMenuUpdate();
      if (xr && bar.visible) drawBar();
      if (updatePop.visible) drawUpdatePop();
    }
  }

  // efekty
  flashA = Math.max(0, flashA - dt * 1.8);
  flash.material.opacity = flashA;
  flash.visible = flashA > 0.001;
  updateWands(dt, xr);
  updateReticles(xr);
  bannerT -= dt;
  banner.visible = bannerT > 0;
  banner.material.opacity = THREE.MathUtils.clamp(bannerT / 0.4, 0, 1);
  if (game.state === 'play') {
    statsT += dt;
    if (statsT > 0.08) { drawStats(); statsT = 0; }
  }

  renderer.render(scene, camera);
});

showMenu();
