import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDDS } from '../js/as400/dspf.js';
import { Session, createSystem } from '../js/as400/session.js';
import { rpgFormat } from '../js/as400/seu.js';

// A-specificatie op vaste kolommen
function A(o) {
  const a = Array(80).fill(' ');
  a[5] = 'A';
  const put = (pos, text) => { if (text) String(text).split('').forEach((c, i) => { a[pos - 1 + i] = c; }); };
  put(8, o.ind); put(17, o.t); put(19, o.name); put(29, o.ref ? 'R' : '');
  put(30, o.len ? String(o.len).padStart(5) : ''); put(35, o.dt);
  put(36, o.dec !== undefined ? String(o.dec).padStart(2) : ''); put(38, o.use);
  put(39, o.line ? String(o.line).padStart(3) : ''); put(42, o.pos ? String(o.pos).padStart(3) : ''); put(45, o.kw);
  return a.join('').trimEnd();
}
const ids = (lines) => compileDDS(lines).errors.map((e) => e.id);

function session() {
  const sys = createSystem(null, { clock: () => new Date(2026, 10, 25, 10, 0, 0) });
  const s = new Session(sys);
  s.aid('ENTER', { user: 'QSECOFR', pwd: 'QSECOFR' });
  return s;
}
const cmd = (s, c) => s.aid('ENTER', { cmd: c });
const text = (s) => s.screen().toString();

test('DDS: records, velden, constanten en vervolgregels', () => {
  const r = compileDDS([
    A({ kw: "CA03(03 'Einde')" }),
    A({ t: 'R', name: 'SCHERM' }),
    A({ line: 1, pos: 2, kw: "'Een lange tekst die door-" }),
    A({ kw: "loopt'" }),
    A({ name: 'NAAM', len: 20, use: 'B', line: 3, pos: 10, kw: 'CHECK(LC)' }),
    A({ name: 'BEDRAG', len: 7, dec: 2, use: 'O', line: 4, pos: 10, kw: 'EDTCDE(J)' }),
    A({ ind: ' 40', kw: 'DSPATR(RI)' }),
    A({ name: 'VERBORGEN', len: 5, use: 'H' }),
  ]);
  assert.deepEqual(r.errors, []);
  const f = r.dspf.formats.SCHERM;
  assert.equal(f.fields[0].constant, 'Een lange tekst die doorloopt');
  assert.deepEqual(f.fields.map((x) => x.name), ['', 'NAAM', 'BEDRAG', 'VERBORGEN']);
  assert.equal(f.fields[2].type, 'S');
  assert.deepEqual(f.fields[2].kw[1], { kw: 'DSPATR', args: ['RI'], cond: [[{ n: false, ind: '40' }]] });
  assert.deepEqual(r.dspf.fileKw[0].args, ['03', "'Einde'"]);
});

test('DDS: compileerfouten', () => {
  assert.deepEqual(ids([A({ name: 'X', len: 5, line: 1, pos: 2 })]), ['CPD7407']);
  assert.deepEqual(ids([A({ t: 'R', name: 'R1' }), A({ name: 'X', len: 5, use: 'Q', line: 1, pos: 2 })]), ['CPD7416']);
  assert.deepEqual(ids([A({ t: 'R', name: 'R1' }), A({ name: 'X', len: 30, line: 1, pos: 60 })]), ['CPD7422']);
  assert.deepEqual(ids([A({ t: 'R', name: 'R1' }), A({ name: 'X', len: 5, line: 1, pos: 2, kw: 'BLINKEN' })]), ['CPD7426']);
  assert.deepEqual(ids([A({ t: 'R', name: 'R1' }), A({ name: 'KLNR', ref: true, line: 1, pos: 2 })]), ['CPD7417']);
  const sfl = ids([
    A({ t: 'R', name: 'S1', kw: 'SFL' }), A({ name: 'X', len: 5, use: 'O', line: 5, pos: 2 }),
    A({ t: 'R', name: 'C1', kw: 'SFLCTL(S1)' }), A({ kw: 'SFLDSP' }),
  ]);
  assert.deepEqual(sfl, ['CPD7431', 'CPD7431']); // SFLSIZ en SFLPAG ontbreken
});

