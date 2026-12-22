import test from 'node:test';
import assert from 'node:assert/strict';
import { compileRPG3, runRPG3 } from '../js/as400/rpg3.js';
import { factoryState } from '../js/as400/db.js';
import { Session, createSystem } from '../js/as400/session.js';
import { rpgFormat } from '../js/as400/seu.js';

// Tekst op vaste kolommen zetten (1 = eerste positie)
function fixed(spec, cols) {
  const a = Array(80).fill(' ');
  a[5] = spec;
  for (const [pos, text] of Object.entries(cols)) {
    if (text === undefined || text === '') continue;
    String(text).split('').forEach((c, i) => { a[Number(pos) - 1 + i] = c; });
  }
  return a.join('').trimEnd();
}
const ind3 = (l = []) => l.map((i) => (i.startsWith('N') ? i : ' ' + i).padEnd(3)).join('');
const C = (o) => fixed('C', {
  7: o.lvl, 9: ind3(o.ind), 18: o.f1, 28: o.op, 33: o.f2, 43: o.res,
  49: o.len !== undefined ? String(o.len).padStart(3) : '', 52: o.dec, 53: o.h, 54: o.hi, 56: o.lo, 58: o.eq,
});
const F = (o) => fixed('F', { 7: o.name, 15: o.type, 16: o.desig, 19: o.fmt || 'E', 24: o.len ? String(o.len).padStart(4) : '', 31: o.keyed ? 'K' : '', 33: o.ovf, 40: o.dev || 'DISK', 66: o.add ? 'A' : '' });
const E = (o) => fixed('E', { 27: o.name, 33: String(o.perRec || '').padStart(3), 36: String(o.entries).padStart(4), 40: String(o.len).padStart(3), 44: o.dec });
const OR = (o) => fixed('O', { 7: o.file, 15: o.type, 16: o.addDel, 17: o.sb, 18: o.sa, 23: ind3(o.ind), 32: o.excpt });
const OF = (o) => fixed('O', { 23: ind3(o.ind), 32: o.name, 38: o.ed, 39: o.b ? 'B' : '', 40: String(o.end ?? '').padStart(4), 45: o.c !== undefined ? `'${o.c}'` : '' });
const SETLR = C({ op: 'SETON', hi: 'LR' });

function run(lines, { args = [], answers = [], state = factoryState() } = {}) {
  const find = (n) => state.libs.DEMO.objs[`${n}|*FILE`] || null;
  const c = compileRPG3(lines, { fileInfo: find });
  assert.deepEqual(c.errors, [], 'compileerfouten');
  const out = { shown: [], spool: {}, state, calls: [] };
  const env = {
    name: 'T',
    now: () => new Date(2026, 10, 23, 14, 35, 42),
    datfmt: 'DMY',
    datsep: '-',
    openFile: (n) => (find(n) ? { obj: find(n), lib: 'DEMO' } : null),
    spool: (f, l, u, pages) => { out.spool[f] = l; out.pages = pages; },
    exec: (t) => { out.calls.push(t); return {}; },
    *call(q, a) { out.calls.push([q.obj, a]); return []; },
  };
  const g = runRPG3(c.prog, args, env);
  let step = g.next();
  while (!step.done) {
    out.shown.push(step.value.inquiry ?? step.value.info);
    step = g.next(answers.shift());
  }
  return out;
}

const shown = (r) => r.shown.join('\n').split('\n').map((l) => l.replace(/^DSPLY {2}/, ''));
const errs = (lines) => compileRPG3(lines, { fileInfo: (n) => factoryState().libs.DEMO.objs[`${n}|*FILE`] || null }).errors;

