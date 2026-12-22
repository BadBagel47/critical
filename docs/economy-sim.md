# Ekonomisimuleringen (D-328)

Underlag för omskrivningen av ekonomiförslaget (EK1). Datorstyrda besättningar har spelat hela spel i det riktiga spelet, och pengar, köp, skador, förluster och farlighet har räknats över tiden. Siffrorna här kommer från körningen 2026-12-22 och kan göras om med `node tools/econsim.mjs` (se slutet). Det här är ett underlag: inget i spelet är ändrat, och förslagen i avsnitt 13 är till för dig att ta ställning till.

## 1. Vad som simulerades och hur

- **Besättningen** är tre botar, en på varje post (Captain, Gunner, Engineer). De spelar genom spelarnas egna kommandon, samma som en människa skickar: gas och roder, sikte och avtryckare, kraft och lagning, bordning, lås, köp vid diskarna och uppdrag vid baren. De ser det kartan visar och läser lås och vrakens insida som en spelare läser dem på skärmen.
- **Mänskligt tempo.** Ett rörlås löses med en vridning i sekunden och ibland ett felgrepp, en nål stoppas med en tidsmiss på ungefär en tjugondels sekund, siktet slingrar några pixlar och tar en tredjedels sekund att hitta ett nytt mål. Botarnas egna slumptal används till det, så spelets slumptal påverkas inte.
- **Tre spelstilar.** _Försiktig handlare_ undviker strid, tar frakt- och räddningsuppdrag och köper tank och försvar först. _Kämpe_ söker strid, köper vapen först och går tidigt till farligare system. _Upptäckare_ köper tank, hoppspolar och skanner först, köper stjärnkartor och flyttar sig ofta. Alla köper sedan resten av det som går att använda, i en förnuftig ordning.
- **Körningen:** 216 spel med tre spelare (24 frön × 3 kartstorlekar × 3 stilar), 72 spel med två spelare, och 72 spel i ett tänkt fall där skeppet börjar med nosturreten på plats (avsnitt 10). Varje spel slutar när skeppet förloras, när kryssaren är nedskjuten, eller efter 90 minuter speltid.
- **Steget** är spelets eget (1/60 s) i strid och ombord, och dubbelt så långt när inget händer, så att många spel hinner köras. Det ändrar inte vad som händer i strid.
- Pengar räknas **per kassa**. Varje roll får hela inkomsten (R-1104), så "tjänat per kassa" är vad varje roll har haft att handla för.

Vad botarna inte gör, och därför inte säger något om: huvudstoryn, tung laser och jonkanon, darts, flares, sövningspistol och utplacerbart torn, att ta en station från insidan (mainframen) och att borda stationer som inte är piraternas. Prisjaktuppdrag tas inte, på grund av ett fel (avsnitt 12). Botarna känner till kartan över hopplederna och var slutet ligger.

## 2. Hur spelen slutade

| Karta, stil                | Spel | Förlorade | Tiden tog slut | Längd, min (medel) | Nådde farlighet 2 | Tog kartan till slutet |
| -------------------------- | ---- | --------- | -------------- | ------------------ | ----------------- | ---------------------- |
| kort, försiktig handlare   | 24   | 21        | 3              | 30                 | 4 %               | 0 %                    |
| kort, kämpe                | 24   | 21        | 3              | 32                 | 8 %               | 0 %                    |
| kort, upptäckare           | 24   | 22        | 2              | 28                 | 4 %               | 0 %                    |
| mellan, försiktig handlare | 24   | 23        | 1              | 25                 | 4 %               | 0 %                    |
| mellan, kämpe              | 24   | 23        | 1              | 24                 | 8 %               | 0 %                    |
| mellan, upptäckare         | 24   | 23        | 1              | 27                 | 8 %               | 0 %                    |
| lång, försiktig handlare   | 24   | 20        | 3              | 31                 | 8 %               | 0 %                    |
| lång, kämpe                | 24   | 24        | 0              | 25                 | 0 %               | 0 %                    |
| lång, upptäckare           | 24   | 23        | 1              | 27                 | 4 %               | 0 %                    |

