# SD-ROM pro IQ 151 — popis protokolu

> **Stav (2026-12-04):** emulace SD-ROM byla z emulátoru odstraněna (kód převzatý z Java emulátoru,
> nahrávání HEX nově zajišťuje snímač STAPER). Tento popis zůstává jako podklad pro případnou novou
> implementaci pod MIT. Zmíněný test `test/sdrom.mjs` a soubor `__BLOADER.BAS` jsou jen v historii gitu
> (commit `b0f2548`).

Popis chování modulu SD-ROM, jak ho vidí IQ 151 na portech `F8–FB`. Slouží jako zadání pro novou
implementaci emulátoru pod licencí MIT. Popisuje jen pozorovatelné chování: porty, signály, pořadí
bajtů a časování. Kód emulátoru z něj nevychází a nemá ho kopírovat.

Zdroje:
- chování současného emulátoru a jeho test `test/sdrom.mjs`;
- program na straně IQ: správce `__BLOADER.BAS` a rutina děrovače v monitoru (`F6D9`);
- katalogový list Intel 8255A;
- návod k obsluze a technický popis modulu STAPER (`docs/modul_staper.pdf`, ze sapi.cz; výrobce ZPA
  už neexistuje a dokumentace se volně šíří);
- ROM BASIC 6 / BASIC G (příkazy `PTAPE`, `PLIST`) a monitor `Monitor-std`.

Místa, kde si nejsme jistí skutečným hardwarem, jsou označená **(ověřit)**.

## 1. Zapojení

Modul je na IQ 151 vidět jako obvod 8255:

| Port | Registr |
|---|---|
| `F8` | port A: data modul → IQ, příkazy IQ → modul |
| `F9` | port B: data IQ → modul (ukládání) |
| `FA` | port C: handshake a stav |
| `FB` | řídicí registr |

Na straně modulu je mikrořadič, v textu „modul“. Pracuje se signály portů jako periferie
(STB, ACK, datové vodiče).

Port se používá ve dvou nastaveních:

| Řídicí slovo | Význam | Kdy |
|---|---|---|
| `B4h` | A mód 1 vstup, B mód 1 výstup | modul posílá data (loader, adresář, soubor), IQ ukládá |
| `81h` | A mód 0 výstup, C horní půlka výstup, C dolní vstup | IQ posílá příkaz |

Po `B4h` následují bitové zápisy `09h` (PC4 = 1, INTE_A) a `05h` (PC2 = 1, INTE_B).

Vývody portu C v nastavení `B4h`:

| Vývod | Signál |
|---|---|
| PC4 | STB_A, modul strobuje bajt do portu A |
| PC5 | IBF_A, IQ ještě bajt nepřečetlo |
| PC3 | INTR_A, bajt čeká na IQ |
| PC1 | OBF_B, IQ zapsalo bajt do portu B |
| PC2 | ACK_B, modul bajt převzal |
| PC0 | INTR_B, IQ může zapsat další bajt |

Nastavení `B4h`, `09h`, `05h` zapisuje monitor při studeném startu (`F899`), správce SD-ROM ho
obnovuje po každém příkazu. Rutiny monitoru pro čtení (`F6EB`) a zápis (`F6D9`) port samy
nenastavují, spoléhají na stav po startu.

Současný emulátor po startu a před každým odesíláním zapíše `B4h`, `09h` a `05h` do 8255 sám,
jakoby za modul. Na skutečném hardwaru to dělá jen IQ. Nová implementace má port nastavovat jen
ze strany IQ a sama řídicí registr nepřepisovat.

## 2. Časování

- **Start:** modul je aktivní asi 1 s po resetu IQ (2 048 000 taktů při 2,048 MHz). Před tím na nic
  nereaguje.
- **Odezva:** mezi přijetím příkazu a prvním bajtem odpovědi je prodleva asi 50 ms (100 000 taktů).
  Skutečný modul tu dobu otevírá soubor na kartě. Monitor i správce před příjmem jednou přečtou
  `F8` a zahodí starý bajt. Kdyby první bajt odpovědi přišel dřív, ztratil by se.
