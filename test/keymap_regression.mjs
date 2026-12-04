import fs from 'node:fs';
import assert from 'node:assert/strict';
import {IQ151} from '../src/iq151.js';
import {KEY_CODES,SPECIAL_KEYS} from '../src/iq151_keyboard.js';
const iq=new IQ151();
iq.loadMonitor(new Uint8Array(fs.readFileSync(new URL('../roms/Monitor-std.rom',import.meta.url))));
// Matice proti tabulce kláves v monitoru (F927): řádek*8+sloupec = kód.
const rom=new Uint8Array(fs.readFileSync(new URL('../roms/Monitor-std.rom',import.meta.url)));
assert.deepEqual([...KEY_CODES],[...rom.subarray(0x927,0x967)],'KEY_CODES = tabulka monitoru F927');
for(const [code,row,col] of [[56,0,7],[73,1,7],[75,2,7],[13,4,4],[0x1d,4,5]]){
 assert.equal(iq.setKey(code,true),true);
 assert.equal(iq.keyboard.rows[row] & (1<<col),0);
 iq.setKey(code,false);
 assert.notEqual(iq.keyboard.rows[row] & (1<<col),0);
}
// Execute real monitor register editing: XA55<Enter> writes register A shadow
// at 0023h and returns to monitor command processing without resetting video.
const advance=n=>{for(let i=0;i<n;i++)iq.advanceWallTime(20)};
advance(80);
const type=code=>{iq.setKey(code,true);advance(6);iq.setKey(code,false);advance(18)};
for(const code of [88,65,53,53,13]) type(code);
assert.equal(iq.ram[0x23],0x55,'XA55 + Enter must store 55h as A register');
assert.equal(iq.vram[0],0x4d,'screen must still begin with MONITOR, not clear');
assert.equal(iq.ram[6]&31,0,'key must be released');
for(const code of [88,65]) type(code);
assert.equal(iq.ram[0x23],0x55,'XA must preserve edited value');
assert.equal(iq.vram[0],0x4d);
// Insert/Delete prohlížeče jsou INS/DEL IQ, ne '-' a '.' (dřívější kódy AWT).
for(const [key,code] of [['Insert',0x1c],['Delete',0x1d],['ArrowLeft',0x08],['Home',0x0c]]){
 const i=KEY_CODES.indexOf(code);
 assert.equal(iq.setBrowserKey({key,code:key},true),true,key);
 assert.equal(iq.keyboard.rows[i>>3]&(1<<(i&7)),0,key);
 iq.setBrowserKey({key,code:key},false);
}
assert.equal(SPECIAL_KEYS.Insert,0x1c);
console.log('PASS: KEY_CODES = monitor F927, 8/I/K/CR/DEL, Insert/Delete/šipky, XA55<Enter> stores 55h, no reset');
