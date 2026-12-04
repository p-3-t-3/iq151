// Intel 8255A — programovatelné paralelní rozhraní (PPI), módy 0, 1 a 2.
//
// Napsáno nově podle katalogového listu Intel 8255A; nevychází z jiné implementace.
// Licence: MIT (viz LICENSE).
//
// Model pracuje na úrovni vývodů:
//   strana CPU         read(reg), write(reg, value)        reg 0 = A, 1 = B, 2 = C, 3 = řídicí slovo
//   strana periferie   pins(port)      co obvod právě vysílá na vývody portu (A, B, C)
//                      pin(bit)        úroveň jednoho vývodu portu C (true = H)
//                      input(port, v)  úrovně, které periferie přivádí na vstupy portu A / B / C
//                      setPin(bit, h)  úroveň jednoho vstupního vývodu portu C (STB, ACK…), hrany se vyhodnotí
//   přerušení          intrA, intrB    výstupy INTR; onIntr(group, level) se volá při změně
//
// INTR je podle katalogového listu úrovňová podmínka:
//   vstup:  INTR = STB = H  a  IBF = H  a  INTE   (shodí ho čtení portu, protože tím zmizí IBF)
//   výstup: INTR = ACK = H  a  OBF = H (buffer prázdný)  a  INTE   (shodí ho zápis, protože OBF = L)
// Zapnutí INTE při prázdném výstupním bufferu tedy INTR nastaví hned — na to spoléhá
// např. monitor IQ 151 (děrovač čeká na PC0 = INTR_B).
//
// Vývody portu C v módech 1 a 2 (podle katalogového listu):
//   skupina A, mód 1 vstup:   PC4 = STB_A (vstup, aktivní L), PC5 = IBF_A, PC3 = INTR_A; INTE_A = BSR PC4
//   skupina A, mód 1 výstup:  PC7 = OBF_A (aktivní L), PC6 = ACK_A (vstup, aktivní L), PC3 = INTR_A; INTE_A = BSR PC6
//   skupina A, mód 2:         PC7 OBF_A, PC6 ACK_A, PC5 IBF_A, PC4 STB_A, PC3 INTR_A; INTE1 = BSR PC6, INTE2 = BSR PC4
//   skupina B, mód 1 vstup:   PC2 = STB_B, PC1 = IBF_B, PC0 = INTR_B; INTE_B = BSR PC2
//   skupina B, mód 1 výstup:  PC1 = OBF_B (aktivní L), PC2 = ACK_B, PC0 = INTR_B; INTE_B = BSR PC2
// Ostatní bity portu C jsou obyčejné vstupy / výstupy podle bitů D3 (PC4–7) a D0 (PC0–3) řídicího slova.

export const PORT = { A: 0, B: 1, C: 2, CTRL: 3 };

const bit = n => 1 << n;

export class I8255 {
  constructor({ onIntr = null } = {}) {
    this.onIntr = onIntr;
    this.ext = [0xff, 0xff, 0xff];   // úrovně přivedené zvenku na vývody A, B, C (nezapojené = H)
    this.reset();
  }

  // RESET: řídicí slovo 9Bh (mód 0, všechny porty vstupní), vše vynulováno.
  reset() { this._setMode(0x9b); }

  // ---------------------------------------------------------------- řídicí slovo
  get modeA() { const m = (this.ctrl >> 5) & 3; return m >= 2 ? 2 : m; }
  get modeB() { return (this.ctrl >> 2) & 1; }
  get aIn()   { return !!(this.ctrl & 0x10); }   // směr portu A (mód 0 a 1)
  get bIn()   { return !!(this.ctrl & 0x02); }
  get cHiIn() { return !!(this.ctrl & 0x08); }   // PC4–PC7, pokud nejsou řídicí
  get cLoIn() { return !!(this.ctrl & 0x01); }   // PC0–PC3, pokud nejsou řídicí

  // Zápis módu vynuluje všechny výstupní registry i stavové klopné obvody.
  _setMode(word) {
    this.ctrl = word & 0xff;
    this.outA = 0; this.outB = 0; this.outC = 0;
    this.inA = 0; this.inB = 0;              // vstupní záchytné registry (mód 1, 2)
    this.ibfA = false; this.ibfB = false;    // input buffer full (aktivní H)
    this.obfA = false; this.obfB = false;    // output buffer full — true = data čekají (vývod OBF je pak L)
    this.inteA1 = false; this.inteA2 = false; this.inteB = false;
    this._intrA = false; this._intrB = false;
    this._ctrlMaskCache = null;
  }

