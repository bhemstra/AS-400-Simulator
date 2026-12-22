// De "schijf" van het systeem: bibliotheken met objecten (bestanden, programma's),
// gebruikersprofielen, berichtenwachtrijen, spoolbestanden en systeemwaarden.
// Alles is gewone JSON, zodat het in localStorage bewaard kan worden.
import { CpfError } from './cl.js';

export const SYSTEM_NAME = 'SIM400';

export const objKey = (name, type) => `${name}|${type}`;

const today = () => new Date().toISOString();

function srcLines(text) {
  return text.replace(/^\n/, '').trimEnd().split('\n').map((data, i) => ({
    seq: String(i + 1).padStart(4, '0') + '.00',
    data: data.trimEnd(),
  }));
}

export function newObject(name, type, attr, text = '', extra = {}) {
  return { name, type, attr, text, created: today(), owner: extra.owner || 'QSECOFR', ...extra };
}

// Fysiek bestand met velden (zoals CREATE TABLE of DDS het maakt)
export function newDataFile(name, fields, text = '', rows = [], keys = []) {
  return newObject(name, '*FILE', 'PF', text, { fields, rows, src: false, keys });
}

export function newSourceFile(name, text = '') {
  return newObject(name, '*FILE', 'PF', text, { src: true, rcdlen: 92, members: {} });
}

export function newMember(type, text, source = '') {
  return { type, text, changed: today(), lines: source ? srcLines(source) : [] };
}

const DEMO_HALLO = `
/*  HALLO: een eerste CL-programma                                 */
             PGM
             DCL        VAR(&USER) TYPE(*CHAR) LEN(10)
             DCL        VAR(&DATUM) TYPE(*CHAR) LEN(6)
             RTVJOBA    USER(&USER)
             RTVSYSVAL  SYSVAL(QDATE) RTNVAR(&DATUM)
             SNDPGMMSG  MSG('Hallo' *BCAT &USER *TCAT ', vandaag is +
                          het' *BCAT %SST(&DATUM 1 2) *CAT '-' +
                          *CAT %SST(&DATUM 3 2) *CAT '-' *CAT +
                          %SST(&DATUM 5 2))
             ENDPGM
`;

const DEMO_RAAD = `
/*  RAAD: raad een getal tussen 1 en 100                           */
             PGM
             DCL        VAR(&GEHEIM) TYPE(*DEC) LEN(5 0)
             DCL        VAR(&GOK) TYPE(*CHAR) LEN(3)
             DCL        VAR(&GETAL) TYPE(*DEC) LEN(3 0)
             DCL        VAR(&POGING) TYPE(*DEC) LEN(3 0) VALUE(0)
             DCL        VAR(&TEKST) TYPE(*CHAR) LEN(60)
             DCL        VAR(&TIJD) TYPE(*CHAR) LEN(6)

/*  Een "willekeurig" getal uit de seconden en minuten van de klok */
             RTVSYSVAL  SYSVAL(QTIME) RTNVAR(&TIJD)
             CHGVAR     VAR(&GEHEIM) VALUE(%SST(&TIJD 3 4))
             DOWHILE    COND(&GEHEIM *GT 100)
               CHGVAR     VAR(&GEHEIM) VALUE(&GEHEIM - 100)
             ENDDO
             IF         COND(&GEHEIM *EQ 0) THEN(CHGVAR VAR(&GEHEIM) +
                          VALUE(42))
             CHGVAR     VAR(&TEKST) VALUE('Ik denk aan een getal +
                          van 1 tot 100. Raad maar!')

 VRAAG:      SNDUSRMSG  MSG(&TEKST) MSGRPY(&GOK)
             CHGVAR     VAR(&POGING) VALUE(&POGING + 1)
             CHGVAR     VAR(&GETAL) VALUE(&GOK)
             MONMSG     MSGID(CPF0000 CPD0000 MCH0000) EXEC(DO)
               CHGVAR     VAR(&TEKST) VALUE('Dat is geen getal. +
                            Probeer het nog eens.')
               GOTO       CMDLBL(VRAAG)
             ENDDO
             SELECT
             WHEN       COND(&GETAL *LT &GEHEIM) THEN(CHGVAR +
                          VAR(&TEKST) VALUE(%TRIM(&GOK) *BCAT 'is te +
                          laag. Nog een keer?'))
             WHEN       COND(&GETAL *GT &GEHEIM) THEN(CHGVAR +
                          VAR(&TEKST) VALUE(%TRIM(&GOK) *BCAT 'is te +
                          hoog. Nog een keer?'))
             OTHERWISE  CMD(DO)
               SNDPGMMSG  MSG('Goed geraden! Het was' *BCAT +
                            %TRIM(&GOK) *TCAT '. Aantal pogingen:' +
                            *BCAT %CHAR(&POGING) *TCAT '.')
               RETURN
             ENDDO
             ENDSELECT
             GOTO       CMDLBL(VRAAG)
             ENDPGM
`;

const DEMO_TELLER = `
/*  TELLER: telt de getallen 1 tot en met &TOT bij elkaar op       */
             PGM        PARM(&TOT)
             DCL        VAR(&TOT) TYPE(*DEC) LEN(3 0)
             DCL        VAR(&I) TYPE(*DEC) LEN(3 0)
             DCL        VAR(&SOM) TYPE(*DEC) LEN(7 0) VALUE(0)
             DOFOR      VAR(&I) FROM(1) TO(&TOT)
               CHGVAR     VAR(&SOM) VALUE(&SOM + &I)
             ENDDO
             SNDPGMMSG  MSG('De som van 1 tot en met' *BCAT +
                          %CHAR(&TOT) *BCAT 'is' *BCAT %CHAR(&SOM) +
                          *TCAT '.')
             ENDPGM
`;

