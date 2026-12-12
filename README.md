# Fireball Štít – XR demo (Meta Quest 3)

Samostatná hra ve složce projektu. Zatím si půjčuje `node_modules` z nadřazeného projektu, takže nic neinstaluje ani nebuilduje. Po přesunu do vlastního repozitáře stačí `npm install`.

## Hrát online

**https://miss3x.github.io/fireball-stit/** – v prohlížeči na PC i přímo v Meta Quest 3 (Meta Quest Browser → otevřít odkaz → 🥽 Hrát v brýlích). Každý push do `main` hru automaticky znovu sestaví a nasadí (GitHub Actions → Pages).

## Spuštění lokálně

```bash
cd fireball-game
npm run dev:shared                                    # HTTPS na :5174 (Quest přes Wi-Fi: https://<IP-PC>:5174/)
node ../node_modules/vite/bin/vite.js --port 5175     # HTTP na :5175 – náhled v prohlížeči na PC
```

Po načtení stránky je úvodní obrazovka: **▶ Vstoupit do hry** (nebo Enter) roztáhne hru na celou obrazovku prohlížeče a zapne zvuk. **🥽 Hrát v brýlích** se ukáže jen tam, kde jde WebXR, a spustí rovnou VR/AR relaci. Celou obrazovku jde kdykoli přepnout tlačítkem **⛶ Celá obrazovka** v liště nebo klávesou **F** (Esc = zpět do okna).

## Hra

- Hráč stojí na místě a **v každé ruce má kouzelnou hůlku**. Každá spoušť (u holých rukou pěst) střílí ze své hůlky, při držení dávkou. **Každá hůlka má vlastní náboje** (2 lišty – L vlevo, P vpravo); hůlka, která nestřílí, se dobíjí. Hůlky míří vždy rovně dopředu ve směru ruky. Štít ve hře není.
- **HUD:** nahoře tenká linka levelu (časovač) s LV 4/10 a zbývajícím časem; pod ní vlevo nábojnice levé hůlky, uprostřed širší HP, vpravo nábojnice pravé hůlky.
- **Hudba:** klidná veselá ambientní hudba (vlastní, generovaná v prohlížeči – klavírní tóny v pentatonice nad pomalými akordy, s ozvěnou a tichými pauzami). Vypínač ♪ Hudba v liště (prohlížeč i brýle), volba se pamatuje.
- **Hranice hrací zóny (brýle):** když během hry odejdeš víc než 0,8 m od místa startu, hra se zastaví a přepne do průhledu (vidíš skutečný pokoj). Na zemi svítí zelený kruh – po návratu do něj odpočet 3-2-1 a hra pokračuje v původním režimu.
- **Koho střílet:** celé hůlky (dřík, krystal i záře) svítí barvou příšer, které teď střílíš; pod horním pruhem je velká ikona a nápis (např. STŘÍLEJ ČERVENÉ, na Ultimate STŘÍLEJ VŠECHNY) a vedle něj trvale SKÓRE a ★ REKORD pro zvolenou obtížnost (při překonání ★ NOVÝ REKORD, roste se skóre). Lišta LV má stejnou barvu.
- **Zaměřovače:** v brýlích má každá hůlka svůj zaměřovač – levá modrý kosočtverec, pravá oranžový kříž – a slabý paprsek ze špičky. Ukazují přesně, kam fireball poletí, takže jde mířit oběma rukama zvlášť.
- **Tlačítko A** (pravý ovladač) přepíná denní dobu: den → noc → změna. **Tlačítko B** přepíná AR ↔ VR (jen v passthrough relaci na Questu). **Tlačítko X** (levý ovladač) přepíná obtížnost. **Tlačítko Y** (levý ovladač) přepíná, odkud létají příšery: 120° jen zepředu, nebo 360° kolem dokola (platí pro nově vylétající příšery, ty už letící doletí). V tutoriálu pravá spoušť = DÁL / START, levá spoušť = ZPĚT (v prohlížeči levé / pravé tlačítko myši). V prohlížeči klávesy A, B, X, Y simulují tlačítka ovladače.
- **Kdo hraje:** v 1. kroku menu se vybírá hráč (Adámek, Eva, Vilík, tatínek, maminka); výběr rovnou posune tutoriál dál. **Rodinná statistika** (tlačítko 🏆 STATISTIKA vedle titulku v úvodním menu a po konci hry – jen cíleným kliknutím; dál tlačítko 🏆 Rodina v horní liště) ukazuje u každého nejvíc sestřelených příšer a nejvyšší skóre.
- **Odolné příšery:** cílové příšery od levelu 5 vydrží 2 zásahy, od levelu 8 na Těžké / Hardcore / Ultimate 3 zásahy.
- **Uložení:** nastavení (obtížnost, denní doba, 120°/360°, AR/VR, hráč, počet příšer, startovní level) a rodinná statistika se ukládají trvale do úložiště prohlížeče (localStorage) – zůstanou i po zavření hry a restartu brýlí. Úložiště patří ke konkrétní adrese (protokol + IP/doména + port): `https://192.168.x.x:5174` a `http://localhost:5175` mají každá svou statistiku. Na Questu proto otevírejte hru vždy na stejné adrese. Vymazání dat prohlížeče statistiku smaže.
- **Počet příšer** (👾 ×1 / ×1,5 / ×2 / ×3) násobí, kolik příšer létá. **Start LV** volí, od kterého levelu začíná nová hra. Pauzu mezi levely jde přeskočit pravou spouští (v prohlížeči Enter nebo levé tlačítko myši); odpočet 3-2-1 zůstane.
- **Statistika:** velký přehled rodiny se otevírá tlačítkem 🏆 STATISTIKA; po dobu přehledu se skryjí lišty i nápověda.
- **Výchozí nastavení:** 120°, Lehká, střídání dne a noci (uložená volba má přednost).
- **Ultimate:** zraňují všechny příšery a nic neléčí – musíš střílet všechno; hůlky střídají všechny tři barvy.
- **Vzhled:** v obou rukou kostičková kouzelná hůlka, ze které letí fireball. Celý HUD je v pixel artu.
- **Tutoriál** na začátku: uvítání → pravá ruka → levá ruka → tlačítka A/B/X → co střílet → START. Ovladače Quest 3 jsou 3D modely z otevřené knihovny WebXR Input Profiles, načítají se za běhu z CDN jsDelivr (bez internetu zůstanou jen kreslené karty).
- Příšery jsou **modré, červené a zelené**. Cílová barva se mění každých 12 s. Cílová barva hráče zraní (−1 HP), ostatní ho léčí (+0,1 HP). Přilétají ze všech stran.
- **10 levelů** po 40 s, mezi nimi pauza 10 s s odpočtem 3-2-1. Každý level je rychlejší a příšer je víc.
- **Obtížnost** (horní lišta, v brýlích tlačítko **X** na levém ovladači): Lehká / Střední / Těžká / Hardcore. Zásah cílovou barvou ubírá na levelu 1 podle obtížnosti 0,6 / 0,8 / 1,2 / 2 HP a s každým levelem o 8 % víc (level 10 ≈ 1,7×). Jiná barva léčí +0,18 / +0,12 / +0,05 / +0,01 HP. Na lehčích obtížnostech chodí příšery méně často a pomaleji, na těžších častěji a rychleji. Rekord se ukládá zvlášť pro každou obtížnost.
- **Vyváženost:** kolik % cílových příšer je nutné zastavit (sestřelit), aby hráč přežil všech 10 levelů, i když pochytá všechny léčivé: Lehká ~28 %, Střední ~57 %, Těžká ~77 %, Hardcore ~89 %. Výpočet je ve funkci `balance()` v [src/game.ts](src/game.ts) a vypisuje se do konzole.
- Skóre: zásah cíle 10 × level × combo, špatná barva −5 × level, dokončený level +100 × level. Rekord se ukládá v prohlížeči.

