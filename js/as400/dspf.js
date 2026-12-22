// Schermbestanden: DDS (A-specificaties) compileren, en het "werkstation" dat
// recordformaten op het 5250-scherm zet, invoer controleert en teruggeeft aan
// het programma (WRITE, READ, EXFMT, subfiles met READC/CHAIN/UPDATE).
import { CpfError } from './cl.js';
import { Panel } from './panels.js';
import { editc } from './rpg.js';

const col = (s, a, b = a) => (s.length >= a ? s.slice(a - 1, b) : '');
const ccol = (s, a, b = a) => col(s, a, b).trim().toUpperCase();

class DErr extends Error {
  constructor(id, text, line) {
    super(text);
    this.id = id;
    this.line = line;
  }
}

// ---------- Sleutelwoorden ontleden: NAAM, NAAM(arg arg), 'constante' ----------

function parseKeywords(text, line) {
  const out = [];
  let i = 0;
  const s = text;
  while (i < s.length) {
    if (/\s/.test(s[i])) { i++; continue; }
    if (s[i] === "'") {
      let v = '';
      i++;
      for (;;) {
        if (i >= s.length) throw new DErr('CPD7451', 'A constant is not ended with an apostrophe.', line);
        if (s[i] === "'") {
          if (s[i + 1] === "'") { v += "'"; i += 2; continue; }
          i++;
          break;
        }
        v += s[i++];
      }
      out.push({ kw: "'", text: v });
      continue;
    }
    const m = /^[A-Za-z][A-Za-z0-9]*/.exec(s.slice(i));
    if (!m) throw new DErr('CPD7452', `Character '${s[i]}' is not valid in the keyword area.`, line);
    const kw = m[0].toUpperCase();
    i += m[0].length;
    const args = [];
    if (s[i] === '(') {
      i++;
      let cur = '';
      let q = false;
      let depth = 0;
      for (;;) {
        if (i >= s.length) throw new DErr('CPD7453', `Closing parenthesis missing for keyword ${kw}.`, line);
        const c = s[i++];
        if (q) {
          cur += c;
          if (c === "'") { if (s[i] === "'") { cur += "'"; i++; } else q = false; }
          continue;
        }
        if (c === "'") { q = true; cur += c; continue; }
        if (c === '(') { depth++; cur += c; continue; }
        if (c === ')') {
          if (depth === 0) { if (cur.trim()) args.push(cur.trim()); break; }
          depth--;
          cur += c;
          continue;
        }
        if (/\s/.test(c) && depth === 0) { if (cur.trim()) args.push(cur.trim()); cur = ''; continue; }
        cur += c;
      }
    }
    out.push({ kw, args });
  }
  return out;
}

const unq = (a) => (a && a.startsWith("'") && a.endsWith("'") ? a.slice(1, -1).replace(/''/g, "'") : a);

const FILE_KW = new Set(['DSPSIZ', 'REF', 'PRINT', 'INDARA', 'MSGLOC', 'ERRSFL', 'CHGINPDFT', 'HELP', 'ALTHELP', 'VLDCMDKEY']);
const REC_KW = new Set(['OVERLAY', 'SFL', 'SFLCTL', 'SFLSIZ', 'SFLPAG', 'SFLDSP', 'SFLDSPCTL', 'SFLCLR', 'SFLEND', 'SFLINZ',
  'SFLNXTCHG', 'SFLRCDNBR', 'ROLLUP', 'ROLLDOWN', 'PAGEUP', 'PAGEDOWN', 'PUTOVR', 'KEEP', 'ASSUME', 'BLINK', 'LOCK',
  'ERASE', 'FRCDTA', 'TEXT', 'CLRL', 'PROTECT', 'RTNCSRLOC', 'CSRLOC', 'HELP', 'INVITE']);
const FLD_KW = new Set(['DSPATR', 'COLOR', 'EDTCDE', 'EDTWRD', 'CHECK', 'VALUES', 'RANGE', 'COMP', 'CMP', 'ERRMSG',
  'DFT', 'TEXT', 'REFFLD', 'DATE', 'TIME', 'USER', 'SYSNAME', 'CHGINPDFT', 'SFLNXTCHG', 'DUP', 'BLANKS', 'OVRDTA', 'OVRATR']);
const keyKw = (kw) => /^C[AF](0[1-9]|1[0-9]|2[0-4])$/.test(kw);

// ---------- DDS compileren ----------

