# Skärmgenomgången (D-330)

Gjord 2026-12-23. Alla lägen i spelet har öppnats i många situationer och på sju skärmar, och ett verktyg har letat efter fel i texterna av sig självt. Allt är prövat i en webbläsare på en dator som efterliknar skärmarna, inte på riktiga telefoner.

Verktyget heter `tools/screencheck.mjs` och kan köras om när skärmen har ändrats. Hur det körs står överst i filen.

## Vad som kontrollerades

- **95 lägen**: titeln och menyerna, alla poster, Engineers egen skärm, strid, dockning, anfall på egen bas, nödanrop, hopp, Wardens skanning, kartorna, butiken, förråden, varvet, jobben, mainframe, de tre låsen, besök på stationer, bordning av vrak, baser och utslagna skepp, radarn, storyns kort, val och logg, hjälpen, paus, förlust och vinst, och namnen i ett rum online (med ett påhittat rum, inte en riktig uppkoppling).
- **Upp till sju situationer per läge**: vanligt, tre spelare med långa namn på varandras poster, många långa meddelanden, alla sensorrader, alla uppgraderingar, ett illa skadat skepp, och allt på en gång.
- **Sju skärmar**: dator 1280×720 och 1920×1080, liten bärbar 1024×600, telefon liggande i två storlekar, telefon stående, och surfplatta. Dessutom den andra skärmen för TV.
- Sammanlagt 7 398 kontrollerade bilder i den sista omgången.

Verktyget letar efter text på text, text under en ruta eller knapp, text och knappar utanför skärmen, knappar på varandra, text som är bredare än sin ruta eller inte visas helt, och svag färg mot bakgrunden.

## Vad som hittades

Antalet olika fel, före och efter rättningarna. Samma fel i flera lägen räknas en gång.

| Sort | Dator före | Dator efter | Telefon före | Telefon efter |
|---|---|---|---|---|
| Text på text | 69 | 6 | 62 | 8 |
| Text under en ruta | 39 | 16 | 59 | 17 |
| Text under en rund knapp | 0 | 0 | 40 | 4 |
| Namn inne på en plats under något | 21 | 0 | 38 | 0 |
| Knappar på varandra | 0 | 0 | 24 | 8 |
| Bredare än sin ruta eller utanför skärmen | 9 | 0 | 7 | 1 |
| Text under fullskärmsknappen | 3 | 3 | 0 | 0 |
| Svag färg | 9 | 9 | 9 | 9 |
| **Tillsammans** | 150 | 34 | 239 | 47 |

Före är mätt på dator 1280×720 och liggande telefon. Efter är samma två skärmar i den sista omgången. Det som är kvar är nästan bara korta meddelanden som ligger över en panel en stund, det som behöver ett beslut (nedan) och testvärldens karta, där allt ligger tätare än i ett vanligt spel.

**Det allvarligaste felet var inte ett textfel.** När en bordare bar på något stannade hela spelet för den som spelar med tangentbord eller handkontroll, eftersom knappen PUT DOWN ALL saknade namn på sin tangent. På pekskärm hände det inte. Felet är rättat.

## Vad som rättades

- Spelet stannar inte längre när knappen PUT DOWN ALL visas.
- Raderna överst i mitten låg över posternas flikar. De flyttas nu åt sidan eller en rad ned när det är trångt, och långa namn i flikarna kortas när de annars når pengarna.
- Knapparna nere till höger låg över STEERING, ENGINES och WEAPONS. De ligger nu ovanför.
- Pilarnas ord hamnar inte längre under kommunikationspanelen eller knapparna, och MARK-texterna läggs inte på dem.
- Kommunikationspanelens och sensorradernas platser hölls fria först när det första meddelandet kommit. Nu hålls de alltid fria.
- Raden om skeppets dator och raden om reparationerna låg på malmen i lasten. De flyttas upp när det finns malm.
- WEAPONS OFFLINE gick in i texten bredvid när skeppet har många vapen.
- Långa meddelanden på kartorna och panelerna gick utanför skärmen. De bryts nu till två rader.
- Mainframe på en egen station med alla kanoner: raderna gick ut ur panelen och en rad låg på SHIELD. Där stod också att F stänger, men det är E.
- Boarding radar: rummens namn låg på varandra. Namn som inte får plats visas inte, men bokstaven visas alltid. CLOSE låg över två rader.
- Namn inne på stationer och baser (STAFF, LIFT, ALARMED med flera) visas inte där något annat ligger över dem, som rummens namn redan gjorde.
- CAMERAS AND TURRETS OFF och HELP CALLED kunde ligga på samma rad.
- Små saker: texten vid vrakets lås, namnet vid Wardens skanning, ALL SYSTEMS DAMAGED, texten bredvid CLOSE i butiken, en rad på Engineers skärm och ett områdesnamn på stjärnkartan.