## Režimy a nastavení

- **V brýlích:** k pohledu je připnutý jen tenký pruh NÁBOJE / HP / LV (kousek nad středem výhledu). Servisní lišta vypadá stejně jako horní lišta v prohlížeči (stejné skupiny tlačítek, barvy, písmo) a leží napevno **na zemi pod hráčem**; hned u nohou je červené tlačítko **✕ EXIT VR**. Menu, tutoriál i statistika se otevírají jako velké okno v prostoru nad podlahou.
- **Holé ruce (bez ovladačů):** všechno ovládá **pěst** – pravá pěst = střelba pravou hůlkou / DÁL, levá pěst = střelba levou hůlkou / ZPĚT, pěst při míření na tlačítko = klik. Štípnutí se u rukou nepoužívá. Pěst se pozná podle skrčení prstů vůči velikosti ruky (funguje u dětí i dospělých). Hůlky jsou pevně v rukou: jdou s rukou kamkoli, míří rovně ve směru ruky, a fireball letí tím směrem. S ovladači vše jako dřív.
- **⟳ UPDATE** (servisní lišta v brýlích i horní lišta v prohlížeči) ukončí brýle a načte nejnovější verzi hry z odkazu bez cache; pak stačí znovu 🥽 Hrát v brýlích.
- **Úvodní obrazovka:** ⛶ Celá obrazovka = hra rovnou přes celou obrazovku, 🥽 Hrát v brýlích = rovnou VR/AR.

- **AR:** stejný kostičkový svět jako ve VR (sloup, krajina, mraky), jen místo oblohy je vidět skutečné okolí (passthrough).
- **VR:** kamenný sloup Ø 2 m ve výšce 140 m nad kostičkovou krajinou s řekou a stromy, kostičkové mraky.
- V brýlích běží obojí jako AR relace, takže lišta v zorném poli přepíná **AR / VR** okamžitě. Je připnutá k pohledu. Každé nastavení (denní doba, obtížnost, 120°/360°, počet příšer, startovní level) je jedno tlačítko, které při stisku přepne na další hodnotu.
- V noci jsou vidět hvězdy a měsíc a příšery víc září.

Všechna čísla pro ladění jsou v `CFG` v [src/game.ts](src/game.ts).

## Soubory

```
src/main.ts       renderer, režimy, ovladače, dvě hůlky a jejich náboje, HUD, menu, lišta
src/game.ts       levely, příšery, fireballs, kolize, štít (tvar erbu), CFG
src/creatures.ts  kostičkové příšery (voxely), mávání křídly
src/world.ts      obloha, den/noc, kostičková krajina, mraky, sloup; v AR se skryje jen obloha
src/fx.ts         částice, zvuky (WebAudio), pixelové panely a kartičky
```
