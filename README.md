# AS/400 Simulator

Een nagebootste IBM AS/400 in de browser: een 5250-groenscherm met menu's,
CL-opdrachten en -programma's, RPG IV en RPG III, PDM en SEU, schermbestanden
(DDS), interactieve SQL, spoolbestanden en WRKACTJOB. Er is geen installatie,
build-stap of afhankelijkheid nodig.

![Het aanmeldscherm van SIM400](docs/screenshot.png)

## Desktop-app

De simulator bestaat ook als app voor Windows, macOS en Linux: zie
[`desktop/README.md`](desktop/README.md).

## Starten

De app gebruikt ES-modules, dus open hem via een (willekeurige) lokale webserver:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Wat zit erin

De AS/400 is geen emulator van de hardware maar een nabootsing van hoe het
systeem werkt en aanvoelt: OS/400 is van IBM en niet vrij te gebruiken, dus er zit
geen IBM-code in. Meld je aan als `QSECOFR`/`QSECOFR` of `GAST`/`GAST`.

- **5250-scherm** van 24×80 met invoervelden, kleuren, functietoetsen F1–F24,
  Roll Up/Down, een statusregel (met `MW` als er een bericht is) en knoppen voor
  telefoons. Teksten als `F3=Exit` zijn aanklikbaar.
- **Menu's** (MAIN, USER, SYSTEM, DATA, PROGRAM, PDM) en **Command Entry**
  (`CALL QCMD`).
- **63 systeemopdrachten** met de **prompter** (F4) en controle van parameters,
  onder meer `WRKACTJOB`, `WRKSYSSTS`, `WRKJOB`, `DSPJOBLOG`, `WRKSPLF`,
  `SNDMSG`/`DSPMSG`, `CRTLIB`/`DLTLIB`, `ADDLIBLE`, `WRKOBJ`, `DSPOBJD`,
  `CRTPF`, `CRTSRCPF`, `DSPPFM`, `DSPFD`, `DSPFFD`, `CPYF`, `RUNQRY`,
  `CRTUSRPRF`, `WRKSYSVAL`/`CHGSYSVAL`, `SBMJOB` en `PWRDWNSYS` (met IPL).
  `WRKCMD` toont ze allemaal.
- **PDM en SEU**: `WRKLIBPDM`, `WRKOBJPDM`, `WRKMBRPDM` met opties (2 = bewerken,
  14 = compileren, 16 = starten …) en een editor met regelcommando's (`I`, `D`,
  `C`/`M` + `A`/`B`, `R`, `DD`, `CC`, `MM`, `RR`) en F4 om een CL-regel te prompten.
- **CL-programma's**: `CRTCLPGM`/`CRTBNDCL` met een compileerlijst in de spool;
  `DCL`, `CHGVAR`, `IF`/`ELSE`, `DO`, `DOWHILE`, `DOUNTIL`, `DOFOR`, `LEAVE`,
  `ITERATE`, `SELECT`/`WHEN`/`OTHERWISE`, `GOTO`, `MONMSG` (ook `EXEC(DO)` en
  programmabreed), `SNDPGMMSG`, `SNDUSRMSG` (wacht op een antwoord), `RTVJOBA`,
  `RTVSYSVAL`, `CALL` met parameters en ingebouwde functies als `%SST` en `%TRIM`.
- **RPG**: free-form RPG IV (`**FREE`) met `CRTBNDRPG` of optie 14 in PDM:
  `dcl-s`, `dcl-c`, `dcl-ds`, arrays (`dim`), `dcl-f` met `keyed` en `usage`,
  `READ`/`READP`/`READE`, `CHAIN`, `SETLL`/`SETGT`, `WRITE`, `UPDATE`, `DELETE`,
  printerbestanden naar de spool, `dcl-proc` met parameters (`const`, `value`,
  of teruggeschreven), `dcl-pr … extpgm` (ook `QCMDEXC`), `BEGSR`/`EXSR`,
  `IF`/`DOW`/`DOU`/`FOR`/`SELECT`, `MONITOR`/`ON-ERROR`, `DSPLY` (ook met
  antwoord), `EVAL(H)` en ingebouwde functies als `%TRIM`, `%SUBST`, `%CHAR`,
  `%DEC`, `%EDITC`, `%SCAN`, `%EOF` en `%FOUND`. Rekenen met vaste decimalen
  kapt af zoals RPG dat doet; een te klein veld geeft RNX0103. Fouten bij het
  compileren staan als RNF-meldingen in de compileerlijst.
