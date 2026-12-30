# Virkes3D

Rita möbler i 3D med verkliga mått i millimeter. Få kaplista, materialåtgång och en utskriftsvänlig ritning. Ren HTML, CSS och JavaScript utan byggsteg. Three.js ligger i `vendor/`, så inget hämtas från andra sidor.

## Kör lokalt

ES-moduler kräver en webbserver (det går inte att dubbelklicka på `index.html`):

```sh
python3 -m http.server 8080   # öppna http://localhost:8080
npm test                      # enhetstester, kräver bara Node
```

## Publicera på GitHub Pages

Skapa ett tomt publikt repo på GitHub och kör i den här mappen:

```sh
git init -b main
git add .
git commit -m "Virkes3D"
git remote add origin https://github.com/kindevagalbin/Virkes3D.git
git push -u origin main
```

Gå sedan till **Settings → Pages**, välj **Deploy from a branch**, `main` och `/ (root)`, och spara. Adressen blir `https://kindevagalbin.github.io/Virkes3D/`. En egen domän anger du på samma sida under **Custom domain**.

## Flytta och ändra längd i 3D

Markera en del och välj läge i 3D-vyn. Tryck på samma knapp igen för att stänga av läget.

- **Flytta:** dra i en pil för att flytta i en riktning (röd = sidled, grön = höjd, blå = djup), eller i själva delen för att flytta den fritt i ytan du tar tag i. Den snäpper mot golvet och andra delars kanter. Måtten ändras aldrig.
- **Storlek:** dra i pilarna för att ändra längden, och för skivor även bredden. Motsatt kant ligger still.

## Flera delar samtidigt

Tryck på **Markera flera** och sedan på delarna, i listan eller i 3D-vyn. På dator går det också med Ctrl- eller Skift-klick, och Ctrl+A markerar allt. Flytta, Duplicera, Ta bort och ytbehandling gäller då alla markerade delar. Mått och vinklar ändras på en del i taget.

## Mäta och spegla

Välj **Mät** och tryck på två ställen: hörn, kanter eller ytor. Linjalen utgår från kanten närmast trycket och mäter rakt i sidled, höjd eller djup, eller snett mellan två hörn, och räknar om medan delarna flyttas. Riktningen kan bytas under **Redigera**. Där kan avståndet också skrivas in, då flyttas den andra delen dit. Linjaler sparas inte i filen.

**Spegelkopia på andra sidan** kopierar markerade delar till motsatt sida av resten av möbeln, med samma avstånd till kanten och speglade vinklar.

## Lutning och kapvinklar

Under **Redigera → Läge** kan delen vridas till valfri vinkel. Under **Kapvinklar** får varje ände en egen vinkel över bredden och tjockleken, räknat från ett rakt kap (0°). **Vågrätt** och **Lodrätt** räknar ut kapet från delens lutning, till exempel för ett lutande ben mot golvet. Längden är alltid längsta måttet, spets till spets, och vinklarna står i kaplistan.

## Kapskiss

Under **Kapskiss** fyller man i vad man tänker köpa av varje material. Appen lägger ut delarna, med plats för sågspåret, och visar om det räcker. Skivor läggs ut så att varje snitt går rakt igenom. Skivdelarna ligger åt samma håll mot ådringen om man inte väljer något annat, och varje del kan dras och vridas för hand.

## Konto

Konton och sparade ritningar ligger i Supabase. Utan konto fungerar appen som vanligt och sparar i webbläsaren.

1. Kör `supabase/schema.sql` i **SQL Editor**. Skriptet ser till att varje konto bara når sina egna ritningar.
2. Ange sidans adress under **Authentication → URL Configuration**, både som **Site URL** och under **Redirect URLs**.
3. Projektets adress och öppna nyckel står i `js/config.js`. Lägg aldrig en `secret`- eller `service_role`-nyckel i koden.

## Så räknas måtten

- X = bredd åt höger, Y = höjd uppåt, Z = djup framåt. En scenenhet är exakt 1 mm.
- Positionen är delens hörn längst till vänster, längst ned och längst bak efter rotation. Y = 0 är golvet.
- Löpmeter = summan av längderna plus spill. Skivor = ytan plus spill, delat med skivans yta och avrundat uppåt. Det är en uppskattning, inte en sågplan.

## Filer

| Fil | Innehåll |
| --- | --- |
| `js/model.js` | Projektdata, mått och rotation, ångra, autosparning |
| `js/scene.js` | 3D-vy, kameror, draghandtag, stillbilder |
| `js/finishes.js` | Ytbehandlingar och trästruktur |
| `js/cutlist.js`, `js/cutlist-view.js` | Beräkning och tabeller |
| `js/ui.js`, `js/app.js` | Paneler, formulär och knappar |
| `js/print.js` | Utskriftsvänlig ritning |
| `js/cutplan.js`, `js/cutplan-view.js` | Kapskiss: beräkning och ritning |
| `js/cloud.js`, `js/account.js`, `js/config.js` | Konto, molnsparning och kontodialog |
| `js/example.js` | Exempelmöbeln |

Three.js r188 (MIT, se `vendor/three/LICENSE`) är minifierad med esbuild från npm-paketet.