const DEMO_KLANTRPT = `
/*  KLANTRPT: zet de klanten uit één plaats in een nieuwe tabel     */
/*  en toont ze. Aanroep: CALL KLANTRPT PARM('Utrecht')              */
             PGM        PARM(&PLAATS)
             DCL        VAR(&PLAATS) TYPE(*CHAR) LEN(20)
             RUNSQL     SQL('DROP TABLE QTEMP/SELECTIE') COMMIT(*NONE)
             MONMSG     MSGID(SQL0000)
             RUNSQL     SQL('CREATE TABLE QTEMP/SELECTIE AS (SELECT * +
                          FROM DEMO/KLANTEN WHERE PLAATS = ''' *TCAT +
                          &PLAATS *TCAT ''') WITH DATA') COMMIT(*NONE)
             RUNQRY     QRY(*NONE) QRYFILE((QTEMP/SELECTIE))
             ENDPGM
`;

const DEMO_LEESMIJ = `
Welkom op SIM400, een nagebootste AS/400.

Probeer bijvoorbeeld:
  WRKACTJOB                  actieve jobs bekijken
  WRKMBRPDM DEMO/QCLSRC      broncode bewerken (optie 2) en compileren (14)
  CALL HALLO                 een CL-programma starten (eerst compileren)
  WRKMBRPDM DEMO/QRPGLESRC   RPG-programma's (free-form RPG IV)
  STRSQL                     interactieve SQL
  RUNQRY *NONE DEMO/KLANTEN  een bestand bekijken
  WRKSPLF                    afdrukken bekijken
`;

export function factoryState() {
  const libs = {};
  const lib = (name, text, type = '*PROD') => (libs[name] = { name, text, type, created: today(), objs: {} });
  const put = (l, o) => { libs[l].objs[objKey(o.name, o.type)] = o; return o; };

  lib('QGPL', 'General Purpose Library');
  lib('QUSRSYS', 'System Library for Users');
  lib('DEMO', 'Demonstratiebibliotheek', '*TEST');

  put('QGPL', newSourceFile('QCLSRC', 'Source for CL programs'));
  put('QGPL', newSourceFile('QDDSSRC', 'Source for DDS'));

  const klanten = newDataFile('KLANTEN', [
    { name: 'KLNR', type: 'DECIMAL', len: 5, scale: 0, heading: 'Klantnummer' },
    { name: 'NAAM', type: 'CHAR', len: 25, heading: 'Naam' },
    { name: 'PLAATS', type: 'CHAR', len: 20, heading: 'Plaats' },
    { name: 'SALDO', type: 'DECIMAL', len: 9, scale: 2, heading: 'Saldo' },
  ], 'Klanten', [
    [10010, 'Bakkerij De Korenaar', 'Utrecht', 1250.5],
    [10020, 'Fietsenmaker Jansen', 'Zwolle', -310.0],
    [10030, 'Hotel Zeezicht', 'Scheveningen', 18450.75],
    [10040, 'Boekhandel Het Woord', 'Utrecht', 0],
    [10050, 'Garage Van Dijk', 'Eindhoven', 7320.2],
    [10060, 'Kaashandel Gouda BV', 'Gouda', 2999.99],
    [10070, 'Drukkerij Pers & Co', 'Haarlem', 512.4],
    [10080, 'Tuincentrum De Linde', 'Utrecht', 64.0],
  ], ['KLNR']);
  put('DEMO', klanten);

  put('DEMO', newDataFile('ARTIKELEN', [
    { name: 'ARTNR', type: 'CHAR', len: 6, heading: 'Artikel' },
    { name: 'OMSCHR', type: 'CHAR', len: 30, heading: 'Omschrijving' },
    { name: 'PRIJS', type: 'DECIMAL', len: 7, scale: 2, heading: 'Prijs' },
    { name: 'VOORRAAD', type: 'DECIMAL', len: 5, scale: 0, heading: 'Voorraad' },
  ], 'Artikelen', [
    ['A100', 'Lintcassette printer', 12.5, 40],
    ['A200', 'Kettingpapier 2000 vel', 34.95, 12],
    ['A300', 'Diskette 8 inch', 9.75, 150],
    ['A400', 'Twinax-kabel 10 m', 45.0, 6],
    ['A500', 'Terminal 5251', 2495.0, 1],
  ], ['ARTNR']));

  put('DEMO', newDataFile('ORDERS', [
    { name: 'ORDNR', type: 'DECIMAL', len: 7, scale: 0, heading: 'Order' },
    { name: 'KLNR', type: 'DECIMAL', len: 5, scale: 0, heading: 'Klant' },
    { name: 'ARTNR', type: 'CHAR', len: 6, heading: 'Artikel' },
    { name: 'AANTAL', type: 'DECIMAL', len: 5, scale: 0, heading: 'Aantal' },
    { name: 'DATUM', type: 'DATE', len: 10, heading: 'Datum' },
  ], 'Orders', [
    [1000001, 10010, 'A100', 2, '1994-03-14'],
    [1000002, 10030, 'A500', 1, '1994-03-15'],
    [1000003, 10030, 'A400', 3, '1994-03-15'],
    [1000004, 10050, 'A200', 5, '1994-04-02'],
    [1000005, 10010, 'A300', 20, '1994-04-11'],
    [1000006, 10060, 'A100', 1, '1994-05-01'],
  ], ['ORDNR']));

  const src = put('DEMO', newSourceFile('QCLSRC', 'Broncode van CL-programma\'s'));
  src.members.HALLO = newMember('CLP', 'Hallo, wereld', DEMO_HALLO);
  src.members.RAAD = newMember('CLP', 'Raad het getal', DEMO_RAAD);
  src.members.TELLER = newMember('CLP', 'Optellen met DOFOR', DEMO_TELLER);
  src.members.KLANTRPT = newMember('CLLE', 'Klanten per plaats (SQL)', DEMO_KLANTRPT);

  const txt = put('DEMO', newSourceFile('QTXTSRC', 'Tekstbestanden'));
  txt.members.LEESMIJ = newMember('TXT', 'Lees mij eerst', DEMO_LEESMIJ);

  addRpgDemo(libs.DEMO);
  put('DEMO', omzetTable());
  addRpg3Demo(libs.DEMO);
  addDspfDemo(libs.DEMO);
  for (const [n, f] of [['KLANTEN', 'KLANTR'], ['ARTIKELEN', 'ARTIKR'], ['ORDERS', 'ORDERR']]) libs.DEMO.objs[objKey(n, '*FILE')].format = f;

  return {
    version: 1,
    libs,
    users: {
      QSECOFR: { pwd: 'QSECOFR', cls: '*SECOFR', text: 'Security Officer', inlmnu: 'MAIN', inlpgm: '*NONE', curlib: 'DEMO' },
      GAST: { pwd: 'GAST', cls: '*USER', text: 'Gastgebruiker', inlmnu: 'MAIN', inlpgm: '*NONE', curlib: 'DEMO' },
    },
    msgq: {
      QSECOFR: [{ text: 'Welkom op SIM400. Typ GO MAIN voor het hoofdmenu of WRKACTJOB voor de actieve jobs.', from: 'QSYS', time: today() }],
      GAST: [],
    },
    spool: [],
    sysval: {
      QSRLNBR: '10A4F2B',
      QMODEL: '170',
      QSECURITY: '40',
      QDATFMT: 'DMY',
      QDATSEP: '-',
      QTIMSEP: ':',
      QCCSID: '65535',
      QLANGID: 'NLD',
      QCNTRYID: 'NL',
      QSYSLIBL: 'QSYS QSYS2 QHLPSYS QUSRSYS',
      QUSRLIBL: 'QGPL QTEMP',
      QMAXSIGN: '3',
      QPWDLVL: '0',
      QSTRUPPGM: 'QSTRUP QSYS',
      QIPLDATTIM: '*NONE',
    },
    rpgDemo: true,
    rpg3Demo: true,
    dspfDemo: true,
    nextJob: 123456,
    nextSpl: 1,
  };
}

