# Ekonomin: förslag efter simuleringen (D-104, D-097, D-172)

**Omskriven 2026-12-22 (D-370, efter besked EK1). Inte godkänd.** Det som gäller står i regelboken (`docs/rules.md`). Det här är ett underlag att säga ja eller nej till, och ett ja är inte klartecken att bygga: varje förslag läggs i backloggen och körs när du säger till.

Märkningen: **Byggt** är så spelet fungerar i dag, med regelns nummer. **Bestämt** är ditt beslut som inte är byggt än. **Förslag** är agentens, och siffrorna i förslagen är startvärden att pröva i simuleringen.

## Sammanfattning

Den förra versionen (2026-11-15) byggde på en uppskattning: en ensam spelare skulle tjäna ungefär 3 500 i timmen och kunna köpa allt i första sektorn. Sedan dess har världen blivit en karta av system, vrak blivit en bonus och sidouppdragen byggts. Och den 22 december spelade datorstyrda besättningar 360 hela spel i det riktiga spelet (D-328, `docs/economy-sim.md`). Det visade att antagandena var fel:

- **Starten avgjorde nästan allt.** 93 % av skeppen förlorades, de flesta minuterna efter att besättningen lämnat fristaden, och 187 av 200 utan en enda installerad del.
- **Pengarna kom inte för fort i början, utan för fort senare.** De första 20–30 minuterna hade varje kassa 100–200 krediter. De som klarade starten satt efter 90 minuter med 79 % av det de tjänat kvar.
- **Ekonomibladet räknade fel.** Det räknar med 8 sekunder per pirat, malm som säljs och 4 110 krediter den första timmen. I spelet var malmen 1 % av inkomsten, och i fristaden fick besättningarna ungefär en tiondel av vad bladet säger.

Du svarade med EN1–EN5 samma dag. EN1, EN2, EN4 och EN5 är byggda, och en ny körning visar att starten är mycket snällare: 58 % förlorar skeppet i stället för 93 %. Men tre saker är fortfarande ur balans: pengarna hopar sig efter 30–45 minuter, piraterna ger nu över hälften av inkomsten, och bränsle och lagning kostar nästan ingenting.

Förslaget i den här versionen är därför inte längre att göra allt dyrare. Starten ska vara som nu, och det ska finnas mer att köpa senare: dyrare högre nivåer, ett eget varv, tjänster som kostar mer där det är farligt, och belöningar som växer med faran. Sist finns åtta frågor, EV1–EV8.

## 1. Underlaget och vad det inte säger

Simuleringen: tre botar, en på varje post, spelar genom samma kommandon som en människa och i mänskligt tempo. Tre spelstilar (försiktig handlare, kämpe, upptäckare), alla tre kartstorlekar, högst 90 minuter per spel. Före besluten: 216 spel med tre spelare. Efter besluten: 72 spel.

Det botarna inte gör, och som siffrorna därför inte säger något om:
- De smyger inte, och de tar sällan uppdrag. Det gör uppdragens andel för låg och piraternas för hög.
- De slår inte av raffinaderiet, så malmen blir aldrig någon inkomst.
- De använder inte darts, tung laser, jonkanon, flares, sövningspistol eller utplacerbart torn, och de tar inte stationer inifrån.
- Ingen bot kom till slutet, så vägen till slutbossen är **inte mätt**.

Ekonomibladet (`docs/economy.md`) skapas ur koden och stämmer med priserna, men dess timme bygger på antaganden som simuleringen visade ligger långt ifrån spelet:

| | Ekonomibladet | Simuleringen |
|---|---|---|
| Strid | 8 sekunder per pirat, utan skada | 2,7 nedskjutna fighters i minuten, och fyra–fem på en gång var döden utan noskanon |
| Malm | 2 033 i timmen i fristaden | 1 % av inkomsten |
| Fristaden | 2 333 i timmen | Runt 200 per kassa på 12 minuter |
| Början | 4 110 den första timmen (6 187 efter EN5) | 19 per kassa och minut de första tio minuterna, 33 de nästa tio (före besluten) |