Inget spel vann, och inget kom fram till slutet. 200 av 216 skepp förlorades (93 %), mediantiden till förlusten var 19 minuter, och 190 av dem gick förlorade i ett system på farlighet 0. Det mesta av den här rapporten handlar därför om början av spelet. 15 besättningar klarade hela 90 minuter och en fastnade (botarna fick inget gjort på 25 minuter). Det lilla som går att säga om mitten och slutet kommer från dem, och från det tänkta fallet i avsnitt 10.

Med två spelare (piraterna kommer mer sällan, men det finns en hand mindre) blev det nästan likadant: 63 av 72 förlorades, median 3 minuter efter första hoppet ut ur fristaden.

## 3. Inkomst per minut och källa över tiden

Krediter per kassa och minut, över alla spel som fortfarande pågick:

| Minuter | Spel med | Prispengar | Bärgning | Vrak | Pods | Uppdrag | Övrigt | Summa |
| ------- | -------- | ---------- | -------- | ---- | ---- | ------- | ------ | ----- |
| 0–10    | 216      | 0          | 0        | 0    | 17   | 2       | 0      | 19    |
| 10–20   | 215      | 4          | 10       | 4    | 2    | 13      | 0      | 33    |
| 20–30   | 108      | 8          | 19       | 5    | 2    | 23      | 1      | 59    |
| 30–45   | 53       | 13         | 25       | 18   | 3    | 24      | 1      | 86    |
| 45–60   | 28       | 21         | 31       | 30   | 5    | 48      | 4      | 140   |
| 60–75   | 19       | 26         | 47       | 36   | 5    | 31      | 7      | 152   |
| 75–90   | 16       | 32         | 59       | 45   | 3    | 23      | 7      | 169   |

"Övrigt" är malm, nödanrop och stationsvalv tillsammans; sålda delar gav ingenting. Andelen av allt som tjänades, per stil:

| Stil               | Prispengar | Bärgning | Vrak | Pods | Uppdrag | Malm | Nödanrop | Tjänat per kassa (medel) |
| ------------------ | ---------- | -------- | ---- | ---- | ------- | ---- | -------- | ------------------------ |
| försiktig handlare | 13 %       | 23 %     | 15 % | 12 % | 35 %    | 1 %  | 1 %      | 1 968                    |
| kämpe              | 14 %       | 29 %     | 18 % | 16 % | 20 %    | 0 %  | 1 %      | 1 211                    |
| upptäckare         | 13 %       | 29 %     | 16 % | 16 % | 24 %    | 1 %  | 1 %      | 1 247                    |

Ett klart uppdrag betalade i snitt 734. Botarna sköt ner 2,7 fighters per minut, men prispengen för en fighter är 5, så det som flyter kvar efter dem (bärgning) är värt mer än själva prispengen.

## 4. Pengar i kassan över tiden

Median av de tre kassorna, över spelen som pågick vid den tiden (sex av de nio raderna; de andra har för få spel kvar efter 30 minuter för att säga något):

| Karta, stil                | 10 min | 20 min | 30 min | 45 min | 60 min | 75 min | 89 min |
| -------------------------- | ------ | ------ | ------ | ------ | ------ | ------ | ------ |
| kort, försiktig handlare   | 102    | 125    | 166    | 203    | 1 336  | 2 456  | 3 531  |
| kort, kämpe                | 115    | 151    | 224    | 2 053  | 3 631  | 10 521 | 14 156 |
| kort, upptäckare           | 105    | 132    | 198    | 196    | 188    | 6 636  | 8 125  |
| mellan, försiktig handlare | 130    | 183    | 171    | 4 155  | 8 624  | 10 757 | 13 794 |
| mellan, kämpe              | 115    | 137    | 229    | 3 052  | 4 234  | 6 571  | 8 941  |
| lång, försiktig handlare   | 111    | 150    | 165    | 2 374  | 8 310  | 12 372 | 14 692 |