// ---------- RPG-voorbeelden (free-form RPG IV) ----------

const RPG_HALLO = `
**free
// HALLORPG: een eerste programma in free-form RPG IV.
// Aanroep: CALL HALLORPG of CALL HALLORPG PARM('Kim')
dcl-pi *n;
  naam char(20);
end-pi;

if %parms() = 0 or naam = *blanks;
  naam = 'wereld';
endif;
dsply ('Hallo, ' + %trim(naam) + '!');
*inlr = *on;
`;

const RPG_KLANTLST = `
**free
// KLANTLST: klantenlijst naar de spool (QSYSPRT) met totaalsaldo
dcl-f KLANTEN keyed;
dcl-f QSYSPRT printer(80);

dcl-s regel char(80);
dcl-s totaal packed(11:2) inz(0);
dcl-s aantal int(10) inz(0);

regel = 'Klantenlijst van ' + %char(%date());
write QSYSPRT regel;
regel = 'Klant  Naam                     Plaats              ' +
        '        Saldo';
write QSYSPRT regel;

setll *start KLANTEN;
read KLANTEN;
dow not %eof(KLANTEN);
  regel = %editc(KLNR : 'X') + '  ' + NAAM + PLAATS
        + %editc(SALDO : 'J');
  write QSYSPRT regel;
  totaal += SALDO;
  aantal += 1;
  read KLANTEN;
enddo;

regel = 'Totaal';
%subst(regel : 51 : 15) = %editc(totaal : 'J');
write QSYSPRT regel;

dsply (%char(aantal) + ' klanten, totaal saldo '
      + %char(totaal) + '. Zie WRKSPLF.');
*inlr = *on;
`;

const RPG_VOORRAAD = `
**free
// VOORRAAD: voorraad van een artikel ophogen (CHAIN en UPDATE)
dcl-f ARTIKELEN keyed usage(*update);

dcl-s antw char(10);
dcl-s erbij packed(5:0);

dow *on;
  dsply 'Artikelnummer (A100 t/m A500, leeg = stoppen)?' '' antw;
  if antw = *blanks;
    leave;
  endif;

  chain (%upper(%trim(antw))) ARTIKELEN;
  if not %found(ARTIKELEN);
    dsply ('Artikel ' + %trim(antw) + ' bestaat niet.');
    iter;
  endif;

  dsply (%trim(OMSCHR) + ': voorraad ' + %char(VOORRAAD)
        + '. Hoeveel erbij?') '' antw;
  monitor;
    erbij = %dec(antw : 5 : 0);
  on-error;
    dsply 'Dat is geen getal.';
    iter;
  endmon;

  VOORRAAD += erbij;
  update ARTIKELEN;
  dsply ('Nieuwe voorraad van ' + %trim(ARTNR) + ': '
        + %char(VOORRAAD));
enddo;
*inlr = *on;
`;

const RPG_ORDERTOT = `
**free
// ORDERTOT: orderregels met bedrag, berekend in een procedure
dcl-f ORDERS keyed;
dcl-f ARTIKELEN keyed;
dcl-f KLANTEN keyed;

dcl-s totaal packed(11:2) inz(0);
dcl-s bedrag packed(9:2);

read ORDERS;
dow not %eof(ORDERS);
  bedrag = regelBedrag(ARTNR : AANTAL);
  chain KLNR KLANTEN;
  dsply (%char(ORDNR) + ' ' + %trim(NAAM) + ': ' + %char(bedrag));
  totaal += bedrag;
  read ORDERS;
enddo;
dsply ('Totaal van alle orders: ' + %char(totaal));
*inlr = *on;

dcl-proc regelBedrag;
  dcl-pi *n packed(9:2);
    artikel char(6) const;
    stuks packed(5:0) const;
  end-pi;

  chain artikel ARTIKELEN;
  if not %found(ARTIKELEN);
    return 0;
  endif;
  return PRIJS * stuks;
end-proc;
`;