test('KLANTINQ (RPG IV): ERRMSG, EXFMT, UPDATE en F3', () => {
  const s = session();
  cmd(s, 'CRTDSPF KLANTSCH');
  assert.equal(s.message.text, 'File KLANTSCH created in library DEMO.');
  cmd(s, 'CRTBNDRPG KLANTINQ');
  cmd(s, 'CALL KLANTINQ');
  assert.match(text(s), /Klantgegevens opvragen/);
  s.aid('F5');
  assert.match(text(s), /Function key not valid\./);
  s.aid('ENTER', { 'r0.KLNR': '12345' });
  assert.match(text(s), /Deze klant bestaat niet\./);
  s.aid('ENTER', { 'r0.KLNR': 'abc' });
  assert.match(text(s), /Data type error: enter numeric data only\./);
  s.aid('ENTER', { 'r0.KLNR': '10030' });
  assert.match(text(s), /Klantgegevens wijzigen[\s\S]*Hotel Zeezicht[\s\S]*18,450\.75/);
  s.aid('ENTER', { 'r0.PLAATS': 'Den Haag' });
  assert.equal(s.sys.state.libs.DEMO.objs['KLANTEN|*FILE'].rows[2][2], 'Den Haag');
  // F12 (CA12): niets opslaan
  s.aid('ENTER', { 'r0.KLNR': '10010' });
  s.aid('F12', { 'r0.PLAATS': 'Weg ermee' });
  assert.equal(s.sys.state.libs.DEMO.objs['KLANTEN|*FILE'].rows[0][2], 'Utrecht');
  s.aid('F3');
  assert.match(text(s), /AS\/400 Main Menu/);
});

test('KLANTWRK: subfile laden, bladeren, opties en READC', () => {
  const s = session();
  for (let i = 1; i <= 6; i++) cmd(s, `RUNSQL SQL('INSERT INTO DEMO/KLANTEN VALUES (${20000 + i}, ''Klant ${i}'', ''Delft'', 0)') COMMIT(*NONE)`);
  cmd(s, 'CRTDSPF KLANTSFL');
  cmd(s, 'CRTBNDRPG KLANTWRK');
  cmd(s, 'CALL KLANTWRK');
  const t = text(s);
  assert.match(t, /Werken met klanten/);
  assert.match(t, /20004 +Klant 4 +Delft\s+More\.\.\./);
  assert.doesNotMatch(t, /Klant 5/);
  s.aid('ROLLUP');
  assert.match(text(s), /20006 +Klant 6 +Delft\s+Bottom/);
  s.aid('ROLLUP');
  assert.match(text(s), /Roll up or down past the first or last record in subfile\./);
  s.aid('ROLLDOWN');
  s.aid('ENTER', { 's1.OPT': '7' });
  assert.match(text(s), /Value not valid\. Valid values: ' ', 2, 5\./);
  s.aid('ENTER', { 's1.OPT': '5', 's3.OPT': '2' });
  assert.match(text(s), /Klant tonen[\s\S]*Bakkerij De Korenaar/);
  assert.equal(s.screen().fields.length, 0); // alleen tonen: velden beschermd
  s.aid('ENTER');
  assert.match(text(s), /Klant wijzigen[\s\S]*Hotel Zeezicht/);
  s.aid('ENTER', { 'r0.NAAM': 'Hotel Duinzicht' });
  assert.match(text(s), /10030 +Hotel Duinzicht/);
  assert.equal(s.sys.state.libs.DEMO.objs['KLANTEN|*FILE'].rows[2][1], 'Hotel Duinzicht');
  s.aid('F3');
  assert.match(text(s), /AS\/400 Main Menu/);
});

test('KLINQ3 (RPG/400): EXFMT, CHAIN met indicator 90 en UPDAT', () => {
  const s = session();
  cmd(s, 'CRTDSPF KLANTSCH');
  cmd(s, 'CRTRPGPGM KLINQ3');
  assert.equal(s.message.text, 'Program KLINQ3 created in library DEMO. Highest severity is 00.');
  cmd(s, 'CALL KLINQ3');
  s.aid('ENTER', { 'r0.KLNR': '1' });
  assert.match(text(s), /Deze klant bestaat niet\./);
  s.aid('ENTER', { 'r0.KLNR': '10050' });
  s.aid('ENTER', { 'r0.NAAM': 'Garage Van Dijk & Zn' });
  assert.equal(s.sys.state.libs.DEMO.objs['KLANTEN|*FILE'].rows[4][1], 'Garage Van Dijk & Zn');
  s.aid('F3');
  assert.match(text(s), /AS\/400 Main Menu/);
});