test('rekenen in RPG III: afkappen, H, MVR en resultaatindicatoren', () => {
  const r = run([
    C({ op: 'Z-ADD', f2: '12345', res: 'A', len: 3, dec: '0' }),
    C({ f1: '20', op: 'DIV', f2: '3', res: 'Q', len: 5, dec: '2' }),
    C({ f1: '20', op: 'DIV', f2: '3', res: 'QH', len: 5, dec: '2', h: 'H' }),
    C({ f1: '17', op: 'DIV', f2: '5', res: 'D', len: 3, dec: '0' }),
    C({ op: 'MVR', res: 'R', len: 3, dec: '0' }),
    C({ f1: '5', op: 'SUB', f2: '8', res: 'N', len: 3, dec: '0', hi: '11', lo: '12', eq: '13' }),
    C({ ind: ['12'], f1: 'A', op: 'DSPLY' }),
    C({ f1: 'Q', op: 'DSPLY' }),
    C({ f1: 'QH', op: 'DSPLY' }),
    C({ f1: 'R', op: 'DSPLY' }),
    C({ f1: 'N', op: 'DSPLY' }),
    SETLR,
  ]);
  assert.deepEqual(shown(r), ['345', '6.66', '6.67', '2', '-3']);
});

test('MOVE en MOVEL, CAT, SUBST, SCAN', () => {
  const r = run([
    C({ op: 'MOVE', f2: "'ABCDEF'", res: 'T', len: 8 }),
    C({ op: 'MOVE', f2: "'XY'", res: 'T' }),
    C({ op: 'MOVEL', f2: "'12'", res: 'T2', len: 5 }),
    C({ op: 'MOVEL', f2: "'ZZZZZ'", res: 'T3', len: 5 }),
    C({ op: 'MOVEL', f2: "'AB'", res: 'T3', h: 'P' }),
    C({ op: 'MOVE', f2: '42', res: 'C3', len: 3 }),
    C({ op: 'MOVE', f2: "'0123'", res: 'N4', len: 4, dec: '0' }),
    C({ f1: "'Hallo'", op: 'CAT', f2: "'wereld':1", res: 'H', len: 20, h: 'P' }),
    C({ f1: '3', op: 'SUBST', f2: "'ABCDEF':2", res: 'S', len: 5, h: 'P' }),
    C({ f1: "'CD'", op: 'SCAN', f2: "'ABCDEF'", res: 'POS', len: 2, dec: '0', eq: '20' }),
    C({ f1: 'T', op: 'DSPLY' }),
    C({ f1: 'T2', op: 'DSPLY' }),
    C({ f1: 'T3', op: 'DSPLY' }),
    C({ f1: 'C3', op: 'DSPLY' }),
    C({ f1: 'N4', op: 'DSPLY' }),
    C({ f1: 'H', op: 'DSPLY' }),
    C({ f1: 'S', op: 'DSPLY' }),
    C({ ind: ['20'], f1: 'POS', op: 'DSPLY' }),
    SETLR,
  ]);
  // MOVE zet rechts neer en laat links staan; MOVEL andersom
  assert.deepEqual(shown(r), ['  ABCDXY', '12', 'AB', ' 42', '123', 'Hallo wereld', 'BCD', '3']);
});

test('indicatoren: voorwaarden met AN/OR, IFxx/ELSE, DOW, DO, CASxx, SELEC en GOTO', () => {
  const r = run([
    C({ op: 'SETON', hi: '01', lo: '02' }),
    fixed('C', { 9: ' 01 03' }),
    fixed('C', { 7: 'OR', 9: ' 02', 18: "'or'", 28: 'DSPLY' }),
    fixed('C', { 9: ' 01' }),
    fixed('C', { 7: 'AN', 9: ' 03', 18: "'and'", 28: 'DSPLY' }),
    C({ f1: '5', op: 'IFGT', f2: '3' }),
    C({ f1: "'groter'", op: 'DSPLY' }),
    C({ op: 'ELSE' }),
    C({ f1: "'kleiner'", op: 'DSPLY' }),
    C({ op: 'END' }),
    C({ op: 'Z-ADD', f2: '0', res: 'S', len: 5, dec: '0' }),
    C({ f1: '1', op: 'DO', f2: '4', res: 'I', len: 3, dec: '0' }),
    C({ op: 'ADD', f2: 'I', res: 'S' }),
    C({ op: 'ENDDO' }),
    C({ f1: 'S', op: 'DOWLT', f2: '100' }),
    C({ f1: 'S', op: 'MULT', f2: '3', res: 'S' }),
    C({ op: 'ENDDO' }),
    C({ f1: 'S', op: 'CASGT', f2: '200', res: 'GROOT' }),
    C({ op: 'CAS', res: 'KLEIN' }),
    C({ op: 'ENDCS' }),
    C({ op: 'SELEC' }),
    C({ f1: 'S', op: 'WHEQ', f2: '1' }),
    C({ f1: "'een'", op: 'DSPLY' }),
    C({ f1: 'S', op: 'WHEQ', f2: '270' }),
    C({ f1: "'270'", op: 'DSPLY' }),
    C({ op: 'OTHER' }),
    C({ f1: "'anders'", op: 'DSPLY' }),
    C({ op: 'ENDSL' }),
    C({ op: 'GOTO', f2: 'EINDE' }),
    C({ f1: "'skip'", op: 'DSPLY' }),
    C({ f1: 'EINDE', op: 'TAG' }),
    C({ f1: 'S', op: 'CABGT', f2: '0', res: 'KLAAR' }),
    C({ f1: "'niet'", op: 'DSPLY' }),
    C({ f1: 'KLAAR', op: 'TAG' }),
    SETLR,
    C({ f1: 'GROOT', op: 'BEGSR' }),
    C({ f1: "'groot'", op: 'DSPLY' }),
    C({ op: 'ENDSR' }),
    C({ f1: 'KLEIN', op: 'BEGSR' }),
    C({ f1: "'klein'", op: 'DSPLY' }),
    C({ op: 'ENDSR' }),
  ]);
  // S = 1+2+3+4 = 10 → 30 → 90 → 270
  assert.deepEqual(shown(r), ['or', 'groter', 'groot', '270']);
});

