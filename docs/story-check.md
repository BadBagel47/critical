# Storyn i stor skala (D-329)

Prövad 2026-12-22 med `node tools/storycheck.mjs --n 1000 --walk 300`. Verktyget går att köra igen när storyn
ändras. Utan val prövar det 500 frön per kartstorlek, vilket tar ungefär en och en halv minut.

## Vad som prövades

- **12 000 storys**: frö 1 till 1000 på alla tre kartstorlekarna, och för varje frö spelets egen story och en
  story av varje sort (konvojen, kryssaren och signalen). Det blir 40 000 vägar genom valen och 512 000 steg.
- **3 000 vägar spelade i det riktiga spelet**: 300 frön per kartstorlek, varje väg genom valen. Spelet skapas
  med fröet och storleken, och varje steg görs som i `tests/questline.test.js`: hoppa dit, docka vid basen, leta i
  vraket, flyga till signalen eller skjuta ner målet.
- Det som prövas i varje story:
  - **Luckor**: storyns egen kontroll, namn som står kvar som `{name}`, `undefined` eller tomma texter, en bas som
    inte finns i sitt system, bokstäver som typsnittet saknar, och slarv i texten som ett mellanslag före punkt
    eller två komman i rad.
  - **Upprepningar**: vilken rad i varje lista som kommer ut, hur jämnt, och hur ofta samma rad kommer två gånger
    på samma väg genom en story. Också varje mening som kommer två gånger.
  - **Namn som krockar**: två personer, skepp eller saker med samma namn, två personer som delar för- eller
    efternamn, konvojens eller kryssarens namn som också är ett skepp i storyn, och namn som också är ett system
    eller en bas.
  - **Steg som inte går att klara**: ett system som bara nås genom slutet, en bas av fel sida, ett steg utan
    markering i ett område där ingen bar kan visa vägen, och i spelet: att basen finns och släpper in
    besättningen, att vraket eller skeppet läggs ut, och att varje steg blir klart när man gör det steget ber om.
  - **Kortet och loggen**: varje kort och logg radbryts med spelets eget typsnitt och mäts mot rutan.

## Vad som hittades

Före rättningarna, av 12 000 storys:

| Fel                                                                                                 | Antal                |
| --------------------------------------------------------------------------------------------------- | -------------------- |
| Samma mening två gånger på en väg genom storyn                                                      | 82 % av vägarna      |
| Två personer som delar för- eller efternamn (ADA VOSS och ODO VOSS)                                 | 92 % av storys       |
| Konvojens eller kryssarens namn är också ett skepp eller vrak i storyn (MERIDIAN och THE MERIDIAN)  | 3 315 storys         |
| Samma namn på två olika saker i en story (två CIPHER KEY), för att listan med saker tog slut        | 1 644 storys         |
| En pirat med samma för- och efternamn som en annan person i storyn                                  | 380 storys           |
| Ett gäng med ett ord ur systemens namn (THE GLASS PACK bredvid GLASS BELT)                          | 1 786 storys         |
| Ett steg utan markering i ett område utan någon bas att fråga i, fast loggen säger "fråga i en bar" | 348 storys           |
| En rad som sidan som valdes bort skulle säga kom aldrig ut ("Noted. … has a long memory.")          | i alla storys        |
| Storyns egen kontroll: steget före ett steg utan markering nämner systemets namn                    | 2 storys             |
| Rader vid det andra valet som säger "Twice now" eller "Again?" fast det inte stämmer                | 6 av 10 sådana rader |
| En bas i storyn har samma namn som ett system på kartan                                             | 2 144 storys         |
| Loggen på L blir för lång                                                                           | 7 % av loggarna      |

Inget steg gick att fastna på. Alla 3 000 vägar i spelet gick att spela till slutet, varje bas fanns och släppte
in besättningen, och varje vrak och skepp lades ut. Inga namn stod kvar som `{name}`, ingen text var tom, och
kortet med scenen får alltid plats: den längsta texten slutar 162 bildpunkter ner, av 321 möjliga.

## Vad som rättades

- **Namnen** (`src/sim/story.js`, `namer`): en ny person får ett förnamn och ett efternamn som ingen annan i
  storyn har, så länge det finns några kvar. En pirat räknas som samma person utan sitt öknamn, så att den inte
  kan heta som någon annan. Konvojen eller kryssaren får aldrig samma namn som ett skepp eller vrak i storyn.
- **Gängen** heter inte längre med ord ur systemens namn (ASH, HOLLOW och GLASS är borta), och skeppet MERIDIAN är
  borta ur storyns lista, eftersom det också är ett vrak i sidouppdragen.
- **Steg utan markering** läggs bara i ett område där det finns en bas som inte är piraternas, så att det går att
  fråga i baren som loggen säger (R-1229).
- **Raderna tas i tur och ordning** (`src/sim/storytext.js`, `take`): samma rad kommer inte två gånger i en story
  förrän alla rader i listan har kommit. Förut valdes raden efter stegets nummer, så att samma sorts steg två steg
  isär fick samma rad.
- **Raden som aldrig kom**: vid det första valet säger sidan som valdes bort nu den första eller den andra raden.
  Förut kom den andra aldrig.
- Ett test för var och en i `tests/story.test.js` (de som börjar med D-329).

## Mer variation

Antal skrivna rader före och efter, och hur stor del av vägarna genom en story som fick samma rad två gånger.

