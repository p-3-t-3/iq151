// iq151_speaker.js — reproduktor IQ 151.
//
// Reproduktor visí na PC3 portu C obvodu 8255 (porty 84–87): jediný bit, žádný
// zvukový čip. Emulátor zapisuje každou změnu úrovně s časem v taktech CPU
// (IQ151.takeSpeakerEvents) a tady se z těch změn počítá zvuk.
//
// SpeakerPcm: čistý výpočet bez Web Audia, dá se testovat v Node.
//   Výstupní vzorek = podíl času, kdy byl bit v jedničce, během trvání vzorku.
//   Krátké pulzy se tak neztratí (hry řídí hlasitost šířkou pulzu) a výsledek
//   nezávisí na tom, jak se změny rozdělí do jednotlivých volání.
//   Stejnosměrnou složku odstraní horní propust 1. řádu (bez lupnutí).
// SpeakerAudio: přehrávání přes Web Audio. Bloky vzorků se plánují jeden za
//   druhým na časové ose AudioContextu s malou rezervou proti kolísání snímků.

export class SpeakerPcm {
  constructor(sampleRate, clockHz, { volume = 0.4, dcPole = 0.995 } = {}) {
    this.sampleRate = sampleRate;
    this.clockHz = clockHz;
    this.cyclesPerSample = clockHz / sampleRate;
    this.volume = volume;
    this.dcPole = dcPole;
    this.level = 0;
    this.lastIn = 0;
    this.lastOut = 0;
    this.restart(0);
  }

  // Začít počítat od taktu `cycle` (nový stroj, pauza, turbo). Úroveň bitu
  // a stav propusti zůstávají, aby nevzniklo lupnutí.
  restart(cycle, level = this.level) {
    this.origin = cycle;        // takt, od kterého se vzorky počítají
    this.index = 0;             // pořadí rozpracovaného vzorku od origin
    this.cursor = cycle;        // do kterého taktu je úroveň už sečtená
    this.highCycles = 0;        // kolik taktů rozpracovaného vzorku byla jednička
    this.level = level;
  }

  // Posunout úroveň bitu až k taktu `cycle` (ne za konec rozpracovaného vzorku).
  _advance(cycle) {
    if (cycle <= this.cursor) return;
    if (this.level) this.highCycles += cycle - this.cursor;
    this.cursor = cycle;
  }

  // Změny `events` ([{cycle, bit}], vzestupně) až do taktu `endCycle` → vzorky.
  render(events, endCycle) {
    if (endCycle < this.cursor) this.restart(endCycle);   // čítač taktů začal znovu
    // hranice vzorků z celého pořadí, ne sčítáním zlomků (nenarůstá chyba)
    const edge = i => this.origin + i * this.cyclesPerSample;
    const done = Math.floor((endCycle - this.origin) / this.cyclesPerSample + 1e-9);
    const count = Math.max(0, done - this.index);
    const out = new Float32Array(count);
    let next = 0;
    for (let n = 0; n < count; n++) {
      const sampleEnd = edge(this.index + 1);
      while (next < events.length && events[next].cycle < sampleEnd) {
        this._advance(events[next].cycle);
        this.level = events[next].bit ? 1 : 0;
        next++;
      }
      this._advance(sampleEnd);
      const x = this.highCycles / this.cyclesPerSample;
      const y = x - this.lastIn + this.dcPole * this.lastOut;
      this.lastIn = x; this.lastOut = y;
      out[n] = y * this.volume;
      this.index++;
      this.highCycles = 0;
    }
    // změny v nedokončeném vzorku se započítají příště
    for (; next < events.length; next++) {
      this._advance(events[next].cycle);
      this.level = events[next].bit ? 1 : 0;
    }
    return out;
  }
}

export class SpeakerAudio {
  constructor({ lead = 0.06, maxLead = 0.25 } = {}) {
    this.lead = lead;           // s jakým předstihem se blok plánuje (s)
    this.maxLead = maxLead;     // víc napřed už je posun, srovnat
    this.enabled = true;
    this.ctx = null;
    this.pcm = null;
    this.playAt = 0;
  }

  // Stav pro hlášku „zvuk čeká na kliknutí“: 'none' dokud kontext nevznikl.
  get state() { return this.ctx ? this.ctx.state : 'none'; }

  // Prohlížeč pustí zvuk až po gestu uživatele: volat z kliknutí / klávesy.
  unlock() {
    if (!this.ctx) {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.output = this.ctx.createGain();
      this.output.gain.value = this.enabled ? 1 : 0;
      this.output.connect(this.ctx.destination);
      // Safari kontext při přepnutí aplikace přeruší, po návratu ho probudit
      this.ctx.onstatechange = () => this.resume();
    }
    this.resume();
  }

  resume() {
    const st = this.ctx?.state;
    if (st && st !== 'running' && st !== 'closed') this.ctx.resume().catch(() => {});
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.output) this.output.gain.value = on ? 1 : 0;
  }

  // Přeskočit čas bez zvuku (turbo nahrávání z kazety).
  skipTo(cycle, events = []) {
    const level = events.length ? events[events.length - 1].bit : undefined;
    this.pcm?.restart(cycle, level);
  }

  // Přidat zvuk za úsek, který emulátor právě odběhl.
  push(events, endCycle, clockHz) {
    if (!this.ctx || this.ctx.state !== 'running') { this.skipTo(endCycle, events); return; }
    if (!this.pcm || this.pcm.clockHz !== clockHz) {
      this.pcm = new SpeakerPcm(this.ctx.sampleRate, clockHz);
      this.skipTo(endCycle, events);
      return;
    }
    const samples = this.pcm.render(events, endCycle);
    if (!samples.length || !this.enabled) return;
    const now = this.ctx.currentTime;
    if (this.playAt < now + 0.005 || this.playAt > now + this.maxLead) this.playAt = now + this.lead;
    const buffer = this.ctx.createBuffer(1, samples.length, this.ctx.sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.output);
    source.start(this.playAt);
    this.playAt += samples.length / this.ctx.sampleRate;
  }
}