## 2. Så fungerar ekonomin i dag

### 2.1 Det som ändrades 2026-12-22

| Besked | Byggt | Regel |
|---|---|---|
| EN1 | Noskanonen sätts på där den köps, vid vilken handelsstation som helst, också i fristaden | R-1308, R-1132 |
| EN2 | I de lugnaste systemen högst två pirater per våg och högst tre samtidigt | R-1309 |
| EN3 | Ingen startkassa än. Mät igen först | (väntar, se avsnitt 5) |
| EN4 | Engineer slår av och på raffinaderiet med R. Avslaget blir malmen kvar för att säljas | R-1310 |
| EN5 | En Fighter ger 18 krediter (förut 5), en Gunboat 55 (förut 25), och sidouppdragen betalar 300–800 | R-1311, R-1253 |

Samma dag rättades i koden två fel som simuleringen hittade: prisjaktuppdragens mål som kom tillbaka i det oändliga (B-368), och basernas kanoner som inte gick att träffa (B-369). Ingen körning har mätt prisjakt eller piratbaser efter rättningen.

### 2.2 Grunderna

- Varje roll har en egen kassa, och varje kassa får hela beloppet när besättningen tjänar något (R-1103, R-1104). Siffrorna nedan är därför per kassa.
- Skeppet börjar med bränsle för ett hopp, och tanken byggs ut ett hopp i taget till högst sex (R-1125). Det är ditt beslut och ändras inte här.
- Fristaden har inget varv (R-253) och bara grunderna: sälja malm, bränsle, lagning, saker för högst 150 och enkla jobb (R-882). Priserna är som hos en neutral bas (R-1091).
- Delar till skeppet installeras på ett varv, gratis, utom noskanonen (R-1132, R-1138, R-1308). Ungefär en fjärdedel av baserna har ett varv (R-1194).

### 2.3 Inkomster

Vad varje källa ger (ur koden, `docs/economy.md`):

| Källa | Krediter |
|---|---|
| Fighter | 18, och 35 % chans på bärgningsgods värt 10–25 |
| Gunboat | 55, och två bärgningsgods à 20–40 |
| Låda i ett vrak / i ett valv | 30–70 / 90–160 |
| Pod | 60–140, och hälften av gångerna 25 bränsle |
| Malm, per bit | 6, eller 4 bränsle |
| Nödanrop | 100 hos en vänlig station, rabatt hos en neutral |
| Sidouppdrag | 300–800 efter avstånd och fara, hälften till med tidsgräns |
| Egen station | 25 i minuten till varje kassa, 50 till stationens egen |

Andelen av inkomsten, **före** EN1–EN5 (216 spel), krediter per kassa och minut:

| Minuter | Prispengar | Bärgning | Vrak | Pods | Uppdrag | Övrigt | Summa |
|---|---|---|---|---|---|---|---|
| 0–10 | 0 | 0 | 0 | 17 | 2 | 0 | 19 |
| 10–20 | 4 | 10 | 4 | 2 | 13 | 0 | 33 |
| 20–30 | 8 | 19 | 5 | 2 | 23 | 1 | 59 |
| 30–45 | 13 | 25 | 18 | 3 | 24 | 1 | 86 |
| 45–60 | 21 | 31 | 30 | 5 | 48 | 4 | 140 |
| 75–90 | 32 | 59 | 45 | 3 | 23 | 7 | 169 |

**Efter** EN1, EN2, EN4 och EN5 (72 spel) finns bara totalerna, inte samma tabell per källa:

| | Före | Efter |
|---|---|---|
| Pirater, andel av inkomsten | 13–14 % | 53 % |
| Uppdrag, andel av inkomsten | 20–35 % | 6–11 % |
| Tjänat per kassa och minut | 150–170 efter starten | 75 efter 10 minuter, 120–150 efter 20 |

Vrak, pods och malm efter besluten är **inte mätta** var för sig. Före besluten var vrak 15–18 %, pods 12–16 % och malm 0–1 %.