- Rychlost přenosu jednotlivých bajtů určuje jen handshake, modul nijak nečeká.

## 3. Přenos modul → IQ (port A, mód 1)

Port je nastavený na `B4h`. Pro každý bajt:

1. Modul položí bajt na PA0–7 a dá krátký puls STB_A (PC4 L → H). 8255 bajt zachytí: IBF_A = H,
   po náběžné hraně STB i INTR_A = H.
2. IQ čeká na INTR_A (`IN FA`, `ANI 08h`) a přečte `F8`. Tím IBF_A i INTR_A spadnou.
3. Modul čeká, až IBF_A spadne, a pošle další bajt.

## 4. Přenos IQ → modul (příkaz, port v nastavení `81h`)

Bajt příkazu jde přes port A v módu 0. Handshake je přepínací: obě strany mění úroveň signálu,
nepoužívají pulsy.

- **IQ:** PC5 (výstup) přepne pokaždé, když položí nový bajt na PA.
- **Modul:** PC2 (vstup na straně IQ) přepne pokaždé, když je připravený na další bajt.

Postup na straně IQ (správce):
1. Zapíše `81h` do `FB` a `00h` do `FA`. Pamatuje si, že PC2 = 0 a další hodnota PC5 = 1.
2. Pro každý bajt:
   1. čeká, až se PC2 liší od zapamatované hodnoty, a novou hodnotu si zapamatuje;
   2. zapíše bajt do `F8`;
   3. zapíše přepnutou hodnotu PC5 do `FA`.

Postup na straně modulu pro každý bajt:
1. přepne PC2;
2. čeká na změnu PC5;
3. přečte PA.

## 5. Spuštění: nabídka loaderu

1. Asi 1 s po resetu začne modul posílat soubor `__BLOADER.BAS` z kořene karty podle oddílu 3.
2. IQ si ho vyzvedne jednou ze dvou cest (oddíl 5.1):
   - příkazem **`PTAPE`** v BASICu, což je běžná cesta;
   - příkazem **`L`** v monitoru se čtečkou přepnutou na Staper (`(0003) = 55h`).
3. Soubor obsahuje dvě části: BASICový zavaděč (POKE … `CALL`) a Intel HEX se správcem SD-ROM
   (načítá se na `1000h`).
4. **Konec HEX:** soubor končí záznamem `:00aaaa01cc`. Modul odešle jen jeho začátek `:00aaaa0`, tedy
   i první znak typu, a dál neposílá. Monitor po načtení adresy záznamu s nulovou délkou spustí
   program na adrese `aaaa` a zbytek záznamu nečte.

   **(ověřit)** U loaderu je to `:00100001EF`: odejde `:0010000`, správce startuje na `1000h`.
   Poslední odeslaný `0` zůstane zachycený v portu A. Monitor a správce ho zahodí podle oddílu 2.
5. Pak modul přejde na příjem příkazů (oddíl 4). Pokud na kartě loader není, přejde na příjem
   příkazů hned.

### 5.1 Jak loader projde přes `PTAPE`

Zjištěno z ROM BASIC 6 / BASIC G (modul `C800–E7FF`) a monitoru `Monitor-std`.

**`PTAPE` (paper tape) v BASICu.** Přepne vstup BASICu na děrnou pásku a vrátí se do hlavní smyčky,
jako by se text psal z klávesnice.
- BASIC 6 si zařízení pamatuje v bajtu `00EA`: bity 6–7 jsou vstup, bity 0–1 výstup. Pro děrnou pásku
  jsou bity 6–7 = `01`. Obsluha je na `CAE1`.
- Znaky čte přes vektor monitoru `F806`, tedy čtečku Staper (`F6EB`): čeká na INTR_A (PC3) a přečte
  `F8`.