Efter 45 minuter är det bara de få besättningar som klarat starten som finns kvar, så de senare kolumnerna bygger på 1–3 spel per rad. Mönstret är ändå tydligt: under de första 20–30 minuterna har varje kassa runt 100–200 krediter, och hos dem som klarar sig växer kassan sedan snabbare än något går att köpa för. De 15 som klarade 90 minuter hade tjänat 12 200 per kassa och hade 9 700 kvar (79 %). Över alla spel spenderades 23–38 % av det som tjänades, nästan allt på köp; bränsle och lagning kostade bara 30–60 per kassa och spel.

## 5. När sakerna köps

Första köpet av varje sak, i minuter från start:

| Sak                       | Köpt i andel av spelen | Median, min | Pris |
| ------------------------- | ---------------------- | ----------- | ---- |
| Nosturret                 | 66 %                   | 7           | 140  |
| Bränsletank               | 48 %                   | 9           | 140  |
| Pansar                    | 29 %                   | 13          | 160  |
| Skannerpuls               | 26 %                   | 13          | 160  |
| Extra skrovplats (Gunner) | 28 %                   | 17          | 250  |
| Vingtorn                  | 25 %                   | 18          | 150  |
| Ryggsäck                  | 15 %                   | 20          | 160  |
| Hoppspolar                | 16 %                   | 21          | 180  |
| Sköldsändare              | 13 %                   | 21          | 180  |
| Raketer                   | 10 %                   | 25          | 200  |
| Kraftkärna                | 2 %                    | 25          | 240  |
| Punktförsvar              | 9 %                    | 28          | 220  |
| Systemradar               | 11 %                   | 30          | 200  |
| Fighter bay               | 0,5 %                  | 41          | 320  |

Aldrig köpta: tung laser och jonkanon (botarna använder dem inte), fiendelarm, målskanner, dockningsfält, Captainens extra skrovplats, flares, sövningspistol och utplacerbart torn.

Köpen säger mindre än det ser ut, för **det som köps fungerar inte förrän det installerats på ett varv**. Nosturreten köptes i två av tre spel, oftast i fristaden runt minut 7, men installerades bara i 24 av 216 spel (11 %). Fristaden har inget varv, och ungefär en bas av fyra har ett. 187 av de 200 förlorade skeppen hade inte en enda installerad del.

## 6. Förluster och varför

| Orsak (det som gjorde mest skada de sista 20 sekunderna) | Andel |
| -------------------------------------------------------- | ----- |
| Pirater, bara fighters                                   | 91 %  |
| Pirater med gunboat                                      | 7 %   |
| Stjärnan                                                 | 2 %   |

| Farlighet där skeppet förlorades | Antal | Minut (median) | Styrka (medel) |
| -------------------------------- | ----- | -------------- | -------------- |
| 0                                | 190   | 19             | 1,0            |
| 1                                | 7     | 29             | 2,0            |
| 2                                | 2     | 48             | 4,4            |
| 3                                | 1     | 65             | 4,4            |

(Styrka är ett mått på skeppets installerade delar: 1 för skeppet som det börjar, ungefär +0,5 för varje vapen- eller försvarsdel.)

Förloppet var nästan alltid detsamma. Besättningen lämnar fristaden efter 12 minuter (median) med runt 100 krediter i varje kassa och köpta men ej installerade delar. I nästa system kommer piratvågorna var 28–40:e sekund och växer, och efter 5–6 minuter kommer 3–4 fighters åt gången, upp till fem samtidigt. Den fasta kanonen räcker inte mot det: skeppet förlorades i median 3,4 minuter efter första hoppet.

Ett eget provförsök visar varför (tio försök var, skeppet mot fighters som kommer på 500 pixlars håll, utan andra störningar):

|                                 | 1 fighter     | 2             | 3             | 4             | 5             |
| ------------------------------- | ------------- | ------------- | ------------- | ------------- | ------------- |
| Fast kanon (som skeppet börjar) | 10 av 10, 6 s | 9 av 10, 18 s | 8 av 10, 26 s | 2 av 10       | 0 av 10       |
| Med nosturret                   | 10 av 10, 2 s | 10 av 10, 3 s | 10 av 10, 5 s | 10 av 10, 7 s | 10 av 10, 9 s |

Med nosturreten skadas skeppet knappt alls; utan den är fyra–fem fighters på en gång döden.