  // Bity portu C, které v aktuálním módu slouží jako řídicí signály (ne jako I/O).
  get ctrlMask() {
    if (this._ctrlMaskCache !== null) return this._ctrlMaskCache;
    let m = 0;
    if (this.modeA === 1) m |= bit(3) | (this.aIn ? bit(4) | bit(5) : bit(6) | bit(7));
    else if (this.modeA === 2) m |= bit(3) | bit(4) | bit(5) | bit(6) | bit(7);
    if (this.modeB === 1) m |= bit(0) | bit(1) | bit(2);
    return (this._ctrlMaskCache = m);
  }

  // Volné bity portu C, které jsou výstupní (podle D3 / D0).
  get cOutMask() {
    const free = ~this.ctrlMask & 0xff;
    return free & ((this.cHiIn ? 0 : 0xf0) | (this.cLoIn ? 0 : 0x0f));
  }

  // ---------------------------------------------------------------- přerušení
  get intrA() { return this._intrA; }
  get intrB() { return this._intrB; }
  _ext(n) { return !!(this.ext[2] & bit(n)); }
  // Přepočítá oba výstupy INTR podle stavu (volá se po každé změně).
  _updateIntr() {
    const inA  = this.ibfA && this._ext(4) && this.inteA2;               // STB_A = H, IBF, INTE
    const outA = !this.obfA && this._ext(6) && this.inteA1;              // ACK_A = H, buffer prázdný, INTE
    const a = this.modeA === 2 ? inA || outA : this.modeA === 1 ? (this.aIn ? inA : outA) : false;
    const b = this.modeB === 1 && this.inteB && this._ext(2) && (this.bIn ? this.ibfB : !this.obfB);
    this._setIntr('A', a); this._setIntr('B', b);
  }
  _setIntr(group, level) {
    const key = group === 'A' ? '_intrA' : '_intrB';
    if (this[key] === level) return;
    this[key] = level;
    if (this.onIntr) this.onIntr(group, level);
  }

  // ---------------------------------------------------------------- strana CPU
  read(reg) {
    switch (reg & 3) {
      case 0: return this._readA();
      case 1: return this._readB();
      case 2: return this._readC();
      default: return 0xff;   // řídicí slovo nelze číst
    }
  }

  write(reg, value) {
    value &= 0xff;
    switch (reg & 3) {
      case 0: this._writeA(value); break;
      case 1: this._writeB(value); break;
      case 2: this.outC = (this.outC & ~this.cOutMask) | (value & this.cOutMask); break;
      default:
        if (value & 0x80) this._setMode(value);
        else this._bitSetReset((value >> 1) & 7, !!(value & 1));
    }
    this._updateIntr();
  }

  _readA() {
    if (this.modeA === 0) return this.aIn ? this.ext[0] : this.outA;
    if (this.modeA === 1 && !this.aIn) return this.outA;
    // mód 1 vstup nebo mód 2: čtení vrátí záchytný registr, shodí INTR a IBF
    const v = this.inA;
    this.ibfA = false;
    this._updateIntr();
    return v;
  }

  _readB() {
    if (this.modeB === 0) return this.bIn ? this.ext[1] : this.outB;
    if (!this.bIn) return this.outB;
    const v = this.inB;
    this.ibfB = false;
    this._updateIntr();
    return v;
  }

  // Port C: volné vstupy z vývodů, volné výstupy ze záchytného registru,
  // řídicí bity jako stavové slovo (IBF, OBF, INTR, a na místě STB/ACK příznak INTE).
  _readC() {
    const ctrl = this.ctrlMask;
    const freeIn = ~ctrl & ~this.cOutMask & 0xff;
    let v = (this.ext[2] & freeIn) | (this.outC & this.cOutMask);
    return v | this._status();
  }