### 2.4 Vad saker kostar

| Sak | Pris |
|---|---|
| Delar till skeppet | 120–320. Noskanonen 140, vingtorn 150, pansar 160, raketer 200, punktförsvar 220, fighter bay 320 |
| Bränsletank | 140, 180, 220, 260, 300 |
| Extra plats | System 200 och 300, skrov 250 och 375 |
| Bordarnas utrustning | 50–180 |
| Hela butiken för en roll | 3 700–5 400 |
| Bränsle, ett hopp | 25 hos en neutral bas och i fristaden, ungefär 18 hos en vänlig, gratis på ett eget varv (bestämt, R-1092) |
| Lagning | 0,5 per skrovpoäng hos en neutral, 0,25 hos en vänlig. Ett skepp med 200 i skrov lagas från noll för 100 |
| Raket, stjärnkarta | 4 och 150 hos en neutral, 2 och 100 hos en vänlig |
| Egen stations försvar | 250, 450 och 700 per nivå för sköld, kanoner och säkerhet, och den stora kanonen 600. Allt 4 800, betalt ur stationens egen kassa (R-1115) |

En sak som säljs ger hälften tillbaka (R-1139). En högre nivå kostar hälften mer än den förra (R-855), men de flesta delar har bara en nivå.

### 2.5 När saker köps

Före besluten (median, minuter från start):

| Sak | Köpt i andel av spelen | Minut |
|---|---|---|
| Noskanon | 66 % | 7 |
| Bränsletank | 48 % | 9 |
| Pansar, skannerpuls | 26–29 % | 13 |
| Extra skrovplats (Gunner), vingtorn | 25–28 % | 17–18 |
| Ryggsäck, hoppspolar, sköld | 13–16 % | 20–21 |
| Raketer, punktförsvar, systemradar | 9–11 % | 25–30 |
| Fighter bay | 0,5 % | 41 |

Allt botarna hade nytta av kostade runt 3 000 per kassa och var köpt kring minut 35 (mellan 23 och 64). Hur många som har noskanonen på vid första hoppet efter EN1 är **inte mätt**.

### 2.6 Pengar i kassan över tiden

- Före besluten: 100–200 per kassa de första 20–30 minuterna. Hos de få som klarade starten växte kassan sedan snabbare än något gick att köpa för, till 3 500–14 700 efter 90 minuter.
- De 15 besättningar som klarade 90 minuter hade tjänat 12 200 per kassa och hade 9 700 kvar (79 %).
- Efter besluten håller 42 % i 90 minuter (förut 7 %), och de som förlorar skeppet gör det efter 40–67 minuter i stället för 19. Hur kassan växer efter besluten är **inte mätt** minut för minut.

### 2.7 Vad pengarna går till

- Före besluten gick 21–38 % av det tjänade åt, efter besluten 15–23 %. Resten blev liggande.
- Nästan allt som gick åt var köp. Bränsle och lagning kostade 30–60 per kassa och spel.

## 3. Det som fortfarande är ur balans