export function addRpgDemo(lib) {
  const k = objKey('QRPGLESRC', '*FILE');
  if (lib.objs[k]) return;
  const f = newSourceFile('QRPGLESRC', 'Broncode van RPG-programma\'s');
  f.rcdlen = 112;
  f.members.HALLORPG = newMember('RPGLE', 'Hallo in RPG', RPG_HALLO);
  f.members.KLANTLST = newMember('RPGLE', 'Klantenlijst naar de spool', RPG_KLANTLST);
  f.members.VOORRAAD = newMember('RPGLE', 'Voorraad ophogen (CHAIN/UPDATE)', RPG_VOORRAAD);
  f.members.ORDERTOT = newMember('RPGLE', 'Orderbedragen met een procedure', RPG_ORDERTOT);
  lib.objs[k] = f;
}

// ---------- RPG/400-voorbeelden (vaste kolommen, de RPG-cyclus) ----------

// Zet stukken tekst op vaste kolommen (1 = eerste positie)
function fixed(spec, cols) {
  const a = Array(80).fill(' ');
  a[5] = spec;
  for (const [pos, text] of Object.entries(cols)) {
    if (text === undefined || text === null || text === '') continue;
    String(text).split('').forEach((c, i) => { a[Number(pos) - 1 + i] = c; });
  }
  return a.join('').trimEnd();
}
const ind3 = (list = []) => list.map((i) => (i.startsWith('N') ? i : ' ' + i).padEnd(3)).join('');
const R3 = {
  rem: (spec, text) => `     ${spec}*${text ? ' ' + text : ''}`,
  F: (o) => fixed('F', { 7: o.name, 15: o.type, 16: o.desig, 19: o.fmt, 24: o.len ? String(o.len).padStart(4) : '', 31: o.keyed ? 'K' : '', 33: o.ovf, 40: o.dev, 66: o.add ? 'A' : '' }),
  E: (o) => fixed('E', { 27: o.name, 33: String(o.perRec || '').padStart(3), 36: String(o.entries).padStart(4), 40: String(o.len).padStart(3), 44: o.dec }),
  IR: (fmt, ind) => fixed('I', { 7: fmt, 19: ind }),
  IF: (ext, o = {}) => fixed('I', { 21: ext, 49: o.name, 59: o.lvl }),
  C: (o) => fixed('C', {
    7: o.lvl, 9: ind3(o.ind), 18: o.f1, 28: o.op, 33: o.f2, 43: o.res,
    49: o.len !== undefined ? String(o.len).padStart(3) : '', 52: o.dec, 53: o.h, 54: o.hi, 56: o.lo, 58: o.eq,
  }),
  OR: (o) => fixed('O', { 7: o.file, 15: o.type, 17: o.sb, 18: o.sa, 19: o.skb ? String(o.skb).padStart(2, '0') : '', 21: o.ska ? String(o.ska).padStart(2, '0') : '', 23: ind3(o.ind), 32: o.excpt }),
  OOR: (inds) => fixed('O', { 14: 'OR', 23: ind3(inds) }),
  OF: (o) => fixed('O', { 23: ind3(o.ind), 32: o.name, 38: o.ed, 39: o.b ? 'B' : '', 40: String(o.end).padStart(4), 45: o.c !== undefined ? `'${o.c}'` : '' }),
};

const RPG3_OMZRPT = [
  R3.rem('H', 'OMZRPT: omzet per regio, met de RPG-cyclus'),
  R3.rem('H', 'Primair bestand OMZET (op sleutel REGIO/FILIAL); bij een'),
  R3.rem('H', 'nieuwe regio gaat L1 aan (subtotaal), bij LR het eindtotaal.'),
  R3.F({ name: 'OMZET', type: 'I', desig: 'P', fmt: 'E', keyed: true, dev: 'DISK' }),
  R3.F({ name: 'QSYSPRT', type: 'O', fmt: 'F', len: 132, ovf: 'OF', dev: 'PRINTER' }),
  R3.E({ name: 'MSG', perRec: 1, entries: 1, len: 40 }),
  R3.IR('OMZETR', '01'),
  R3.IF('REGIO', { lvl: 'L1' }),
  R3.rem('C', 'Detail: optellen per regio'),
  R3.C({ ind: ['01'], op: 'ADD', f2: 'BEDRAG', res: 'REGTOT', len: 11, dec: '2' }),
  R3.C({ ind: ['01'], op: 'ADD', f2: '1', res: 'AANTAL', len: 3, dec: '0' }),
  R3.rem('C', 'Totaal bij een nieuwe regio (L1) en aan het einde (LR)'),
  R3.C({ lvl: 'L1', f1: 'REGTOT', op: 'ADD', f2: 'TOTAAL', res: 'TOTAAL', len: 11, dec: '2' }),
  R3.C({ lvl: 'LR', f1: 'MSG,1', op: 'DSPLY' }),
  R3.OR({ file: 'QSYSPRT', type: 'H', sa: '2', skb: 1, ind: ['1P'] }),
  R3.OOR(['OF']),
  R3.OF({ name: 'UDATE', ed: 'Y', end: 10 }),
  R3.OF({ end: 45, c: 'OMZET PER REGIO' }),
  R3.OF({ end: 66, c: 'PAGINA' }),
  R3.OF({ name: 'PAGE', ed: 'Z', end: 71 }),
  R3.OR({ type: 'H', sa: '2', ind: ['1P'] }),
  R3.OOR(['OF']),
  R3.OF({ end: 10, c: 'REGIO' }),
  R3.OF({ end: 22, c: 'FILIAL' }),
  R3.OF({ end: 50, c: 'BEDRAG' }),
  R3.OR({ type: 'D', sa: '1', ind: ['01'] }),
  R3.OF({ name: 'REGIO', end: 10 }),
  R3.OF({ name: 'FILIAL', end: 30 }),
  R3.OF({ name: 'BEDRAG', ed: '1', end: 50 }),
  R3.OR({ type: 'T', sb: '1', sa: '2', ind: ['L1'] }),
  R3.OF({ end: 30, c: 'TOTAAL REGIO' }),
  R3.OF({ name: 'REGTOT', ed: '1', b: true, end: 50 }),
  R3.OR({ type: 'T', sa: '1', ind: ['LR'] }),
  R3.OF({ end: 30, c: 'EINDTOTAAL' }),
  R3.OF({ name: 'TOTAAL', ed: '1', end: 50 }),
  R3.OF({ name: 'AANTAL', ed: 'Z', end: 56 }),
  R3.OF({ end: 66, c: 'FILIALEN' }),
  '**',
  'Het omzetrapport staat in de spool.',
].join('\n');