test('eigen scherm: CHECK(ME), RANGE, CF- en CA-toetsen, *INKC en een verborgen veld', () => {
  const s = session();
  cmd(s, 'ADDPFM DEMO/QDDSSRC TEST SRCTYPE(DSPF)');
  s.sys.state.libs.DEMO.objs['QDDSSRC|*FILE'].members.TEST.lines = [
    A({ kw: "CF05(05 'Verversen')" }),
    A({ kw: 'CA03' }),
    A({ t: 'R', name: 'INVOER' }),
    A({ line: 2, pos: 2, kw: "'Getal:'" }),
    A({ name: 'GETAL', len: 3, dec: 0, use: 'I', line: 2, pos: 10, kw: 'CHECK(ME) RANGE(1 100)' }),
    A({ name: 'TELLER', len: 3, dec: 0, use: 'H' }),
  ].map((data, i) => ({ seq: `000${i + 1}.00`, data }));
  cmd(s, 'CRTDSPF TEST');
  cmd(s, 'ADDPFM DEMO/QRPGLESRC TESTRPG SRCTYPE(RPGLE)');
  s.sys.state.libs.DEMO.objs['QRPGLESRC|*FILE'].members.TESTRPG.lines = `**free
dcl-f TEST workstn;
TELLER = 7;
dow *on;
  exfmt INVOER;
  if *inkc;
    leave;
  endif;
  if *in05;
    dsply ('F5 met ' + %char(GETAL) + ', teller ' + %char(TELLER));
  else;
    dsply ('Enter met ' + %char(GETAL));
  endif;
enddo;
*inlr = *on;`.split('\n').map((data, i) => ({ seq: String(i + 1).padStart(4, '0') + '.00', data }));
  cmd(s, 'CRTBNDRPG TESTRPG');
  assert.match(s.message.text, /placed in library DEMO/);
  cmd(s, 'CALL TESTRPG');
  s.aid('ENTER', { 'r0.GETAL': '' });
  assert.match(text(s), /Entry required in this field\./);
  s.aid('ENTER', { 'r0.GETAL': '500' });
  assert.match(text(s), /Value outside the valid range 1 to 100\./);
  s.aid('F5', { 'r0.GETAL': '42' });
  assert.match(text(s), /DSPLY F5 met 42, teller 7/);
  s.aid('ENTER');
  s.aid('ENTER', { 'r0.GETAL': '8' });
  assert.match(text(s), /DSPLY Enter met 8/);
  s.aid('ENTER');
  s.aid('F3', { 'r0.GETAL': '' }); // CA03: geen controle, geen gegevens
  assert.match(text(s), /AS\/400 Main Menu/);
});

test('compileren zonder schermbestand en verkeerd gebruik', () => {
  const s = session();
  cmd(s, 'CRTBNDRPG KLANTINQ');
  assert.match(s.message.text, /^Compilation stopped/);
  assert.ok(s.sys.state.spool.at(-1).lines.some((l) => /Display file KLANTSCH is not found/.test(l)));
  cmd(s, 'CRTDSPF KLANTSCH');
  cmd(s, 'RUNQRY *NONE DEMO/KLANTSCH');
  assert.equal(s.message.text, 'File KLANTSCH in library DEMO is a display file.');
  cmd(s, 'DSPFD DEMO/KLANTSCH');
  assert.match(text(s), /\*DSPF[\s\S]*VRAAG[\s\S]*DETAIL/);
});

test('SEU: formaatregel A voor DDS', () => {
  assert.equal(rpgFormat('     A            KLNR      R        B  5 26').id, 'A');
  assert.match(rpgFormat('     A').text, /^\.\.\.\.\.AAN01N02N03T\.Name\+\+\+\+\+\+RLen\+\+TDpBLinPosFunctions/);
});

test('zoals de browser: alle velden terug, zonder afsluitende spaties', () => {
  const s = session();
  cmd(s, 'CRTDSPF KLANTSFL');
  cmd(s, 'CRTBNDRPG KLANTWRK');
  cmd(s, 'CALL KLANTWRK');
  const all = {};
  for (const f of s.screen().fields) all[f.name] = f.value.trimEnd();
  all['s3.OPT'] = '5';
  s.aid('ENTER', all);
  assert.match(text(s), /Klant tonen[\s\S]*10030[\s\S]*Hotel Zeezicht/);
});