test('arrays: compileertijdgegevens, LOOKUP en XFOOT', () => {
  const r = run([
    E({ name: 'MND', perRec: 4, entries: 12, len: 3 }),
    E({ name: 'GET', entries: 3, len: 5, dec: '0' }),
    C({ op: 'Z-ADD', f2: '1', res: 'I', len: 3, dec: '0' }),
    C({ f1: "'APR'", op: 'LOKUP', f2: 'MND,I', eq: '50' }),
    C({ ind: ['50'], f1: 'I', op: 'DSPLY' }),
    C({ op: 'Z-ADD', f2: '7', res: 'GET,1' }),
    C({ op: 'Z-ADD', f2: '5', res: 'GET,3' }),
    C({ op: 'XFOOT', f2: 'GET', res: 'SOM', len: 5, dec: '0' }),
    C({ f1: 'SOM', op: 'DSPLY' }),
    C({ f1: 'MND,12', op: 'DSPLY' }),
    SETLR,
    '**',
    'JANFEBMRTAPR',
    'MEIJUNJULAUG',
    'SEPOKTNOVDEC',
  ]);
  assert.deepEqual(shown(r), ['4', '12', 'DEC']);
});

test('de cyclus: niveaubreuk L1, totaaluitvoer, LR en PAGE', () => {
  const r = run([
    F({ name: 'OMZET', type: 'I', desig: 'P', keyed: true }),
    F({ name: 'QSYSPRT', type: 'O', fmt: 'F', len: 60, ovf: 'OF', dev: 'PRINTER' }),
    fixed('I', { 7: 'OMZETR', 19: '01' }),
    fixed('I', { 21: 'REGIO', 59: 'L1' }),
    C({ ind: ['01'], op: 'ADD', f2: 'BEDRAG', res: 'TOT', len: 11, dec: '2' }),
    C({ lvl: 'L1', op: 'ADD', f2: '1', res: 'NREG', len: 3, dec: '0' }),
    OR({ file: 'QSYSPRT', type: 'H', sa: '1', ind: ['1P'] }),
    OF({ end: 10, c: 'PAGINA' }),
    OF({ name: 'PAGE', ed: 'Z', end: 15 }),
    OR({ type: 'T', sa: '1', ind: ['L1'] }),
    OF({ name: 'REGIO', end: 10 }),
    OF({ name: 'TOT', ed: '1', b: true, end: 30 }),
    OR({ type: 'T', sa: '1', ind: ['LR'] }),
    OF({ end: 10, c: 'GROEPEN' }),
    OF({ name: 'NREG', ed: 'Z', end: 15 }),
  ]);
  assert.deepEqual(r.spool.QSYSPRT, [
    '    PAGINA    1',
    '  NOORD             105,090.75',
    '  OOST               71,075.75',
    '  WEST              207,165.50',
    '  ZUID               76,750.90',
    '   GROEPEN    4',
  ]);
});