## 7. Farlighet och skeppets styrka

| Farlighet | Speltimmar där | Styrka (medel) | Förluster per timme där | Skada per minut där | Första ankomst, min (median) |
| --------- | -------------- | -------------- | ----------------------- | ------------------- | ---------------------------- |
| 0         | 90             | 1,1            | 2,1                     | 29                  | 0                            |
| 1         | 6,6            | 3,8            | 1,1                     | 38                  | 23                           |
| 2         | 4,4            | 4,4            | 0,5                     | 59                  | 44                           |
| 3         | 0,6            | 4,4            | 1,6                     | 76                  | 53                           |

Skadan per minut stiger jämnt med farligheten, men förlusterna gör det inte: de besättningar som kom vidare hade då en styrka på 4–4,5 och klarade sig bra, medan nivå 0 var dödligast eftersom skeppet där nästan alltid var helt omodifierat. Den stora tröskeln i spelet ligger alltså inte mellan nivåerna utan i steget ut ur fristaden.

## 8. Vägen till slutbossen

Ingen bot tog kartan till slutet ur en piratbas, så tiden till slutbossen kunde inte mätas. Fem besättningar bordade en piratbas, ingen kom ut med kartan. Två saker gör det svårt: basens kanoner går inte att skjuta sönder var för sig (avsnitt 12), så besättningen måste skjuta hela basens skrov till noll för att tysta dem, och därinne vaknar hela basen när larmet går. Människor som smyger och använder sövningspistol och flares bör klara det bättre än botarna, så det här säger mer om botarna än om spelet.

## 9. Vad tiden gick till

| Vad                                                                                    | Andel av speltiden |
| -------------------------------------------------------------------------------------- | ------------------ |
| Dockad vid en handelsstation (handel, väntan på att basens kanoner ska skjuta pirater) | 33 %               |
| Leta i systemet                                                                        | 21 %               |
| Flyga till station, vrak, pod eller uppdrag                                            | 20 %               |
| Bryta asteroider för bränsle                                                           | 10 %               |
| Plocka bärgning                                                                        | 5 %                |
| Strid                                                                                  | 4 %                |
| Ombord i vrak, pods, utslagna skepp och piratbaser                                     | 7 %                |

Botarna var utan bränsle i snitt 350 sekunder per speltimme. Grundtanken rymmer precis ett hopp, så skeppet kommer fram med tom tank och kryper fram med en femtedels fart tills raffinaderiet har gjort bränsle av malm.

## 10. Det tänkta fallet: nosturreten från start

Samma botar och samma frön (8 per kartstorlek och stil, 72 spel), men skeppet börjar med nosturreten installerad. Det är inte spelet som det är, bara ett prov på hur mycket den enda delen betyder.

|                                                 | Som spelet är (216 spel) | Nosturret från start (72 spel) |
| ----------------------------------------------- | ------------------------ | ------------------------------ |
| Förlorade skepp                                 | 93 %                     | 56 %                           |
| Längd, min (medel)                              | 28                       | 65                             |
| Från första hoppet till förlusten, min (median) | 3,4                      | 26                             |
| Förluster per timme i nivå 0                    | 2,1                      | 0,5                            |
| Nedskjutna fighters per minut                   | 2,7                      | 6,0                            |
| Inkomst per kassa och minut, minut 20–30        | 59                       | 104                            |
| Inkomst per kassa och minut, minut 75–90        | 169                      | 143                            |

Med nosturreten klarar sig de flesta besättningar genom starten, och inkomsten kommer igång tio minuter tidigare. Men drygt hälften förloras ändå, i median efter 40 minuter och fortfarande i nivå 0 eller 1, oftast med resten av sina köpta delar oinstallerade i väntan på ett varv. Kassorna växer på samma sätt som förut: de 32 som klarade 90 minuter hade 8 800 kvar av 10 200 tjänade.

## 11. Iakttagelser

