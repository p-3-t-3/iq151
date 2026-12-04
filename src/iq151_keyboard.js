// Klávesnice IQ 151: matice 8×8 na 8255 (porty 84–87), aktivní v nule.
//
// Rozložení je odvozené z obsluhy klávesnice v monitoru (Monitor-std, F8C9):
//   - port B vybírá řádek, port A vrací sloupec (oba aktivní v nule);
//   - kód klávesy = KEY_CODES[řádek*8 + sloupec] (tabulka v ROM na F927);
//   - SHIFT (PC4): kódy < 40h XOR 10h, kódy ≥ 40h XOR 20h (malá písmena),
//     CTRL (PC5): kódy ≥ 40h AND 1Fh; kódy < 21h (mezera, řídicí) beze změny.
// Funkce řídicích kláves ověřené v BASICu 6: 0D CR, 08 ←, 18 →, 19 ↑, 1A ↓,
// 0C domů, 1D smazat znak, 1C vložit mezeru, 01 nový řádek bez odeslání.
export const KEY_CODES = Uint8Array.of(
  0x31,0x32,0x33,0x34,0x35,0x36,0x37,0x38,  // 1 2 3 4 5 6 7 8
  0x51,0x57,0x45,0x52,0x54,0x59,0x55,0x49,  // Q W E R T Y U I
  0x41,0x53,0x44,0x46,0x47,0x48,0x4a,0x4b,  // A S D F G H J K
  0x5a,0x58,0x43,0x56,0x42,0x4e,0x4d,0x2c,  // Z X C V B N M ,
  0x39,0x4f,0x4c,0x2e,0x0d,0x1d,0x1c,0x01,  // 9 O L . CR DEL INS 01
  0x30,0x50,0x3b,0x2f,0x5c,0x1e,0x08,0x02,  // 0 P ; / \ 1E ← 02
  0x5e,0x5b,0x5d,0x1a,0x05,0x0b,0x0c,0x04,  // ^ [ ] ↓ 05 0B HOME 04
  0x2d,0x40,0x3a,0x20,0x5f,0x19,0x18,0x03,  // - @ : mezera _ ↑ → 03
);

// Pozice [řádek, sloupec] klávesy s daným kódem (bez SHIFTu).
export const keyPosition = code => {
  const i = KEY_CODES.indexOf(code);
  return i < 0 ? null : [i >> 3, i & 7];
};

const shifted = c => c < 0x21 ? c : c < 0x40 ? c ^ 0x10 : c ^ 0x20;

// Tisknutelný znak → [řádek, sloupec, SHIFT]. Spočítané z KEY_CODES a pravidla
// SHIFTu v monitoru; přednost má znak bez SHIFTu (mezera není SHIFT+0).
export const CHAR_MATRIX = {};
for (const useShift of [0, 1])
  KEY_CODES.forEach((c, i) => {
    const v = useShift ? shifted(c) : c;
    if (v < 0x20 || v > 0x7e || (useShift && c < 0x21)) return;
    CHAR_MATRIX[String.fromCharCode(v)] ??= [i >> 3, i & 7, useShift];
  });

// Netisknutelné klávesy prohlížeče (KeyboardEvent.key) → kód klávesy IQ.
export const SPECIAL_KEYS = {
  Enter: 0x0d, Backspace: 0x1d, Delete: 0x1d, Insert: 0x1c,
  ArrowLeft: 0x08, ArrowRight: 0x18, ArrowUp: 0x19, ArrowDown: 0x1a,
  Home: 0x0c, PageUp: 0x0b, PageDown: 0x1e, F5: 0x05,
};

// Znak napsaný přes AltGr: prohlížeč hlásí modifikátor AltGraph, nebo (Windows)
// přijde Alt spolu s Ctrl, ať v události, nebo jako držená klávesa.
function typedWithAltGr(event, held) {
  if (event.getModifierState?.('AltGraph')) return true;
  if (!event.altKey) return false;
  if (event.ctrlKey) return true;
  for (const k of held.values()) if (k.modifier === 'ctrl') return true;
  return false;
}

