// Test obvodu 8255A podle katalogového listu Intel: módy 0, 1, 2, BSR, stavové slovo, INTR.
import assert from 'node:assert/strict';
import { I8255, PORT } from '../src/i8255.js';
const { A, B, C, CTRL } = PORT;
const mode = (aMode, aIn, cHiIn, bMode, bIn, cLoIn) =>
  0x80 | (aMode << 5) | (aIn << 4) | (cHiIn << 3) | (bMode << 2) | (bIn << 1) | cLoIn;

// --- RESET: 9Bh, všechny porty vstupní -------------------------------------
{
  const p = new I8255();
  assert.equal(p.ctrl, 0x9b);
  p.input(A, 0x12); p.input(B, 0x34); p.input(C, 0x56);
  assert.equal(p.read(A), 0x12); assert.equal(p.read(B), 0x34); assert.equal(p.read(C), 0x56);
  assert.equal(p.read(CTRL), 0xff, 'řídicí slovo nelze číst');
}

// --- mód 0: výstupy záchytné, vstupy bez záchytu, port C rozdělený ------------
{
  const p = new I8255();
  p.write(CTRL, mode(0, 0, 1, 0, 1, 0));   // A out, C hi in, B in, C lo out
  p.write(A, 0xa5);
  assert.equal(p.pins(A), 0xa5, 'A výstup na vývodech');
  assert.equal(p.read(A), 0xa5, 'A výstup se čte zpět ze záchytného registru');
  p.input(B, 0x3c); assert.equal(p.read(B), 0x3c);
  p.input(B, 0x3d); assert.equal(p.read(B), 0x3d, 'mód 0 vstup bez záchytu');
  p.input(C, 0x90);
  p.write(C, 0x0f);
  assert.equal(p.read(C), 0x9f, 'C: horní půlka ze vstupu, dolní ze záchytného registru');
  assert.equal(p.pins(C) & 0x0f, 0x0f);
  // zápis módu vynuluje výstupy
  p.write(CTRL, mode(0, 0, 0, 0, 0, 0));
  assert.equal(p.pins(A), 0); assert.equal(p.read(C), 0);
}

// --- BSR: nastavení / nulování bitu portu C ----------------------------------
{
  const p = new I8255();
  p.write(CTRL, mode(0, 0, 0, 0, 0, 0));   // vše výstup
  p.write(CTRL, (5 << 1) | 1); assert.equal(p.read(C), 0x20);
  p.write(CTRL, (0 << 1) | 1); assert.equal(p.read(C), 0x21);
  p.write(CTRL, (5 << 1) | 0); assert.equal(p.read(C), 0x01);
  assert.equal(p.ctrl & 0x80, 0x80, 'BSR nemění řídicí slovo');
}

// --- mód 1, port A vstup: STB → IBF, INTR, čtení shodí IBF a INTR -------------
{
  const intr = [];
  const p = new I8255({ onIntr: (g, l) => intr.push(`${g}${+l}`) });
  p.write(CTRL, mode(1, 1, 0, 0, 0, 0));
  p.write(CTRL, (4 << 1) | 1);                     // INTE_A = 1 (BSR PC4)
  assert.equal(p.read(C) & 0x38, 0x10, 'stav: INTE_A, IBF = 0, INTR = 0');
  p.input(A, 0x5a);
  p.setPin(4, false);                              // STB_A = L → záchyt
  assert.equal(p.pin(5), true, 'IBF_A = H');
  p.input(A, 0x00);                                // data na sběrnici už pryč
  assert.equal(p.intrA, false, 'INTR až po náběžné hraně STB');
  p.setPin(4, true);
  assert.equal(p.intrA, true); assert.equal(p.pin(3), true, 'INTR_A na PC3');
  assert.equal(p.read(C) & 0x38, 0x38, 'stav: IBF, INTE, INTR');
  assert.equal(p.read(A), 0x5a, 'čte se záchytný registr');
  assert.equal(p.pin(5), false, 'čtení shodí IBF');
  assert.equal(p.intrA, false, 'čtení shodí INTR');
  assert.deepEqual(intr, ['A1', 'A0']);
  // bez INTE se INTR nenastaví
  p.write(CTRL, (4 << 1) | 0);
  p.setPin(4, false); p.setPin(4, true);
  assert.equal(p.intrA, false);
  assert.equal(p.pin(5), true);
  p.write(CTRL, (4 << 1) | 1);
  assert.equal(p.intrA, true, 'INTR je úrovňový: zapnutí INTE při plném IBF ho nastaví hned');
}

// --- mód 1, port A výstup: zápis → OBF = L, ACK → OBF = H, INTR ----------------
{
  const p = new I8255();
  p.write(CTRL, mode(1, 0, 0, 0, 0, 0));
  assert.equal(p.intrA, false, 'bez INTE žádné INTR');
  p.write(CTRL, (6 << 1) | 1);                     // INTE_A = 1 (BSR PC6)
  assert.equal(p.pin(7), true, 'po módu OBF_A neaktivní (H)');
  assert.equal(p.intrA, true, 'prázdný buffer + ACK = H + INTE → INTR hned');
  p.write(A, 0xc3);
  assert.equal(p.pin(7), false, 'OBF_A = L, data čekají');
  assert.equal(p.pins(A), 0xc3);
  assert.equal(p.read(C) & 0xc8, 0x40, 'stav: OBF aktivní (bit 7 = 0), INTE, zápis shodil INTR');
  p.setPin(6, false);                              // ACK_A = L
  assert.equal(p.pin(7), true, 'ACK uvolní OBF');
  assert.equal(p.intrA, false);
  p.setPin(6, true);
  assert.equal(p.intrA, true, 'INTR po náběžné hraně ACK');
  p.write(A, 0x11);
  assert.equal(p.intrA, false, 'zápis shodí INTR');
}