const RPG3_ORDRPT = [
  R3.rem('H', 'ORDRPT: orderlijst; ORDERS is het primaire bestand,'),
  R3.rem('H', 'KLANTEN wordt per order gelezen met CHAIN (indicator 90'),
  R3.rem('H', '= klant niet gevonden).'),
  R3.F({ name: 'ORDERS', type: 'I', desig: 'P', fmt: 'E', keyed: true, dev: 'DISK' }),
  R3.F({ name: 'KLANTEN', type: 'I', desig: 'F', fmt: 'E', keyed: true, dev: 'DISK' }),
  R3.F({ name: 'QSYSPRT', type: 'O', fmt: 'F', len: 132, ovf: 'OF', dev: 'PRINTER' }),
  R3.IR('ORDERR', '01'),
  R3.C({ ind: ['01'], f1: 'KLNR', op: 'CHAIN', f2: 'KLANTEN', hi: '90' }),
  R3.C({ ind: ['01'], op: 'ADD', f2: '1', res: 'ORDERS', len: 5, dec: '0' }),
  R3.C({ ind: ['01'], op: 'ADD', f2: 'AANTAL', res: 'STUKS', len: 7, dec: '0' }),
  R3.OR({ file: 'QSYSPRT', type: 'H', sa: '2', skb: 1, ind: ['1P'] }),
  R3.OOR(['OF']),
  R3.OF({ end: 30, c: 'ORDERLIJST' }),
  R3.OF({ name: 'UDATE', ed: 'Y', end: 60 }),
  R3.OR({ type: 'H', sa: '2', ind: ['1P'] }),
  R3.OOR(['OF']),
  R3.OF({ end: 9, c: 'ORDER' }),
  R3.OF({ end: 16, c: 'KLANT' }),
  R3.OF({ end: 22, c: 'NAAM' }),
  R3.OF({ end: 52, c: 'ARTIKEL' }),
  R3.OF({ end: 59, c: 'AANTAL' }),
  R3.OF({ end: 70, c: 'DATUM' }),
  R3.OR({ type: 'D', sa: '1', ind: ['01'] }),
  R3.OF({ name: 'ORDNR', end: 9 }),
  R3.OF({ name: 'KLNR', end: 16 }),
  R3.OF({ ind: ['N90'], name: 'NAAM', end: 43 }),
  R3.OF({ ind: ['90'], end: 35, c: '*** KLANT ONBEKEND ***' }),
  R3.OF({ name: 'ARTNR', end: 51 }),
  R3.OF({ name: 'AANTAL', ed: 'Z', end: 59 }),
  R3.OF({ name: 'DATUM', end: 72 }),
  R3.OR({ type: 'T', sb: '1', sa: '1', ind: ['LR'] }),
  R3.OF({ name: 'ORDERS', ed: 'Z', end: 9 }),
  R3.OF({ end: 17, c: 'ORDERS' }),
  R3.OF({ name: 'STUKS', ed: 'Z', end: 59 }),
  R3.OF({ end: 66, c: 'STUKS' }),
].join('\n');

const RPG3_RAAD = [
  R3.rem('H', 'RAAD3: raad het getal, in RPG III met indicatoren.'),
  R3.rem('H', 'Geen primair bestand: de cyclus herhaalt de berekeningen'),
  R3.rem('H', 'tot LR aan staat. COMP zet 51 (hoog), 52 (laag), 50 (raak).'),
  R3.E({ name: 'TXT', perRec: 1, entries: 4, len: 40 }),
  R3.C({ op: 'TIME', res: 'TIJD', len: 6, dec: '0' }),
  R3.C({ f1: 'TIJD', op: 'DIV', f2: '100', res: 'REST', len: 4, dec: '0' }),
  R3.C({ op: 'MVR', res: 'SEC', len: 2, dec: '0' }),
  R3.C({ f1: 'SEC', op: 'ADD', f2: '1', res: 'GEHEIM', len: 3, dec: '0' }),
  R3.C({ op: 'Z-ADD', f2: '0', res: 'POGING', len: 3, dec: '0' }),
  R3.C({ f1: '*IN50', op: 'DOUEQ', f2: '*ON' }),
  R3.C({ f1: 'TXT,1', op: 'DSPLY', res: 'GOK', len: 3, dec: '0' }),
  R3.C({ op: 'ADD', f2: '1', res: 'POGING' }),
  R3.C({ f1: 'GOK', op: 'COMP', f2: 'GEHEIM', hi: '51', lo: '52', eq: '50' }),
  R3.C({ ind: ['51'], f1: 'TXT,2', op: 'DSPLY' }),
  R3.C({ ind: ['52'], f1: 'TXT,3', op: 'DSPLY' }),
  R3.C({ op: 'ENDDO' }),
  R3.C({ op: 'MOVE', f2: 'POGING', res: 'POGC', len: 3 }),
  R3.C({ f1: 'TXT,4', op: 'CAT', f2: 'POGC:1', res: 'UIT', len: 40, h: 'P' }),
  R3.C({ f1: 'UIT', op: 'DSPLY' }),
  R3.C({ op: 'SETON', hi: 'LR' }),
  '**',
  'Raad een getal van 1 tot en met 60:',
  'Te hoog!',
  'Te laag!',
  'Goed geraden! Aantal pogingen:',
].join('\n');

