/**
 * Ambientní hudba – klidná, veselá, „kostičková“: měkké klavírní tóny v pentatonice nad pomalými
 * durovými akordy s ozvěnou. Vlastní generativní skladba (WebAudio, žádné soubory): pokaždé zní trochu jinak,
 * má dlouhé tiché pauzy, ať neruší hru.
 */

// akordy (MIDI): Cmaj7 – Am7 – Fmaj7 – G6 … a občas Em7 – Fmaj9
const CHORDS: number[][] = [
  [48, 55, 59, 64], // C maj7
  [45, 52, 55, 60], // A m7
  [41, 48, 52, 57], // F maj7
  [43, 50, 52, 59], // G 6
  [40, 47, 50, 55], // E m7
  [41, 48, 55, 57], // F add9
];
const PROGRESSIONS = [[0, 1, 2, 3], [0, 4, 2, 3], [2, 3, 0, 1], [0, 2, 5, 3]];
const PENTA = [0, 2, 4, 7, 9]; // C dur pentatonika
const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class Music {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bus: GainNode | null = null; // vstup do efektů
  private timer = 0;
  private next = 0; // čas dalšího kroku (s, AudioContext)
  private step = 0; // osminy od začátku frázy
  private prog = PROGRESSIONS[0];
  private chordIdx = 0;
  private melody = 72; // poslední tón melodie (MIDI)
  private restBars = 0; // tichá pauza (jen akordy)
  enabled = true;
  readonly volume = 0.17;
  private readonly beat = 0.42; // délka osminy (s) – pomalé, klidné tempo

  /** Volat z uživatelské akce (klik / start XR). Spustí hudbu, je-li zapnutá. */
  start(): void {
    if (!this.ctx) this.build();
    const c = this.ctx!;
    if (c.state === 'suspended') void c.resume();
    if (this.enabled && !this.timer) {
      this.next = c.currentTime + 0.3;
      this.timer = window.setInterval(() => this.schedule(), 150);
      this.fade(this.volume, 2.5);
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) this.start();
    else this.stop();
  }

  private stop(): void {
    window.clearInterval(this.timer);
    this.timer = 0;
    this.fade(0, 0.6);
  }

  private fade(to: number, sec: number): void {
    const c = this.ctx, m = this.master;
    if (!c || !m) return;
    m.gain.cancelScheduledValues(c.currentTime);
    m.gain.setValueAtTime(m.gain.value, c.currentTime);
    m.gain.linearRampToValueAtTime(to, c.currentTime + sec);
  }

  private build(): void {
    const c = (this.ctx = new AudioContext());
    this.master = c.createGain();
    this.master.gain.value = 0;
    this.master.connect(c.destination);
    // měkčí výšky
    const tone = c.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3200;
    tone.connect(this.master);
    this.bus = c.createGain();
    this.bus.connect(tone);
    // dozvuk: generovaná impulzní odezva (šum s doznívajícím koncem)
    const len = Math.floor(c.sampleRate * 3);
    const ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    const verb = c.createConvolver();
    verb.buffer = ir;
    const wet = c.createGain();
    wet.gain.value = 0.55;
    this.bus.connect(verb).connect(wet).connect(tone);
    // ozvěna
    const delay = c.createDelay(2);
    delay.delayTime.value = this.beat * 3;
    const fb = c.createGain();
    fb.gain.value = 0.32;
    const dl = c.createBiquadFilter();
    dl.type = 'lowpass';
    dl.frequency.value = 1800;
    const echo = c.createGain();
    echo.gain.value = 0.25;
    this.bus.connect(delay);
    delay.connect(dl).connect(fb).connect(delay);
    dl.connect(echo).connect(tone);
    // na pozadí stránky nehrát
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void c.suspend();
      else if (this.enabled) void c.resume();
    });
  }

  /** Klavírní tón: trojúhelník + tichá sinusovka o oktávu výš, rychlý náběh, dlouhé doznění. */
  private note(midi: number, t: number, vol: number, dur: number): void {
    const c = this.ctx!, out = this.bus!;
    const f = midiHz(midi);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(vol * 0.35, t + 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(6000, f * 6), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(200, f * 1.5), t + dur);
    g.connect(lp).connect(out);
    for (const [type, mul, v] of [['triangle', 1, 1], ['sine', 2, 0.25], ['sine', 0.5, 0.2]] as const) {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = f * mul;
      o.detune.value = (Math.random() - 0.5) * 6;
      const og = c.createGain();
      og.gain.value = v;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
  }

  private schedule(): void {
    const c = this.ctx;
    if (!c || !this.timer) return;
    while (this.next < c.currentTime + 1.2) {
      this.playStep(this.next);
      this.next += this.beat;
      this.step++;
    }
  }

  private playStep(t: number): void {
    const barLen = 8; // osmin na takt
    const inBar = this.step % barLen;
    const bar = Math.floor(this.step / barLen);
    // nový akord každé 2 takty
    if (inBar === 0 && bar % 2 === 0) {
      if (this.chordIdx % 4 === 0) this.prog = PROGRESSIONS[Math.floor(Math.random() * PROGRESSIONS.length)];
      const chord = CHORDS[this.prog[this.chordIdx % 4]];
      this.chordIdx++;
      // akord pomalu rozložený (basa první), tiše
      chord.forEach((m, i) => this.note(m, t + i * 0.09 + Math.random() * 0.03, i === 0 ? 0.16 : 0.09, 5.5));
      // občas dlouhá tichá chvíle jen s akordy – jako v klidné kostičkové krajině
      if (this.restBars > 0) this.restBars--;
      else if (Math.random() < 0.18) this.restBars = 1 + Math.floor(Math.random() * 2);
    }
    if (this.restBars > 0) return;
    // melodie: pentatonika, malé kroky, víc na dobách
    const p = inBar % 2 === 0 ? 0.42 : 0.16;
    if (Math.random() > p) return;
    const scale: number[] = [];
    for (let o = 60; o <= 84; o += 12) for (const s of PENTA) scale.push(o + s);
    let i = scale.indexOf(this.melody);
    if (i < 0) i = scale.indexOf(72);
    const move = [-2, -1, -1, 0, 1, 1, 2][Math.floor(Math.random() * 7)];
    i = Math.max(3, Math.min(scale.length - 3, i + move));
    this.melody = scale[i];
    this.note(this.melody, t + (Math.random() - 0.5) * 0.02, 0.11 + Math.random() * 0.04, 3.2);
    // občas dvojhlas (tercie / sexta pod melodií)
    if (Math.random() < 0.15) this.note(scale[Math.max(0, i - 2)], t + 0.02, 0.06, 3);
  }
}