- Bajty `00h` a `0Ah` přeskakuje.
- **Řádky s číslem uloží do programu, řádky bez čísla hned provede.**
- **`ESC` (`1Bh`) čtení ukončí**, vrátí vstup na klávesnici a vypíše výzvu (`CAD6`).

Sousední příkazy BASICu:

| Příkaz | Bity v `00EA` | Zařízení |
|---|---|---|
| `PTAPE` | vstup `01` | děrná páska, tedy Staper nebo SD-ROM |
| `MLOAD` | vstup `10` | magnetofon |
| `PLIST` | výstup `01` | děrovač přes `F80C` → `F6D9` |
| `MSAVE` | výstup `10` | magnetofon |
| `LPRINT` | výstup `11` | tiskárna |

`PLIST` po výpisu pošle `ESC`. Proto je ukládání BASICu na SD-ROM `PLIST` a konec poznáme podle
`ESC CR LF` (oddíl 7).

**Průchod `__BLOADER.BAS`:**
1. Řádky `1POKE3,101` … `6CALL256` se uloží jako program.
2. `RUN` bez čísla se hned provede:
   - `POKE 3,101` zapíše do `(0003)` hodnotu `65h`. Monitor po startu nastaví `(0003) = 69h`.
     Přepíší se tím bity 2–3, tedy čtečka monitoru, z `10` (magnetofon) na `01` (Staper).
   - `POKE 256…259` uloží na `0100h` kód `PUSH B` / `JMP F3BA`.
   - `CALL 256` ho spustí.
3. `F3BA` je zavaděč Intel HEX v monitoru, jádro příkazu `L`. Nejdřív jedním `IN F8` zahodí starý bajt,
   pak čte zbytek téhož proudu, tedy HEX se správcem, přes čtečku podle `(0003)`.
4. HEX přičítá k adresám posun uložený na zásobníku. Ten tam dá `PUSH B`.

   **(ověřit)** Asi se čeká, že je `BC = 0`.
5. Záznam s nulovou délkou a nenulovou adresou (`:001000…`) znamená skok na `1000h`. Před ním
   monitor zapíše `9Fh` do portu `89`. Další znaky záznamu zavaděč nečte, a proto je modul nemusí
   posílat.

Bajt `(0003)` je obdoba IOBYTE z CP/M:

| Bity | Zařízení | Hodnoty |
|---|---|---|
| 0–1 | konzole | |
| 2–3 | čtečka | `01` Staper (`F6EB`), `10` magnetofon |
| 6–7 | tiskárna | `10` Staper (`F6C6`) |

`PLIST` v BASICu děrovač podle `(0003)` nevybírá, volá přímo `F6D9`. Hodnota `55h` pro příkaz `L`
nastaví čtečku na Staper.

### 5.2 Modul STAPER (návod a technický popis, `docs/modul_staper.pdf`)

SD-ROM se ke IQ chová jako původní modul STAPER, tedy jako snímač a děrovač děrné pásky. Popis
modulu potvrzuje oddíly 1, 3 a 7:

- **Obvod 8255 pracuje v módu 1.** Brána A s příslušnou částí brány C je vstup ze snímače (fotosnímač
  FS 1503). Brána B s druhou částí brány C je výstup na děrovač (DT 105 S) nebo tiskárnu (C 2113).
- **Výstupní zařízení vybírají volné bity portu C:**
  - **PC6** aktivní znamená děrovač. Bitové příkazy `0Eh`, `0Dh` dávají PC7 = 0, PC6 = 1; používá je
    rutina PO (`F80C` → `F6D9`) a `PLIST`.
  - **PC7** aktivní znamená tiskárnu. Bitové příkazy `0Ch`, `0Fh` dávají PC6 = 0, PC7 = 1; používá je
    rutina LO (`F80F` → `F6C6`) a `LLIST`, `LPRINT`.

  Současně může pracovat jen snímač a jedno výstupní zařízení. Výběrový bit zároveň propouští
  potvrzení (AC) od zvoleného zařízení.
