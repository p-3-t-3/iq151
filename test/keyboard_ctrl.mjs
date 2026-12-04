// CTRL a AltGr z klávesnice prohlížeče: CTRL jde k IQ i se znakem (monitor z něj
// udělá řídicí kód), ale ne u znaku napsaného přes AltGr. Alt bez znaku = FA.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { IQ151 } from '../src/iq151.js';
import { CHAR_MATRIX } from '../src/iq151_keyboard.js';

const rd = p => new Uint8Array(fs.readFileSync(new URL(p, import.meta.url)));
const ev = (key, code, mods = {}) => ({ key, code, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...mods });
const iq = new IQ151();
const kb = iq.keyboard;
const closed = ch => { const [r, c] = CHAR_MATRIX[ch]; return (kb.rows[r] & (1 << c)) === 0; };

// Ctrl+C: klávesa C sepnutá a zároveň CTRL (PC5)
iq.setBrowserKey(ev('Control', 'ControlLeft', { ctrlKey: true }), true);
assert.equal(kb.ctrl, true, 'samotný Ctrl');
iq.setBrowserKey(ev('c', 'KeyC', { ctrlKey: true }), true);
assert.ok(closed('C'), 'Ctrl+C: C v matici');
assert.equal(kb.ctrl, true, 'Ctrl+C: CTRL zůstává');
iq.setBrowserKey(ev('c', 'KeyC', { ctrlKey: true }), false);
iq.setBrowserKey(ev('Control', 'ControlLeft'), false);
assert.equal(kb.ctrl, false, 'Ctrl puštěný');

// Windows AltGr = Ctrl+Alt: '@' bez CTRL i bez FA
iq.setBrowserKey(ev('Control', 'ControlLeft', { ctrlKey: true }), true);
iq.setBrowserKey(ev('Alt', 'AltRight', { ctrlKey: true, altKey: true }), true);
iq.setBrowserKey(ev('@', 'KeyV', { ctrlKey: true, altKey: true }), true);
assert.ok(closed('@'), 'AltGr+V = @');
assert.equal(kb.ctrl, false, 'AltGr: CTRL potlačený');
assert.equal(kb.fa, false, 'AltGr: FA potlačené');
iq.setBrowserKey(ev('@', 'KeyV'), false);
assert.equal(kb.ctrl, true, 'po puštění znaku zase drží Ctrl');
iq.setBrowserKey(ev('Alt', 'AltRight'), false);
iq.setBrowserKey(ev('Control', 'ControlLeft'), false);

// AltGr hlášený modifikátorem AltGraph (Linux, macOS Option se neliší)
const altGraph = { ...ev('@', 'KeyQ', { ctrlKey: true }), getModifierState: m => m === 'AltGraph' };
iq.setBrowserKey(altGraph, true);
assert.equal(kb.ctrl, false, 'AltGraph: bez CTRL');
iq.setBrowserKey(altGraph, false);

// samotný Alt = FA, Alt se znakem ne
iq.setBrowserKey(ev('Alt', 'AltLeft', { altKey: true }), true);
assert.equal(kb.fa, true, 'Alt = FA');
iq.setBrowserKey(ev('!', 'Digit1', { altKey: true }), true);
assert.equal(kb.fa, false, 'Alt se znakem: bez FA');
iq.setBrowserKey(ev('!', 'Digit1'), false);
iq.setBrowserKey(ev('Alt', 'AltLeft'), false);
assert.equal(kb.fa, false);

// Skutečný běh: CTRL+C zastaví program v BASICu 6
const m = new IQ151(); m.loadMonitor(rd('../roms/Monitor-std.rom')); m.loadBasic6(rd('../modules/Basic6.rom')); m.reset();
const run = n => { for (let i = 0; i < n; i++) m.advanceWallTime(20); };
const key = (k, code, mods) => { m.setBrowserKey(ev(k, code, mods), true); run(5); m.setBrowserKey(ev(k, code, mods), false); run(12); };
const type = s => { for (const ch of s) key(ch, 'Key' + ch); key('Enter', 'Enter'); run(20); };
const screen = () => Array.from(m.vram, x => String.fromCharCode((x & 0x7f) < 32 ? 32 : x & 0x7f)).join('');
run(90);
type('10 GOTO 10'); type('RUN'); run(20);
assert.doesNotMatch(screen().slice(-400), /READY\s*$/, 'program běží');
m.setBrowserKey(ev('Control', 'ControlLeft', { ctrlKey: true }), true);
key('c', 'KeyC', { ctrlKey: true });
m.setBrowserKey(ev('Control', 'ControlLeft'), false);
run(30);
console.log(screen().match(/.{32}/g).filter(l => l.trim()).slice(-4).join('\n'));
assert.match(screen(), /BREAK|STOP|BRK/i, 'CTRL+C zastaví program');
console.log('PASS: Ctrl+znak, AltGr (Ctrl+Alt i AltGraph), Alt = FA, CTRL+C v BASICu');