test('zonder primair bestand en zonder LR herhaalt de cyclus zich', () => {
  const c = compileRPG3([C({ op: 'ADD', f2: '1', res: 'N', len: 9, dec: '0' })], {});
  assert.deepEqual(c.errors, []);
  const g = runRPG3(c.prog, [], { name: 'LUS', now: () => new Date() });
  assert.throws(() => g.next(), /cycle keeps repeating\. Set on LR/);
});

test('bestanden: KLIST/CHAIN, READ met EOF-indicator, UPDAT en EXCPT met ADD', () => {
  const state = factoryState();
  const r = run([
    F({ name: 'OMZET', type: 'U', desig: 'F', keyed: true, add: true }),
    C({ f1: 'SLEUTL', op: 'KLIST' }),
    C({ op: 'KFLD', res: 'REGIO' }),
    C({ op: 'KFLD', res: 'FILIAL' }),
    C({ op: 'MOVEL', f2: "'WEST'", res: 'REGIO', h: 'P' }),
    C({ op: 'MOVEL', f2: "'Leiden'", res: 'FILIAL', h: 'P' }),
    C({ f1: 'SLEUTL', op: 'CHAIN', f2: 'OMZET', hi: '90' }),
    C({ ind: ['N90'], op: 'ADD', f2: '1000', res: 'BEDRAG' }),
    C({ ind: ['N90'], op: 'UPDAT', f2: 'OMZETR' }),
    C({ op: 'MOVEL', f2: "'Delft'", res: 'FILIAL', h: 'P' }),
    C({ op: 'Z-ADD', f2: '1', res: 'BEDRAG' }),
    C({ op: 'EXCPT', f2: 'NIEUW' }),
    C({ op: 'Z-ADD', f2: '0', res: 'N', len: 3, dec: '0' }),
    C({ f1: '*LOVAL', op: 'SETLL', f2: 'OMZET' }),
    C({ op: 'READ', f2: 'OMZET', eq: '99' }),
    C({ f1: '*IN99', op: 'DOWEQ', f2: '*OFF' }),
    C({ op: 'ADD', f2: '1', res: 'N' }),
    C({ op: 'READ', f2: 'OMZET', eq: '99' }),
    C({ op: 'ENDDO' }),
    C({ f1: 'N', op: 'DSPLY' }),
    SETLR,
    OR({ file: 'OMZETR', type: 'E', addDel: 'ADD', excpt: 'NIEUW' }),
  ], { state });
  assert.deepEqual(shown(r), ['12']);
  const rows = state.libs.DEMO.objs['OMZET|*FILE'].rows;
  assert.equal(rows.find((x) => x[1] === 'Leiden')[2], 31105);
  assert.deepEqual(rows.at(-1), ['WEST', 'Delft', 1]);
});

test('*ENTRY PLIST, DSPLY met antwoord en CALL met PARM', () => {
  const r = run([
    C({ f1: '*ENTRY', op: 'PLIST' }),
    C({ op: 'PARM', res: 'NAAM', len: 10 }),
    C({ f1: 'NAAM', op: 'DSPLY' }),
    C({ f1: "'Getal?'", op: 'DSPLY', res: 'G', len: 3, dec: '0' }),
    C({ f1: 'G', op: 'MULT', f2: '2', res: 'G2', len: 5, dec: '0' }),
    C({ f1: 'G2', op: 'DSPLY' }),
    C({ op: 'CALL', f2: "'TELLER'" }),
    C({ op: 'PARM', f2: '5', res: 'P', len: 3, dec: '0' }),
    SETLR,
  ], { args: ['Kim'], answers: ['21'] });
  assert.deepEqual(r.shown, ['DSPLY  Kim\nDSPLY  Getal?', 'DSPLY  42']);
  assert.deepEqual(r.calls, [['TELLER', [5]]]);
});