- **Podprogramy monitoru** pro vlastní programy:

  | Návěští | Adresa | Funkce |
  |---|---|---|
  | RI | `F806h` | znak ze snímače do A |
  | PO | `F80Ch` | znak z C na děrovač |
  | LO | `F80Fh` | znak z C na tiskárnu |

- **„Falešné čtení“:** před prvním čtením pásky se má provést `IN F8`, aby se nastavil příznak v 8255.
  Odtud pochází `IN F8` v `F3BA`. Zároveň to vysvětluje, proč první bajt odpovědi nesmí přijít dřív,
  než IQ to falešné čtení provede (oddíl 2).
- Přerušení od brány B (hradla 7403) lze vypnout propojkou. Chybová hlášení zařízení se
  nevyhodnocují.

**Důsledky pro SD-ROM:**
- Modul ukládá jen výstup **na děrovač** (PC6). Výstup na tiskárnu (PC7) má ignorovat, ale mohl by
  ho v budoucnu zachytit jako textový soubor.
- Spolehlivější než hlídat dvojici zápisů `0Eh`, `0Dh` je řídit se stavem PC6: je-li PC6 = 1 a PC7 = 0
  a OBF_B = L, IQ posílá bajt na děrovač.

## 6. Příkazy

Modul čte bajty podle oddílu 4.

| Bajt | Příkaz |
|---|---|
| `82h` (130) | výpis adresáře |
| `83h` (131) | načtení souboru |
| jiný | ignoruje se, modul čte dál |

Po bajtu příkazu následuje jeden bajt délky `n` a `n` znaků cesty, kódovaných po bajtech. Cesta
začíná `/`. Je-li `n` > 128, modul příkaz zahodí a čeká na další.

Po přijetí cesty IQ přepne port na `B4h` (`09h`, `05h`) a čeká na odpověď. Modul počká asi 50 ms
(oddíl 2) a odpovídá podle oddílu 3.

### 6.1 Výpis adresáře (`82h`)

Odpověď je posloupnost položek. Každá končí bajtem `00h`, celý výpis končí bajtem `0Dh`:

1. `/..` `00h`, jen když adresář není kořen;
2. podadresáře, abecedně: `/jméno` `00h`;
3. soubory, abecedně: `jméno` `00h`. `__BLOADER.BAS` se nevypisuje;
4. `0Dh`.

Pravidla:
- Adresáře se tedy od souborů liší úvodním `/`.
- Řadí se bez ohledu na velikost písmen. Jména se posílají tak, jak jsou na kartě.
- Neexistující adresář se vypíše jako prázdný: jen `/..` (mimo kořen) a `0Dh`.

Správce čte odpověď do bufferu až po `0Dh`. Potom modul znovu čeká na příkaz.

### 6.2 Načtení souboru (`83h`)

Modul pošle obsah souboru podle oddílu 3. Na konci rozlišuje dva typy:

- **BASIC (text):** konec programu označuje `ESC` (`1Bh`). Modul pošle soubor po první `ESC` mezi
  posledními třemi bajty a zbytek (obvykle `CR LF`) vynechá. Pokud soubor `ESC` na konci nemá a není to
  HEX, modul `1Bh` pošle navíc.
- **Intel HEX:** končí záznamem `:00aaaa01cc`. Modul ho zkrátí jako loader (oddíl 5, bod 4). Monitor
  nebo správce po přečtení adresy spustí program. Zkrácení se hledá jen v posledních 12 bajtech
  souboru.

Další pravidla:
- Cesta se hledá bez ohledu na velikost písmen. `.` a `..` se vyhodnotí a nad kořen se nedostanou.
- **Po odeslání souboru modul na další příkazy nereaguje až do resetu IQ.** Ukládání (oddíl 7) funguje
  dál. **(ověřit)** Tak se chová emulátor, u skutečného modulu to nevíme jistě.