- **RPG III / RPG/400** met vaste kolommen en de **RPG-cyclus** (`CRTRPGPGM`,
  brontype `RPG` in `QRPGSRC`): F-, E-, I-, C- en O-specs; het primaire
  bestand wordt door de cyclus gelezen, met recordindicatoren, niveaubreuken
  L1–L9 (totaalberekeningen en -uitvoer), 1P, LR, overloop (OF) en `PAGE`.
  Indicatoren 01–99 als voorwaarde (met AN/OR) en als resultaatindicator.
  Opcodes als `Z-ADD`, `ADD`, `DIV`/`MVR`, `MOVE`/`MOVEL`, `COMP`, `IFxx`,
  `DOWxx`, `DOUxx`, `DO`, `CASxx`, `SELEC`, `GOTO`/`TAG`, `CABxx`, `CHAIN`,
  `KLIST`, `READ`, `UPDAT`, `EXCPT`, `LOKUP`, `CAT`, `SCAN`, `DSPLY`,
  `CALL`/`PARM` en `*ENTRY PLIST`; arrays met compileertijdgegevens (`**`).
  Rekenen kapt hoge cijfers stilletjes af, zoals RPG III dat deed. Afdrukken
  via O-specs met bewerkingscodes en edit words. SEU toont de formaatregel van
  de spec onder de cursor, en F4 opent een prompter per spec. Velden mogen
  maximaal 6 en bestanden maximaal 8 tekens lang zijn; voor `ARTIKELEN` is er
  `OVRDBF`.
- **Schermbestanden (DDS)**: `CRTDSPF` (brontype `DSPF` in `QDDSSRC`) met
  recordformaten, velden (A/S met gebruik I/O/B/H), constanten, `REF`/`R`,
  indicatoren en de gangbare sleutelwoorden (`CAnn`/`CFnn`, `DSPATR`, `COLOR`,
  `EDTCDE`, `ERRMSG`, `VALUES`, `RANGE`, `COMP`, `CHECK`, `DATE`, `SYSNAME`,
  `OVERLAY`), plus subfiles (`SFL`/`SFLCTL`, `SFLSIZ`, `SFLPAG`, `SFLDSP`,
  `SFLCLR`, `SFLEND`) waarin het systeem zelf bladert. RPG IV gebruikt ze met
  `dcl-f … workstn sfile(…)`, `EXFMT`, `WRITE`, `READ`, `READC`, `CHAIN`/`UPDATE`
  op de subfile en `*IN01`–`*IN99`/`*INKA`–`*INKY`; RPG/400 met `WORKSTN` in de
  F-spec en een `SFILE`-vervolgregel. Het werkstation controleert de invoer
  voordat het programma die krijgt. SEU heeft een formaatregel en F4-prompter
  voor A-specs.
- **SQL**: `STRSQL` en `RUNSQL` met SELECT (joins, GROUP BY/HAVING, subquery's,
  CASE, ORDER BY, FETCH FIRST), INSERT, UPDATE, DELETE, CREATE TABLE (ook
  `AS (SELECT …) WITH DATA`, `PRIMARY KEY` wordt de sleutel van het bestand),
  DROP en CREATE SCHEMA, met DB2-achtige meldingen.
- **Demobibliotheek** `DEMO` met tabellen (`KLANTEN`, `ARTIKELEN`, `ORDERS`) en
  CL-voorbeelden: `HALLO`, `RAAD` (raad het getal), `TELLER` en `KLANTRPT` (SQL
  vanuit CL), en RPG-voorbeelden in `QRPGLESRC`: `HALLORPG`, `KLANTLST`
  (lijst naar de spool), `VOORRAAD` (CHAIN/UPDATE met invoer) en `ORDERTOT`
  (procedure). In `QRPGSRC` staan RPG/400-programma's met de cyclus: `OMZRPT`
  (omzetrapport met subtotalen per regio uit de tabel `OMZET`), `ORDRPT`
  (orderlijst met CHAIN) en `RAAD3` (raadspel met indicatoren). In `QDDSSRC`
  staan de schermbestanden `KLANTSCH` (opvragen en wijzigen) en `KLANTSFL`
  (werklijst met subfile), gebruikt door `KLANTINQ` en `KLANTWRK` (RPG IV) en
  `KLINQ3` (RPG/400).
- De **schijf** (bibliotheken, broncode, programma's, gebruikers, berichten,
  spool) wordt in `localStorage` bewaard en kan geëxporteerd en geïmporteerd worden.

## Tests

```sh
npm test
```

## Opbouw

| Bestand | Inhoud |
| --- | --- |
| `index.html` | de pagina met het 5250-scherm en de uitleg |
| `js/as400-main.js` | tekent het scherm in de browser |
| `js/as400/screen.js` | het 5250-schermmodel (24×80, velden, kleuren) |
| `js/as400/cl.js`, `js/as400/clpgm.js` | CL ontleden, expressies, compiler en interpreter |
| `js/as400/sql.js` | SQL-engine |
| `js/as400/rpg.js` | free-form RPG IV: parser, controle en interpreter |
| `js/as400/rpg3.js` | RPG III / RPG/400: vaste kolommen, compiler en de RPG-cyclus |
| `js/as400/dspf.js` | schermbestanden: DDS-compiler, werkstation (WRITE/READ/subfiles) en het scherm |
| `js/as400/db.js`, `js/as400/system.js` | schijfinhoud, demogegevens, bibliotheeklijst, jobs, spool |
| `js/as400/commands.js` | de CL-opdrachten en hun parameters |
| `js/as400/panels.js`, `js/as400/work.js`, `js/as400/seu.js` | schermen: menu's, prompter, WRK-lijsten, SQL, SEU |
| `js/as400/session.js` | sessie: schermstapel, toetsen, programma's |
| `css/style.css` | opmaak |