test('compileerfouten met QRG-meldingen', () => {
  const ids = (lines) => errs(lines).map((e) => e.id);
  // Een naam van 9 tekens past niet in kolom 7-14: hij wordt ARTIKELE
  assert.match(errs([F({ name: 'ARTIKELEN', type: 'I', desig: 'F', keyed: true })])[0].text, /File ARTIKELE is not found/);
  assert.ok(ids([F({ name: 'ARTIKEL', type: 'I', desig: 'F', keyed: true })]).includes('QRG2012'));
  assert.deepEqual(ids([C({ op: 'ADD', f2: '1', res: 'X' }), SETLR]), ['QRG7030']);
  assert.deepEqual(ids([C({ op: 'EVAL', f2: '1' }), SETLR]), ['QRG5140']);
  assert.deepEqual(ids([C({ f1: '1', op: 'IFEQ', f2: '1' }), SETLR]), ['QRG5133']);
  assert.deepEqual(ids([C({ op: 'GOTO', f2: 'NERGENS' }), SETLR]), ['QRG5134']);
  assert.deepEqual(ids([C({ op: 'SETON', hi: 'LR' }), F({ name: 'OMZET', type: 'I', desig: 'P', keyed: true })]), ['QRG5004']);
  const st = factoryState();
  st.libs.DEMO.objs['ARTIKELEN|*FILE'].name = 'ARTIKEL';
  st.libs.DEMO.objs['ARTIKEL|*FILE'] = st.libs.DEMO.objs['ARTIKELEN|*FILE'];
  const e = compileRPG3([F({ name: 'ARTIKEL', type: 'I', desig: 'F', keyed: true }), SETLR], { fileInfo: (n) => st.libs.DEMO.objs[`${n}|*FILE`] }).errors;
  assert.match(e[0].text, /VOORRAAD of file ARTIKEL is longer than 6 characters/);
});

test('SEU: formaatregels per specificatie', () => {
  assert.equal(rpgFormat('     C   01      BEDRAG    ADD').id, 'C');
  assert.equal(rpgFormat('     I              REGIO').id, 'J');
  assert.equal(rpgFormat('     O                         REGIO     10').id, 'P');
  assert.equal(rpgFormat('     OQSYSPRT H  201   1P').id, 'O');
  assert.match(rpgFormat('     C').text, /^\.\.\.\.\.CL0N01N02N03Factor1\+\+\+OpcdeFactor2\+\+\+ResultLenDHHiLoEq/);
});

test('in de sessie: CRTRPGPGM, OMZRPT in de spool, RAAD3, OVRDBF en de prompter', () => {
  const sys = createSystem(null, { clock: () => new Date(2026, 10, 23, 14, 35, 42) });
  const s = new Session(sys);
  s.aid('ENTER', { user: 'QSECOFR', pwd: 'QSECOFR' });
  s.aid('ENTER', { cmd: 'WRKMBRPDM DEMO/QRPGSRC' });
  const row = s.screen().lines().findIndex((l) => l.includes('OMZRPT'));
  s.aid('ENTER', { [s.screen().fields.find((f) => f.row === row).name]: '14' });
  assert.equal(s.message.text, 'Program OMZRPT created in library DEMO. Highest severity is 00.');
  s.aid('F3');
  s.aid('ENTER', { cmd: 'CALL OMZRPT' });
  assert.match(s.screen().toString(), /DSPLY Het omzetrapport staat in de spool\./);
  s.aid('ENTER');
  const spl = sys.state.spool.filter((f) => f.file === 'QSYSPRT').at(-1);
  assert.match(spl.lines[0], /^ {2}23-11-26 +OMZET PER REGIO +PAGINA +1$/);
  assert.ok(spl.lines.some((l) => /EINDTOTAAL +460,082\.90 +11 +FILIALEN/.test(l)));

  // RAAD3: geheim = seconden (42) + 1 = 43
  s.aid('ENTER', { cmd: 'CRTRPGPGM RAAD3' });
  s.aid('ENTER', { cmd: 'CALL RAAD3' });
  s.aid('ENTER', { reply: '50' });
  assert.match(s.screen().toString(), /Te hoog!/);
  s.aid('ENTER', { reply: '43' });
  assert.match(s.screen().toString(), /Goed geraden! Aantal pogingen: 002/);
  s.aid('ENTER');

  // OVRDBF: ARTIKEL wijst naar ARTIKELEN (een naam van 9 tekens past niet in RPG/400)
  s.aid('ENTER', { cmd: 'OVRDBF FILE(ARTIKEL) TOFILE(DEMO/ARTIKELEN)' });
  assert.equal(s.message.text, 'File ARTIKEL now refers to DEMO/ARTIKELEN.');

  // Een fout in de bron: compileerlijst met QRG-melding
  const m = sys.state.libs.DEMO.objs['QRPGSRC|*FILE'].members.ORDRPT;
  m.lines.splice(8, 0, { seq: '0008.50', data: fixed('C', { 28: 'ADD', 33: '1', 43: 'ONBEK' }) });
  s.aid('ENTER', { cmd: 'CRTRPGPGM ORDRPT' });
  assert.match(s.message.text, /^Program ORDRPT not created in library DEMO\. Highest severity is 30\./);
  assert.ok(sys.state.spool.at(-1).lines.some((l) => l.includes('QRG7030') && l.includes('ONBEK')));

  // F4 in SEU op een C-spec
  s.aid('ENTER', { cmd: 'STRSEU DEMO/QRPGSRC RAAD3' });
  const seu = s.top();
  const idx = seu.lines.findIndex((l) => l.data.includes('Z-ADD'));
  s.aid('F4', {}, `dat.${idx}`);
  assert.match(s.screen().toString(), /Prompt type \. \. \. :   C/);
  s.aid('ENTER', { f4: '7' });
  assert.equal(seu.lines[idx].data, fixed('C', { 28: 'Z-ADD', 33: '7', 43: 'POGING', 49: '  3', 52: '0' }));
});