export function addRpg3Demo(lib) {
  const k = objKey('QRPGSRC', '*FILE');
  if (lib.objs[k]) return;
  const f = newSourceFile('QRPGSRC', 'Broncode van RPG/400-programma\'s');
  f.members.OMZRPT = newMember('RPG', 'Omzet per regio (cyclus, L1)', RPG3_OMZRPT);
  f.members.ORDRPT = newMember('RPG', 'Orderlijst met CHAIN', RPG3_ORDRPT);
  f.members.RAAD3 = newMember('RPG', 'Raad het getal (indicatoren)', RPG3_RAAD);
  lib.objs[k] = f;
}

export function omzetTable() {
  const t = newDataFile('OMZET', [
    { name: 'REGIO', type: 'CHAR', len: 8, heading: 'Regio' },
    { name: 'FILIAL', type: 'CHAR', len: 14, heading: 'Filiaal' },
    { name: 'BEDRAG', type: 'DECIMAL', len: 9, scale: 2, heading: 'Bedrag' },
  ], 'Omzet per filiaal', [
    ['WEST', 'Amsterdam', 88450.0],
    ['NOORD', 'Groningen', 41250.0],
    ['ZUID', 'Eindhoven', 52340.0],
    ['OOST', 'Arnhem', 39800.0],
    ['WEST', 'Haarlem', 27390.4],
    ['NOORD', 'Leeuwarden', 28730.5],
    ['ZUID', 'Maastricht', 24410.9],
    ['WEST', 'Leiden', 30105.0],
    ['OOST', 'Enschede', 31275.75],
    ['NOORD', 'Zwolle', 35110.25],
    ['WEST', 'Utrecht', 61220.1],
  ], ['REGIO', 'FILIAL']);
  t.format = 'OMZETR';
  return t;
}

// ---------- Schermbestanden (DDS) en programma's die ze gebruiken ----------

// A-specificatie: indicatoren 8-16, type 17, naam 19-28, R 29, lengte 30-34,
// datatype 35, decimalen 36-37, gebruik 38, regel 39-41, positie 42-44,
// sleutelwoorden 45-80
// Lange sleutelwoorden lopen door op volgende regels ('-' aan het eind), zodat
// elke regel binnen de 71 kolommen van SEU blijft.
const A = (o) => {
  const KW = 26;
  const kw = o.kw || '';
  const chunks = [];
  for (let i = 0; i < kw.length || !chunks.length; i += KW) chunks.push(kw.slice(i, i + KW));
  const first = fixed('A', {
    8: o.ind ? ind3(o.ind) : '', 17: o.t, 19: o.name, 29: o.ref ? 'R' : '', 30: o.len ? String(o.len).padStart(5) : '',
    35: o.dt, 36: o.dec !== undefined ? String(o.dec).padStart(2) : '', 38: o.use,
    39: o.line ? String(o.line).padStart(3) : '', 42: o.pos ? String(o.pos).padStart(3) : '',
    45: chunks[0] + (chunks.length > 1 ? '-' : ''),
  });
  return [first, ...chunks.slice(1).map((c, i) => fixed('A', { 45: c + (i < chunks.length - 2 ? '-' : '') }))].join('\n');
};
const Arem = (text) => `     A*  ${text}`;
const Ak = (kw, ind) => A({ ind, kw });
const Ac = (line, pos, text, kw) => [A({ line, pos, kw: `'${text}'` }), ...(kw ? [Ak(kw)] : [])];

const DDS_KLANTSCH = [
  Arem('KLANTSCH: klantgegevens opvragen en wijzigen'),
  Ak('DSPSIZ(24 80 *DS3)'),
  Ak('REF(DEMO/KLANTEN)'),
  Ak("CA03(03 'Einde')"),
  A({ t: 'R', name: 'VRAAG' }),
  ...Ac(1, 2, 'KLANTSCH'),
  ...Ac(1, 30, 'Klantgegevens opvragen', 'DSPATR(HI)'),
  A({ line: 1, pos: 71, kw: 'DATE' }),
  Ak('EDTCDE(Y)'),
  A({ line: 2, pos: 71, kw: 'SYSNAME' }),
  ...Ac(5, 2, 'Klantnummer . . . . .'),
  A({ name: 'KLNR', ref: true, use: 'B', line: 5, pos: 26, kw: 'EDTCDE(Z)' }),
  Ak("ERRMSG('Deze klant bestaat niet.' 90)", ['90']),
  ...Ac(8, 2, 'Typ een klantnummer (bijvoorbeeld 10030) en druk op Enter.', 'COLOR(BLU)'),
  ...Ac(23, 2, 'F3=Einde', 'COLOR(BLU)'),
  A({ t: 'R', name: 'DETAIL' }),
  Ak("CA12(12 'Terug')"),
  ...Ac(1, 2, 'KLANTSCH'),
  ...Ac(1, 30, 'Klantgegevens wijzigen', 'DSPATR(HI)'),
  A({ line: 1, pos: 71, kw: 'DATE' }),
  Ak('EDTCDE(Y)'),
  ...Ac(4, 2, 'Klantnummer . . . . .'),
  A({ name: 'KLNR', ref: true, use: 'O', line: 4, pos: 26 }),
  ...Ac(6, 2, 'Naam  . . . . . . . .'),
  A({ name: 'NAAM', ref: true, use: 'B', line: 6, pos: 26, kw: 'CHECK(LC)' }),
  ...Ac(7, 2, 'Plaats  . . . . . . .'),
  A({ name: 'PLAATS', ref: true, use: 'B', line: 7, pos: 26, kw: 'CHECK(LC)' }),
  ...Ac(9, 2, 'Saldo . . . . . . . .'),
  A({ name: 'SALDO', ref: true, use: 'O', line: 9, pos: 26, kw: 'EDTCDE(J)' }),
  Ak('COLOR(RED)', ['41']),
  ...Ac(11, 2, 'Wijzig de naam of plaats en druk op Enter om op te slaan.', 'COLOR(BLU)'),
  ...Ac(23, 2, 'F3=Einde   F12=Terug', 'COLOR(BLU)'),
].join('\n');