På **pekskärm**:

- Kommunikationspanelen låg under de runda knapparna och gick inte att läsa. Den, skanningsrutan, Captains kurs och sensorraderna ligger nu bredvid knapparna. Med mus ligger de kvar där de var.
- Butiken, jobben, låsen och mainframe hade två knappar för att stänga, och den ena låg över SELL. Nu finns bara den vid kanten. Engineers dubbla knapp för den egna skärmen är också borta; SYSTEMS och SPACE gör samma sak.
- Knapparna till vänster börjar lite högre upp, och de till höger inne på en station lite längre ned, så att de går fria från raderna nere och den lilla kartan.

## Vad som behöver ett beslut

1. **Stationslåset hos Engineer.** Rutan med nålen ligger på samma plats som kommunikationspanelen, som täcker siffrorna när det kommer meddelanden. På pekskärm ligger åtta knappar över den. Rekommendation: flytta rutan till höger om kommunikationspanelen, och på Engineers egen skärm till en ledig plats på samma sätt.
2. **Raderna i ett rum online.** Händelserna (någon tappar förbindelsen, någon vill pausa) ligger mitt på skärmen i stället för i kommunikationspanelen, och raden med rummet och namnen ligger på knapparna på pekskärm och på menyn när den är öppen. Rekommendation: visa händelserna i kommunikationspanelen som allt annat, och namnen bara i menyn, eftersom flikarna redan visar dem.
3. **Fullskärmsknappen** ligger över pengarna och CARRY i övre högra hörnet när fönstret har spelets form. Rekommendation: ta bort den när spelet är igång, eftersom FULLSCREEN finns i menyn, och ha kvar den på titeln.
4. **Svaga färger.** Den mörkaste grå färgen har en kontrast på ungefär 2 mot 1, där 3 mot 1 brukar vara det minsta för läsbar text. Den används för tips, avstängda rader och åldern på meddelanden. Rummens namn på radarn och äldre meddelanden är nästan lika svaga. Rekommendation: gör den grå färgen lite ljusare överallt.
5. **Telefon.** På en liggande telefon är bokstäverna drygt 6 bildpunkter höga, vilket är litet, och på en stående knappt 4, vilket inte går att läsa. Rekommendation: visa VRID TELEFONEN när den hålls stående, och ta större text på liggande telefon som ett eget arbete.
6. **Meddelanden över panelerna.** I butiken, förråden, varvet, jobben, på kartorna och på Engineers skärm ligger de några sekunder över det man arbetar med. Rekommendation: en fast rad för det senaste meddelandet längst ned i varje panel.

## Hur snabbt det går

Mätt på en efterliknad liggande telefon där datorn gjorts fyra gånger långsammare. Siffran är hur länge spelet självt arbetar med en bild; för 60 bilder i sekunden får det ta högst 16,7 millisekunder.

| Läge | Vanlig bild | De långsammaste |
|---|---|---|
| Kartorna, radarn, Engineers skärm, titeln | 3–8 ms | 6–15 ms |
| Flygning, dockad, butiken, stjärnan, mainframe | 9–15 ms | 13–26 ms |
| Besök på en station | 14 ms | 24–31 ms |
| Strid och anfall på en bas | 21–34 ms | 32–60 ms |
| Inne i ett vrak | 16–32 ms | 24–36 ms |
| Inne på en fientlig bas | 32–49 ms | 51–110 ms |

Inne på en fientlig bas tar klart längst tid, sedan strid med många skepp. De två är där det är värt att leta först om spelet är segt på en telefon.

Siffrorna är osäkra. Datorn hade annat arbete samtidigt, så de är för höga och går bara att jämföra med varandra. Den saknade också grafikkort, så hur snabbt det nya ljuset ritas på en riktig telefon säger de inget om. Det mäts bäst på en telefon med `?fps` i adressen.