test('tutorial: bibliotheek, bronbestand, STRSEU met F4, CRTRPGPGM en CALL', () => {
  const s = new Session(createSystem(null));
  s.aid('ENTER', { user: 'QSECOFR', pwd: 'QSECOFR' });
  const cmd = (c) => { s.aid('ENTER', { cmd: c }); return s.message?.text; };
  assert.equal(cmd("CRTLIB LIB(MIJNLIB) TEXT('Mijn eerste bibliotheek')"), 'Library MIJNLIB created.');
  assert.equal(cmd('CRTSRCPF FILE(MIJNLIB/QRPGSRC)'), 'File QRPGSRC created in library MIJNLIB.');
  assert.equal(cmd('CHGCURLIB CURLIB(MIJNLIB)'), 'Current library changed to MIJNLIB.');
  cmd('STRSEU SRCFILE(MIJNLIB/QRPGSRC) SRCMBR(HELLO) TYPE(RPG)');
  s.aid('ENTER', { 'seq.-1': 'I' });
  const blank = () => s.screen().fields.find((f) => f.name.startsWith('dat.') && !f.value.trim()).name;
  s.aid('ENTER', { [blank()]: '      * SAMPLE HELLO WORLD PROGRAM' });
  s.aid('F4', {}, blank());
  assert.match(s.screen().toString(), /Prompt type \. \. \. :   C/);
  s.aid('ENTER', { f2: "'HELLO'", f3: 'DSPLY' });
  s.aid('F4', {}, blank());
  s.aid('ENTER', { f3: 'RETRN' });
  s.aid('ENTER'); // lege invoegregel: einde van het invoegen
  assert.ok(!s.screen().toString().includes("'''''''"));
  s.aid('F3');
  s.aid('ENTER');
  assert.equal(s.message.text, 'Member HELLO in file MIJNLIB/QRPGSRC changed with 3 records.');
  assert.deepEqual(s.sys.state.libs.MIJNLIB.objs['QRPGSRC|*FILE'].members.HELLO.lines.map((l) => l.data), [
    '      * SAMPLE HELLO WORLD PROGRAM',
    "     C           'HELLO'   DSPLY",
    '     C                     RETRN',
  ]);
  assert.equal(cmd('CRTRPGPGM PGM(MIJNLIB/HELLO) SRCFILE(MIJNLIB/QRPGSRC)'), 'Program HELLO created in library MIJNLIB. Highest severity is 00.');
  cmd('CALL HELLO');
  assert.match(s.screen().toString(), /DSPLY HELLO/);
  s.aid('ENTER');
  assert.match(s.screen().toString(), /AS\/400 Main Menu/);
});
