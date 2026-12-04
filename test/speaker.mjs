// Reproduktor: změny PC3 se zapisují s taktem a SpeakerPcm z nich dělá zvuk
// nezávisle na tom, jak se změny rozdělí do snímků.
import assert from 'node:assert/strict';
import { IQ151 } from '../src/iq151.js';
import { SpeakerPcm } from '../src/iq151_speaker.js';

const CLK = 2048000, SR = 48000;
// obdélník f Hz se střídou duty po dobu sec
const square = (f, sec, duty = 0.5) => {
  const ev = [], period = CLK / f;
  for (let t = 0; t < sec * CLK; t += period) ev.push({ cycle: Math.round(t), bit: 1 }, { cycle: Math.round(t + period * duty), bit: 0 });
  return ev;
};
const render = (events, end, cuts) => {
  const pcm = new SpeakerPcm(SR, CLK), parts = [];
  let from = 0;
  for (const cut of [...cuts, end]) {
    parts.push(...pcm.render(events.filter(e => e.cycle >= from && e.cycle < cut), cut));
    from = cut;
  }
  return parts;
};

// 1 kHz: kmitočet podle průchodů nulou, amplituda kolem hlasitosti
const tone = render(square(1000, 0.5), CLK / 2, []);
assert.equal(tone.length, SR / 2, 'počet vzorků odpovídá času');
const tail = tone.slice(SR / 4);
let crossings = 0;
for (let i = 1; i < tail.length; i++) if ((tail[i - 1] < 0) !== (tail[i] < 0)) crossings++;
assert.ok(Math.abs(crossings / 2 / 0.25 - 1000) < 10, `1 kHz, naměřeno ${crossings / 2 / 0.25} Hz`);
const peak = Math.max(...tail.map(Math.abs));
assert.ok(peak > 0.15 && peak < 0.45, `amplituda ${peak}`);

// rozdělení do snímků nemění výsledek
const ev = square(1234, 0.2, 0.3);
const whole = render(ev, CLK / 5, []);
const cuts = []; for (let c = 777; c < CLK / 5; c += 30011) cuts.push(c);
const split = render(ev, CLK / 5, cuts);
assert.equal(split.length, whole.length);
assert.ok(whole.every((v, i) => Math.abs(v - split[i]) < 1e-9), 'stejný výstup při dělení do snímků');

// úzké pulzy (30 µs z každé 1 ms) se neztratí
const narrow = render(square(1000, 0.2, 0.03), CLK / 5, []).slice(SR / 20);
assert.ok(Math.max(...narrow.map(Math.abs)) > 0.05, 'úzké pulzy jsou slyšet');

// ticho: bez změn se výstup ustálí na nule (žádná stejnosměrná složka)
const hold = render([{ cycle: 0, bit: 1 }], CLK, []);
assert.ok(Math.abs(hold[hold.length - 1]) < 1e-3, 'stálá jednička dozní do ticha');

// čítač taktů začne znovu (nový stroj): žádná výjimka ani záporný počet
const pcm = new SpeakerPcm(SR, CLK);
pcm.render([], CLK);
assert.ok(pcm.render([], 1000).length >= 0);

// emulátor zapisuje jen změny PC3 (BSR na 87h: 07 = PC3 do 1, 06 = do 0)
const iq = new IQ151();
iq.takeSpeakerEvents();
for (const v of [0x07, 0x07, 0x06, 0x07]) iq.ioWrite(0x87, v);
assert.deepEqual(iq.takeSpeakerEvents().map(e => e.bit), [1, 0, 1], 'jen změny úrovně');
assert.deepEqual(iq.takeSpeakerEvents(), [], 'odebráno');
console.log('PASS: reproduktor — 1 kHz, nezávislost na snímcích, úzké pulzy, ticho, PC3 z emulátoru');