1. **Pengarna hopar sig efter 30–45 minuter.** Efter besluten går bara 15–23 % av det tjänade åt. Allt botarna ville ha var köpt kring minut 35, och inkomsten fortsätter stiga till 120–150 i minuten. Det finns inget att köpa som är värt pengarna.
2. **Piraterna ger nu 53 % av inkomsten.** Uppdragen har sjunkit till 6–11 %. En del beror på botarna, som sällan tar uppdrag, men piraterna ger nu mer än alla andra källor tillsammans.
3. **Bränsle och lagning kostar nästan ingenting.** 30–60 per kassa och spel, mot tusentals i inkomst. Ett hopp kostar 25 och en full lagning 100 var man än är, också i de farligaste systemen.
4. **Belöningen följer inte faran.** Skadan per minut stiger från 29 i de lugnaste systemen till 76 på farlighet 3, och piraterna tål 15 % mer per nivå (R-728). Prispengar, lådor och pods är ändå lika överallt. Bara uppdragen betalar 60 mer per nivå. Efter besluten når bara 0–13 % av besättningarna farlighet 2.
5. **Delar som bara visar något.** Målskanner, siktdator och fiendelarm tar en plats men ändrar inget i spelet. De köptes sist eller aldrig. Fiendelarmets ruta i rymden och vid bordning är dessutom borttagen (TX34, TX35).
6. **Captainens extra skrovplats går inte att använda.** Ingen av Captainens delar sitter på skrovet, men platsen säljs för 250 och 375.
7. **Andra delar än noskanonen väntar fortfarande på ett varv.** Fristaden har inget (R-253, bestämt), och hur långt det är till närmaste varv från fristaden är **inte mätt**. Före EN1 hade 187 av 200 förlorade skepp inte en enda installerad del.
8. **Malmen är fortfarande ingen inkomst i simuleringen**, eftersom botarna inte slår av raffinaderiet. Hur mycket en människa tjänar på malm efter EN4 är **inte mätt**. Ekonomibladet räknar fortfarande med 2 033 i timmen från malm i fristaden.
9. **Besättningarna kommer sällan förbi de första systemen.** Det beror delvis på botarna, men det betyder att mitten och slutet av ekonomin nästan inte är mätta.

## 4. Förslag

Alla är förslag för dig att ta ställning till. Inget ändrar R-1125 (bränsle för ett hopp) eller R-253 (inget varv i fristaden). Där ett förslag rör en annan regel står det.

**Förslag 1. Ett nytt mål för ekonomin.** Ersätter den förra versionens mål "fem köp i timmen" (R-887) och "dubbla priser, halva lådor" (R-888), som dras tillbaka.
- Det ska fortsätta gå att köpa och sätta på noskanonen innan första hoppet (byggt, R-1308). Priserna i fristaden ändras inte.
- Det ska finnas något nytt och värt pengarna att köpa ungefär var 10–15:e minut, hela spelet.
- Efter 90 minuter ska minst hälften av det tjänade ha gått åt. I dag 15–23 %.
- _Ändrar:_ inget i spelet i sig. Det är måttet som förslag 2–5 prövas mot i simuleringen.
- _Varför:_ starten är redan svår nog, och problemet är det som händer efter minut 35.

**Förslag 2. Dyrare högre nivåer.** De viktigaste delarna (vapnen, pansaret, skölden, punktförsvaret) får nivå 2 och 3. Nivå 2 kostar 2,5 gånger nivå 1 och nivå 3 fem gånger, till exempel noskanonen 140, 350 och 700.
- Mål: ett fullt utbyggt skepp för en roll, sex delar på högsta nivå och alla platser, ska kosta ungefär 10 000 (min uppskattning, med delar på 140–240). Det är något under de 12 200 som en besättning som klarade 90 minuter hade tjänat.
- _Ändrar:_ R-855 (hälften mer per nivå) för de nya nivåerna. Vad varje nivå gör bestäms med F-050, som du har sagt ska komma efter ekonomin (SV1).
- _Varför:_ hela butiken för en roll kostar 3 700–5 400, och det mesta är köpt kring minut 35.

**Förslag 3. Eget varv och egna stationer som den stora utgiften i mitten av spelet.**
- Varvet på en egen bas (bestämt, R-874) kostar 2 000–3 000, alltså 15–25 minuters inkomst efter starten.
- Besättningen kan lägga in egna pengar i stationens kassa, så att försvaret (allt 4 800) kan köpas fortare än stationens egna 50 i minuten räcker till.
- _Ändrar:_ ger R-874 ett pris och följer förslaget R-886 (varvet är dyrt). R-1115 står kvar: försvaret betalas fortfarande ur stationens kassa.
- _Varför:_ pengar som blir liggande. Hur mycket egna stationer ger och kostar är **inte mätt**, eftersom botarna inte tar stationer.