const DDS_KLANTSFL = [
  Arem('KLANTSFL: werklijst met klanten in een subfile'),
  Ak('DSPSIZ(24 80 *DS3)'),
  Ak('REF(DEMO/KLANTEN)'),
  Ak("CA03(03 'Einde')"),
  A({ t: 'R', name: 'KLSFL', kw: 'SFL' }),
  A({ name: 'OPT', len: 1, dt: 'A', use: 'B', line: 7, pos: 3, kw: "VALUES(' ' '2' '5')" }),
  A({ name: 'KLNR', ref: true, use: 'O', line: 7, pos: 7 }),
  A({ name: 'NAAM', ref: true, use: 'O', line: 7, pos: 14 }),
  A({ name: 'PLAATS', ref: true, use: 'O', line: 7, pos: 41 }),
  A({ t: 'R', name: 'KLCTL', kw: 'SFLCTL(KLSFL)' }),
  Ak('SFLSIZ(0050)'),
  Ak('SFLPAG(0012)'),
  Ak('OVERLAY'),
  Ak('SFLDSP', ['31']),
  Ak('SFLDSPCTL'),
  Ak('SFLCLR', ['30']),
  Ak('SFLEND(*MORE)', ['32']),
  ...Ac(1, 2, 'KLANTSFL'),
  ...Ac(1, 30, 'Werken met klanten', 'DSPATR(HI)'),
  A({ line: 1, pos: 71, kw: 'DATE' }),
  Ak('EDTCDE(Y)'),
  ...Ac(3, 2, 'Typ opties, druk op Enter.', 'COLOR(BLU)'),
  ...Ac(4, 4, '2=Wijzigen   5=Tonen', 'COLOR(BLU)'),
  ...Ac(6, 2, 'Opt', 'DSPATR(HI)'),
  ...Ac(6, 7, 'Klant', 'DSPATR(HI)'),
  ...Ac(6, 14, 'Naam', 'DSPATR(HI)'),
  ...Ac(6, 41, 'Plaats', 'DSPATR(HI)'),
  A({ t: 'R', name: 'KLVOET' }),
  ...Ac(23, 2, 'F3=Einde', 'COLOR(BLU)'),
  A({ t: 'R', name: 'KLDET' }),
  Ak("CA12(12 'Terug')"),
  ...Ac(1, 2, 'KLANTSFL'),
  A({ ind: ['50'], line: 1, pos: 30, kw: "'Klant tonen'" }),
  Ak('DSPATR(HI)'),
  A({ ind: ['N50'], line: 1, pos: 30, kw: "'Klant wijzigen'" }),
  Ak('DSPATR(HI)'),
  ...Ac(4, 2, 'Klantnummer . . . . .'),
  A({ name: 'KLNR', ref: true, use: 'O', line: 4, pos: 26 }),
  ...Ac(6, 2, 'Naam  . . . . . . . .'),
  A({ name: 'NAAM', ref: true, use: 'B', line: 6, pos: 26, kw: 'CHECK(LC)' }),
  Ak('DSPATR(PR)', ['50']),
  ...Ac(7, 2, 'Plaats  . . . . . . .'),
  A({ name: 'PLAATS', ref: true, use: 'B', line: 7, pos: 26, kw: 'CHECK(LC)' }),
  Ak('DSPATR(PR)', ['50']),
  ...Ac(9, 2, 'Saldo . . . . . . . .'),
  A({ name: 'SALDO', ref: true, use: 'O', line: 9, pos: 26, kw: 'EDTCDE(J)' }),
  ...Ac(23, 2, 'F3=Einde   F12=Terug', 'COLOR(BLU)'),
].join('\n');

const RPG_KLANTINQ = `
**free
// KLANTINQ: klant opvragen en wijzigen met het schermbestand KLANTSCH
// (eerst CRTDSPF KLANTSCH, dan CRTBNDRPG KLANTINQ)
dcl-f KLANTSCH workstn;
dcl-f KLANTEN keyed usage(*update);

dow not *in03;
  exfmt VRAAG;
  if *in03;
    leave;
  endif;

  chain KLNR KLANTEN;
  if not %found(KLANTEN);
    *in90 = *on;          // ERRMSG op het scherm
    iter;
  endif;

  *in41 = SALDO < 0;      // negatief saldo in rood
  exfmt DETAIL;
  if not *in03 and not *in12;
    update KLANTEN;
  endif;
enddo;
*inlr = *on;
`;

const RPG_KLANTWRK = `
**free
// KLANTWRK: werklijst met een subfile (schermbestand KLANTSFL)
// Opties: 2 = wijzigen, 5 = tonen. Bladeren met Page Up/Down.
dcl-f KLANTSFL workstn sfile(KLSFL : rrn);
dcl-f KLANTEN keyed usage(*update);

dcl-s rrn int(5);

laden();
dow *on;
  write KLVOET;
  exfmt KLCTL;
  if *in03;
    leave;
  endif;

  // Alle regels waar een optie is ingetikt
  readc KLSFL;
  dow not %eof(KLANTSFL);
    chain KLNR KLANTEN;
    *in50 = (OPT = '5');
    exfmt KLDET;
    if *in03;
      leave;
    endif;
    if OPT = '2' and not *in12;
      update KLANTEN;
    endif;
    OPT = ' ';
    update KLSFL;
    readc KLSFL;
  enddo;
  if *in03;
    leave;
  endif;
enddo;
*inlr = *on;

// De subfile vullen met alle klanten
dcl-proc laden;
  *in30 = *on;            // SFLCLR
  write KLCTL;
  *in30 = *off;
  rrn = 0;
  setll *start KLANTEN;
  read KLANTEN;
  dow not %eof(KLANTEN);
    rrn += 1;
    OPT = ' ';
    write KLSFL;
    read KLANTEN;
  enddo;
  *in31 = rrn > 0;        // SFLDSP
  *in32 = *on;            // SFLEND: alles geladen
end-proc;
`;

