// Snímač děrné pásky na modulu STAPER (porty F8–FB): vloženým programem je
// „páska“, kterou IQ čte bajt po bajtu stejně jako ze skutečného snímače.
// Podle návodu a technického popisu modulu STAPER (docs/modul_staper.pdf):
// 8255 v módu 1, brána A vstup ze snímače, data se zachytí strobem (STB_A = PC4),
// IQ čeká na INTR_A (PC3) a čte F8. Snímač se rozjede až po „falešném čtení“
// IN F8, kterým program podle návodu zahajuje čtení pásky.
// MIT License. Napsáno podle dokumentace, ne podle cizího kódu.
import { I8255, PORT } from './i8255.js';

const STB_A = 4, IBF_A = 5;

export class TapeReader {
  // data: bajty pásky. cps: znaků za sekundu (0 = jak rychle IQ čte).
  constructor(data, { now = () => 0, clockHz = 2048000, cps = 0 } = {}) {
    this.data = data instanceof Uint8Array ? data : Uint8Array.from(data);
    this.now = now;
    this.gap = cps > 0 ? clockHz / cps : 0;   // takty mezi znaky
    this.pio = new I8255();
    this.pos = 0;
    this.running = false;      // motor snímače: po prvním čtení F8
    this.last = -Infinity;     // takt posledního znaku
    this.lastAccess = this.now();
    // Konec pásky pro zavaděč: za posledním ':' už žádný záznam nezačíná.
    this.lastRecord = this.data.lastIndexOf(0x3a);
  }

  // Nastavení jako po studeném startu monitoru (F899): mód 1, INTE_A, INTE_B.
  init() {
    this.pio.write(PORT.CTRL, 0xb4);
    this.pio.write(PORT.CTRL, 0x09);
    this.pio.write(PORT.CTRL, 0x05);
  }

  get remaining() { return this.data.length - this.pos; }
  // Páska dočtená: všechno přečteno, nebo IQ snímač déle nečte a na pásce už
  // nezbývají data. Zavaděč skočil do programu a zbytek (EOF, CR LF, prázdné
  // záznamy jako „spusť“) nepotřebuje. Prodleva, protože mezi stupni může
  // zavaděč chvíli ukazovat titulek.
  finished(idleCycles) {
    if (this.pos >= this.data.length && !this.pio.pin(IBF_A)) return true;
    return this.now() - this.lastAccess > idleCycles && !this._dataAhead();
  }

  // Zbývá na pásce datový záznam (nenulová délka)?
  _dataAhead() {
    const d = this.data, hex = c => (c >= 0x30 && c <= 0x39) || ((c | 0x20) >= 0x61 && (c | 0x20) <= 0x66);
    for (let i = Math.max(0, this.pos - 1); i < d.length - 2; i++)
      if (d[i] === 0x3a && hex(d[i + 1]) && hex(d[i + 2]) && !(d[i + 1] === 0x30 && d[i + 2] === 0x30)) return true;
    return false;
  }

  ioRead(port) {
    const reg = port - 0xf8;
    const v = this.pio.read(reg);
    if (reg === PORT.A) this.running = true;
    this.lastAccess = this.now();
    this.pump();
    return v;
  }

  ioWrite(port, value) {
    this.pio.write(port - 0xf8, value);
    this.pump();
  }

  // Další znak, když IQ předchozí přečetlo (IBF_A = L) a uplynula doba znaku.
  pump() {
    if (!this.running || this.pos >= this.data.length || this.pio.pin(IBF_A)) return;
    const t = this.now();
    if (t - this.last < this.gap) return;
    this.last = t;
    this.pio.input(PORT.A, this.data[this.pos++]);
    this.pio.setPin(STB_A, false);
    this.pio.setPin(STB_A, true);
  }
}
