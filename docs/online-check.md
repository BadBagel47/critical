# Nätverksspelet under press (D-331)

Kontroll 2026-12-23 av nätverksspelet: flera spelare, dålig uppkoppling, värdar som försvinner, återanslutningar och långa spel. Frågan var när spelarna kommer ur takt, alltså när spelet inte längre är detsamma hos alla.

## Kort svar

- **Före:** två spelare med olika sorters webbläsare (till exempel Chrome på datorn och Safari på iPaden) kom ur takt ungefär var tjugonde sekund i provet. Med samma sorts webbläsare hände det sällan, tio gånger på 32 timmar, och då efter ett avbrott.
- **Före:** i ett långt spel, efter ungefär åtta besökta system, kunde ingen längre gå med eller komma tillbaka i takt, eftersom spelet hade blivit för stort att skicka.
- **Efter:** ingen kom ur takt under 59 timmar som gäst, i alla profiler. Det mesta kördes före de allra sista små rättningarna; den färdiga koden har körts 3,6 av de timmarna.
- Att komma ur takt kan ändå hända av något som provet inte täcker. Då hämtas spelet på nytt, som förut.

## Vad som kördes

Verktyget är `tools/onlinestress.mjs`. Två eller tre spelare spelar det riktiga spelet i samma process, med den riktiga `src/online.js`, network-kits riktiga klient och network-kits riktiga rum. Det som är påhittat är klockan, nätet och spelarna. Spelarna är botarna från ekonomisimuleringen, som också trycker på annat på måfå: poster, köp, uppdrag, paus och val i storyn. En gång i sekunden jämförs hela spelet hos varje gäst med värdens, inte bara det korta kontrolltalet.

| Körning                              | Spel | Timmar hos värden | Timmar hos gästerna | Jämförelser | Ur takt | Fastnade utan spelet | Fel i koden | Utslängda |
| ------------------------------------ | ---- | ----------------- | ------------------- | ----------- | ------- | -------------------- | ----------- | --------- |
| Före rättningarna                    | 52   | 26,3              | 32,9                | 112 742     | 257     | 19                   | 41          | 6         |
| Efter, alla körningar                | 114  | 44,7              | 59,0                | 212 488     | 0       | 1                    | 0           | 0         |
| varav med exakt den kod som finns nu | 19   | 2,6               | 3,6                 | 13 092      | 0       | 0                    | 0           | 0         |

Den som "fastnade" efter rättningarna var utan nät i 30 sekunder, och network-kit väntade en stund innan det försökte igen. Den kom tillbaka av sig själv.

Profilerna: bra wifi, tre spelare, dåligt mobilnät, värdens flik dold 5–15 sekunder, flikar dolda i minuter, korta avbrott, avbrott över en minut, värden borta mitt i en bordning, ett hopp, en affär eller en strid, någon som kommer sent och laddar om sidan, långsam dator hos gästen eller värden, olika webbläsare, och allt på en gång. Både vanliga spel och testvärlden. De flesta spelen var satta till 40 minuter, men många tog slut tidigare för att skeppet förlorades.

Dessutom:

- Samma inspelade spel i Chromes motor (Node) och Safaris motor (Bun). Före skilde de sig nästan genast. Nu är de lika till sista siffran.
- `tests/online.mjs` med riktiga Chromium-fönster mot en lokal kopia av rummen: allt gick igenom.
- Två Chromium-fönster med slumpvisa tangenter i testvärlden: 2 887 jämförda steg med den färdiga koden, alla lika. Att spelet ritas ändrar alltså inget.

**Inte provat:** en riktig iPad eller telefon, Safari eller Firefox som hela webbläsare, två olika webbläsare mot samma rum, och de riktiga rummen på nätet. Skillnaden mellan webbläsare i provet är efterliknad.

## Vad som hittades och rättades