export function compileDDS(lines, opts = {}) {
  const errors = [];
  const add = (e) => errors.push({ line: e.line ?? 0, id: e.id || 'CPD7400', text: e.message });
  const refLookup = opts.refLookup || (() => null);
  const dspf = { fileKw: [], ref: null, formats: {}, order: [] };
  let cur = null; // huidig recordformaat
  let fld = null; // huidig veld
  let pendingInds = [];

  // Vervolgregels samenvoegen (- of + aan het eind van het sleutelwoordgebied)
  const src = [];
  lines.forEach((l, i) => {
    const s = (typeof l === 'string' ? l : l.data).replace(/\t/g, ' ');
    const prev = src.at(-1);
    if (prev && prev.cont) {
      const kw = col(s, 45, 80);
      prev.kwText += prev.cont === '+' ? kw.trimStart() : kw;
      prev.cont = /[+-]$/.test(prev.kwText.trimEnd()) ? prev.kwText.trimEnd().slice(-1) : null;
      if (prev.cont) prev.kwText = prev.kwText.trimEnd().slice(0, -1);
      return;
    }
    if (!s.trim() || col(s, 7) === '*') return;
    let kwText = col(s, 45, 80).trimEnd();
    let cont = null;
    if (/[+-]$/.test(kwText)) {
      cont = kwText.slice(-1);
      kwText = kwText.slice(0, -1);
    }
    src.push({ s, line: i, kwText, cont });
  });

  const parseInds = (s, line) => {
    const out = [];
    for (let k = 0; k < 3; k++) {
      const n = col(s, 8 + k * 3).toUpperCase();
      const ind = ccol(s, 9 + k * 3, 10 + k * 3);
      if (!ind) continue;
      if (!/^\d\d$/.test(ind) || ind === '00') throw new DErr('CPD7410', `Indicator ${ind} is not valid (01-99).`, line);
      out.push({ n: n === 'N', ind });
    }
    return out;
  };

  for (const { s, line, kwText } of src) {
    try {
      if (col(s, 6).toUpperCase() !== 'A') throw new DErr('CPD7401', 'Position 6 must contain A.', line);
      const andOr = ccol(s, 7);
      const inds = parseInds(s, line);
      const type = ccol(s, 17);
      const name = ccol(s, 19, 28);
      const ref = ccol(s, 29) === 'R';
      const lenRaw = ccol(s, 30, 34);
      const dtype = ccol(s, 35);
      const decRaw = ccol(s, 36, 37);
      const use = ccol(s, 38) || 'B';
      const lineRaw = ccol(s, 39, 41);
      const posRaw = ccol(s, 42, 44);
      const kws = parseKeywords(kwText, line);

      // Een regel met alleen indicatoren: voorwaarden voor de volgende regel
      if (!type && !name && !lineRaw && !kws.length) {
        if (andOr === 'O' && pendingInds.length) pendingInds.push(inds);
        else if (andOr === 'A' && pendingInds.length) pendingInds.at(-1).push(...inds);
        else pendingInds = [inds];
        continue;
      }
      let cond = inds.length ? [inds] : [];
      if (pendingInds.length) {
        cond = andOr === 'O' ? [...pendingInds, inds] : pendingInds.map((g, i) => (i === pendingInds.length - 1 ? [...g, ...inds] : g));
        pendingInds = [];
      }
      cond = cond.filter((g) => g.length);

      if (type === 'R') {
        if (!name) throw new DErr('CPD7402', 'A record format name is required in positions 19-28.', line);
        if (dspf.formats[name]) throw new DErr('CPD7403', `Record format ${name} is defined more than once.`, line);
        cur = { name, kw: [], fields: [], line };
        dspf.formats[name] = cur;
        dspf.order.push(name);
        fld = null;
        for (const k of kws) addRecKw(k, cond, line);
        continue;
      }
      if (type === 'K' || type === 'S' || type === 'O') throw new DErr('CPD7404', `Type ${type} in position 17 is not valid for a display file.`, line);
      if (type === 'H') throw new DErr('CPD7405', 'Help specifications (H) are not supported in this simulation.', line);

      // Alleen sleutelwoorden: bestand, record of het vorige veld
      if (!name && !lineRaw && !posRaw && !lenRaw && !kws.some((k) => k.kw === "'")) {
        if (!cur) {
          for (const k of kws) {
            if (!FILE_KW.has(k.kw) && !keyKw(k.kw)) throw new DErr('CPD7406', `Keyword ${k.kw} is not valid at file level.`, line);
            if (k.kw === 'REF') dspf.ref = k.args[0];
            dspf.fileKw.push({ ...k, cond });
          }
        } else if (!fld) {
          for (const k of kws) addRecKw(k, cond, line);
        } else {
          for (const k of kws) addFldKw(fld, k, cond, line);
        }
        continue;
      }
      if (!cur) throw new DErr('CPD7407', 'A field must follow a record format (R in position 17).', line);

      const ln = Number(lineRaw), ps = Number(posRaw);
      if (cur.sfl && !lineRaw && !posRaw) throw new DErr('CPD7408', 'Subfile fields need a line and position.', line);
      const isHidden = use === 'H';
      if (!isHidden) {
        if (!lineRaw || !posRaw) throw new DErr('CPD7409', `Line and position are required for ${name || 'a constant'} (positions 39-44).`, line);
        if (ln < 1 || ln > 24) throw new DErr('CPD7411', `Line ${ln} is not valid (1-24).`, line);
        if (ps < 1 || ps > 80) throw new DErr('CPD7412', `Position ${ps} is not valid (1-80).`, line);
      }

      if (!name) {
        // Constante of systeemwaarde (DATE, TIME, USER, SYSNAME)
        const c = { name: '', line: ln, pos: ps, cond, kw: [], src: line };
        let text = null;
        for (const k of kws) {
          if (k.kw === "'") text = (text ?? '') + k.text;
          else if (['DATE', 'TIME', 'USER', 'SYSNAME'].includes(k.kw)) c.special = k.kw;
          else addFldKw(c, k, [], line);
        }
        if (text === null && !c.special) throw new DErr('CPD7413', 'A constant needs a text between apostrophes or DATE, TIME, USER or SYSNAME.', line);
        c.constant = text;
        c.use = 'O';
        cur.fields.push(c);
        fld = c;
        continue;
      }

      if (name.length > 10 || !/^[A-Z@#$][A-Z0-9@#$_]*$/.test(name)) throw new DErr('CPD7414', `Field name ${name} is not valid.`, line);
      if (cur.fields.some((f) => f.name === name)) throw new DErr('CPD7415', `Field ${name} is defined more than once in record ${cur.name}.`, line);
      if (!['I', 'O', 'B', 'H'].includes(use)) throw new DErr('CPD7416', `Usage ${use} in position 38 is not valid (I, O, B, H).`, line);
      let def = null;
      if (ref) {
        const r = refLookup(dspf.ref, name);
        if (!r) throw new DErr('CPD7417', `Referenced field ${name} not found${dspf.ref ? ' in ' + dspf.ref : ''}; add REF(library/file) at file level.`, line);
        def = r;
      }
      let len = lenRaw ? Number(lenRaw) : def?.len;
      let type2 = dtype || (def ? def.type : (decRaw ? 'S' : 'A'));
      let dec = decRaw !== '' ? Number(decRaw) : def ? def.dec : 0;
      if (!len || !Number.isInteger(len) || len < 1) throw new DErr('CPD7418', `Field length is required for ${name} (positions 30-34).`, line);
      if (!['A', 'S', 'Y', 'N', 'X', 'W', 'I'].includes(type2)) throw new DErr('CPD7419', `Data type ${type2} in position 35 is not valid.`, line);
      if (type2 === 'A' || type2 === 'X' || type2 === 'W' || type2 === 'I') { type2 = 'A'; dec = 0; }
      else {
        type2 = 'S';
        if (len > 31) throw new DErr('CPD7420', `Numeric field ${name} cannot be longer than 31 digits.`, line);
        if (dec > len) throw new DErr('CPD7421', `Decimal positions greater than the length for ${name}.`, line);
      }
      const f = { name, len, type: type2, dec, use, line: ln, pos: ps, cond, kw: [], src: line };
      for (const k of kws) addFldKw(f, k, [], line);
      if (!isHidden && f.pos + dispWidth(f) - 1 > 80) throw new DErr('CPD7422', `Field ${name} does not fit on line ${ln}.`, line);
      cur.fields.push(f);
      fld = f;
    } catch (e) {
      if (!(e instanceof DErr)) throw e;
      add(e);
    }
  }

  function addRecKw(k, cond, line) {
    if (k.kw === "'") throw new DErr('CPD7423', 'A constant needs a line and a position.', line);
    if (!REC_KW.has(k.kw) && !keyKw(k.kw)) throw new DErr('CPD7424', `Keyword ${k.kw} is not valid at record level.`, line);
    cur.kw.push({ ...k, cond });
    if (k.kw === 'SFL') cur.sfl = true;
    if (k.kw === 'SFLCTL') cur.sflctl = (k.args[0] || '').toUpperCase();
  }

  function addFldKw(f, k, cond, line) {
    if (k.kw === "'") throw new DErr('CPD7425', 'A constant must be on its own line with a line and position.', line);
    if (!FLD_KW.has(k.kw)) throw new DErr('CPD7426', `Keyword ${k.kw} is not valid for a field.`, line);
    if (k.kw === 'EDTCDE' && !/^[1-4A-DJ-MNOPQXYZ]$/.test((k.args[0] || '').toUpperCase())) throw new DErr('CPD7427', `Edit code ${k.args[0]} is not valid.`, line);
    f.kw.push({ ...k, cond });
  }

  // Controles per record
  for (const r of Object.values(dspf.formats)) {
    if (r.sflctl) {
      const sfl = dspf.formats[r.sflctl];
      if (!sfl || !sfl.sfl) add(new DErr('CPD7430', `SFLCTL(${r.sflctl}) in record ${r.name} does not name a preceding subfile record (SFL).`, r.line));
      const need = (kw) => { if (!r.kw.some((k) => k.kw === kw)) add(new DErr('CPD7431', `Keyword ${kw} is required for subfile control record ${r.name}.`, r.line)); };
      need('SFLSIZ'); need('SFLPAG'); need('SFLDSP');
      const size = Number(r.kw.find((k) => k.kw === 'SFLSIZ')?.args[0]);
      const pag = Number(r.kw.find((k) => k.kw === 'SFLPAG')?.args[0]);
      if (sfl && sfl.sfl && pag) {
        const ls = sfl.fields.filter((f) => f.use !== 'H').map((f) => f.line);
        const lo = Math.min(...ls), hi = Math.max(...ls);
        sfl.rowLine = lo;
        sfl.height = hi - lo + 1;
        if (lo + pag * sfl.height - 1 > 24) add(new DErr('CPD7432', `The subfile page (SFLPAG ${pag}) does not fit on the screen from line ${lo}.`, r.line));
        sfl.ctl = r.name;
        r.sflSize = size || pag;
        r.sflPag = pag;
      }
    } else if (r.sfl && !Object.values(dspf.formats).some((x) => x.sflctl === r.name)) {
      add(new DErr('CPD7433', `Subfile record ${r.name} has no control record (SFLCTL).`, r.line));
    }
  }
  errors.sort((a, b) => a.line - b.line);
  return { dspf, errors };
}

const kwOf = (f, name) => f.kw.find((k) => k.kw === name);

export function dispWidth(f) {
  if (f.constant !== undefined && f.constant !== null) return f.constant.length;
  if (f.special === 'DATE') return 8;
  if (f.special === 'TIME') return 8;
  if (f.special === 'USER' || f.special === 'SYSNAME') return 10;
  const ed = kwOf(f, 'EDTCDE');
  if (f.type === 'S' && ed) {
    const c = ed.args[0].toUpperCase();
    if (c === 'Y') return f.len + 2;
    return editc(0, c, f.len, f.dec).length;
  }
  return f.len;
}

// Velden van alle formaten (voor de programma's), met hun type
export function dspfFields(dspf) {
  const out = {};
  for (const r of Object.values(dspf.formats)) {
    for (const f of r.fields) {
      if (!f.name) continue;
      out[f.name] = { name: f.name, type: f.type, len: f.len, dec: f.dec, format: r.name };
    }
  }
  return out;
}

// ---------- Het werkstation (één geopend schermbestand) ----------

const condOk = (cond, inds) => !cond || !cond.length || cond.some((g) => g.every((c) => (c.n ? inds[c.ind] !== '1' : inds[c.ind] === '1')));
const kwActive = (list, name, inds) => list.find((k) => k.kw === name && condOk(k.cond, inds));

const KEY_IND = 'ABCDEFGHIJKLMNPQRSTUVWXY'; // F1-F24 → *INKA … *INKY (KO bestaat niet)

export class Workstation {
  // io: { get(naam), set(naam, waarde), ind(nn) → '0'|'1', setInd(nn, aan), sys, now() }
  constructor(name, dspf, io, sfiles = {}) {
    this.name = name;
    this.dspf = dspf;
    this.io = io;
    this.sfiles = sfiles; // subfilerecord → naam van het RRN-veld
    this.screen = []; // [{ fmt, vals, inds }]
    this.sfl = {}; // subfilerecord → { rows: Map(rrn → { vals, inds, changed }), top, readcPos, cur }
    this.error = null;
  }

  snapInds() {
    const o = {};
    for (let i = 1; i <= 99; i++) {
      const k = String(i).padStart(2, '0');
      o[k] = this.io.ind(k);
    }
    return o;
  }

  snapVals(fmt) {
    const vals = {};
    for (const f of fmt.fields) if (f.name) vals[f.name] = this.io.get(f.name);
    return vals;
  }

  fmt(name, line) {
    const f = this.dspf.formats[name];
    if (!f) throw new CpfError('CPF5054', `Record format ${name} not found in display file ${this.name}.`);
    return f;
  }

  sflState(name) {
    return (this.sfl[name] ||= { rows: new Map(), top: 0, readcPos: 0, cur: 0 });
  }

  write(name) {
    const fmt = this.fmt(name);
    const inds = this.snapInds();
    if (fmt.sfl) {
      const rrnField = this.sfiles[name];
      if (!rrnField) throw new CpfError('CPF5149', `No relative record number field (SFILE) for subfile ${name}.`);
      const rrn = Number(this.io.get(rrnField));
      const ctl = this.dspf.formats[fmt.ctl];
      if (!Number.isInteger(rrn) || rrn < 1 || rrn > 9999) throw new CpfError('CPF5025', `Relative record number ${rrn} is not valid for subfile ${name}.`);
      const st = this.sflState(name);
      if (st.rows.has(rrn)) throw new CpfError('CPF5035', `Subfile record ${rrn} already exists in subfile ${name}.`);
      if (ctl && ctl.sflSize === ctl.sflPag && rrn > ctl.sflSize) throw new CpfError('CPF5025', `Subfile ${name} is full (SFLSIZ ${ctl.sflSize}).`);
      st.rows.set(rrn, { vals: this.snapVals(fmt), inds, changed: !!kwActive(fmt.kw, 'SFLNXTCHG', inds) });
      return;
    }
    if (fmt.sflctl && kwActive(fmt.kw, 'SFLCLR', inds)) {
      const st = this.sflState(fmt.sflctl);
      st.rows.clear();
      st.top = 0;
    }
    if (fmt.sflctl) {
      const st = this.sflState(fmt.sflctl);
      st.readcPos = 0;
      st.top = Math.min(st.top, Math.max(0, [...st.rows.keys()].length - 1));
      const rcd = fmt.kw.find((k) => k.kw === 'SFLRCDNBR');
      if (!rcd) st.top = 0;
    }
    const lines = this.lineRange(fmt);
    if (!fmt.kw.some((k) => k.kw === 'OVERLAY')) this.screen = [];
    else this.screen = this.screen.filter((r) => r.fmt.name !== fmt.name && !overlaps(this.lineRange(r.fmt), lines));
    this.screen.push({ fmt, vals: this.snapVals(fmt), inds });
  }

  lineRange(fmt) {
    const ls = fmt.fields.filter((f) => f.use !== 'H').map((f) => f.line);
    if (fmt.sflctl) {
      const sfl = this.dspf.formats[fmt.sflctl];
      if (sfl?.rowLine) { ls.push(sfl.rowLine, sfl.rowLine + fmt.sflPag * sfl.height); }
    }
    return ls.length ? [Math.min(...ls), Math.max(...ls)] : [0, -1];
  }

  // Na de invoer: velden en indicatoren naar het programma
  applyRead(name, resp) {
    const rec = [...this.screen].reverse().find((r) => r.fmt.name === name);
    const fmt = rec.fmt;
    const keys = [...this.dspf.fileKw, ...fmt.kw];
    // Responsindicatoren van de functietoetsen uit, de ingedrukte aan
    for (const k of keys) if (keyKw(k.kw) && k.args[0] && /^\d\d$/.test(k.args[0])) this.io.setInd(k.args[0], false);
    for (const k of fmt.kw) if (/^(ROLLUP|ROLLDOWN|PAGEUP|PAGEDOWN)$/.test(k.kw) && k.args[0]) this.io.setInd(k.args[0], false);
    for (let i = 0; i < 24; i++) this.io.setInd('K' + KEY_IND[i], false);
    // Foutmeldingen: de indicator van ERRMSG gaat uit
    for (const f of fmt.fields) for (const k of f.kw) if (k.kw === 'ERRMSG' && k.args[1]) this.io.setInd(k.args[1], false);
    let returnData = true;
    const m = /^F(\d+)$/.exec(resp.aid);
    if (m) {
      const n = String(m[1]).padStart(2, '0');
      const k = keys.find((x) => (x.kw === 'CA' + n || x.kw === 'CF' + n) && condOk(x.cond, rec.inds));
      if (k) {
        if (k.kw.startsWith('CA')) returnData = false;
        if (k.args[0] && /^\d\d$/.test(k.args[0])) this.io.setInd(k.args[0], true);
      }
      this.io.setInd('K' + KEY_IND[Number(m[1]) - 1], true);
    }
    if (resp.aid === 'ROLLUP' || resp.aid === 'ROLLDOWN') {
      const k = fmt.kw.find((x) => (resp.aid === 'ROLLUP' ? /^(ROLLUP|PAGEDOWN)$/ : /^(ROLLDOWN|PAGEUP)$/).test(x.kw));
      if (k?.args[0]) this.io.setInd(k.args[0], true);
    }
    if (!returnData) return;
    for (const f of fmt.fields) {
      if (!f.name || f.use === 'O') continue;
      if (f.use === 'H') { this.io.set(f.name, rec.vals[f.name]); continue; }
      if (resp.values[f.name] === undefined) continue;
      this.io.set(f.name, parseInput(f, resp.values[f.name]));
    }
    if (fmt.sflctl) this.sflState(fmt.sflctl).readcPos = 0;
  }

  // Volgende gewijzigde subfilerecord
  readc(name) {
    const st = this.sflState(name);
    const rrns = [...st.rows.keys()].sort((a, b) => a - b);
    for (const rrn of rrns) {
      if (rrn <= st.readcPos) continue;
      const row = st.rows.get(rrn);
      if (!row.changed) continue;
      row.changed = false;
      st.readcPos = rrn;
      this.loadRow(name, rrn, row);
      return true;
    }
    st.readcPos = Infinity;
    return false;
  }

  chain(name, rrn) {
    const st = this.sflState(name);
    const row = st.rows.get(Number(rrn));
    if (!row) return false;
    this.loadRow(name, Number(rrn), row);
    return true;
  }

  loadRow(name, rrn, row) {
    const st = this.sflState(name);
    st.cur = rrn;
    for (const [k, v] of Object.entries(row.vals)) this.io.set(k, v);
    if (this.sfiles[name]) this.io.set(this.sfiles[name], rrn);
  }

  update(name) {
    const fmt = this.fmt(name);
    const st = this.sflState(name);
    const row = st.rows.get(st.cur);
    if (!row) throw new CpfError('CPF5032', `UPDATE of subfile ${name} without a prior READC or CHAIN.`);
    row.vals = this.snapVals(fmt);
    row.inds = this.snapInds();
    if (kwActive(fmt.kw, 'SFLNXTCHG', row.inds)) row.changed = true;
  }
}

function overlaps(a, b) {
  return a[0] <= b[1] && b[0] <= a[1];
}

// Ingetikte tekst → waarde voor het programma
export function parseInput(f, text) {
  const t = String(text ?? '');
  if (f.type === 'S') {
    const c = t.replace(/[\s,]/g, (ch) => (ch === ',' && f.dec ? '.' : '')).replace(/[^0-9.-]/g, '');
    const neg = /-/.test(c);
    const n = Number(c.replace(/-/g, '') || '0');
    return neg ? -n : n;
  }
  const lc = kwOf(f, 'CHECK')?.args.map((a) => a.toUpperCase()).includes('LC');
  return (lc ? t : t.toUpperCase()).padEnd(f.len).slice(0, f.len);
}

// Waarde → tekst op het scherm
export function formatOut(f, v, ctx) {
  if (f.constant !== undefined && f.constant !== null) return f.constant;
  if (f.special) {
    const d = ctx.now();
    const p = (n) => String(n).padStart(2, '0');
    if (f.special === 'TIME') return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    if (f.special === 'USER') return ctx.user.padEnd(10);
    if (f.special === 'SYSNAME') return ctx.sysName.padEnd(8);
    return ctx.date;
  }
  if (f.type === 'S') {
    const n = typeof v === 'number' ? v : Number(v) || 0;
    const ed = kwOf(f, 'EDTCDE');
    if (ed) {
      const c = ed.args[0].toUpperCase();
      if (c === 'Y') {
        const d = String(Math.abs(Math.round(n))).padStart(f.len, '0');
        const sep = ctx.datsep || '/';
        return d.length === 8 ? `${d.slice(0, 2)}${sep}${d.slice(2, 4)}${sep}${d.slice(4)}` : `${d.slice(0, 2)}${sep}${d.slice(2, 4)}${sep}${d.slice(4, 6)}`;
      }
      return editc(n, c, f.len, f.dec);
    }
    const digits = String(Math.round(Math.abs(n) * 10 ** f.dec)).padStart(f.len, '0').slice(-f.len);
    return n < 0 ? digits.slice(0, -1) + digits.slice(-1) + '-' : digits;
  }
  return String(v ?? '').padEnd(f.len).slice(0, f.len);
}

function attrOf(f, inds) {
  let color = null;
  const ds = new Set();
  for (const k of f.kw) {
    if (!condOk(k.cond, inds)) continue;
    if (k.kw === 'DSPATR') k.args.forEach((a) => ds.add(a.toUpperCase()));
    if (k.kw === 'COLOR') color = { GRN: 'g', WHT: 'w', RED: 'r', TRQ: 't', YLW: 'y', PNK: 'p', BLU: 'b' }[(k.args[0] || '').toUpperCase()] || null;
  }
  let a = color || (ds.has('HI') ? 'w' : 'g');
  if (ds.has('RI')) a += 'R';
  return { attr: a, ds };
}

// ---------- Validatie van invoer ----------

function validate(f, text) {
  const t = String(text ?? '');
  const chk = (kwOf(f, 'CHECK')?.args || []).map((a) => a.toUpperCase());
  if (chk.includes('ME') && !t.trim()) return 'Entry required in this field.';
  if (chk.includes('MF') && t.trim() && t.length < f.len) return 'Field must be completely filled.';
  if (f.type === 'S' && t.trim()) {
    const c = t.trim().replace(/,/g, f.dec ? '.' : '');
    if (!/^[+-]?(\d+\.?\d*|\.\d+)[+-]?$/.test(c.replace(/\s/g, ''))) return 'Data type error: enter numeric data only.';
    const [ip, fp = ''] = c.replace(/[+-]/g, '').split('.');
    if (ip.replace(/^0+/, '').length > f.len - f.dec || fp.length > f.dec) return `Value does not fit the field (${f.len - f.dec} digits and ${f.dec} decimal positions).`;
  }
  const val = parseInput(f, t);
  const cmp = (a, b) => (typeof a === 'number' ? a - b : String(a).trimEnd() < String(b).trimEnd() ? -1 : String(a).trimEnd() > String(b).trimEnd() ? 1 : 0);
  const lit = (a) => (f.type === 'S' ? Number(unq(a)) : unq(a).toUpperCase());
  const values = kwOf(f, 'VALUES');
  if (values && !values.args.some((a) => cmp(val, lit(a)) === 0)) return `Value not valid. Valid values: ${values.args.map(unq).map((x) => (x.trim() ? x : "' '")).join(', ')}.`;
  const range = kwOf(f, 'RANGE');
  if (range && (cmp(val, lit(range.args[0])) < 0 || cmp(val, lit(range.args[1])) > 0)) return `Value outside the valid range ${unq(range.args[0])} to ${unq(range.args[1])}.`;
  const comp = kwOf(f, 'COMP') || kwOf(f, 'CMP');
  if (comp) {
    const c = cmp(val, lit(comp.args[1]));
    const ok = { EQ: c === 0, NE: c !== 0, LT: c < 0, LE: c <= 0, GT: c > 0, GE: c >= 0, NL: c >= 0, NG: c <= 0 }[comp.args[0].toUpperCase()];
    if (!ok) return `Value not valid: must be ${comp.args[0].toUpperCase()} ${unq(comp.args[1])}.`;
  }
  return null;
}

// ---------- Het 5250-scherm van een programma ----------

export class DisplayFilePanel extends Panel {
  constructor() {
    super();
    this.ws = null;
    this.readFmt = null;
    this.done = null;
    this.errField = null;
    this.errText = null;
  }

  get fn() { return 'PGM-' + (this.pgm || ''); }

  // Een nieuw scherm: het programma wacht op invoer
  show(ws, readFmt, done) {
    this.ws = ws;
    this.readFmt = readFmt;
    this.done = done;
    this.v = {};
    this.errField = null;
    this.errText = null;
  }

  ctx() {
    const s = this.s;
    return { now: () => s.sys.now(), user: s.job?.user || '', sysName: s.sys.name, date: s.sys.fmtDate(), datsep: s.sys.state.sysval.QDATSEP };
  }

  // Alle zichtbare velden: [{ f, key, rec, row, line, pos }]
  layout() {
    const ws = this.ws;
    const out = [];
    for (const [ri, rec] of ws.screen.entries()) {
      const fmt = rec.fmt;
      const ctlShown = !fmt.sflctl || kwActive(fmt.kw, 'SFLDSPCTL', rec.inds) || !fmt.kw.some((k) => k.kw === 'SFLDSPCTL');
      if (ctlShown) {
        for (const f of fmt.fields) {
          if (f.use === 'H' || !condOk(f.cond, rec.inds)) continue;
          out.push({ f, key: `r${ri}.${f.name}`, rec, line: f.line, pos: f.pos, vals: rec.vals, inds: rec.inds });
        }
      }
      if (fmt.sflctl && kwActive(fmt.kw, 'SFLDSP', rec.inds)) {
        const sfl = ws.dspf.formats[fmt.sflctl];
        const st = ws.sflState(fmt.sflctl);
        const rrns = [...st.rows.keys()].sort((a, b) => a - b);
        const page = rrns.slice(st.top, st.top + fmt.sflPag);
        page.forEach((rrn, i) => {
          const row = st.rows.get(rrn);
          for (const f of sfl.fields) {
            if (f.use === 'H' || !condOk(f.cond, row.inds)) continue;
            out.push({ f, key: `s${rrn}.${f.name}`, rec, row, rrn, line: f.line + i * sfl.height, pos: f.pos, vals: row.vals, inds: row.inds });
          }
        });
        const end = kwActive(fmt.kw, 'SFLEND', rec.inds);
        if (end || rrns.length > st.top + fmt.sflPag) {
          const more = rrns.length > st.top + fmt.sflPag || !end;
          out.push({ more: more ? 'More...' : 'Bottom', line: sfl.rowLine + fmt.sflPag * sfl.height });
        }
      }
    }
    return out;
  }

  draw(scr) {
    if (!this.ws) return;
    const ctx = this.ctx();
    const readRec = [...this.ws.screen].reverse().find((r) => r.fmt.name === this.readFmt);
    let cursor = null;
    let errmsg = this.errText;
    for (const it of this.layout()) {
      if (it.more) {
        if (it.line <= 24) scr.text(it.line - 1, 79 - it.more.length, it.more, 'w');
        continue;
      }
      const { f } = it;
      const { attr, ds } = attrOf(f, it.inds);
      const text = formatOut(f, it.vals[f.name], ctx);
      const inputable = f.name && (f.use === 'B' || f.use === 'I') && !ds.has('PR') && (it.rec === readRec);
      // ERRMSG: tekst op regel 24 en het veld in omgekeerd beeld
      let err = false;
      for (const k of f.kw) {
        if (k.kw === 'ERRMSG' && condOk(k.cond, it.inds)) { errmsg ??= unq(k.args[0]); err = true; }
      }
      if (this.errField === it.key) err = true;
      if (!inputable) {
        if (!ds.has('ND')) scr.text(it.line - 1, it.pos - 1, text, err ? attr[0] + 'R' : attr);
        continue;
      }
      const initial = f.use === 'I' ? unq(kwOf(f, 'DFT')?.args[0] || '') : text;
      const value = this.v[it.key] ?? initial;
      const lc = (kwOf(f, 'CHECK')?.args || []).map((a) => a.toUpperCase()).includes('LC');
      const fld = scr.field(it.line - 1, it.pos - 1, Math.max(dispWidth(f), f.len), it.key, { value, hidden: ds.has('ND'), upper: !lc && f.type !== 'S', attr: err ? attr[0] + 'R' : attr });
      fld.initial = initial;
      if (err && !cursor) cursor = it.key;
      if (!cursor && ds.has('PC')) cursor = it.key;
    }
    if (errmsg) scr.text(23, 1, errmsg.slice(0, 78), 'w');
    scr.cursor = cursor || scr.fields[0]?.name || null;
  }

  key(k) {
    const s = this.s;
    if (!this.done) return s.msg('The program is not waiting for input.');
    const ws = this.ws;
    const readRec = [...ws.screen].reverse().find((r) => r.fmt.name === this.readFmt);
    const fmt = readRec.fmt;
    const keys = [...ws.dspf.fileKw, ...fmt.kw];
    this.errText = null;
    this.errField = null;
    const scr = s.lastScreen;
    const fieldsOnScreen = scr ? scr.fields : [];

    // Subfile bladeren (door het systeem, zonder het programma)
    if (k === 'ROLLUP' || k === 'ROLLDOWN') {
      const handler = fmt.kw.find((x) => (k === 'ROLLUP' ? /^(ROLLUP|PAGEDOWN)$/ : /^(ROLLDOWN|PAGEUP)$/).test(x.kw) && condOk(x.cond, readRec.inds));
      if (fmt.sflctl && !handler) {
        this.keepSflEdits(fieldsOnScreen);
        const st = ws.sflState(fmt.sflctl);
        const n = st.rows.size;
        if (k === 'ROLLUP') {
          if (st.top + fmt.sflPag >= n) { this.errText = 'Roll up or down past the first or last record in subfile.'; return; }
          st.top += fmt.sflPag;
        } else {
          if (st.top === 0) { this.errText = 'Roll up or down past the first or last record in subfile.'; return; }
          st.top = Math.max(0, st.top - fmt.sflPag);
        }
        return;
      }
      if (!handler) { this.errText = 'Roll key not valid.'; return; }
    }
    const m = /^F(\d+)$/.exec(k);
    let ca = false;
    if (m) {
      const n = String(m[1]).padStart(2, '0');
      const kk = keys.find((x) => (x.kw === 'CA' + n || x.kw === 'CF' + n) && condOk(x.cond, readRec.inds));
      if (!kk) { this.errText = 'Function key not valid.'; return; }
      ca = kk.kw.startsWith('CA');
    } else if (k !== 'ENTER' && k !== 'ROLLUP' && k !== 'ROLLDOWN') {
      this.errText = 'Function key not valid.';
      return;
    }

    // Invoer controleren (niet bij CAnn: dan gaat er geen data terug)
    const values = {};
    const recIdx = ws.screen.indexOf(readRec);
    if (!ca) {
      for (const it of this.layout()) {
        if (it.more || !it.f.name) continue;
        const sf = fieldsOnScreen.find((x) => x.name === it.key);
        if (!sf) continue; // niet invoerbaar
        const typed = this.v[it.key] ?? sf.value;
        const changed = !same(it.f, typed, sf.initial ?? sf.value);
        const mandatory = (kwOf(it.f, 'CHECK')?.args || []).some((a) => /^M[EF]$/i.test(a));
        if (changed || (mandatory && it.rrn === undefined)) {
          const err = validate(it.f, typed);
          if (err) { this.errText = err; this.errField = it.key; return; }
        }
        if (it.rrn === undefined && it.key.startsWith(`r${recIdx}.`)) {
          values[it.f.name] = changed || it.f.use === 'I' ? typed : parseBack(it.f, it.vals[it.f.name]);
        }
      }
      this.keepSflEdits(fieldsOnScreen);
    }
    const done = this.done;
    this.done = null;
    done({ aid: k, values });
  }

  // Wijzigingen in subfilerecords bewaren (en markeren als gewijzigd)
  keepSflEdits(fieldsOnScreen) {
    for (const it of this.layout()) {
      if (it.rrn === undefined || !it.f.name) continue;
      const sf = fieldsOnScreen.find((x) => x.name === it.key);
      if (!sf) continue;
      const typed = this.v[it.key];
      if (typed === undefined || same(it.f, typed, sf.initial ?? sf.value)) continue;
      if (validate(it.f, typed)) continue;
      it.row.vals[it.f.name] = parseInput(it.f, typed);
      it.row.changed = true;
      delete this.v[it.key];
    }
  }
}

// Is een veld gewijzigd? Afsluitende spaties tellen niet (de browser laat ze
// weg); bij getallen ook voorloopspaties niet.
function same(f, a, b) {
  const x = String(a ?? ''), y = String(b ?? '');
  return f.type === 'S' ? x.trim() === y.trim() : x.trimEnd() === y.trimEnd();
}

// Een ongewijzigd veld: de waarde van het programma blijft
function parseBack(f, v) {
  return f.type === 'S' ? String(v ?? 0) : String(v ?? '');
}

export const KEY_INDICATORS = KEY_IND;