  _status() {
    let s = 0;
    if (this.modeA === 1 && this.aIn) {
      if (this.ibfA) s |= bit(5);
      if (this.inteA2) s |= bit(4);
      if (this._intrA) s |= bit(3);
    } else if (this.modeA === 1) {
      if (!this.obfA) s |= bit(7);        // OBF je aktivní L
      if (this.inteA1) s |= bit(6);
      if (this._intrA) s |= bit(3);
    } else if (this.modeA === 2) {
      if (!this.obfA) s |= bit(7);
      if (this.inteA1) s |= bit(6);
      if (this.ibfA) s |= bit(5);
      if (this.inteA2) s |= bit(4);
      if (this._intrA) s |= bit(3);
    }
    if (this.modeB === 1) {
      if (this.inteB) s |= bit(2);
      if (this.bIn ? this.ibfB : !this.obfB) s |= bit(1);
      if (this._intrB) s |= bit(0);
    }
    return s;
  }

  _writeA(v) {
    this.outA = v;
    if (this.modeA === 2 || (this.modeA === 1 && !this.aIn)) this.obfA = true;
  }

  _writeB(v) {
    this.outB = v;
    if (this.modeB === 1 && !this.bIn) this.obfB = true;
  }

  // Nastavení / nulování bitu portu C. U řídicích bitů STB / ACK se tím ovládá INTE.
  _bitSetReset(n, on) {
    const m = bit(n);
    if (this.ctrlMask & m) {
      if (this.modeA === 1 && this.aIn && n === 4) this.inteA2 = on;
      else if (this.modeA === 1 && !this.aIn && n === 6) this.inteA1 = on;
      else if (this.modeA === 2 && n === 6) this.inteA1 = on;
      else if (this.modeA === 2 && n === 4) this.inteA2 = on;
      else if (this.modeB === 1 && n === 2) this.inteB = on;
      // IBF / OBF / INTR jsou výstupy obvodu, BSR na ně nemá vliv
      return;
    }
    if (this.cOutMask & m) this.outC = on ? this.outC | m : this.outC & ~m;
  }

  // ---------------------------------------------------------------- strana periferie
  // Co obvod vysílá na vývody portu. Vstupní vývody vrací to, co je na ně přivedeno zvenku.
  pins(port) {
    switch (port) {
      case 0: {
        if (this.modeA === 0) return this.aIn ? this.ext[0] : this.outA;
        if (this.modeA === 1) return this.aIn ? this.ext[0] : this.outA;
        // mód 2: výstupní budič je aktivní jen při ACK_A = L
        return this._ext(6) ? this.ext[0] : this.outA;
      }
      case 1:
        return this.bIn ? this.ext[1] : this.outB;
      case 2: {
        let v = 0;
        for (let n = 0; n < 8; n++) if (this.pin(n)) v |= bit(n);
        return v;
      }
      default: return 0xff;
    }
  }

  pin(n) {
    const m = bit(n);
    if (this.ctrlMask & m) {
      // řídicí výstupy obvodu
      if (n === 3) return this._intrA;
      if (n === 0) return this._intrB;
      if (n === 5 && (this.modeA === 2 || (this.modeA === 1 && this.aIn))) return this.ibfA;
      if (n === 7 && (this.modeA === 2 || (this.modeA === 1 && !this.aIn))) return !this.obfA;
      if (n === 1 && this.modeB === 1) return this.bIn ? this.ibfB : !this.obfB;
      // ostatní řídicí bity (STB, ACK) jsou vstupy
      return !!(this.ext[2] & m);
    }
    if (this.cOutMask & m) return !!(this.outC & m);
    return !!(this.ext[2] & m);
  }

  input(port, value) {
    if (port === 2) { for (let n = 0; n < 8; n++) this.setPin(n, !!(value & bit(n))); return; }
    this.ext[port] = value & 0xff;
  }

  setPin(n, high) {
    const m = bit(n), was = !!(this.ext[2] & m);
    this.ext[2] = high ? this.ext[2] | m : this.ext[2] & ~m;
    if (was === high || !(this.ctrlMask & m)) return;
    const falling = was && !high;
    if (falling) {
      // STB = L zachytí data a nastaví IBF; ACK = L uvolní výstupní buffer (OBF = H)
      if (n === 4 && (this.modeA === 2 || (this.modeA === 1 && this.aIn))) { this.inA = this.ext[0]; this.ibfA = true; }
      if (n === 6 && (this.modeA === 2 || (this.modeA === 1 && !this.aIn))) this.obfA = false;
      if (n === 2 && this.modeB === 1) {
        if (this.bIn) { this.inB = this.ext[1]; this.ibfB = true; }
        else this.obfB = false;
      }
    }
    this._updateIntr();
  }
}