**Förslag 4. Tjänster som kostar mer där det är farligt.** Bränsle, lagning och raketer kostar 1, 1,5, 2 och 3 gånger dagens pris på farlighet 0, 1, 2 och 3. Ett hopp kostar då 25 till 75, en full lagning 100 till 300.
- Mål: bränsle, lagning, raketer och kartor ska ta 10–15 % av inkomsten (förslaget R-893 står kvar).
- _Ändrar:_ priset på tjänster. Fristaden kostar som i dag (R-1091), och bränslet är fortfarande gratis på eget varv (R-1092).
- _Varför:_ i dag 30–60 per kassa och spel. R-010 säger att man ska kunna få slut på pengar, men så länge tjänsterna kostar så lite händer det inte efter starten.

**Förslag 5. Belöningar som växer med faran.** Prispengar, lådor och pods ger 25 % mer per farlighetsnivå. För att inte ge mer i de lugnaste systemen, där nästan all tid spenderas, börjar en Fighter på 15 på farlighet 0 och ger sedan ungefär 19, 23 och 29. En Gunboat börjar på 50.
- _Ändrar:_ R-1311. På farlighet 0 och 1 ligger det inom ditt band i EN5 (fighter 15–20, gunboat 50–60), längre ut går det över bandet. Uppdragen (R-1253) ändras inte. Den förra versionens R-891 står kvar, men räknat per farlighetsnivå i stället för sektor.
- _Varför:_ skadan per minut är två och en halv gång så stor på nivå 3 som på nivå 0, men betalningen är densamma.

**Förslag 6. Ingen inkomstkälla över hälften.** Mål för en besättning som tar uppdrag: prispengar för pirater högst ungefär en tredjedel, uppdrag 25–35 %, resten bärgning, vrak, pods, malm och nödanrop.
- _Ändrar:_ ersätter förslaget R-892 (hälften från bordning), som krockar med att vrak är en bonus (R-1097). Inga belopp ändras förrän simuleringen har mätt med botar som tar uppdrag (avsnitt 5).
- _Varför:_ piraterna ger 53 %, men det är mätt med botar som nästan aldrig tar uppdrag.

**Förslag 7. Delar som bara visar något tar ingen plats.** Målskanner, siktdator och fiendelarm blir som systemradarn och bränsletanken: de köps och gäller utan att ta en plats. Priset står kvar.
- _Ändrar:_ vilken plats de tre tar.
- _Varför:_ de konkurrerar i dag om samma platser som vapen och sköld, och köptes sist eller aldrig. Alternativet är att ge dem en egen verkan, men vilken är **inte utredd**.

**Förslag 8. Captainens skrovplats tas bort ur butiken och lootet** tills Captainen har en del som sitter på skrovet.
- _Ändrar:_ R-1178 (tre skrovplatser per roll), som du har sagt provas.
- _Varför:_ den kostar 250 och 375 och går inte att använda.

**Förslag 9. Ett varv nära starten.** Minst en bas med varv inom två hopp från fristaden, men aldrig i den.
- _Ändrar:_ hur kartan görs, inom R-1194 (ungefär en fjärdedel av baserna). R-253 står kvar.
- _Varför:_ allt utom noskanonen väntar på ett varv. Mät först hur långt det är i dag (avsnitt 5). Är det redan nära behövs inget.

### Förslag på ordning

1. Nästa mätning (avsnitt 5), och EN3 avgörs.
2. Förslag 7 och 8: små, och tar bort döda köp.
3. Förslag 4 och 5, prövade i simuleringen mot målet i förslag 1.
4. Förslag 2, tillsammans med nivåerna i F-050.
5. Förslag 3 och 9, när varvet på egen bas byggs.

## 5. Nästa mätning, och EN3

Du bestämde att startkassan (EN3) väntar tills det är mätt igen efter EN1 och EN2. Förslag på vad nästa körning mäter:

- Kassan per roll vid första hoppet, och hur många som har noskanonen på då.
- Förluster per timme på farlighet 0 (2,1 före besluten, efter är **inte mätt**).
- Hur kassan växer minut för minut efter besluten.
- Botar som tar uppdrag, också prisjakt nu när B-368 är rättat, och som går in i piratbaser nu när B-369 är rättat.
- Botar som slår av raffinaderiet när tanken räcker, så att malmen syns som inkomst.
- Hur många hopp det är från fristaden till närmaste varv.

**Kriteriet för EN3 (förslag):** har färre än tre av fyra besättningar noskanonen på vid första hoppet, eller har kassan då i median mindre än 140 (noskanonens pris), får varje kassa 150 från start, alltså en sak i fristaden (R-882). Annars ingen startkassa.

**Ekonomibladet:** antagandena i `tools/economy.mjs` (8 sekunder per pirat, malm som säljs) rättas efter simuleringen, och bladet visar en kort sammanfattning ur `tools/econsim.mjs` vid sidan av sin egen timme, så att skillnaden syns när priserna ändras.

## 6. Loot (D-097): läget

Det mesta av den förra versionens lootdel är byggt på annat sätt eller ersatt:

| Det förra förslaget | Läget |
|---|---|
| Vrak ska inte ta slut | Ersatt: vrak är en bonus (R-1097), inga i fristaden (R-1100), inget nytt driver in (R-1101) |
| Vrakets innehåll följer skrovet (R-897) | Delvis byggt: skrovet avgör risken (Gunboat 1–2, okänt skrov 1–3, fraktskepp 2–3), och risken avgör antalet lådor (2 plus risken, och 2 i valvet). Förslaget dras tillbaka |
| Bränsleceller per vrak | Ersatt: 0 eller 1 cell per vrak, en i stationens valv (R-1086) |
| Halverade lådor och pods (R-888) | Dras tillbaka, se förslag 1 |
| Fighter 5 och 25 % gods (R-890) | Ersatt av R-1311 (18 och 35 %) |
| Tak och chanser för hittade platser (R-900) | Ersatt: man kan inte ha fler delar än platser (R-1173, R-1175), och platser hittas sällan (R-1179), 20 % i ett valv och 15 % i en pod |
| Gunboat och fraktskepp lämnar alltid vrak | Ersatt: ibland (R-1102) |
| Fraktskepp lämnar en pod med varor (R-899) | Står kvar, väntar på handeln (R-1143, HA1, HA2) |
| Mer betalt med högre risk (R-898) | Ersatt av förslag 5: vakterna blir fler med systemets farlighet, men lådorna inte, och det är det som ska ändras |

Bärgningsgods är småpengar per bit, men tillsammans var det 23–29 % av inkomsten före besluten. Efter besluten är det **inte mätt** för sig.

## 7. Straff i låsspelen (D-172): läget

Byggt sedan förslaget skrevs:
- Ett misslyckat vraklås kostar 40 sekunder av reaktortiden och ger ett nytt pussel, och det tredje misslyckandet spränger vraket (R-642, R-643).
- Engineer hackar fram stationskoden en siffra i taget, och koden byts inte av sig själv (R-612, R-614, R-647). En miss i hacket kostar 6 sekunder (R-648).
- Fel kod på stationslåset kostar 6 sekunder, och går tiden ut kommer två Fighters och en ny kod (R-645, R-646).

Kvar som förslag, oförändrade och utan nya siffror från simuleringen (botarna mäter inte lås):
1. Ett enstaka misstag kostar aldrig något utanför låset, i alla lås (R-662).
2. Priset för ett misstag och ett misslyckande står på skärmen innan klockan startar (R-663).
3. En pod går inte att öppna medan den larmar (R-661).
4. Ett misslyckat stationslås gör att stationen är i larm när besättningen kommer in (R-666).

R-660 (tre försök per siffra), R-664 och R-665 hör till samma regel och följer med punkt 1–2.

## 8. Anseende: läget