// --- mód 1, port B vstup a výstup (PC0–PC2) -----------------------------------
{
  const p = new I8255();
  p.write(CTRL, mode(0, 0, 0, 1, 1, 0));           // B mód 1 vstup
  p.write(CTRL, (2 << 1) | 1);                     // INTE_B
  p.input(B, 0x77); p.setPin(2, false);
  assert.equal(p.pin(1), true, 'IBF_B');
  p.setPin(2, true);
  assert.equal(p.intrB, true); assert.equal(p.pin(0), true, 'INTR_B na PC0');
  assert.equal(p.read(B), 0x77);
  assert.equal(p.pin(1), false); assert.equal(p.intrB, false);

  p.write(CTRL, mode(0, 0, 0, 1, 0, 0));           // B mód 1 výstup
  p.write(B, 0x42);
  assert.equal(p.pin(1), false, 'OBF_B = L');
  assert.equal(p.pins(B), 0x42);
  p.setPin(2, false); assert.equal(p.pin(1), true, 'ACK_B uvolní OBF_B');
  p.setPin(2, true); assert.equal(p.intrB, false, 'bez INTE_B žádné INTR');
}

// --- volné bity portu C v módu 1 se řídí D3 / D0 a nejdou přepsat řídicí ------
{
  const p = new I8255();
  p.write(CTRL, mode(1, 1, 0, 0, 0, 0));           // A mód 1 vstup: PC3–5 řídicí, PC6–7 výstup, PC0–2 výstup
  p.write(C, 0xff);
  assert.equal(p.pin(6) && p.pin(7) && p.pin(0) && p.pin(1) && p.pin(2), true, 'volné výstupy nastaveny');
  assert.equal(p.pin(5), false, 'IBF nejde přepsat zápisem do C');
  assert.equal(p.pin(3), false, 'INTR nejde přepsat zápisem do C');
}

// --- mód 2: obousměrný port A -------------------------------------------------
{
  const p = new I8255();
  p.write(CTRL, mode(2, 0, 0, 0, 0, 0));
  p.write(CTRL, (6 << 1) | 1); p.write(CTRL, (4 << 1) | 1);   // INTE1, INTE2
  assert.equal(p.read(C) & 0xf8, 0xd8, 'stav: OBF neaktivní (bit7 = 1), INTE1, INTE2, INTR (výstup prázdný)');
  // CPU → periferie
  p.input(A, 0xee);
  p.write(A, 0x99);
  assert.equal(p.pin(7), false, 'OBF_A = L');
  assert.equal(p.pins(A), 0xee, 'budič vypnutý, dokud není ACK');
  p.setPin(6, false);
  assert.equal(p.pins(A), 0x99, 'ACK = L zapne budič');
  assert.equal(p.pin(7), true);
  p.setPin(6, true);
  assert.equal(p.pins(A), 0xee, 'po ACK budič zase vypnutý');
  assert.equal(p.intrA, true, 'INTR (výstupní strana)');
  // periferie → CPU
  p.input(A, 0x3c); p.setPin(4, false); p.setPin(4, true);
  assert.equal(p.pin(5), true, 'IBF_A');
  assert.equal(p.read(A), 0x3c);
  assert.equal(p.pin(5), false);
  assert.equal(p.intrA, true, 'INTR stále drží výstupní strana (buffer prázdný)');
  p.write(A, 0x01);
  assert.equal(p.intrA, false, 'nový zápis: buffer plný, IBF prázdný → INTR = 0');
}

// --- přesně jako děrovač v monitoru IQ 151 (F6D9): B mód 1 výstup, čeká na PC0 = INTR_B ---
{
  const p = new I8255();
  p.write(CTRL, 0xb4);              // A mód 1 vstup, B mód 1 výstup (tak port nastaví monitor pro STAPER)
  p.write(CTRL, 0x05);              // BSR PC2 = 1 → INTE_B
  p.write(CTRL, 0x0e); p.write(CTRL, 0x0d);   // monitor: PC7 = 0, PC6 = 1
  assert.equal(p.read(C) & 1, 1, 'monitor může zapsat první bajt');
  p.write(B, 0x31);
  assert.equal(p.read(C) & 1, 0, 'čeká, dokud periferie nepotvrdí');
  assert.equal(p.pin(1), false, 'periferie vidí OBF_B = L');
  p.setPin(2, false); assert.equal(p.pins(B), 0x31); p.setPin(2, true);
  assert.equal(p.read(C) & 1, 1, 'po ACK_B může zapsat další bajt');
}

console.log('PASS: 8255A — módy 0, 1, 2, BSR, stavové slovo, INTR');