// The host's printed character must be converted to the IQ 151's key+SHIFT,
// not to a physical host keyCode. Modifier inputs live on 8255 PC4-PC7.
export class IQKeyboard {
  constructor(){this.reset()}
  reset(){
    this.rawRows=new Uint8Array(8).fill(0xff);
    this.rows=new Uint8Array(8).fill(0xff);
    this.held=new Map();
    this.shift=this.ctrl=this.fa=this.fb=false;
  }
  // Stisk klávesy podle kódu IQ (KEY_CODES): ASCII u písmen, číslic, mezery, CR.
  key(code,down){
    const coord=keyPosition(code);if(!coord)return false;
    const [r,c]=coord;
    if(down)this.rawRows[r]&=~(1<<c);else this.rawRows[r]|=1<<c;
    this.refresh();return true;
  }
  refresh(){
    this.rows.set(this.rawRows);
    const printable=[];
    let physicalShift=false;
    let physicalAlt=false;
    let physicalCtrl=false;
    this.ctrl=this.fa=this.fb=false;
    for(const entry of this.held.values()){
      if(entry.coord){
        const [r,c]=entry.coord;
        this.rows[r]&=~(1<<c);
        if(entry.printable)printable.push(entry);
      }
      if(entry.modifier==='shift')physicalShift=true;
      if(entry.modifier==='ctrl')physicalCtrl=true;
      if(entry.modifier==='host-alt')physicalAlt=true;
      if(entry.modifier==='fa')this.fa=true;
      if(entry.modifier==='fb')this.fb=true;
    }
    // Typed characters may need a different IQ SHIFT
    // than the physical PC keyboard (e.g. @ or punctuation on national layouts).
    // During host-key rollover, the newest printable key determines the
    // IQ's SH level. A previous held key may require the opposite SH level.
    this.shift=printable.length>0?printable[printable.length-1].shift:physicalShift;
    // A host Alt/Option or AltGr (Ctrl+Alt) combination can produce an
    // ordinary ASCII symbol on non-US keyboards. Suppress its host modifier
    // signals *while a printable character is active*. The IQ 8255 still
    // receives the character's correct SH bit through PC4.
    // CTRL ale k IQ jde i se znakem: monitor z něj dělá řídicí kód (F8FE,
    // kódy ≥ 40h AND 1Fh), BASIC tak dostane např. CTRL+C. Výjimka je znak
    // napsaný přes AltGr: Windows k němu Ctrl přidává samo, IQ ho mít nemá.
    this.ctrl = physicalCtrl && !printable.some(e=>e.viaAltGr);
    if (physicalAlt && !printable.length) this.fa = true;
  }
  browserKey(event,down){
    // Keyup uses code rather than key because key changes when SHIFT is released.
    const id=event.code || `keyCode:${event.keyCode}`;
    if(!down){
      if(!this.held.has(id))return false;
      this.held.delete(id);this.refresh();return true;
    }
    if(this.held.has(id))return true; // ignore host auto-repeat
    if(event.metaKey)return false;  // don't capture Cmd/Ctrl+OS shortcuts
    let entry=null;
    const mods={Shift:'shift',Control:'ctrl',Alt:'host-alt'};
    // National layouts (e.g. Czech Mac) can report '+' for bare Digit1 and
    // accented letters for Digit2..Digit0. An unmodified number-row key
    // always enters its physical digit; modified chords still use event.key
    // so existing Shift/Option/AltGr punctuation keeps working.
    const heldModifier=[...this.held.values()].some(k=>
      k.modifier==='shift'||k.modifier==='ctrl'||k.modifier==='host-alt');
    const bareDigit=/^Digit[0-9]$/.test(event.code??'') &&
      !heldModifier && !event.shiftKey && !event.altKey &&
      !event.ctrlKey && !event.metaKey;
    if(mods[event.key])entry={modifier:mods[event.key]};
    else if(bareDigit){
      const [row,col,shift]=CHAR_MATRIX[event.code.slice(-1)];
      entry={coord:[row,col],shift:!!shift,printable:true,viaAltGr:typedWithAltGr(event,this.held)};
    }
    else if(event.key?.length===1 && Object.hasOwn(CHAR_MATRIX,event.key)){
      const [row,col,shift]=CHAR_MATRIX[event.key];
      // Always translate the *resulting* host character for punctuation.
      // For letters the IQ is uppercase without SH and lowercase with SH;
      // use host SHIFT rather than host letter case (Caps Lock differs).
      const alphabetic = /^[A-Za-z]$/.test(event.key);
      const hostShift = !!event.shiftKey || [...this.held.values()].some(k => k.modifier === 'shift');
      const shiftLine = alphabetic ? hostShift : !!shift;
      entry={coord:[row,col],shift:shiftLine,printable:true,viaAltGr:typedWithAltGr(event,this.held)};
    } else {
      const code=SPECIAL_KEYS[event.key];
      if(code!==undefined)entry={coord:keyPosition(code),printable:false};
    }
    if(!entry)return false;
    this.held.set(id,entry);this.refresh();return true;
  }
  readA(b){let x=0xff;for(let r=0;r<8;r++)if(!(b&(1<<r)))x&=this.rows[r];return x}
  readB(a){let x=0xff;for(let r=0;r<8;r++)if((this.rows[r]|a)!==0xff)x&=~(1<<r);return x}
}