Ingenting här är mätt i simuleringen.
- Anseende höjs genom uppdrag, inte av sig självt (byggt, R-405). Ett klart uppdrag ger 8 och ett misslyckat kostar 4.
- En nedskjuten pirat ger fortfarande 0,5 hos alla sidor man har träffat (R-377). Förslaget att sänka det till 0,1 (R-409) står kvar, och tas upp när uppdragen är mätta.
- Rabatt hos vänliga på uppgraderingar (R-411) väntar på att testperioden med samma priser hos neutrala och vänliga är över (D-044).

## 9. Förra versionens förslag i regelboken

| Regel | Vad som händer |
|---|---|
| R-887, R-888 | Dras tillbaka, ersätts av förslag 1 |
| R-889 | Ersätts av förslag 4 |
| R-890 | Ersatt av R-1311 (byggd) |
| R-891 | Står kvar som förslag 5, per farlighetsnivå |
| R-892 | Dras tillbaka, ersätts av förslag 6 |
| R-893 | Står kvar, ingår i förslag 4 |
| R-894 | Står kvar, men räknat mot kassan när man lämnar fristaden (100–200) i stället för mot ett vrak |
| R-895 | Ersatt av det byggda R-1115 och R-1116 (50 och 25 i minuten) |
| R-896 | Ersatt av R-1253 (300–800) |
| R-897, R-898, R-900 | Se avsnitt 6 |
| R-899, R-903 | Står kvar, väntar på handeln |
| R-901 | Står kvar. Med två spelare blev starten nästan likadan, och inkomsten är **inte mätt** |
| R-409–R-411, R-660–R-666 | Står kvar, se avsnitt 7 och 8 |

## 10. Frågor till dig

Förra versionens frågor 1–12 ersätts av de här. Öppen sedan tidigare: EN3 (startkassan), som avgörs efter mätningen i EV7.

- **EV1. Ett nytt mål för ekonomin?** Starten som nu, något värt att köpa var 10–15:e minut, och minst hälften av pengarna använda efter 90 minuter. De dubbla priserna och halva lådorna från förra versionen dras tillbaka (förslag 1). _Rekommendation:_ ja. Simuleringen visar att starten redan är det svåra, och att problemet är pengarna som blir liggande.
- **EV2. Dyrare högre nivåer och eget varv?** Nivå 2 och 3 för de viktigaste delarna till 2,5 och 5 gånger priset, och varvet på en egen bas för 2 000–3 000 (förslag 2 och 3). _Rekommendation:_ ja, priserna nu som ram, och vad nivåerna gör tillsammans med F-050.
- **EV3. Tjänster som kostar mer där det är farligt?** 1, 1,5, 2 och 3 gånger priset på farlighet 0–3 (förslag 4). _Rekommendation:_ ja. Fristaden kostar som i dag, och tanken rörs inte.
- **EV4. Belöningar som växer med faran?** 25 % mer per nivå, och en Fighter som börjar på 15 i de lugnaste systemen (förslag 5). Längre ut går det över ditt band från EN5. _Rekommendation:_ ja, prövat i simuleringen först.
- **EV5. Ingen källa över hälften, och inga nya belopp förrän botarna tar uppdrag?** (förslag 6) _Rekommendation:_ ja. Piraternas 53 % är mätt med botar som nästan aldrig tar uppdrag.
- **EV6. Målskanner, siktdator och fiendelarm utan plats, och Captainens skrovplats bort?** (förslag 7 och 8) _Rekommendation:_ ja till båda. De är döda köp i dag.
- **EV7. Nästa mätning och EN3?** Mät det som står i avsnitt 5, ge en startkassa på 150 bara om kriteriet där inte håller, och låt ekonomibladet visa simuleringens sammanfattning. _Rekommendation:_ ja.
- **EV8. Ska de fyra delarna som är kvar i D-172 byggas?** Inget misstag kostar något utanför låset, priset syns innan klockan startar, poden går inte att öppna medan den larmar, och ett misslyckat stationslås ger larm (avsnitt 7). _Rekommendation:_ ja, i den ordningen. De är små och gör låsen lättare att förstå.

Förslag 9 (ett varv nära starten) har ingen egen fråga: det avgörs av mätningen i EV7.
