// Vložení HEX přes snímač děrné pásky (STAPER, porty F8–FB) a zavaděč monitoru F3BA,
// stejně jako na skutečném IQ. Vícestupňový HEX (Hlípa) si další části čte svým
// zavaděčem: titulek a průběh se ukážou během nahrávání, hra pak běží v GRAFIKu.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { IQ151 } from '../src/iq151.js';
import { SdCard } from '../src/sd_card.js';

const rd = p => new Uint8Array(fs.readFileSync(new URL(p, import.meta.url)));
const screen = iq => Array.from({ length: 32 }, (_, r) =>
  Array.from(iq.vram.slice(r * 32, r * 32 + 32), x => String.fromCharCode((x & 0x7f) < 32 ? 32 : x & 0x7f)).join('')).join('\n');
const boot = (opts = {}) => {
  const iq = new IQ151(opts); iq.loadMonitor(rd('../roms/Monitor-std.rom'));
  for (let i = 0; i < 100; i++) iq.advanceWallTime(20);
  return iq;
};
const run = (iq, ms, until = () => false) => { for (let t = 0; t < ms && !until(); t += 20) iq.advanceWallTime(20); };

// --- Hlípa: zavaděč, titulek, průběh, start hry ------------------------------
{
  const iq = boot({ grafik: true });
  let done = false;
  assert.equal(iq.streamHex(rd('../bins/hlipa4iq32.hex'), { onDone: () => { done = true; } }), true);
  run(iq, 100);
  assert.ok(iq.reader, 'zavaděč běží');
  assert.equal(iq.ram[3] & 0x0c, 0x04, 'čtečka v (0003) přepnutá na STAPER');
  const bar = () => iq.vram.filter(b => b === 0xa0).length;   // průběh: inverzní mezery
  run(iq, 500);
  assert.match(screen(iq).replace(/ +/g, ' '), /NAHRAVA SE HLIPA/, 'zavaděč 1. části vypsal titulek');
  run(iq, 2500);
  assert.ok(iq.reader, 'po 3 s se ještě nahrává');
  assert.ok(iq.grafik.vram.some(b => b), 'volání 0300 během nahrávání nakreslí obrázek do GRAFIKu');
  const early = bar();
  run(iq, 2000);
  assert.ok(bar() > early && early > 0, `průběh roste (${early} → ${bar()})`);
  run(iq, 20000, () => done);
  assert.equal(done, true, 'páska dočtena');
  assert.equal(iq.reader, null, 'porty F8–FB uvolněny');
  const pages = new Set();
  for (let i = 0; i < 300; i++) { iq.advanceWallTime(20); pages.add(iq.cpu.pc >> 8); }
  assert.ok(![...pages].some(x => x < 3 || x >= 0xf0), 'hra neskončí v zavaděči ani v monitoru');
}

// --- jednodílný HEX: monitor skočí na adresu z EOF záznamu ---------------------
{
  const iq = boot();
  const io = iq.ram[3];
  let done = false;
  iq.streamHex(rd('../bins/MESTO_IQ_G.hex'), { onDone: () => { done = true; } });
  run(iq, 20000, () => done);
  assert.equal(done, true);
  run(iq, 2000);
  assert.match(screen(iq), /M E S T O  R O B O T U/, 'Město robotů běží');
  assert.equal(iq.ram[3], io, '(0003) vrácen, program ho nepoužil');
}

// --- s připojeným SD-ROM: po nahrání patří porty zase SD-ROM -----------------
{
  const iq = boot();
  const sd = iq.attachSdRom(new SdCard());
  let done = false;
  iq.streamHex(rd('../programs/invaders.hex'), { onDone: () => { done = true; } });
  assert.equal(iq.sdrom, sd);
  run(iq, 20000, () => done);
  assert.equal(done, true);
  assert.equal(iq.reader, null);
  assert.equal(iq.sdrom, sd, 'SD-ROM zůstal připojený');
}

// --- vložení hned po RESETu (?BIN= po přestavbě stroje): počká na start monitoru
{
  const iq = boot({ grafik: true });
  iq.reset();
  let done = false;
  iq.streamHex(rd('../bins/hlipa4iq32.hex'), { onDone: () => { done = true; } });
  assert.equal(iq.reader, null, 'během RESETu se zavaděč nespustí');
  assert.equal(iq.readerBusy, true);
  run(iq, 20000, () => done);
  assert.equal(done, true, 'Hlípa nahrána i po vložení hned po RESETu');
  assert.ok(iq.grafik.vram.some(b => b));
}

// --- RESET během nahrávání pásku zahodí ----------------------------------------
{
  const iq = boot({ grafik: true });
  iq.streamHex(rd('../bins/hlipa4iq32.hex'));
  run(iq, 500);
  iq.reset();
  assert.equal(iq.readerBusy, false);
}

console.log('PASS: snímač STAPER — HEX přes zavaděč monitoru, vícestupňová Hlípa s titulkem, SD-ROM, RESET');