1. **Starten avgör nästan allt.** 93 % av skeppen förlorades, i median efter 19 minuter, och 190 av 200 i ett system på farlighet 0, i median 3,4 minuter efter att besättningen lämnat fristaden.
2. **Det som köps kan inte användas.** Nosturreten köptes i två av tre spel, oftast redan i fristaden, men installerades bara i 11 % av spelen, eftersom delar bara sätts in på ett varv och fristaden inte har något. 187 av 200 förlorade skepp hade inte en enda installerad del.
3. **Nosturreten är den viktigaste saken i spelet.** Med den vinner skeppet mot fem fighters på en gång utan skada; utan den förlorar det mot fyra–fem. Med den från start sjunker förlusterna från 93 % till 56 % (avsnitt 10).
4. **Piraterna trappar upp snabbt även på nivå 0.** Med tre spelare kommer en våg var 28–40:e sekund, och efter 5–6 minuter i ett system är det 3–4 fighters åt gången. En besättning som stannar för att leta, borda eller handla möter alltså hela tiden fyra–fem fighters.
5. **Fristaden ger väldigt lite.** Runt 200 krediter per kassa på de 12 minuter botarna stannade, nästan bara från de tre poddarna. Ekonomibladet räknar med 2 333 i timmen där och 4 110 den första timmen; botarna fick ungefär en tiondel.
6. **Malm är ingen inkomst.** 1 % av det som tjänades. Med grundtanken (ett hopp) tar raffinaderiet malmen så fort skeppet har flugit en bit, så den blir bränsle i stället för något att sälja.
7. **Uppdrag och bärgning bär ekonomin, striden betalar lite.** Uppdrag gav 20–35 % och bärgning 23–29 %, prispengar bara 13–14 %. Ett uppdrag är värt lika mycket som ungefär 150 fighters.
8. **Pengarna hopas när starten väl är klarad.** Allt botarna ville ha kostar runt 3 000 per kassa och var köpt i median kring minut 35 (mellan minut 23 och 64). Hela butiken för en roll kostar 3 700–5 400. De som klarade 90 minuter hade tjänat 12 200 per kassa och hade 9 700 kvar, och inkomsten var då 150–170 per minut.
9. **Bränsle och lagning är nästan gratis.** 30–60 krediter per kassa och spel; de är ingen utgift att tala om och ingen sänka för pengar.
10. **Några köp är döda.** Captainens extra skrovplats (ingen av Captainens delar sitter på skrovet), målskanner, siktdator och fiendelarm (de visar bara saker och ändrar inget i spelet), och dockningsfältet köptes aldrig eller sist. Fighter bay, 320, köptes nästan aldrig.
11. **Farligheten stiger jämnt, men tröskeln är fristaden.** Skadan per minut stiger från 29 på nivå 0 till 76 på nivå 3, men de som kom dit hade en styrka på 4–4,5 och förlorade sällan skeppet. Den stora tröskeln i spelet är steget ut ur fristaden med ett omodifierat skepp.
12. **Slutet nåddes aldrig.** Ingen bot fick kartan ur en piratbas, så hur lång vägen till slutbossen är kunde inte mätas. Det beror delvis på botarna (de smyger inte) och delvis på ett fel med basernas kanoner (avsnitt 12).

## 12. Fel i spelet som simuleringen hittade

Inget av det här är rättat; det är listat för att tas in i backloggen.

1. **Ett prisjaktuppdrags pirat kommer tillbaka i det oändliga.** När uppdragets gunboat skjuts så illa att den slås ut (blir ett utslaget skepp att borda) i stället för att sprängas, finns dess nummer inte längre bland skeppen, och `putOut` i `src/sim/jobs.js` (rad 183–192, anropad från rad 224) gör genast en ny. Varje ny slås ut i sin tur, och systemet fylls med utslagna gunboats medan uppdraget aldrig blir klart. Så här syns det: ta ett prisjaktuppdrag, åk till systemet och skjut på gunboaten tills den slås ut (under en fjärdedel av skrovet); en ny med samma namn dyker upp på samma ställe. En bot fick 25 sådana på 80 sekunder och förlorade skeppet. Botarna tar därför inga prisjaktuppdrag.
2. **Basernas kanoner går inte att skjuta sönder.** `damageStation` i `src/sim/stations.js` (rad 413–415) låter ett skott skada en kanon bara om det träffar inom 16 pixlar från den. Men skotten stannar vid basens träffcirkel, som har radien 212 (`src/sim/kinds.js` rad 32), och kanonerna står 164–182 från mitten (`BASE.guns`, rad 81). Ett skott når därför aldrig en kanon: i ett försök där skeppet sköt rakt på en kanon i 30 sekunder var kanonen orörd och basens skrov hade tagit 496 i skada. Kanonerna tystnar bara när hela skrovet är nere, och kommer tillbaka 20 sekunder efter senaste träffen.