- **(ověřit)** Neexistující soubor: emulátor nepošle nic a IQ čeká navždy. Skutečný modul nejspíš
  také. Nová implementace může poslat aspoň `1Bh`, aby BASIC nezamrzl.

## 7. Ukládání IQ → karta

Ukládá monitor svou rutinou děrovače (`F6D9`), když je výstupní zařízení Staper (`(0003) = C0h`).

Rutina pro každý bajt:
1. zapíše do `FB` bitové příkazy `0Eh` (PC7 = 0) a `0Dh` (PC6 = 1);
2. čeká na INTR_B (`IN FA`, `ANI 01h`);
3. zapíše bajt do `F9`.

**Začátek ukládání:** modul pozná ukládání podle dvojice zápisů `0Eh`, `0Dh` do řídicího registru těsně
po sobě. Od té chvíle přijímá bajty, i když zrovna neobsluhuje příkaz. Port musí být v nastavení `B4h`
s INTE_B = 1, jinak INTR_B nikdy nevznikne.

Podle popisu modulu STAPER (oddíl 5.2) je `PC6 = 1, PC7 = 0` volba děrovače. Modul tedy může místo
dvojice zápisů sledovat stav PC6 a PC7 a OBF_B. Výstup s PC7 = 1, tedy tiskárnu, ignoruje.

**Handshake pro každý bajt** (8255 mód 1 výstup):
1. IQ zapíše do `F9`: OBF_B (PC1) = L, INTR_B = L.
2. Modul vidí OBF_B = L, dá ACK_B (PC2) = L a přečte PB0–7. 8255 tím OBF_B uvolní (= H).
3. Modul dá ACK_B = H. Protože OBF_B = H, ACK_B = H a INTE_B = 1, vznikne INTR_B a IQ může poslat
   další bajt.

**Obsah a konec souboru:**
- Bajty `00h` se zahazují (zaváděcí a koncové nuly).
- **Konec BASICu:** posloupnost `ESC CR LF` (`1Bh 0Dh 0Ah`). Monitor za ní pošle ještě 64 bajtů `00h`.
  Modul je převezme, zahodí a soubor uloží s příponou `.bas`.
- **Konec HEX:** posledních 13 bajtů tvoří `:00aaaa01cc CR LF`. Soubor se uloží s příponou `.hex`.
- Konec se pozná podle obsahu. Délku soubor dopředu nenese.

**Jméno souboru:** `/saveNNN.bas` nebo `/saveNNN.hex` v kořeni karty. `NNN` je třímístné číslo, o jedna
větší než nejvyšší existující `saveNNN` v kořeni (bez ohledu na příponu), poprvé `001`.

Po uložení je modul připravený na další ukládání.

## 8. Reset

Reset IQ resetuje i modul. Port se vrátí do výchozího stavu (8255: `9Bh`), běh začíná znovu oddílem 5
(prodleva 1 s, nabídka loaderu) a rozpracovaný přenos nebo uložení se zahodí.

## 9. Kontrolka

Modul má LED. Svítí během obsluhy příkazu a při každém přeneseném bajtu blikne. V nečinnosti je
zhasnutá. Emulátor ji může ukázat v rozhraní, chování není podstatné.

## 10. Co musí nová implementace splnit

Akceptační test je `test/sdrom.mjs`:
- monitor příkazem `L` načte loader a spustí správce;
- výpis kořene obsahuje adresář i soubory a vynechá loader;
- načtení HEX souboru (více záznamů) uloží data na správné adresy;
- po načtení souboru se ukládání pořád daří;
- uloží se BASIC (`save001.bas`) i po resetu HEX (`save002.hex`) s přesným obsahem.

Doplnit testy pro:
- výpis podadresáře (`/..`) a návrat do kořene;
- načtení BASICu s `ESC` i bez něj;
- příkaz s délkou cesty > 128;
- neznámý bajt příkazu.