const RPG3_KLINQ3 = [
  R3.rem('H', 'KLINQ3: klant opvragen met schermbestand KLANTSCH (RPG/400)'),
  R3.rem('H', 'Eerst CRTDSPF KLANTSCH, dan CRTRPGPGM KLINQ3.'),
  R3.F({ name: 'KLANTSCH', type: 'C', desig: 'F', fmt: 'E', dev: 'WORKSTN' }),
  R3.F({ name: 'KLANTEN', type: 'U', desig: 'F', fmt: 'E', keyed: true, dev: 'DISK' }),
  R3.C({ f1: '*IN03', op: 'DOUEQ', f2: '*ON' }),
  R3.C({ op: 'EXFMT', f2: 'VRAAG' }),
  R3.C({ f1: '*IN03', op: 'IFEQ', f2: '*OFF' }),
  R3.C({ f1: 'KLNR', op: 'CHAIN', f2: 'KLANTEN', hi: '90' }),
  R3.C({ f1: '*IN90', op: 'IFEQ', f2: '*OFF' }),
  R3.C({ f1: 'SALDO', op: 'COMP', f2: '0', lo: '41' }),
  R3.C({ op: 'EXFMT', f2: 'DETAIL' }),
  R3.C({ f1: '*IN12', op: 'IFEQ', f2: '*OFF' }),
  R3.C({ f1: '*IN03', op: 'ANDEQ', f2: '*OFF' }),
  R3.C({ op: 'UPDAT', f2: 'KLANTR' }),
  R3.C({ op: 'END' }),
  R3.C({ op: 'END' }),
  R3.C({ op: 'END' }),
  R3.C({ op: 'ENDDO' }),
  R3.C({ op: 'SETON', hi: 'LR' }),
].join('\n');

export function addDspfDemo(lib) {
  let dds = lib.objs[objKey('QDDSSRC', '*FILE')];
  if (!dds) {
    dds = newSourceFile('QDDSSRC', 'Broncode van schermbestanden (DDS)');
    lib.objs[objKey('QDDSSRC', '*FILE')] = dds;
  }
  dds.members.KLANTSCH ||= newMember('DSPF', 'Klant opvragen en wijzigen', DDS_KLANTSCH);
  dds.members.KLANTSFL ||= newMember('DSPF', 'Werklijst klanten (subfile)', DDS_KLANTSFL);
  const rpg = lib.objs[objKey('QRPGLESRC', '*FILE')];
  if (rpg) {
    rpg.members.KLANTINQ ||= newMember('RPGLE', 'Klant opvragen (EXFMT)', RPG_KLANTINQ);
    rpg.members.KLANTWRK ||= newMember('RPGLE', 'Werklijst klanten (subfile)', RPG_KLANTWRK);
  }
  const rpg3 = lib.objs[objKey('QRPGSRC', '*FILE')];
  if (rpg3) rpg3.members.KLINQ3 ||= newMember('RPG', 'Klant opvragen (EXFMT)', RPG3_KLINQ3);
}

// Schijven uit een eerdere versie aanvullen (sleutels, RPG-voorbeelden)
export function upgradeState(st) {
  const demo = st.libs?.DEMO;
  if (demo) {
    const keys = { KLANTEN: ['KLNR'], ARTIKELEN: ['ARTNR'], ORDERS: ['ORDNR'] };
    for (const [n, k] of Object.entries(keys)) {
      const o = demo.objs[objKey(n, '*FILE')];
      if (o && !o.keys && o.fields?.some((f) => f.name === k[0])) o.keys = k;
    }
    if (!st.rpgDemo) addRpgDemo(demo);
    if (!st.rpg3Demo) {
      if (!demo.objs[objKey('OMZET', '*FILE')]) demo.objs[objKey('OMZET', '*FILE')] = omzetTable();
      addRpg3Demo(demo);
    }
    const formats = { KLANTEN: 'KLANTR', ARTIKELEN: 'ARTIKR', ORDERS: 'ORDERR' };
    for (const [n, f] of Object.entries(formats)) {
      const o = demo.objs[objKey(n, '*FILE')];
      if (o && !o.format) o.format = f;
    }
  }
  if (demo && !st.dspfDemo) addDspfDemo(demo);
  st.rpgDemo = true;
  st.rpg3Demo = true;
  st.dspfDemo = true;
  return st;
}

export const SYSVAL_TEXT = {
  QDATE: 'System date',
  QTIME: 'Time of day',
  QSRLNBR: 'System serial number',
  QMODEL: 'System model number',
  QSECURITY: 'System security level',
  QDATFMT: 'Date format',
  QDATSEP: 'Date separator',
  QTIMSEP: 'Time separator',
  QCCSID: 'Coded character set identifier',
  QLANGID: 'Language identifier',
  QCNTRYID: 'Country or region identifier',
  QSYSLIBL: 'System part of the library list',
  QUSRLIBL: 'User part of the library list',
  QMAXSIGN: 'Maximum sign-on attempts allowed',
  QPWDLVL: 'Password level',
  QSTRUPPGM: 'Startup program',
  QIPLDATTIM: 'Date and time to automatically IPL',
};

// Systeembibliotheken die niet op de schijf staan maar door het systeem zelf
// worden ingevuld (commando's, systeemprogramma's)
export const VIRTUAL_LIBS = {
  QSYS: 'System Library',
  QSYS2: 'System Library for CPI\'s',
  QHLPSYS: 'Help library',
};

export function validName(n) {
  return /^[A-Z@#$][A-Z0-9@#$_.]{0,9}$/.test(n);
}

export function checkName(n, what = 'Name') {
  if (!validName(n)) throw new CpfError('CPD0078', `${what} '${n}' not valid.`);
  return n;
}