## 13. Förslag till omskrivningen av ekonomiförslaget

Förslag för dig att ta ställning till. Inget av dem är infört, och siffrorna i dem är utgångspunkter, inte beslut.

1. **Första delen ska gå att använda innan första hoppet.** Antingen ett enkelt varv i fristaden (bara installation, inga nya varor), eller att delar kan installeras på vilken handelsstation som helst mot en avgift (till exempel 50), eller att skeppet börjar med nosturreten. _Ändrar:_ R-1132/R-1138 (installation bara på varv) eller startskeppet (R-733). _Varför:_ 187 av 200 förlorade skepp hade köpta men oinstallerade delar, och nosturreten är skillnaden mellan 0 och 10 av 10 mot fem fighters (avsnitt 6 och 10).
2. **Mjukare piratvågor på farlighet 0.** Till exempel högst två fighters per våg och högst tre samtidigt i nivå 0, och vågor som växer först efter längre tid. _Ändrar:_ vågstorleken i `spawnWave` och `MAX_PIRATES` per farlighet. _Varför:_ nästan alla förluster skedde i nivå 0, i median 3,4 minuter efter första hoppet, och efter 5–6 minuter i ett system kommer 3–4 fighters åt gången även där.
3. **Mer pengar i fristaden, eller ett startkapital.** Till exempel 300–400 per kassa från start, eller fler poddar där. _Ändrar:_ fristadens innehåll eller startkassorna. _Varför:_ botarna fick ihop runt 200 per kassa på 12 minuter i fristaden (15 per minut), mot ekonomibladets 2 333 i timmen; de lämnade fristaden med runt 100 per kassa.
4. **Malm som en inkomst man kan räkna med, eller inte alls.** Raffinaderiet tar malm så fort tanken har mindre än ett hopp, och grundtanken rymmer precis ett hopp, så med grundtanken blir nästan all malm bränsle och inget att sälja (malm stod för 1 % av inkomsterna). Antingen en grundtank på två hopp, eller att raffinaderiet bara arbetar när besättningen slår på det. _Ändrar:_ `FUEL_MAX` eller `stepFuel`, och ekonomibladets antagande om malm. _Varför:_ ekonomibladet räknar malm som den största inkomsten i fristaden; i spelet är den nästan noll.
5. **Grundtank på två hopp.** _Ändrar:_ `FUEL_MAX` och `FUEL_START` (25 till 50) och tankens första nivå. _Varför:_ med ett hopp i tanken kommer skeppet fram tomt och kryper; botarna var utan bränsle 350 sekunder per speltimme, och flyktvägen (att hoppa ut ur ett system) finns inte när tanken är tom.
6. **Jämnare värde mellan inkomstkällorna.** Prispengen för en fighter (5) är mindre än vad som flyter kvar efter den, och ett uppdrag (734 i snitt) är värt ungefär 150 fighters. Förslag: prispengar på 15–20 för en fighter och 50–60 för en gunboat, och uppdragens betalning närmare 300–800. _Ändrar:_ `SHIPS.bounty` och `B.JOBS`. _Varför:_ uppdrag stod för 20–35 % av allt som tjänades och bärgning för 23–29 %, medan själva striden gav 13–14 %; den som slåss får lite för det.
7. **Något att lägga pengarna på sent i spelet.** De som klarade starten hade 79 % av det de tjänat kvar efter 90 minuter, 9 000–14 000 per kassa, och kring minut 35 (23–64) fanns inget mer att köpa som botarna hade nytta av; hela butiken för en roll kostar 3 700–5 400. Förslag: dyrare högre nivåer (nivå 2 och 3 av delarna, platser, tankar), egna stationer och deras försvar som den stora sänkan, och lagning och bränsle som kostar mer ju farligare systemet är. _Ändrar:_ prislistan och avsnittet om egna stationer. _Varför:_ inkomsten stiger till 150–170 per minut efter en timme medan utgifterna står still.
8. **Delar som bara visar något.** Målskanner, siktdator och fiendelarm tar en plats men ger ingen egen effekt (de visar bara saker), och Captainen kan köpa en extra skrovplats fast ingen av Captainens delar sitter på skrovet. Förslag: ge dem en verkan, låt dem inte ta plats, eller ta bort dem; och ta bort Captainens skrovplats ur butiken. _Varför:_ de köptes sist eller aldrig.
9. **Rätta de två felen i avsnitt 12 innan prisjaktuppdragens och piratbasernas belöning bedöms.** _Varför:_ båda påverkar vad det kostar att ta sig till slutet, och prisjakten går inte att mäta förrän felet är borta.
10. **Låt ekonomibladet räkna med det här verktyget, eller jämföra med det.** Ekonomibladets antaganden (åtta sekunder per pirat utan skada, malm som säljs, 4 110 krediter första timmen) ligger långt från vad hela spelet ger. Förslag: att ekonomibladet visar en kort sammanfattning från `tools/econsim.mjs` vid sidan av sin egen modell, så att skillnaden syns när priserna ändras. _Varför:_ modellen och spelet har glidit isär.

