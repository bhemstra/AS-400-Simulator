# AS/400 Simulator als desktop-app

Dezelfde simulator als `index.html`, verpakt met [Tauri](https://tauri.app) als
app voor Windows, macOS en Linux. De app gebruikt de ingebouwde webweergave van
het systeem (WebView2 op Windows, WebKit op macOS en Linux) en is daardoor klein.
De functietoetsen F1–F24 gaan rechtstreeks naar het 5250-scherm, en *Schijf
exporteren* gebruikt het gewone opslagvenster van het systeem.

## Downloaden

Elke push die de simulator of deze map wijzigt, start de workflow
**Desktop-apps** in GitHub Actions. Open de laatste run onder *Actions* en
download onder *Artifacts*:

- `as400-simulator-windows`: installatieprogramma (`.exe`) en `.msi`
- `as400-simulator-macos`: `.dmg` voor Intel- en Apple Silicon-Macs
- `as400-simulator-linux`: `.deb` (Debian, Ubuntu), `.rpm` (Fedora, openSUSE)
  en een `.AppImage` die op de meeste distributies zonder installatie draait

De apps zijn niet ondertekend met een betaald ontwikkelaarscertificaat:

- **Windows**: SmartScreen kan waarschuwen. Kies *Meer info* → *Toch uitvoeren*.
- **macOS**: sleep de app naar *Programma's*. Bij de eerste keer openen meldt
  macOS dat de ontwikkelaar onbekend is. Open dan *Systeeminstellingen →
  Privacy en beveiliging* en kies *Open toch*.
- **Linux (AppImage)**: maak het bestand eerst uitvoerbaar
  (`chmod +x AS400*.AppImage`) en start het dan.

De schijf (bibliotheken, broncode, gebruikers) wordt per computer bewaard, net
als in de browser. Met *Schijf exporteren* en *importeren* neem je hem mee.

## Zelf bouwen

Nodig: Node.js 22 en Rust (via [rustup](https://rustup.rs)), plus de
[systeemvereisten van Tauri](https://tauri.app/start/prerequisites/).

```sh
cd desktop
npm ci
npx tauri dev     # starten om te testen
npx tauri build   # installatiebestand voor het huidige systeem
```

Het icoon staat in `app-icon.png`; `npm run icons` maakt daar de iconen in
`src-tauri/icons/` van.