| Lista                                  | Rader före | Rader efter | Samma rad två gånger, före            | efter       |
| -------------------------------------- | ---------- | ----------- | ------------------------------------- | ----------- |
| Hur ett steg börjar (alla sorter)      | 17         | 43          | 23 % (prata), 80 % (välja)            | 0 %         |
| Vändningarna                           | 5          | 10          | upp till 4 %                          | 0 %         |
| Hur en ledtråd hittas                  | 14         | 28          | upp till 10 %                         | 0 %         |
| Vart steget leder                      | 14         | 40          | 46 % (mål), 80 % (en sak två vill ha) | högst 2,2 % |
| Ledtråden till ett steg utan markering | 1          | 4           | 80 %                                  | 0 %         |
| Kylig mottagning efter ett val         | 2          | 6           | 49 %                                  | 1 %         |
| Krokar (hur storyn börjar)             | 4          | 9           | –                                     | –           |
| Stämning i baren                       | 14         | 26          | –                                     | –           |
| Saker storyn handlar om                | 16         | 32          | –                                     | –           |

Namnen: förnamn 27 → 36, efternamn 18 → 30, yrken 12 → 20, öknamn 10 → 15, skepp 14 → 21, gäng 28 → 66,
signaler 5 → 9 och förluster 5 → 9. Kryssaren och signalen hade bara en krok och en stämningsrad per akt, så att
alla sådana storys började likadant; nu har de tre krokar och fyra rader per akt.

Efter rättningarna kommer ingen mening två gånger på någon väg genom någon av de 12 000 storys, och ingen story har
två personer som delar ett namn. Alla nya rader är på engelska, i samma ton som de gamla, och ingenting är hämtat
från andra spel (R-1082).

## Vad som behöver beslut

1. **"Twice now" vid det andra valet.** Kontaktens "Twice now. I owe you a drink." och "Again? Please tell me you
   have a plan." och sidans "That is twice now. … does not forget." sägs vid det andra valet, oavsett vad
   besättningen valde första gången. 6 av 10 gånger stämmer det inte, och på 63 % av vägarna med två val sägs
   minst en sådan rad som inte stämmer. Raderna finns inspelade i
   rösttestet (voices-v2), så de är inte ändrade. _Förslag:_ låt raden vid det andra valet bero på det första
   valet, så att "twice" bara sägs när det stämmer, och annars en rad utan "twice".
2. **"THE WARDENS has a long memory" och "THE DRIFTERS does not forget".** Två av sidornas rader passar bara The
   Charter. Också inspelade. _Förslag:_ "have" och "do not" för Wardens och Drifters när raderna spelas in igen.
3. **Loggen på L blir för lång** i 8 % av fallen (7 % före de nya raderna, som gjorde några namn längre): de
   sista avklarade stegen klipps mitt i en rad, och rubriken SIDE MISSIONS ritas under rutan. _Förslag:_ visa bara så
   många avklarade steg som får plats, och håll sidouppdragen alltid inne i rutan (`src/render/story.js`).
4. **Baser som heter som ett system.** PIER finns både bland systemens och basernas ord, och fristadens bas heter
   "… HAVEN", som också kan vara ett system. 31 % av kartorna har en bas med samma namn som ett system, och 18 % av
   storys skickar besättningen till en sådan bas. Det var också det som fick storyns egen kontroll att slå larm i
   två storys. _Förslag:_ ta bort PIER ur en av listorna och låt fristadens bas aldrig heta som ett system
   (`src/sim/world.js`, ändrar alla kartor).
5. **Vägen ut säger mer än spelet gör (R-1214, förslag).** "Personen möter besättningen i fristaden" finns inte i
   spelet; ett steg vid en stängd bas klaras ändå genom att docka, så ingen fastnar. "Ett mål som flyr dyker upp i
   ett system bredvid" stämmer inte heller: spelet lägger ut det igen på samma plats när besättningen kommer
   tillbaka. _Förslag:_ besluta R-1214 och låt texten säga det spelet gör.
6. **Slutets stjärnkarta finns i varje piratbas valv**, men storyn pekar på en bestämd bas. Tar besättningen
   kartan någon annanstans blir sista steget klart när de kommer dit. _Förslag:_ behåll det (det följer R-1098),
   men låt texten säga "a pirate vault" om det ska stämma helt.
7. **SPARROW och KESTREL** bland storyns skeppsnamn är också skeppsmodeller i Endless Sky. _Förslag:_ byt ut dem
   (R-1082).
8. **Kryssaren och signalen är fortfarande utkast**: tre skyldiga och två sätt var, mot fyra och tre för
   konvojen. _Förslag:_ skriv dem fullt ut som konvojen när storyn provspelas.

## Efter genomgången (2026-12-22)

Det som behövde beslut är byggt efter besked ST1–ST3:
- B-362: replikerna vid andra valet påstår inte längre att det är "andra gången", och den lämnade sidans repliker behöver inget verb som ska stämma med Wardens och Drifters.
- B-363: storyns logg visar de klara stegen som får plats, och SIDE MISSIONS ligger alltid inne i rutan. Kontrollen räknar inte längre loggen som för lång.
- B-364: systemens ord innehåller inte PIER eller HAVEN, så ingen bas heter som ett system. Det ändrar nya kartor.
- B-366: storyns skepp SPARROW och KESTREL heter nu LAPWING och BRAMBLE, och testvarvet BRAMBLE YARD (R-1082).
- D-365: reservtexterna säger det spelet gör, och R-1214 är omskriven efter det.
- D-367: kryssaren och signalen har nu fyra skyldiga och tre sätt var, som konvojen, och fem rader stämning per akt.

En ny körning med 3 600 storys och 600 vägar i spelet hittade inget.