| Orsak                                                                                    | Hur den märktes                                                                     | Rättning                                                         |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Webbläsare räknar sinus, avstånd och liknande olika i sista siffran                      | Ur takt om och om igen: 247 gånger på 1,2 timmar                                    | Spelet räknar dem själv, lika överallt (`src/sim/maths.js`)      |
| Spelet blev för stort för ett meddelande (256 kB), mest av asteroiderna i besökta system | Nya spelare och de som kom ur takt fick aldrig spelet                               | Asteroiderna skickas kortare, och ett stort spel skickas i bitar |
| Efter ett avbrott spelade gästen vidare fast steg saknades                               | Ur takt tills spelet kom på nytt                                                    | Gästen ser luckan och väntar på hela spelet                      |
| Frågan om hela spelet ställdes bara en gång                                              | Fastnade om värden försvann just då                                                 | Frågan ställs igen tills spelet kommer                           |
| Den som gick med medan värden var borta fick ingen plats hos den nya värden              | THE CREW IS FULL fast det fanns plats                                               | Den nya värden ger alla i rummet en plats                        |
| Efter ett stopp i nätet kom allt på en gång, och rummet slängde ut spelaren              | "Too many messages", fyra gånger                                                    | Mindre skickas medan det är tyst eller trögt                     |
| Storyn läste skärmens händelselista                                                      | Ett storymål som sköts ner av en Dart räknades hos en spelare men inte hos en annan | Storyn får veta det direkt när skeppet förstörs                  |
| Knapptryck som slogs ihop försvann när nästa inmatning sa "inte tryckt"                  | Dockning, granat, sköld med mera kunde tappas                                       | Trycket sparas                                                   |
| Tryck runt ett värdbyte försvann                                                         | Köp och val tappades                                                                | De sparas och skickas till den nya värden                        |
| Kön hos värden tömdes inte helt                                                          | Onödig fördröjning, 147 mot nu 97 millisekunder på bra wifi                         | Värden tar ikapp långsamt                                        |
| En omröstning om paus som kom före spelet                                                | Fel i koden, 41 gånger                                                              | Tål det                                                          |
| Att kalla in pirater i ett testspel gick förbi stegen                                    | Ändrade bara spelet hos den som tryckte                                             | Går genom stegen som allt annat                                  |

Kontrolltalet är också utökat: det täcker nu besättningen, pengarna, skeppen, skotten och de som är inne någonstans. Före missade det hälften av skillnaderna vid första jämförelsen.

Ett fel som kom med rättningarna hittades av samma verktyg och är rättat: efter ett långt avbrott kunde sparade köp bli så många att rummet vägrade ta emot dem, och då nådde inget mer från den spelaren fram.

## Det som är kvar

Punkt 2 till 5 är frågorna NP1 till NP4 i backloggen (F-375).

1. **Storymål som slås ut räknades inte.** Rättat 2026-12-23 (B-374, R-1312): målet räknas när det sprängs eller när besättningen är besegrad ombord, och inget nytt mål kommer så länge det utslagna finns kvar. Felet gällde även den som spelar ensam.
2. **En fjärde person får ingen ledig plats.** Lämnar någon ett spel med tre spelare för gott, får en ny person med ett annat namn ändå THE CREW IS FULL. R-1242 säger att en ny spelare kan ta en ledig plats. Rekommendation: låt den nya ta platsen, med dess pengar, när den förra har varit borta i över en minut.
3. **Väntan när värden försvinner.** De andra står still i 5–10 sekunder innan någon tar över (`takeoverMs` i `rooms-options.js` är 5 sekunder). Det värden gjorde ensam under tiden försvinner. Rekommendation: sänk till 3 sekunder. Lägre ger värdbyten vid små hack i nätet.
4. **Rummets gräns för meddelanden.** Risken att slängas ut är mindre men finns kvar vid långa stopp. Rekommendation: höj `maxMessagesPerSecond` i `rooms-options.js` från 40 till 80, och låt network-kit släppa in den som slängts ut igen.
5. **Stora sparningar.** Ett långt spel med alla 55 system besökta blir 1,3 MB att spara, trots att asteroiderna nu tar mindre plats. Webbläsaren har ofta bara omkring 5 MB. Rekommendation: spara asteroiderna lika kort som de nu skickas. Då måste `SAVE_VERSION` höjas, och gamla sparningar slutar fungera (R-1247).

## Köra det igen

`node tools/onlinestress.mjs --profiles all --seeds 4 --minutes 40` kör allt. Med `--profiles gone --seed 201 --seeds 1 --verbose` ses ett enda spel, och `--every 1` jämför varje steg. En kort variant körs med de vanliga testerna (`tests/onlinestress.test.js`, ungefär fem sekunder).