## 14. Göra om körningen

```
node tools/econsim.mjs --games 24 --seed 1001 --crew 3 --out tre.json
node tools/econsim.mjs --games 8 --seed 2001 --crew 2 --out tva.json
node tools/econsim.mjs --games 8 --seed 1001 --crew 3 --start nose --out nos.json
node tools/econsim.mjs --tables tre.json
```

`--games` är antalet spel per kartstorlek och stil, `--trace` skriver ut vad en besättning gör steg för steg. Körningen ovan tog drygt 30 minuter på fyra kärnor. `tests/econsim.test.js` kör två mycket korta spel och kontrollerar att verktyget ger rimliga siffror och samma resultat varje gång.

## Efter besked EN1–EN5 (2026-12-22)

Det som byggdes: noskanonen sätts på där den köps, också i fristaden (EN1, R-1308). I de lugnaste systemen kommer högst två pirater per våg och högst tre samtidigt (EN2, R-1309). Engineer slår av och på raffinaderiet med R (EN4, R-1310). En Fighter ger 18 krediter och en Gunboat 55, och sidouppdragen betalar 300–800 (EN5, R-1311, R-1253). EN3 (startkassa) väntar, som du bestämde.

En ny körning: 72 spel, 8 frön per kartstorlek och stil, tre spelare, högst 90 minuter.

| | Före (216 spel) | Efter (72 spel) |
|---|---|---|
| Förlorade skeppet | 93 % | 58 % |
| Höll i 90 minuter | 7 % | 42 % |
| Nådde farlighet 2 | – | 0–13 % |
| Pirater, andel av inkomsten | 13–14 % | 53 % |
| Uppdrag, andel av inkomsten | 20–35 % | 6–11 % |
| Tjänat per kassa och minut | 150–170 efter starten | 75 efter 10 minuter, 120–150 efter 20 |
| Spenderat av det tjänade | 21 % | 15–23 % |

Vad det säger:
- Starten är mycket snällare. Över hälften förlorar fortfarande skeppet, men i snitt efter 40–67 minuter i stället för 19.
- Piraterna är nu den största inkomsten. Det kan vara för mycket åt andra hållet, eftersom besättningarna i simuleringen sällan tar uppdrag.
- Pengarna hopar sig fortfarande, eftersom det inte finns något att köpa efter de första 30–45 minuterna.
- Besättningarna kommer sällan längre än de första systemen. Det beror delvis på hur datorn spelar (den smyger inte och tar sällan uppdrag).
- Malmen blir ingen inkomst i simuleringen, eftersom datorn inte slår av raffinaderiet.
