// RPG III (RPG/400): vaste kolommen en de RPG-cyclus.
//
// Specificaties: H (genegeerd), F (bestanden), E (arrays, ook met
// compileertijdgegevens na **), I (externe bestanden: recordindicatoren,
// hernoemen, niveaubreuken L1–L9, veldindicatoren), C (berekeningen met
// indicatoren) en O (uitvoer naar printer of database).
//
// De cyclus: kop- en detailuitvoer → record van het primaire bestand lezen
// (recordindicator, niveaubreuk) → totaalberekeningen → totaaluitvoer →
// overloop → LR? einde : velden overnemen → detailberekeningen → opnieuw.
import { CpfError } from './cl.js';
import { numToChar, editc } from './rpg.js';

const col = (s, a, b = a) => (s.length >= a ? s.slice(a - 1, b) : '');
const ccol = (s, a, b = a) => col(s, a, b).trim().toUpperCase();

class CErr extends Error {
  constructor(id, text, line) {
    super(text);
    this.id = id;
    this.line = line;
  }
}

function rtErr(id, text, status, line) {
  const e = new CpfError(id, text);
  e.status = status;
  e.line = line;
  return e;
}

// Naam van het recordformaat van een extern beschreven bestand
export function formatName(obj) {
  return obj.format || (obj.name.length <= 9 ? obj.name + 'R' : obj.name.slice(0, 9) + 'R');
}

// Drie indicatorposities (N + 2 tekens) vanaf een kolom
function parseInds(line, start, line0) {
  const out = [];
  for (let i = 0; i < 3; i++) {
    const n = col(line, start + i * 3).toUpperCase();
    const ind = ccol(line, start + i * 3 + 1, start + i * 3 + 2);
    if (!ind) {
      if (n === 'N') throw new CErr('QRG5001', 'An indicator is missing after N.', line0);
      continue;
    }
    if (!validInd(ind)) throw new CErr('QRG5002', `Indicator ${ind} is not valid.`, line0);
    out.push({ n: n === 'N', ind });
  }
  return out;
}

export function validInd(ind) {
  return /^(0[1-9]|[1-9][0-9]|LR|L[0-9]|1P|O[A-GV]|OF|MR|H[1-9]|U[1-8]|K[A-Y])$/.test(ind);
}

const CMP = ['EQ', 'NE', 'LT', 'LE', 'GT', 'GE'];

function splitOp(op) {
  const m = /^(IF|DOW|DOU|AND|OR|WH|CAS|CAB)(EQ|NE|LT|LE|GT|GE)?$/.exec(op);
  if (m && (m[2] || m[1] === 'CAS' || m[1] === 'CAB')) return { base: m[1], xx: m[2] || '' };
  return { base: op, xx: '' };
}

// ---------- Operanden ----------

// Een factor zoals hij in de bron staat → beschrijving
export function parseFactor(raw, line) {
  const t = raw.trim();
  if (!t) return null;
  if (t.startsWith("'")) {
    let v = '', i = 1;
    for (;;) {
      if (i >= t.length) throw new CErr('QRG5011', 'A character literal is not ended.', line);
      if (t[i] === "'") {
        if (t[i + 1] === "'") { v += "'"; i += 2; continue; }
        i++;
        break;
      }
      v += t[i++];
    }
    const rest = t.slice(i).trim();
    return { k: 'lit', v, extra: rest.startsWith(':') ? parseFactor(rest.slice(1), line) : null };
  }
  const colon = t.indexOf(':');
  if (colon > 0) {
    const base = parseFactor(t.slice(0, colon), line);
    base.extra = parseFactor(t.slice(colon + 1), line);
    return base;
  }
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) {
    const digits = t.replace(/[+-]/, '');
    const scale = digits.includes('.') ? digits.split('.')[1].length : 0;
    return { k: 'num', v: Number(t), len: Math.max(1, digits.replace('.', '').length), scale };
  }
  const T = t.toUpperCase();
  if (T.startsWith('*ALL')) {
    const q = parseFactor(t.slice(4), line);
    return { k: 'fig', v: 'ALL', ch: q?.v ?? ' ' };
  }
  if (/^\*IN,/.test(T)) return { k: 'indarr', idx: parseFactor(T.slice(4), line) };
  if (/^\*IN[A-Z0-9]{2}$/.test(T)) return { k: 'ind', ind: T.slice(3) };
  if (T.startsWith('*')) {
    const w = T.slice(1);
    if (['BLANK', 'BLANKS'].includes(w)) return { k: 'fig', v: 'BLANK' };
    if (['ZERO', 'ZEROS'].includes(w)) return { k: 'fig', v: 'ZERO' };
    if (w === 'ON') return { k: 'lit', v: '1' };
    if (w === 'OFF') return { k: 'lit', v: '0' };
    if (w === 'HIVAL' || w === 'LOVAL') return { k: 'fig', v: w };
    if (['DATE', 'YEAR', 'MONTH', 'DAY'].includes(w)) return { k: 'special', v: '*' + w };
    return { k: 'star', v: '*' + w };
  }
  if (['UDATE', 'UDAY', 'UMONTH', 'UYEAR', 'PAGE'].includes(T)) return { k: 'special', v: T };
  const comma = T.indexOf(',');
  if (comma > 0) return { k: 'arr', name: T.slice(0, comma), idx: parseFactor(T.slice(comma + 1), line) };
  if (!/^[A-Z@#$][A-Z0-9@#$_]*$/.test(T)) throw new CErr('QRG5012', `Factor '${t}' is not valid.`, line);
  return { k: 'name', name: T };
}

// ---------- Compileren ----------

export function compileRPG3(lines, opts = {}) {
  const fileInfo = opts.fileInfo || (() => null);
  const errors = [];
  const add = (e) => errors.push({ line: e.line ?? 0, id: e.id || 'QRG5000', text: e.message });
  const prog = {
    files: {}, fields: {}, arrays: {}, recInds: {}, fieldInds: [], ctl: [],
    detail: [], total: [], subrs: {}, output: [], entry: null, klists: {}, primary: null,
  };
  const formats = {}; // recordformaat → bestand

  // Bron en compileertijdgegevens scheiden
  const src = [];
  const ctdata = [];
  let inData = false;
  lines.forEach((l, i) => {
    const s = (typeof l === 'string' ? l : l.data).replace(/\t/g, ' ');
    if (/^\*\*/.test(s)) { inData = true; ctdata.push([]); return; }
    if (inData) ctdata.at(-1).push(s);
    else src.push({ s, line: i });
  });

  const defineField = (name, def, line) => {
    if (name.length > 6) throw new CErr('QRG3202', `Field name ${name} is longer than 6 characters.`, line);
    const old = prog.fields[name];
    if (old) {
      if (def.type !== old.type || def.len !== old.len || (def.scale ?? null) !== (old.scale ?? null)) {
        throw new CErr('QRG3205', `Field ${name} is defined more than once with different attributes.`, line);
      }
      return old;
    }
    prog.fields[name] = { ...def, line };
    return prog.fields[name];
  };

  const extDef = (fd) => {
    switch (fd.type) {
      case 'DECIMAL': case 'INTEGER': return { type: 'num', len: fd.len, scale: fd.scale || 0 };
      default: return { type: 'char', len: fd.len || 10 };
    }
  };

  let order = 0;
  const ORDER = { H: 0, F: 1, E: 2, L: 3, I: 4, C: 5, O: 6 };
  const cLines = [];
  let curFormat = null;
  let curOut = null;
  let lastF = null;
  const renames = {}; // bestand → { extern: intern }
  const ctlOf = {};
  const indOf = {};

  for (const { s, line } of src) {
    if (!s.trim()) continue;
    const spec = col(s, 6).toUpperCase();
    if (col(s, 7) === '*') continue;
    if (!spec.trim()) continue;
    try {
      if (!(spec in ORDER)) throw new CErr('QRG5003', `Specification type ${spec} in position 6 is not valid.`, line);
      if (ORDER[spec] < order) throw new CErr('QRG5004', `${spec} specification is out of sequence (order is H F E L I C O).`, line);
      order = ORDER[spec];
      switch (spec) {
        case 'H': case 'L': break;
        case 'F': parseF(s, line); break;
        case 'E': parseE(s, line); break;
        case 'I': parseI(s, line); break;
        case 'C': cLines.push({ s, line }); break;
        case 'O': parseO(s, line); break;
      }
    } catch (e) {
      if (!(e instanceof CErr)) throw e;
      add(e);
    }
  }

  function parseF(s, line) {
    const name = ccol(s, 7, 14);
    if (!name) {
      if (ccol(s, 53) === 'K') {
        // Vervolgregel: SFILE (subfile) wordt gebruikt, de rest genegeerd
        if (ccol(s, 54, 59) === 'SFILE') {
          if (!lastF || lastF.device !== 'WORKSTN') throw new CErr('QRG2020', 'SFILE is only valid for a WORKSTN file.', line);
          const rec = ccol(s, 60, 67), rrn = ccol(s, 47, 52);
          if (!rec || !rrn) throw new CErr('QRG2021', 'SFILE needs the subfile record name (60-67) and a relative record number field (47-52).', line);
          if (!lastF.dspf.formats[rec]?.sfl) throw new CErr('QRG2022', `Record format ${rec} is not a subfile record (SFL) in ${lastF.name}.`, line);
          if (rrn.length > 6) throw new CErr('QRG3202', `Field name ${rrn} is longer than 6 characters.`, line);
          lastF.sfiles[rec] = rrn;
        }
        return;
      }
      throw new CErr('QRG2001', 'A file name is required in positions 7-14.', line);
    }
    const type = ccol(s, 15), desig = ccol(s, 16), fmt = ccol(s, 19);
    const device = ccol(s, 40, 46);
    const f = {
      name, type, desig, fmt, device, keyed: ccol(s, 31) === 'K', add: ccol(s, 66) === 'A',
      reclen: Number(ccol(s, 24, 27)) || 0, ovf: ccol(s, 33, 34), line,
    };
    if (!['I', 'O', 'U', 'C'].includes(type)) throw new CErr('QRG2002', `File type '${type}' in position 15 is not valid (I, O, U).`, line);
    if (!['DISK', 'PRINTER', 'WORKSTN'].includes(device)) throw new CErr('QRG2004', `Device ${device || '(blank)'} is not supported; use DISK, PRINTER or WORKSTN.`, line);
    if ((type === 'C') !== (device === 'WORKSTN')) throw new CErr('QRG2003', 'A WORKSTN file must be a combined file (C in position 15), and only WORKSTN files can be combined.', line);
    if (prog.files[name]) throw new CErr('QRG2005', `File ${name} is defined more than once.`, line);
    lastF = f;
    if (device === 'WORKSTN') {
      if (fmt !== 'E' || desig !== 'F') throw new CErr('QRG2023', 'A WORKSTN file must be full procedural (F in position 16) and externally described (E in position 19).', line);
      const info = fileInfo(name);
      if (!info) throw new CErr('QRG2012', `Display file ${name} is not found in the library list; create it first with CRTDSPF.`, line);
      if (info.attr !== 'DSPF') throw new CErr('QRG2024', `File ${name} is not a display file.`, line);
      f.dspf = info.dspf;
      f.sfiles = {};
      for (const r of Object.keys(info.dspf.formats)) formats[r] = name;
    } else if (device === 'PRINTER') {
      if (type !== 'O' || fmt !== 'F') throw new CErr('QRG2006', 'A PRINTER file must be an output file (O) and program described (F).', line);
      f.reclen ||= 132;
      if (f.ovf && !/^O[A-GFV]$/.test(f.ovf)) throw new CErr('QRG2007', `Overflow indicator ${f.ovf} is not valid (OA-OG, OF, OV).`, line);
    } else {
      if (fmt !== 'E') throw new CErr('QRG2008', `Program-described DISK files are not supported; put E in position 19 for file ${name}.`, line);
      if (type !== 'O' && !['P', 'F'].includes(desig)) {
        if (desig === 'S') throw new CErr('QRG2009', 'Secondary files (matching records) are not supported in this simulation.', line);
        throw new CErr('QRG2010', `File designation '${desig}' in position 16 is not valid (P or F).`, line);
      }
      if (desig === 'P') {
        if (prog.primary) throw new CErr('QRG2011', 'Only one primary file is allowed.', line);
        prog.primary = name;
      }
      const info = fileInfo(name);
      if (!info) throw new CErr('QRG2012', `File ${name} is not found in the library list.`, line);
      if (info.src) throw new CErr('QRG2013', `File ${name} is a source file.`, line);
      if (info.attr === 'DSPF') throw new CErr('QRG2013', `File ${name} is a display file; use WORKSTN in positions 40-46.`, line);
      f.fields = info.fields;
      f.keys = info.keys || [];
      if (f.keyed && !f.keys.length) throw new CErr('QRG2014', `File ${name} has no key fields; remove K from position 31.`, line);
      f.format = formatName(info);
      formats[f.format] = name;
    }
    prog.files[name] = f;
  }

  function parseE(s, line) {
    const name = ccol(s, 27, 32);
    if (!name) throw new CErr('QRG3001', 'An array name is required in positions 27-32.', line);
    const perRec = Number(ccol(s, 33, 35)) || 0;
    const entries = Number(ccol(s, 36, 39));
    const len = Number(ccol(s, 40, 42));
    const decRaw = ccol(s, 44);
    if (!entries || !len) throw new CErr('QRG3002', `Array ${name} needs the number of entries (36-39) and the entry length (40-42).`, line);
    const def = decRaw === '' ? { type: 'char', len } : { type: 'num', len, scale: Number(decRaw) };
    if (ccol(s, 11, 18)) throw new CErr('QRG3003', 'Pre-runtime arrays from a file are not supported in this simulation.', line);
    if (name.length > 6) throw new CErr('QRG3202', `Array name ${name} is longer than 6 characters.`, line);
    prog.arrays[name] = { ...def, dim: entries, perRec, line, ctIndex: perRec ? Object.values(prog.arrays).filter((a) => a.perRec).length : -1 };
  }

  function parseI(s, line) {
    const name = ccol(s, 7, 14);
    if (name) {
      if (ccol(s, 19, 20) === 'DS' || ccol(s, 18) === 'D') throw new CErr('QRG4001', 'Data structures are not supported in this simulation.', line);
      const file = formats[name] || (prog.files[name]?.format && name);
      if (!file) {
        if (prog.files[name]) throw new CErr('QRG4002', `Use the record format name ${prog.files[name].format} on input specifications for file ${name}.`, line);
        throw new CErr('QRG4003', `Record format ${name} is not found in the files of this program.`, line);
      }
      curFormat = formats[name] ? name : prog.files[name].format;
      const ind = ccol(s, 19, 20);
      if (ind) {
        if (!/^(0[1-9]|[1-9][0-9])$/.test(ind)) throw new CErr('QRG4004', `Record identifying indicator ${ind} is not valid (01-99).`, line);
        indOf[formats[curFormat]] = ind;
      }
      return;
    }
    if (!curFormat) throw new CErr('QRG4005', 'A field line must follow a record format line.', line);
    const file = formats[curFormat];
    const ext = ccol(s, 21, 30);
    const fname = ccol(s, 49, 54) || ext;
    const f = prog.files[file];
    if (!f.fields.some((x) => x.name === ext)) throw new CErr('QRG4006', `Field ${ext} is not in record format ${curFormat}.`, line);
    (renames[file] ||= {})[ext] = fname;
    const lvl = ccol(s, 59, 60);
    if (lvl) {
      if (!/^L[1-9]$/.test(lvl)) throw new CErr('QRG4007', `Control level ${lvl} is not valid (L1-L9).`, line);
      if (file !== prog.primary) throw new CErr('QRG4008', 'Control levels are only allowed on fields of the primary file.', line);
      (ctlOf[lvl] ||= []).push(fname);
    }
    const plus = ccol(s, 65, 66), minus = ccol(s, 67, 68), zero = ccol(s, 69, 70);
    if (plus || minus || zero) {
      for (const i of [plus, minus, zero]) if (i && !validInd(i)) throw new CErr('QRG4009', `Field indicator ${i} is not valid.`, line);
      prog.fieldInds.push({ file, field: fname, plus, minus, zero });
    }
  }

  function parseO(s, line) {
    // AND/OR-regel: extra uitvoerindicatoren voor het vorige record
    const andOr = ccol(s, 14, 16);
    if ((andOr === 'AND' || andOr === 'OR') && !ccol(s, 7, 13)) {
      if (!curOut || curOut.fields.length) throw new CErr('QRG6013', `${andOr} must directly follow a record line.`, line);
      const inds = parseInds(s, 23, line);
      if (andOr === 'OR') curOut.cond.push(inds); else curOut.cond.at(-1).push(...inds);
      return;
    }
    const type = ccol(s, 15);
    if (type) {
      const file = ccol(s, 7, 14) || curOut?.fileName;
      if (!file) throw new CErr('QRG6001', 'A file or record format name is required in positions 7-14.', line);
      const fileName = prog.files[file] ? file : formats[file];
      if (!fileName) throw new CErr('QRG6002', `File ${file} is not defined on a file specification.`, line);
      const f = prog.files[fileName];
      if (f.device === 'WORKSTN') throw new CErr('QRG6014', `Output specifications are not allowed for display file ${fileName}; write its record formats with WRITE or EXFMT.`, line);
      if (!['H', 'D', 'T', 'E'].includes(type)) throw new CErr('QRG6003', `Record type ${type} in position 15 is not valid (H, D, T, E).`, line);
      const addDel = ccol(s, 16, 18);
      const rec = {
        fileName, type, line, cond: [parseInds(s, 23, line)], excpt: ccol(s, 32, 37), fields: [],
        add: addDel === 'ADD', del: addDel === 'DEL',
      };
      if (f.device === 'PRINTER') {
        rec.spaceBefore = Number(ccol(s, 17)) || 0;
        rec.spaceAfter = Number(ccol(s, 18)) || 0;
        rec.skipBefore = Number(ccol(s, 19, 20)) || 0;
        rec.skipAfter = Number(ccol(s, 21, 22)) || 0;
        if (!ccol(s, 17) && !ccol(s, 18) && !ccol(s, 19, 20) && !ccol(s, 21, 22)) rec.spaceAfter = 1;
      } else {
        if (rec.add && f.type === 'I') throw new CErr('QRG6004', `File ${fileName} is an input file; records cannot be added.`, line);
        if (!rec.add && f.type === 'I') throw new CErr('QRG6005', `File ${fileName} is an input file; use U in position 15 to update it.`, line);
        if (rec.add && f.type !== 'O' && !f.add) throw new CErr('QRG6006', `Put A in position 66 of file ${fileName} to add records.`, line);
      }
      prog.output.push(rec);
      curOut = rec;
      return;
    }
    if (!curOut) throw new CErr('QRG6007', 'A field line must follow a record line.', line);
    const name = ccol(s, 32, 37);
    const constRaw = col(s, 45, 70).trim();
    const endRaw = ccol(s, 40, 43);
    const fld = {
      line, inds: parseInds(s, 23, line), name, editc: ccol(s, 38), blankAfter: ccol(s, 39) === 'B',
      end: null, rel: null, constant: null,
    };
    if (endRaw.startsWith('+')) fld.rel = Number(endRaw.slice(1)) || 0;
    else if (endRaw) fld.end = Number(endRaw);
    if (constRaw) {
      const c = parseFactor(constRaw, line);
      if (!c || c.k !== 'lit') throw new CErr('QRG6008', 'A constant or edit word must be between apostrophes.', line);
      fld.constant = c.v;
    }
    if (!name && fld.constant === null) throw new CErr('QRG6009', 'A field name or a constant is required.', line);
    if (fld.editc && !/^[1-4A-DJ-MXYZ]$/.test(fld.editc)) throw new CErr('QRG6010', `Edit code ${fld.editc} is not valid.`, line);
    const pf = prog.files[curOut.fileName];
    if (pf.device === 'PRINTER') {
      if (fld.end === null && fld.rel === null) throw new CErr('QRG6011', 'An end position is required in positions 40-43.', line);
      if (fld.end !== null && (fld.end < 1 || fld.end > pf.reclen)) throw new CErr('QRG6012', `End position ${fld.end} is outside the record length ${pf.reclen}.`, line);
    }
    curOut.fields.push(fld);
  }

  // Velden uit de extern beschreven bestanden
  for (const f of Object.values(prog.files)) {
    if (!f.fields) continue;
    for (const fd of f.fields) {
      const n = renames[f.name]?.[fd.name] || fd.name;
      try {
        if (n.length > 6) throw new CErr('QRG3202', `Field ${n} of file ${f.name} is longer than 6 characters; rename it on an input specification (positions 49-54).`, f.line);
        defineField(n, { ...extDef(fd), file: f.name }, f.line);
      } catch (e) {
        if (!(e instanceof CErr)) throw e;
        add(e);
      }
    }
    f.map = f.fields.map((fd) => renames[f.name]?.[fd.name] || fd.name);
  }
  // Velden uit de schermbestanden, en de RRN-velden van subfiles
  for (const f of Object.values(prog.files)) {
    if (!f.dspf) continue;
    for (const r of Object.values(f.dspf.formats)) {
      for (const fd of r.fields) {
        if (!fd.name) continue;
        try {
          defineField(fd.name, fd.type === 'S' ? { type: 'num', len: fd.len, scale: fd.dec } : { type: 'char', len: fd.len }, f.line);
        } catch (e) {
          if (!(e instanceof CErr)) throw e;
          add(new CErr(e.id, `${e.message.replace(/\.$/, '')} (display file ${f.name}, record ${r.name}).`, f.line));
        }
      }
    }
    for (const rrn of Object.values(f.sfiles)) if (!prog.fields[rrn]) defineField(rrn, { type: 'num', len: 4, scale: 0 }, f.line);
  }
  prog.recInds = indOf;
  prog.ctl = Object.entries(ctlOf).map(([lvl, fields]) => ({ level: Number(lvl[1]), fields })).sort((a, b) => a.level - b.level);
  prog.formats = formats;

  // Compileertijdgegevens in de arrays
  for (const [n, a] of Object.entries(prog.arrays)) {
    if (a.perRec) {
      const data = ctdata[a.ctIndex] || [];
      const vals = [];
      for (const l of data) for (let i = 0; i < a.perRec; i++) {
        const piece = l.substr(i * a.len, a.len);
        if (piece.length) vals.push(piece);
      }
      a.ct = vals.slice(0, a.dim);
    }
    if (prog.fields[n]) add(new CErr('QRG3206', `${n} is defined as a field and as an array.`, a.line));
  }

  compileCalcs(cLines, prog, defineField, add);
  checkProgram(prog, add);
  errors.sort((a, b) => a.line - b.line);
  return { prog, errors };
}

// ---------- Berekeningen ----------

function compileCalcs(cLines, prog, defineField, add) {
  // 1. Regels → opdrachten met voorwaarden
  const ops = [];
  let groups = null;
  let level = '';
  let started = false;
  for (const { s, line } of cLines) {
    try {
      const lvl = ccol(s, 7, 8);
      const inds = parseInds(s, 9, line);
      if (lvl === 'AN') {
        if (!started) throw new CErr('QRG5101', 'AN in positions 7-8 must follow a line with indicators.', line);
        groups.at(-1).push(...inds);
      } else if (lvl === 'OR') {
        if (!started) throw new CErr('QRG5102', 'OR in positions 7-8 must follow a line with indicators.', line);
        groups.push(inds);
      } else {
        if (lvl && !/^(L[0-9]|LR|SR)$/.test(lvl)) throw new CErr('QRG5103', `Control level ${lvl} in positions 7-8 is not valid.`, line);
        groups = [inds];
        level = lvl === 'SR' ? '' : lvl;
        started = true;
      }
      const op = ccol(s, 28, 32);
      if (!op) continue;
      const o = {
        op, line, level, cond: groups.filter((g) => g.length),
        f1: parseFactor(col(s, 18, 27), line), f2: parseFactor(col(s, 33, 42), line),
        res: ccol(s, 43, 48), h: ccol(s, 53) === 'H', p: ccol(s, 53) === 'P',
        hi: ccol(s, 54, 55), lo: ccol(s, 56, 57), eq: ccol(s, 58, 59),
      };
      const len = ccol(s, 49, 51), dec = ccol(s, 52);
      for (const i of [o.hi, o.lo, o.eq]) if (i && !validInd(i)) throw new CErr('QRG5104', `Resulting indicator ${i} is not valid.`, line);
      if (len) {
        if (!o.res) throw new CErr('QRG5105', 'A field length needs a result field.', line);
        if (!/^\d+$/.test(len) || Number(len) < 1 || Number(len) > (dec ? 30 : 256)) throw new CErr('QRG5106', `Field length ${len} is not valid.`, line);
        if (dec && !/^\d$/.test(dec)) throw new CErr('QRG5107', `Decimal positions ${dec} are not valid.`, line);
        if (dec && Number(dec) > Number(len)) throw new CErr('QRG5108', 'Decimal positions are greater than the field length.', line);
        defineField(o.res.split(',')[0], dec ? { type: 'num', len: Number(len), scale: Number(dec) } : { type: 'char', len: Number(len) }, line);
      }
      ops.push(o);
      started = false;
    } catch (e) {
      if (!(e instanceof CErr)) throw e;
      add(e);
    }
  }

  // 2. Indelen in detail, totaal en subroutines
  let section = 'detail';
  let sub = null;
  const lists = { detail: [], total: [] };
  for (const o of ops) {
    if (o.op === 'BEGSR') {
      if (sub) add(new CErr('QRG5110', 'BEGSR inside a subroutine; ENDSR is missing.', o.line));
      const name = o.f1?.name || o.f1?.v;
      if (!name) { add(new CErr('QRG5111', 'BEGSR needs a subroutine name in factor 1.', o.line)); continue; }
      sub = { name, list: [] };
      continue;
    }
    if (o.op === 'ENDSR') {
      if (!sub) { add(new CErr('QRG5112', 'ENDSR without BEGSR.', o.line)); continue; }
      prog.subrs[sub.name] = sub.list;
      sub = null;
      section = 'sr';
      continue;
    }
    if (sub) { sub.list.push(o); continue; }
    if (section === 'sr') { add(new CErr('QRG5113', 'Only subroutines may follow the first subroutine.', o.line)); continue; }
    if (o.level) section = 'total';
    else if (section === 'total' && !['PLIST', 'PARM', 'KLIST', 'KFLD'].includes(o.op)) {
      add(new CErr('QRG5114', 'Detail calculations must come before total calculations.', o.line));
      continue;
    }
    lists[section === 'total' ? 'total' : 'detail'].push(o);
  }
  if (sub) add(new CErr('QRG5115', `ENDSR is missing for subroutine ${sub.name}.`, cLines.at(-1)?.line ?? 0));

  // 3. Structuren omzetten in sprongen
  const flatten = (list) => {
    const code = [];
    const labels = {};
    const stack = [];
    let i = 0;
    const emit = (x) => { code.push(x); return x; };
    const takeTest = (first) => {
      const test = [[{ f1: first.f1, xx: splitOp(first.op).xx, f2: first.f2 }]];
      while (i < list.length) {
        const n = list[i];
        const sp = splitOp(n.op);
        if ((sp.base === 'AND' || sp.base === 'OR') && sp.xx) {
          i++;
          const c = { f1: n.f1, xx: sp.xx, f2: n.f2 };
          if (sp.base === 'AND') test.at(-1).push(c); else test.push([c]);
        } else break;
      }
      return test;
    };
    while (i < list.length) {
      const o = list[i++];
      const sp = splitOp(o.op);
      try {
        switch (sp.base) {
          case 'IF': {
            const x = emit({ k: 'if', o, test: takeTest(o) });
            stack.push({ type: 'IF', x });
            break;
          }
          case 'ELSE': {
            const t = stack.at(-1);
            if (!t || t.type !== 'IF' || t.else) throw new CErr('QRG5120', 'ELSE without IF.', o.line);
            t.jmp = emit({ k: 'jmp' });
            t.x.elseTo = code.length;
            t.else = true;
            break;
          }
          case 'DOW': {
            const x = emit({ k: 'dow', o, test: takeTest(o) });
            stack.push({ type: 'DO', x, start: code.length - 1, brk: [], cont: [] });
            break;
          }
          case 'DOU': {
            const x = emit({ k: 'doustart', o });
            stack.push({ type: 'DO', x, dou: takeTest(o), start: code.length, brk: [], cont: [], o });
            break;
          }
          case 'DO': {
            const x = emit({ k: 'doinit', o });
            const test = emit({ k: 'dotest', o, init: x });
            stack.push({ type: 'DO', x, test, start: code.indexOf(test), brk: [], cont: [], counted: true, o });
            break;
          }
          case 'SELEC':
            stack.push({ type: 'SELEC', ends: [], pendingWh: null });
            break;
          case 'WH': {
            const t = stack.at(-1);
            if (!t || t.type !== 'SELEC') throw new CErr('QRG5121', 'WHxx without SELEC.', o.line);
            if (t.pendingWh) { t.ends.push(emit({ k: 'jmp' })); t.pendingWh.next = code.length; }
            t.pendingWh = emit({ k: 'wh', o, test: takeTest(o) });
            break;
          }
          case 'OTHER': {
            const t = stack.at(-1);
            if (!t || t.type !== 'SELEC') throw new CErr('QRG5122', 'OTHER without SELEC.', o.line);
            if (t.pendingWh) { t.ends.push(emit({ k: 'jmp' })); t.pendingWh.next = code.length; t.pendingWh = null; }
            t.other = true;
            break;
          }
          case 'CAS': {
            let t = stack.at(-1);
            if (!t || t.type !== 'CAS') { t = { type: 'CAS', ends: [] }; stack.push(t); }
            if (!o.res) throw new CErr('QRG5123', 'CASxx needs a subroutine name in the result field.', o.line);
            const x = emit({ k: 'cas', o, test: sp.xx ? takeTest(o) : null, sr: o.res });
            t.ends.push(x);
            x.nextIdx = null;
            if (t.last) t.last.next = code.length - 1;
            t.last = x;
            break;
          }
          case 'END': case 'ENDIF': case 'ENDDO': case 'ENDSL': case 'ENDCS': {
            const t = stack.pop();
            if (!t) throw new CErr('QRG5124', `${o.op} without a matching IF, DO, SELEC or CASxx.`, o.line);
            const want = { ENDIF: 'IF', ENDDO: 'DO', ENDSL: 'SELEC', ENDCS: 'CAS' }[o.op];
            if (want && want !== t.type) throw new CErr('QRG5125', `${o.op} does not match the open ${t.type}.`, o.line);
            if (t.type === 'IF') {
              if (t.jmp) t.jmp.to = code.length;
              if (!t.else) t.x.elseTo = code.length;
              t.x.endTo = code.length;
            } else if (t.type === 'DO') {
              const contAt = code.length;
              if (t.dou) emit({ k: 'douend', test: t.dou, to: t.start, o: t.o });
              else if (t.counted) { emit({ k: 'doincr', o: t.o, by: o.f2, init: t.x }); emit({ k: 'jmp', to: t.start }); }
              else emit({ k: 'jmp', to: t.start });
              for (const c of t.cont) c.to = contAt;
              t.x.endTo = code.length;
              if (t.test) t.test.endTo = code.length;
              for (const b of t.brk) b.to = code.length;
            } else if (t.type === 'SELEC') {
              if (t.pendingWh) t.pendingWh.next = code.length;
              for (const e of t.ends) e.to = code.length;
            } else if (t.type === 'CAS') {
              for (const e of t.ends) e.endTo = code.length;
              if (t.last) t.last.next = code.length;
            }
            break;
          }
          case 'LEAVE':
          case 'ITER': {
            const loop = [...stack].reverse().find((t) => t.type === 'DO');
            if (!loop) throw new CErr('QRG5126', `${o.op} is not inside a DO, DOU or DOW group.`, o.line);
            const j = emit({ k: 'jmp', o });
            (o.op === 'LEAVE' ? loop.brk : loop.cont).push(j);
            break;
          }
          case 'TAG': {
            const n = o.f1?.name;
            if (!n) throw new CErr('QRG5127', 'TAG needs a label in factor 1.', o.line);
            if (labels[n] !== undefined) throw new CErr('QRG5128', `Label ${n} is defined more than once.`, o.line);
            labels[n] = code.length;
            break;
          }
          case 'GOTO':
            emit({ k: 'goto', o, label: o.f2?.name });
            break;
          case 'CAB':
            emit({ k: 'cab', o, xx: sp.xx, label: o.res });
            break;
          case 'AND': case 'OR':
            throw new CErr('QRG5129', `${o.op} must follow IFxx, DOWxx, DOUxx or WHxx.`, o.line);
          case 'PLIST':
          case 'KLIST': {
            const name = o.f1?.name || o.f1?.v;
            const parms = [];
            while (i < list.length && list[i].op === (o.op === 'PLIST' ? 'PARM' : 'KFLD')) {
              const p = list[i++];
              if (!p.res) throw new CErr('QRG5130', `${p.op} needs a result field.`, p.line);
              parms.push(p);
            }
            if (o.op === 'KLIST') prog.klists[name] = parms.map((p) => p.res);
            else if (name === '*ENTRY') {
              if (prog.entry) throw new CErr('QRG5131', '*ENTRY PLIST is defined more than once.', o.line);
              prog.entry = parms.map((p) => p.res);
            } else prog.plists = { ...(prog.plists || {}), [name]: parms };
            break;
          }
          case 'PARM': case 'KFLD':
            throw new CErr('QRG5132', `${o.op} must follow PLIST, KLIST or CALL.`, o.line);
          case 'CALL': {
            const parms = [];
            while (i < list.length && list[i].op === 'PARM') parms.push(list[i++]);
            emit({ k: 'op', o, parms });
            break;
          }
          default:
            emit({ k: 'op', o });
        }
      } catch (e) {
        if (!(e instanceof CErr)) throw e;
        add(e);
      }
    }
    for (const t of stack) add(new CErr('QRG5133', `END is missing for ${t.type}.`, t.x?.o?.line ?? list.at(-1)?.line ?? 0));
    for (const x of code) {
      if ((x.k === 'goto' || x.k === 'cab') && x.label) {
        if (labels[x.label] === undefined) add(new CErr('QRG5134', `Label ${x.label} is not defined by a TAG in the same section.`, x.o.line));
        else x.to = labels[x.label];
      }
    }
    return code;
  };

  prog.detail = flatten(lists.detail);
  prog.total = flatten(lists.total);
  for (const [n, l] of Object.entries(prog.subrs)) prog.subrs[n] = flatten(l);
}

const KNOWN_OPS = new Set(['ADD', 'SUB', 'MULT', 'DIV', 'MVR', 'Z-ADD', 'Z-SUB', 'SQRT', 'XFOOT', 'MOVE', 'MOVEL',
  'CAT', 'SUBST', 'SCAN', 'XLATE', 'CHECK', 'COMP', 'SETON', 'SETOF', 'EXSR', 'RETRN', 'READ', 'READE', 'READP',
  'REDPE', 'CHAIN', 'SETLL', 'SETGT', 'WRITE', 'UPDAT', 'DELET', 'EXCPT', 'EXFMT', 'READC', 'OPEN', 'CLOSE', 'CALL', 'DSPLY', 'TIME',
  'LOKUP', 'SORTA', 'CLEAR', 'RESET', 'TESTN']);

const ARITH = new Set(['ADD', 'SUB', 'MULT', 'DIV', 'MVR', 'Z-ADD', 'Z-SUB', 'SQRT', 'XFOOT']);

function checkProgram(prog, add) {
  const typeOf = (f) => {
    if (!f) return null;
    if (f.k === 'num') return 'num';
    if (f.k === 'lit') return 'char';
    if (f.k === 'special') return 'num';
    if (f.k === 'ind' || f.k === 'indarr') return 'char';
    if (f.k === 'name') return prog.fields[f.name]?.type || prog.arrays[f.name]?.type || null;
    if (f.k === 'arr') return prog.arrays[f.name]?.type || null;
    return null;
  };
  const checkName = (f, o) => {
    if (!f) return;
    if (f.k === 'name' && !prog.fields[f.name] && !prog.arrays[f.name] && !prog.klists[f.name] && !prog.files[f.name] && !prog.formats[f.name]) {
      add(new CErr('QRG7030', `Field ${f.name} is not defined.`, o.line));
    }
    if (f.k === 'arr') {
      if (!prog.arrays[f.name]) add(new CErr('QRG7031', `Array ${f.name} is not defined (E specification).`, o.line));
      checkName(f.idx, o);
    }
    if (f.k === 'indarr') checkName(f.idx, o);
    if (f.extra) checkName(f.extra, o);
  };
  const fileOf = (f, o) => {
    const n = f?.name;
    const file = prog.files[n] ? n : prog.formats[n];
    if (!file) { add(new CErr('QRG7040', `File or record format ${n || '(blank)'} is not defined.`, o.line)); return null; }
    return prog.files[file];
  };
  const resDef = (o) => {
    if (!o.res) return null;
    const base = o.res.split(',')[0];
    if (/^\*IN/.test(o.res)) return { type: 'char', len: 1 };
    const d = prog.fields[base] || prog.arrays[base];
    if (!d) add(new CErr('QRG7030', `Result field ${base} is not defined.`, o.line));
    return d;
  };

  const all = [...prog.detail, ...prog.total, ...Object.values(prog.subrs).flat()];
  for (const x of all) {
    const o = x.o;
    if (!o) continue;
    const base = splitOp(o.op).base;
    for (const c of x.test || []) for (const t of c) { checkName(t.f1, o); checkName(t.f2, o); }
    if (x.k === 'cas' && !prog.subrs[x.sr]) add(new CErr('QRG7050', `Subroutine ${x.sr} is not defined.`, o.line));
    if (x.k !== 'op') continue;
    if (!KNOWN_OPS.has(o.op)) { add(new CErr('QRG5140', `Operation code ${o.op} is not valid or not supported in this simulation.`, o.line)); continue; }
    if (['READ', 'READE', 'READP', 'REDPE', 'CHAIN', 'SETLL', 'SETGT', 'WRITE', 'UPDAT', 'DELET', 'OPEN', 'CLOSE', 'EXFMT', 'READC'].includes(o.op)) {
      const f = fileOf(o.f2, o);
      if (f && f.device === 'WORKSTN') {
        const isFmt = !prog.files[o.f2.name];
        const sfl = isFmt && o.f2.name in f.sfiles;
        if (!['EXFMT', 'WRITE', 'READ', 'READC', 'CHAIN', 'UPDAT', 'OPEN', 'CLOSE'].includes(o.op)) add(new CErr('QRG7041', `${o.op} is not valid for display file ${f.name}.`, o.line));
        else if (['EXFMT', 'WRITE', 'READC', 'CHAIN', 'UPDAT'].includes(o.op) && !isFmt) add(new CErr('QRG7048', `${o.op} needs a record format name of display file ${f.name}.`, o.line));
        else if (['READC', 'CHAIN', 'UPDAT'].includes(o.op) && !sfl) add(new CErr('QRG7049', `${o.op} needs a subfile record named on an SFILE continuation line of ${f.name}.`, o.line));
        if (o.op === 'CHAIN' && !o.f1) add(new CErr('QRG7047', 'CHAIN on a subfile needs the relative record number in factor 1.', o.line));
        if (o.f1) checkName(o.f1, o);
        continue;
      }
      if (f && !['EXFMT', 'READC'].includes(o.op)) {
        if (f.device !== 'DISK' && !['OPEN', 'CLOSE'].includes(o.op)) add(new CErr('QRG7041', `${o.op} is not valid for printer file ${f.name}.`, o.line));
        const input = ['READ', 'READE', 'READP', 'REDPE', 'CHAIN', 'SETLL', 'SETGT'].includes(o.op);
        if (input && f.type === 'O') add(new CErr('QRG7042', `${o.op} is not valid for output file ${f.name}.`, o.line));
        if ((o.op === 'UPDAT' || o.op === 'DELET') && f.type !== 'U') add(new CErr('QRG7043', `${o.op} needs an update file (U in position 15) for ${f.name}.`, o.line));
        if (o.op === 'WRITE' && f.type !== 'O' && !f.add) add(new CErr('QRG7044', `WRITE needs A in position 66 of file ${f.name}.`, o.line));
        if (['CHAIN', 'READE', 'REDPE'].includes(o.op) && !f.keyed) add(new CErr('QRG7045', `${o.op} needs a keyed file (K in position 31) for ${f.name}.`, o.line));
        if (o.op === 'WRITE' || o.op === 'UPDAT') {
          if (prog.files[o.f2.name] && f.fields) add(new CErr('QRG7046', `Use the record format name ${f.format} with ${o.op}, not the file name.`, o.line));
        }
        if (['CHAIN', 'READE', 'REDPE', 'SETLL', 'SETGT'].includes(o.op) && o.op !== 'READE' && o.op !== 'REDPE' && !o.f1) {
          add(new CErr('QRG7047', `${o.op} needs a search argument in factor 1.`, o.line));
        }
      }
      if (o.f1 && o.f1.k === 'name' && !prog.klists[o.f1.name]) checkName(o.f1, o);
      continue;
    }
    checkName(o.f1, o);
    if (!['CALL', 'EXSR', 'EXCPT', 'LOKUP', 'XFOOT', 'SORTA', 'CLEAR', 'RESET'].includes(o.op)) checkName(o.f2, o);
    if (o.op === 'EXSR') {
      const n = o.f2?.name || o.f2?.v;
      if (!prog.subrs[n]) add(new CErr('QRG7050', `Subroutine ${n} is not defined.`, o.line));
      continue;
    }
    if (o.op === 'EXCPT') {
      const n = o.f2?.name || '';
      if (n && !prog.output.some((r) => r.type === 'E' && r.excpt === n)) add(new CErr('QRG7051', `No exception output (E) named ${n}.`, o.line));
      continue;
    }
    if (ARITH.has(o.op)) {
      const r = resDef(o);
      if (r && r.type !== 'num') add(new CErr('QRG7060', `Result field ${o.res} of ${o.op} must be numeric.`, o.line));
      for (const f of [o.f1, o.f2]) {
        const t = typeOf(f);
        if (o.op === 'XFOOT' && f === o.f2) continue;
        if (t === 'char' && f.k !== 'fig') add(new CErr('QRG7061', `Factor of ${o.op} must be numeric.`, o.line));
      }
      if (['Z-ADD', 'Z-SUB', 'SQRT', 'MVR'].includes(o.op) && o.f1) add(new CErr('QRG7062', `Factor 1 must be blank for ${o.op}.`, o.line));
      if (!o.f2 && o.op !== 'MVR') add(new CErr('QRG7063', `Factor 2 is required for ${o.op}.`, o.line));
      continue;
    }
    if (['MOVE', 'MOVEL', 'CAT', 'SUBST', 'SCAN', 'XLATE', 'CHECK', 'TIME', 'CLEAR', 'RESET', 'XFOOT'].includes(o.op)) {
      if (!o.res) add(new CErr('QRG7064', `${o.op} needs a result field.`, o.line));
      else resDef(o);
    }
    if (o.op === 'DSPLY' && o.res) resDef(o);
    if (o.op === 'LOKUP' && !(o.hi || o.lo || o.eq)) add(new CErr('QRG7065', 'LOKUP needs at least one resulting indicator.', o.line));
    if ((o.op === 'SETON' || o.op === 'SETOF') && !(o.hi || o.lo || o.eq)) add(new CErr('QRG7066', `${o.op} needs indicators in positions 54-59.`, o.line));
  }
  for (const r of prog.output) {
    for (const f of r.fields) {
      if (f.name && !['PAGE', 'UDATE', 'UDAY', 'UMONTH', 'UYEAR', '*DATE', '*PLACE'].includes(f.name)
        && !prog.fields[f.name] && !prog.arrays[f.name.split(',')[0]]) {
        add(new CErr('QRG7030', `Output field ${f.name} is not defined.`, f.line));
      }
    }
  }
}

// ---------- Uitvoeren: de cyclus ----------

const round10 = (v) => Number(v.toPrecision(15));

export function* runRPG3(prog, args, env) {
  const name = env.name || 'PGM';
  const fields = new Map();
  const ind = {};
  const pending = [];
  let steps = 0;
  let lastRem = 0;
  let pageNo = 0;

  const fail = (id, text, status, line) => rtErr(id, text, status, line);
  const isOn = (i) => i === 'L0' || ind[i] === '1';
  const setInd = (i, on) => { if (i) ind[i] = on ? '1' : '0'; };

  // ----- Velden -----
  const dft = (d) => (d.type === 'num' ? 0 : ''.padEnd(d.len));
  for (const [n, d] of Object.entries(prog.fields)) fields.set(n, { d, val: dft(d) });
  for (const [n, a] of Object.entries(prog.arrays)) {
    const val = Array.from({ length: a.dim }, (_, i) => {
      if (a.ct && a.ct[i] !== undefined) {
        const piece = a.ct[i];
        if (a.type === 'num') {
          const t = piece.trim();
          const neg = t.endsWith('-') || t.startsWith('-');
          const digits = t.replace(/[^0-9]/g, '') || '0';
          return (neg ? -1 : 1) * Number(digits) / 10 ** a.scale;
        }
        return piece.padEnd(a.len).slice(0, a.len);
      }
      return dft(a);
    });
    fields.set(n, { d: { ...a, isArray: true }, val });
  }

  const fixNum = (d, v, half) => {
    const f = 10 ** (d.scale || 0);
    let n = half ? Math.round(round10(Math.abs(v) * f)) : Math.trunc(round10(Math.abs(v) * f));
    n %= 10 ** d.len; // RPG III kapt hoge cijfers stilletjes af
    const r = (v < 0 ? -n : n) / f;
    return r === 0 ? 0 : r;
  };

  // ----- Operanden -----
  function idxOf(f, line) {
    const i = valueOf(f, line);
    return typeof i === 'number' ? i : Number(String(i).trim());
  }

  function arrEl(f, line) {
    const a = fields.get(f.name);
    const i = idxOf(f.idx, line);
    if (!Number.isInteger(i) || i < 1 || i > a.val.length) {
      throw fail('RPG0121', `Array index ${i} is not valid for ${f.name} (1 to ${a.val.length}).`, 121, line);
    }
    return { a, i: i - 1 };
  }

  function special(v) {
    const d = env.now();
    const dd = String(d.getDate()).padStart(2, '0'), mm = String(d.getMonth() + 1).padStart(2, '0');
    const yy = String(d.getFullYear() % 100).padStart(2, '0'), yyyy = String(d.getFullYear());
    const fmt = env.datfmt || 'DMY';
    const six = fmt === 'YMD' ? yy + mm + dd : fmt === 'MDY' ? mm + dd + yy : dd + mm + yy;
    switch (v) {
      case 'UDATE': return Number(six);
      case '*DATE': return Number(fmt === 'YMD' ? yyyy + mm + dd : fmt === 'MDY' ? mm + dd + yyyy : dd + mm + yyyy);
      case 'UDAY': case '*DAY': return d.getDate();
      case 'UMONTH': case '*MONTH': return d.getMonth() + 1;
      case 'UYEAR': return d.getFullYear() % 100;
      case '*YEAR': return d.getFullYear();
      case 'PAGE': return pageNo;
    }
    return 0;
  }

  // Waarde van een factor (getal of tekst; figuratieve constanten als object)
  function valueOf(f, line) {
    if (!f) return null;
    switch (f.k) {
      case 'num': return f.v;
      case 'lit': return f.v;
      case 'fig': return { fig: f.v, ch: f.ch };
      case 'special': return special(f.v);
      case 'ind': return isOn(f.ind) ? '1' : '0';
      case 'indarr': {
        const i = idxOf(f.idx, line);
        return ind[String(i).padStart(2, '0')] === '1' ? '1' : '0';
      }
      case 'arr': { const { a, i } = arrEl(f, line); return a.val[i]; }
      case 'name': {
        const v = fields.get(f.name);
        if (!v) throw fail('RPG0100', `Field ${f.name} is not defined.`, 100, line);
        if (v.d.isArray) return v.val;
        return v.val;
      }
      default: throw fail('RPG0100', `Factor ${f.v} is not valid here.`, 100, line);
    }
  }

  function defOf(f) {
    if (!f) return null;
    if (f.k === 'name') return fields.get(f.name)?.d || null;
    if (f.k === 'arr') return fields.get(f.name)?.d || null;
    if (f.k === 'num') return { type: 'num', len: f.len, scale: f.scale };
    if (f.k === 'lit') return { type: 'char', len: f.v.length };
    if (f.k === 'special') return { type: 'num', len: f.v === '*DATE' ? 8 : f.v === 'PAGE' ? 4 : f.v.includes('YEAR') && f.v.startsWith('*') ? 4 : f.v === 'UDATE' ? 6 : 2, scale: 0 };
    if (f.k === 'ind' || f.k === 'indarr') return { type: 'char', len: 1 };
    return null;
  }

  // Resultaatveld lezen/schrijven (veld, arrayelement of *INxx)
  function resRef(res, line) {
    const T = res.toUpperCase();
    if (/^\*IN[A-Z0-9]{2}$/.test(T)) {
      const i = T.slice(3);
      return { d: { type: 'char', len: 1 }, get: () => (isOn(i) ? '1' : '0'), set: (v) => setInd(i, String(v).trim() === '1') };
    }
    if (T.startsWith('*IN,')) {
      const idx = parseFactor(T.slice(4), line);
      return { d: { type: 'char', len: 1 }, get: () => valueOf({ k: 'indarr', idx }, line), set: (v) => setInd(String(idxOf(idx, line)).padStart(2, '0'), String(v).trim() === '1') };
    }
    const comma = T.indexOf(',');
    if (comma > 0) {
      const f = { k: 'arr', name: T.slice(0, comma), idx: parseFactor(T.slice(comma + 1), line) };
      const a = fields.get(f.name);
      return { d: a.d, get: () => { const { a: x, i } = arrEl(f, line); return x.val[i]; }, set: (v) => { const { a: x, i } = arrEl(f, line); x.val[i] = v; } };
    }
    const v = fields.get(T);
    if (!v) throw fail('RPG0100', `Result field ${T} is not defined.`, 100, line);
    if (v.d.isArray) return { d: v.d, array: true, get: () => v.val, set: (x) => { v.val = v.val.map(() => x); } };
    return { d: v.d, get: () => v.val, set: (x) => { v.val = x; } };
  }

  const resolveFig = (v, d) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    switch (v.fig) {
      case 'BLANK': return d.type === 'num' ? 0 : ''.padEnd(d.len);
      case 'ZERO': return d.type === 'num' ? 0 : '0'.repeat(d.len);
      case 'HIVAL': return d.type === 'num' ? (10 ** d.len - 1) / 10 ** (d.scale || 0) : '￿'.repeat(d.len);
      case 'LOVAL': return d.type === 'num' ? -(10 ** d.len - 1) / 10 ** (d.scale || 0) : ''.padEnd(d.len, '\u0000');
      case 'ALL': return d.type === 'num' ? Number(v.ch.repeat(d.len).slice(0, d.len).replace(/\D/g, '0')) / 10 ** (d.scale || 0) : v.ch.repeat(d.len).slice(0, d.len);
    }
    return v;
  };

  // Digits van een getal zoals ze in een zoned veld staan
  const digitsOf = (v, d) => String(Math.round(Math.abs(v) * 10 ** (d.scale || 0))).padStart(d.len, '0').slice(-d.len);

  function compare(a, b, da, db, line) {
    if (a && typeof a === 'object' && !Array.isArray(a)) a = resolveFig(a, db || da || { type: typeof b === 'number' ? 'num' : 'char', len: String(b ?? '').length || 1 });
    if (b && typeof b === 'object' && !Array.isArray(b)) b = resolveFig(b, da || db || { type: typeof a === 'number' ? 'num' : 'char', len: String(a ?? '').length || 1 });
    if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
    if ((typeof a === 'number') !== (typeof b === 'number')) throw fail('RPG0100', 'A character and a numeric value cannot be compared.', 100, line);
    // Tekst: de kortste wordt met spaties aangevuld
    const len = Math.max(a.length, b.length);
    const x = a.padEnd(len), y = b.padEnd(len);
    return x < y ? -1 : x > y ? 1 : 0;
  }

  const relOk = (c, xx) => ({ EQ: c === 0, NE: c !== 0, LT: c < 0, LE: c <= 0, GT: c > 0, GE: c >= 0 }[xx]);

  function test(groups, line) {
    return groups.some((g) => g.every((t) => {
      const c = compare(valueOf(t.f1, line), valueOf(t.f2, line), defOf(t.f1), defOf(t.f2), line);
      return relOk(c, t.xx);
    }));
  }

  const condOk = (o) => {
    if (o.level && !isOn(o.level)) return false;
    if (!o.cond.length) return true;
    return o.cond.some((g) => g.every((c) => (c.n ? !isOn(c.ind) : isOn(c.ind))));
  };

  const setResultInds = (o, v) => {
    if (typeof v === 'number') {
      setInd(o.hi, v > 0);
      setInd(o.lo, v < 0);
      setInd(o.eq, v === 0);
    } else {
      setInd(o.eq, String(v).trim() === '');
    }
  };

  // ----- MOVE en MOVEL -----
  function move(o, left) {
    const r = resRef(o.res, o.line);
    const d = r.d;
    let src = valueOf(o.f2, o.line);
    const sd = defOf(o.f2) || { type: typeof src === 'number' ? 'num' : 'char', len: String(src).length };
    src = resolveFig(src, d);
    const doOne = (cur, s) => {
      const srcStr = typeof s === 'number' ? digitsOf(s, sd.type === 'num' ? sd : d) : String(s);
      const curStr = d.type === 'num' ? digitsOf(cur, d) : cur;
      const L = d.len;
      let out;
      if (srcStr.length >= L) out = left ? srcStr.slice(0, L) : srcStr.slice(-L);
      else if (o.p) out = left ? srcStr + (d.type === 'num' ? '0' : ' ').repeat(L - srcStr.length) : (d.type === 'num' ? '0' : ' ').repeat(L - srcStr.length) + srcStr;
      else out = left ? srcStr + curStr.slice(srcStr.length) : curStr.slice(0, L - srcStr.length) + srcStr;
      if (d.type === 'num') {
        const digits = out.replace(/[^0-9]/g, (ch) => {
          // Letters uit een zoned getal: } J-R betekenen een negatief laatste cijfer
          const i = 'JKLMNOPQR'.indexOf(ch);
          return i >= 0 ? String(i + 1) : ch === '}' ? '0' : '0';
        });
        let n = Number(digits) / 10 ** (d.scale || 0);
        const neg = typeof s === 'number' ? s < 0 && (!left || srcStr.length >= L) : /[J-R}]$/.test(out);
        if (neg) n = -n;
        if (!neg && typeof s === 'number' && cur < 0 && left && srcStr.length < L) n = -n;
        return n === 0 ? 0 : n;
      }
      return out;
    };
    if (r.array) {
      const a = r.get();
      const newVals = a.map((cur) => doOne(cur, src));
      a.splice(0, a.length, ...newVals);
      setResultInds(o, newVals[0]);
    } else {
      const v = doOne(r.get(), src);
      r.set(v);
      setResultInds(o, v);
    }
  }

  // ----- Bestanden -----
  const fstate = {};
  for (const f of Object.values(prog.files)) {
    const st = { def: f, curRow: null, pos: 0, positioned: true, eof: false };
    if (f.device === 'WORKSTN') {
      const io = {
        get: (n) => fields.get(n)?.val,
        set: (n, v) => {
          const x = fields.get(n);
          if (!x) return;
          x.val = x.d.type === 'num' ? fixNum(x.d, typeof v === 'number' ? v : Number(v) || 0, false) : String(v ?? '').padEnd(x.d.len).slice(0, x.d.len);
        },
        ind: (k) => (isOn(k) ? '1' : '0'),
        setInd,
      };
      st.ws = env.openWorkstn(f.name, io, f.sfiles);
      if (!st.ws) throw fail('RPG1216', `Error opening display file ${f.name}: not found in the library list.`, 1216, f.line);
    } else if (f.device === 'DISK') {
      const r = env.openFile(f.name);
      if (!r) throw fail('RPG1216', `Error opening file ${f.name}: not found in the library list.`, 1216, f.line);
      st.obj = r.obj;
      st.keyIdx = (f.keys || []).map((k) => r.obj.fields.findIndex((fd) => fd.name === k));
    } else {
      st.lines = [];
      st.line = 0;
      st.pages = 0;
      st.pageLen = 66;
      st.ovfLine = 60;
    }
    fstate[f.name] = st;
  }

  const cmpKeyVal = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
    const x = String(a ?? '').trimEnd(), y = String(b ?? '').trimEnd();
    return x < y ? -1 : x > y ? 1 : 0;
  };
  const rowKey = (st, row) => st.keyIdx.map((i) => row[i]);
  const cmpKey = (k1, k2) => {
    for (let i = 0; i < Math.min(k1.length, k2.length); i++) {
      const c = cmpKeyVal(k1[i], k2[i]);
      if (c) return c;
    }
    return 0;
  };
  const listOf = (st) => (st.def.keyed
    ? st.obj.rows.map((r, i) => ({ r, i })).sort((a, b) => cmpKey(rowKey(st, a.r), rowKey(st, b.r)) || a.i - b.i).map((x) => x.r)
    : st.obj.rows);

  function loadRow(st, row) {
    st.def.map.forEach((fname, i) => {
      const v = fields.get(fname);
      if (!v) return;
      const val = row[i];
      if (v.d.type === 'num') v.val = typeof val === 'number' ? fixNum(v.d, val, false) : 0;
      else v.val = String(val ?? '').padEnd(v.d.len).slice(0, v.d.len);
    });
    for (const fi of prog.fieldInds) {
      if (fi.file !== st.def.name) continue;
      const v = fields.get(fi.field).val;
      if (typeof v === 'number') {
        setInd(fi.plus, v > 0);
        setInd(fi.minus, v < 0);
        setInd(fi.zero, v === 0);
      } else setInd(fi.zero, v.trim() === '');
    }
  }

  function buildRow(st, only, line) {
    return st.obj.fields.map((fd, i) => {
      const fname = st.def.map[i];
      if (only && !only.has(fname)) return st.curRow ? st.curRow[i] : null;
      const v = fields.get(fname)?.val;
      if (fd.type === 'CHAR') return String(v ?? '').trimEnd();
      if (fd.type === 'DECIMAL' || fd.type === 'INTEGER') {
        if (Math.abs(v) >= 10 ** (fd.len - (fd.scale || 0))) throw fail('RPG1022', `Value for field ${fname} does not fit in the file field.`, 1022, line);
        return v;
      }
      return v;
    });
  }

  function keyOf(f1, st, line) {
    if (!f1) return null;
    if (f1.k === 'name' && prog.klists[f1.name]) return prog.klists[f1.name].map((n) => fields.get(n).val);
    if (f1.k === 'fig') return { fig: f1.v };
    return [valueOf(f1, line)];
  }

  const fileFor = (f2) => fstate[prog.files[f2.name] ? f2.name : prog.formats[f2.name]];

  function fileOp(o) {
    const st = fileFor(o.f2);
    const errInd = o.lo;
    try {
      const L = listOf(st);
      const nextIdx = () => (st.positioned ? st.pos : (st.curRow ? L.indexOf(st.curRow) + 1 : st.pos));
      switch (o.op) {
        case 'READ':
        case 'READE': {
          const key = o.op === 'READE' ? keyOf(o.f1, st, o.line) : null;
          const row = L[nextIdx()];
          const eof = !row || (key && cmpKey(rowKey(st, row), key) !== 0);
          if (eof) { st.curRow = null; st.pos = L.length; st.positioned = true; setInd(o.eq, true); return; }
          st.curRow = row;
          st.positioned = false;
          loadRow(st, row);
          setInd(o.eq, false);
          return;
        }
        case 'READP':
        case 'REDPE': {
          const key = o.op === 'REDPE' ? keyOf(o.f1, st, o.line) : null;
          const i = (st.positioned ? st.pos : (st.curRow ? L.indexOf(st.curRow) : st.pos)) - 1;
          const row = i >= 0 ? L[i] : null;
          const bof = !row || (key && cmpKey(rowKey(st, row), key) !== 0);
          if (bof) { st.curRow = null; st.pos = 0; st.positioned = true; setInd(o.eq, true); return; }
          st.curRow = row;
          st.positioned = false;
          loadRow(st, row);
          setInd(o.eq, false);
          return;
        }
        case 'CHAIN': {
          const key = keyOf(o.f1, st, o.line);
          const row = L.find((r) => cmpKey(rowKey(st, r), key) === 0);
          setInd(o.hi, !row);
          if (row) { st.curRow = row; st.positioned = false; loadRow(st, row); } else st.curRow = null;
          return;
        }
        case 'SETLL':
        case 'SETGT': {
          const key = keyOf(o.f1, st, o.line);
          let i;
          if (key && key.fig) i = key.fig === 'LOVAL' ? 0 : L.length;
          else {
            i = 0;
            const gt = o.op === 'SETGT';
            while (i < L.length && (gt ? cmpKey(rowKey(st, L[i]), key) <= 0 : cmpKey(rowKey(st, L[i]), key) < 0)) i++;
            if (o.op === 'SETLL') setInd(o.eq, i < L.length && cmpKey(rowKey(st, L[i]), key) === 0);
          }
          setInd(o.hi, i >= L.length);
          st.pos = i;
          st.positioned = true;
          st.curRow = null;
          return;
        }
        case 'WRITE': {
          const row = buildRow(st, null, o.line);
          if (st.keyIdx.length && st.obj.rows.some((r) => cmpKey(rowKey(st, r), rowKey(st, row)) === 0)) {
            throw fail('RPG1021', `Duplicate key on WRITE to file ${st.def.name}.`, 1021, o.line);
          }
          st.obj.rows.push(row);
          env.changed?.();
          return;
        }
        case 'UPDAT': {
          if (!st.curRow || !st.obj.rows.includes(st.curRow)) throw fail('RPG1221', `UPDAT on file ${st.def.name} without a prior successful READ or CHAIN.`, 1221, o.line);
          const row = buildRow(st, null, o.line);
          row.forEach((v, i) => { st.curRow[i] = v; });
          env.changed?.();
          return;
        }
        case 'DELET': {
          let row = st.curRow;
          if (o.f1) {
            const key = keyOf(o.f1, st, o.line);
            row = L.find((r) => cmpKey(rowKey(st, r), key) === 0);
            setInd(o.hi, !row);
            if (!row) return;
          }
          if (!row || !st.obj.rows.includes(row)) throw fail('RPG1221', `DELET on file ${st.def.name} without a prior successful READ or CHAIN.`, 1221, o.line);
          const idx = L.indexOf(row);
          st.obj.rows.splice(st.obj.rows.indexOf(row), 1);
          st.curRow = null;
          st.pos = idx;
          st.positioned = true;
          env.changed?.();
          return;
        }
        default: return; // OPEN, CLOSE
      }
    } catch (e) {
      if (e instanceof CpfError && errInd) { setInd(errInd, true); env.joblog?.(e); return; }
      throw e;
    }
  }

  // ----- Uitvoer (O-specs) -----
  function formatField(fl, rec, line) {
    if (!fl.name) return fl.constant;
    let v, d;
    if (['PAGE', 'UDATE', 'UDAY', 'UMONTH', 'UYEAR', '*DATE'].includes(fl.name)) {
      if (fl.name === 'PAGE') pageNo++;
      v = special(fl.name);
      d = defOf({ k: 'special', v: fl.name });
    } else if (fl.name.includes(',')) {
      const [an, ix] = fl.name.split(',');
      const { a, i } = arrEl({ name: an, idx: parseFactor(ix, line) }, line);
      v = a.val[i];
      d = a.d;
    } else {
      const f = fields.get(fl.name);
      if (f.d.isArray) {
        // Een hele array: alle elementen achter elkaar
        return f.val.map((x) => (typeof x === 'number' ? (fl.editc ? editc(x, fl.editc, f.d.len, f.d.scale || 0) : digitsOf(x, f.d)) : x)).join('');
      }
      v = f.val;
      d = f.d;
    }
    if (typeof v === 'number') {
      if (fl.editc === 'Y') {
        // Datum: nn/nn/nn met het datumscheidingsteken van de job
        const dg = digitsOf(v, d);
        const sep = env.datsep || '/';
        return dg.length === 8 ? `${dg.slice(0, 2)}${sep}${dg.slice(2, 4)}${sep}${dg.slice(4)}` : dg.replace(/^(\d{1,2})(\d{2})(\d{2})$/, `$1${sep}$2${sep}$3`);
      }
      if (fl.editc) return editc(v, fl.editc, d.len, d.scale || 0);
      if (fl.constant !== null) return editWord(fl.constant, v, d);
      return digitsOf(v, d);
    }
    return String(v);
  }

  function editWord(word, v, d) {
    const digits = digitsOf(v, d).split('');
    const out = word.split('');
    // Cijferposities (spatie of 0) van rechts naar links vullen
    const slots = [];
    out.forEach((c, i) => { if (c === ' ' || c === '0') slots.push(i); });
    let zeroEnd = word.indexOf('0');
    let di = digits.length - 1;
    for (let k = slots.length - 1; k >= 0; k--) out[slots[k]] = di >= 0 ? digits[di--] : '0';
    // Voorloopnullen (en scheidingstekens ervoor) onderdrukken tot de 0
    const stop = zeroEnd >= 0 ? zeroEnd : out.length - 1;
    for (let i = 0; i < stop; i++) {
      if (/[1-9]/.test(out[i])) break;
      if (/[0,.]/.test(out[i]) || slots.includes(i)) out[i] = ' ';
    }
    if (zeroEnd >= 0 && out[zeroEnd] === '0' && !slots.includes(zeroEnd)) out[zeroEnd] = '0';
    let s = out.join('');
    if (v < 0) s = s.replace(/(CR|-)?\s*$/, (m) => m || '-');
    else s = s.replace(/CR\s*$|-\s*$/, (m) => ' '.repeat(m.length));
    return s;
  }

  // Printer: st.line = aantal regels op de huidige pagina, st.pend = opschuiving
  // die nog moet gebeuren voor de volgende regel (spatie na).
  function emitBlank(st) {
    st.lines.push('');
    st.line++;
  }

  function newPage(st) {
    if (st.lines.length) st.lines.push('');
    st.line = 0;
    st.pend = 0;
    st.pages++;
  }

  function skipTo(st, n) {
    if (st.pages === 0 || n - 1 < st.line) newPage(st);
    while (st.line < n - 1) emitBlank(st);
    st.pend = 0;
  }

  function printLine(st, text, spaceBefore) {
    if (st.pages === 0) newPage(st);
    const adv = (st.pend || 0) + spaceBefore;
    for (let i = 1; i < adv; i++) emitBlank(st);
    st.lines.push(text.trimEnd());
    st.line++;
    if (st.def.ovf && st.line >= st.ovfLine) setInd(st.def.ovf, true);
  }

  function writeRecord(rec) {
    const st = fstate[rec.fileName];
    const f = st.def;
    if (f.device === 'PRINTER') {
      const buf = Array(f.reclen).fill(' ');
      let lastEnd = 0;
      for (const fl of rec.fields) {
        if (!fl.inds.every((c) => (c.n ? !isOn(c.ind) : isOn(c.ind)))) continue;
        const text = formatField(fl, rec, fl.line);
        const end = fl.end ?? lastEnd + (fl.rel || 0) + text.length;
        const start = end - text.length;
        for (let i = 0; i < text.length; i++) if (start + i >= 0 && start + i < buf.length) buf[start + i] = text[i];
        lastEnd = end;
        if (fl.blankAfter && fl.name) {
          const v = fields.get(fl.name);
          if (v) v.val = v.d.isArray ? v.val.map(() => dft(v.d)) : dft(v.d);
        }
      }
      if (rec.skipBefore) skipTo(st, rec.skipBefore);
      printLine(st, buf.join(''), rec.skipBefore ? 0 : rec.spaceBefore);
      st.pend = rec.spaceAfter;
      if (rec.skipAfter) skipTo(st, rec.skipAfter);
      return;
    }
    // Database: toevoegen, verwijderen of bijwerken
    const only = rec.fields.length ? new Set(rec.fields.filter((fl) => fl.name && fl.inds.every((c) => (c.n ? !isOn(c.ind) : isOn(c.ind)))).map((fl) => fl.name)) : null;
    if (rec.add) fileOp({ op: 'WRITE', f2: { name: rec.fileName }, line: rec.line });
    else if (rec.del) fileOp({ op: 'DELET', f2: { name: rec.fileName }, line: rec.line });
    else {
      if (!st.curRow) throw fail('RPG1221', `Update of ${rec.fileName} without a prior successful read.`, 1221, rec.line);
      const row = buildRow(st, only, rec.line);
      row.forEach((v, i) => { st.curRow[i] = v; });
      env.changed?.();
    }
    for (const fl of rec.fields) {
      if (fl.blankAfter && fl.name) { const v = fields.get(fl.name); if (v) v.val = dft(v.d); }
    }
  }

  const indsOk = (list) => list.every((c) => (c.n ? !isOn(c.ind) : isOn(c.ind)));
  const recOk = (rec) => rec.cond.some(indsOk);

  function output(types, extra = null) {
    for (const rec of prog.output) {
      if (!types.includes(rec.type)) continue;
      if (extra && !extra(rec)) continue;
      if (rec.type === 'E') continue;
      if (!recOk(rec)) continue;
      writeRecord(rec);
    }
  }

  // ----- Opdrachten -----
  class Ret {}

  function* exsr(nm, line) {
    const code = prog.subrs[nm];
    if (!code) throw fail('RPG0100', `Subroutine ${nm} is not defined.`, 100, line);
    yield* runCode(code);
  }

  function* runCode(code) {
    let pc = 0;
    while (pc < code.length) {
      if (++steps > 1000000) {
        throw fail('RPG9999', prog.primary ? 'Program ended: too many operations (endless loop?).'
          : 'Program ended: the RPG cycle keeps repeating. Set on LR (SETON LR) to end the program.', 9999, code[pc].o?.line);
      }
      const x = code[pc];
      const o = x.o;
      switch (x.k) {
        case 'jmp': pc = x.to; continue;
        case 'goto':
          if (!condOk(o)) { pc++; continue; }
          pc = x.to;
          continue;
        case 'cab': {
          if (!condOk(o)) { pc++; continue; }
          const c = compare(valueOf(o.f1, o.line), valueOf(o.f2, o.line), defOf(o.f1), defOf(o.f2), o.line);
          setInd(o.hi, c > 0); setInd(o.lo, c < 0); setInd(o.eq, c === 0);
          pc = (!x.xx || relOk(c, x.xx)) && x.to !== undefined ? x.to : pc + 1;
          continue;
        }
        case 'if':
          if (!condOk(o)) { pc = x.endTo; continue; }
          pc = test(x.test, o.line) ? pc + 1 : x.elseTo;
          continue;
        case 'dow':
          if (!condOk(o) || !test(x.test, o.line)) { pc = x.endTo; continue; }
          pc++;
          continue;
        case 'doustart':
          pc = condOk(o) ? pc + 1 : x.endTo;
          continue;
        case 'douend':
          pc = test(x.test, o.line) ? pc + 1 : x.to;
          continue;
        case 'doinit': {
          if (!condOk(o)) { pc = x.endTo; continue; }
          const start = o.f1 ? valueOf(o.f1, o.line) : 1;
          x.limit = o.f2 ? valueOf(o.f2, o.line) : 1;
          if (o.res) resRef(o.res, o.line).set(start);
          else x.counter = start;
          pc++;
          continue;
        }
        case 'dotest': {
          const cur = o.res ? resRef(o.res, o.line).get() : x.init.counter;
          pc = cur > x.init.limit ? x.endTo : pc + 1;
          continue;
        }
        case 'doincr': {
          const by = x.by ? valueOf(x.by, o.line) : 1;
          if (o.res) { const r = resRef(o.res, o.line); r.set(fixNum(r.d, r.get() + by, false)); } else x.init.counter += by;
          pc++;
          continue;
        }
        case 'wh':
          pc = test(x.test, o.line) ? pc + 1 : x.next;
          continue;
        case 'cas': {
          if (condOk(o) && (!x.test || test(x.test, o.line))) {
            yield* exsr(x.sr, o.line);
            pc = x.endTo;
          } else pc++;
          continue;
        }
        case 'op':
          if (condOk(o)) yield* execOp(o, x);
          pc++;
          continue;
      }
      pc++;
    }
  }

  function arith(o, fn) {
    const r = resRef(o.res, o.line);
    const a = o.f1 ? resolveFig(valueOf(o.f1, o.line), r.d) : r.get();
    const b = resolveFig(valueOf(o.f2, o.line), r.d);
    if (typeof a !== 'number' || typeof b !== 'number') throw fail('RPG0100', `${o.op} needs numeric values.`, 100, o.line);
    const v = fixNum(r.d, fn(a, b), o.h);
    r.set(v);
    setResultInds(o, v);
    return { a, b, v };
  }

  // Schermbestanden: WRITE, READ, EXFMT, READC, CHAIN en UPDAT
  function* wsOp(o) {
    const st = fileFor(o.f2);
    const ws = st.ws;
    const fmt = prog.files[o.f2.name] ? null : o.f2.name;
    switch (o.op) {
      case 'WRITE': ws.write(fmt); return;
      case 'EXFMT':
      case 'READ': {
        if (o.op === 'EXFMT') ws.write(fmt);
        const readFmt = fmt || [...ws.screen].reverse().find((r) => !r.fmt.sfl)?.fmt.name;
        if (!readFmt) throw fail('RPG1299', `READ of display file ${st.def.name}: no record on the display.`, 1299, o.line);
        if (env.batch) throw fail('RPG1299', 'A display file cannot be used in a batch job.', 1299, o.line);
        if (pending.length) yield { info: pending.splice(0).join('\n') };
        const resp = yield { display: ws, fmt: readFmt };
        ws.applyRead(readFmt, resp);
        return;
      }
      case 'READC': setInd(o.eq, !ws.readc(fmt)); return;
      case 'CHAIN': setInd(o.hi, !ws.chain(fmt, valueOf(o.f1, o.line))); return;
      case 'UPDAT': ws.update(fmt); return;
      default: return;
    }
  }

  function* execOp(o, x) {
    switch (o.op) {
      case 'ADD': arith(o, (a, b) => round10(a + b)); return;
      case 'SUB': arith(o, (a, b) => round10(a - b)); return;
      case 'MULT': arith(o, (a, b) => round10(a * b)); return;
      case 'DIV': {
        const r = resRef(o.res, o.line);
        const a = o.f1 ? valueOf(o.f1, o.line) : r.get();
        const b = valueOf(o.f2, o.line);
        if (b === 0) throw fail('RPG0102', 'Attempt to divide by zero.', 102, o.line);
        const q = fixNum(r.d, a / b, o.h);
        r.set(q);
        lastRem = round10(a - q * b);
        setResultInds(o, q);
        return;
      }
      case 'MVR': {
        const r = resRef(o.res, o.line);
        const v = fixNum(r.d, lastRem, false);
        r.set(v);
        setResultInds(o, v);
        return;
      }
      case 'Z-ADD': arith({ ...o, f1: null }, (a, b) => b); return;
      case 'Z-SUB': arith({ ...o, f1: null }, (a, b) => -b); return;
      case 'SQRT': {
        const r = resRef(o.res, o.line);
        const b = valueOf(o.f2, o.line);
        if (b < 0) throw fail('RPG0101', 'Square root of a negative number.', 101, o.line);
        const v = fixNum(r.d, Math.sqrt(b), o.h);
        r.set(v);
        setResultInds(o, v);
        return;
      }
      case 'XFOOT': {
        const arr = fields.get(o.f2.name).val;
        const r = resRef(o.res, o.line);
        const v = fixNum(r.d, round10(arr.reduce((s, n) => s + n, 0)), o.h);
        r.set(v);
        setResultInds(o, v);
        return;
      }
      case 'MOVE': move(o, false); return;
      case 'MOVEL': move(o, true); return;
      case 'CAT': {
        const r = resRef(o.res, o.line);
        const a = o.f1 ? String(resolveFig(valueOf(o.f1, o.line), r.d)) : r.get();
        const b = String(resolveFig(valueOf(o.f2, o.line), r.d));
        const blanks = o.f2.extra ? Number(valueOf(o.f2.extra, o.line)) : null;
        const joined = blanks === null ? a + b : a.trimEnd() + ' '.repeat(blanks) + b;
        const cur = r.get();
        const out = joined.length >= r.d.len ? joined.slice(0, r.d.len) : joined + (o.p ? ''.padEnd(r.d.len - joined.length) : cur.slice(joined.length));
        r.set(out);
        return;
      }
      case 'SUBST': {
        const r = resRef(o.res, o.line);
        const src = String(valueOf(o.f2, o.line));
        const start = o.f2.extra ? Number(valueOf(o.f2.extra, o.line)) : 1;
        const len = o.f1 ? Number(valueOf(o.f1, o.line)) : src.length - start + 1;
        if (start < 1 || len < 0 || start - 1 + len > src.length) {
          if (o.lo) { setInd(o.lo, true); return; }
          throw fail('RPG0100', `SUBST start ${start} or length ${len} is out of range.`, 100, o.line);
        }
        const piece = src.substr(start - 1, len);
        const cur = r.get();
        r.set(piece.length >= r.d.len ? piece.slice(0, r.d.len) : piece + (o.p ? ''.padEnd(r.d.len - piece.length) : cur.slice(piece.length)));
        return;
      }
      case 'SCAN': {
        let search = String(valueOf(o.f1, o.line));
        if (o.f1.extra) search = search.slice(0, Number(valueOf(o.f1.extra, o.line)));
        const src = String(valueOf(o.f2, o.line));
        const start = o.f2.extra ? Number(valueOf(o.f2.extra, o.line)) : 1;
        const pos = src.indexOf(search, start - 1) + 1;
        if (o.res) {
          const r = resRef(o.res, o.line);
          if (r.array) {
            const out = [];
            let p = src.indexOf(search, start - 1);
            while (p >= 0 && out.length < r.get().length) { out.push(p + 1); p = src.indexOf(search, p + 1); }
            r.get().forEach((_, i) => { r.get()[i] = out[i] || 0; });
          } else r.set(pos);
        }
        setInd(o.eq, pos > 0);
        return;
      }
      case 'XLATE': {
        const r = resRef(o.res, o.line);
        const from = String(valueOf(o.f1, o.line));
        const to = String(valueOf(o.f1.extra, o.line) ?? '');
        const src = String(valueOf(o.f2, o.line));
        const start = o.f2.extra ? Number(valueOf(o.f2.extra, o.line)) : 1;
        const t = src.slice(0, start - 1) + [...src.slice(start - 1)].map((c) => { const i = from.indexOf(c); return i >= 0 && i < to.length ? to[i] : c; }).join('');
        r.set(t.padEnd(r.d.len).slice(0, r.d.len));
        return;
      }
      case 'CHECK': {
        const ok = String(valueOf(o.f1, o.line));
        const src = String(valueOf(o.f2, o.line));
        const start = o.f2.extra ? Number(valueOf(o.f2.extra, o.line)) : 1;
        let pos = 0;
        for (let i = start - 1; i < src.length; i++) if (!ok.includes(src[i])) { pos = i + 1; break; }
        if (o.res) resRef(o.res, o.line).set(pos);
        setInd(o.eq, pos > 0);
        return;
      }
      case 'TESTN': {
        const v = String(resRef(o.res, o.line).get());
        setInd(o.hi, /^\s*\d+$/.test(v) && /^\d+$/.test(v.trim()) && v.trim().length === v.length);
        setInd(o.lo, /^\s+\d+$/.test(v));
        setInd(o.eq, v.trim() === '');
        return;
      }
      case 'COMP': {
        const c = compare(valueOf(o.f1, o.line), valueOf(o.f2, o.line), defOf(o.f1), defOf(o.f2), o.line);
        setInd(o.hi, c > 0); setInd(o.lo, c < 0); setInd(o.eq, c === 0);
        return;
      }
      case 'SETON': for (const i of [o.hi, o.lo, o.eq]) setInd(i, true); return;
      case 'SETOF': for (const i of [o.hi, o.lo, o.eq]) setInd(i, false); return;
      case 'EXSR': yield* exsr(o.f2.name || o.f2.v, o.line); return;
      case 'RETRN': throw new Ret();
      case 'EXFMT':
      case 'READC':
        if (fileFor(o.f2)?.ws) { yield* wsOp(o); return; }
        throw fail('RPG0100', `${o.op} needs a display file.`, 100, o.line);
      case 'READ': case 'READE': case 'READP': case 'REDPE': case 'CHAIN': case 'SETLL': case 'SETGT':
        if (fileFor(o.f2)?.ws) { yield* wsOp(o); return; }
      case 'WRITE': case 'UPDAT': case 'DELET': case 'OPEN': case 'CLOSE':
        if (fileFor(o.f2)?.ws) { yield* wsOp(o); return; }
        fileOp(o);
        return;
      case 'EXCPT': {
        const n = o.f2?.name || '';
        for (const rec of prog.output) {
          if (rec.type !== 'E' || rec.excpt !== n) continue;
          if (!recOk(rec)) continue;
          writeRecord(rec);
        }
        return;
      }
      case 'DSPLY': {
        const msg = o.f1 ? valueOf(o.f1, o.line) : '';
        const text = typeof msg === 'number' ? numToChar(msg) : String(msg).trimEnd();
        if (!o.res) {
          pending.push('DSPLY  ' + text);
          return;
        }
        if (env.batch) throw fail('RPG0333', 'DSPLY with a response is not allowed in a batch job.', 333, o.line);
        const reply = yield { inquiry: [...pending.splice(0), 'DSPLY  ' + text].join('\n') };
        const r = resRef(o.res, o.line);
        if (r.d.type === 'num') {
          const t = String(reply ?? '').trim().replace(',', '.');
          const n = t === '' ? 0 : Number(t);
          if (Number.isNaN(n)) throw fail('RPG0105', `A character representation of a numeric value is in error: '${t}'.`, 105, o.line);
          r.set(fixNum(r.d, n, false));
        } else r.set(String(reply ?? '').padEnd(r.d.len).slice(0, r.d.len));
        return;
      }
      case 'TIME': {
        const r = resRef(o.res, o.line);
        const d = env.now();
        const hms = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join('');
        const date = String(special(r.d.len >= 14 ? '*DATE' : 'UDATE')).padStart(r.d.len >= 14 ? 8 : 6, '0');
        r.set(Number(r.d.len >= 12 ? hms + date : hms));
        return;
      }
      case 'LOKUP': {
        const arrName = o.f2.k === 'arr' ? o.f2.name : o.f2.name;
        const a = fields.get(arrName);
        let start = 0;
        let idxRef = null;
        if (o.f2.k === 'arr') {
          idxRef = o.f2.idx;
          start = Math.max(0, idxOf(o.f2.idx, o.line) - 1);
        }
        const arg = valueOf(o.f1, o.line);
        let found = -1;
        for (let i = start; i < a.val.length; i++) {
          const c = compare(a.val[i], arg, a.d, defOf(o.f1), o.line);
          if ((o.eq && c === 0) || (o.hi && c > 0) || (o.lo && c < 0)) { found = i; break; }
        }
        if (found >= 0) {
          const c = compare(a.val[found], arg, a.d, defOf(o.f1), o.line);
          setInd(o.eq, c === 0); setInd(o.hi, c > 0); setInd(o.lo, c < 0);
          if (idxRef && idxRef.k === 'name') resRef(idxRef.name, o.line).set(found + 1);
        } else {
          setInd(o.eq, false); setInd(o.hi, false); setInd(o.lo, false);
          if (idxRef && idxRef.k === 'name') resRef(idxRef.name, o.line).set(1);
        }
        return;
      }
      case 'SORTA': {
        const a = fields.get(o.f2.name);
        a.val.sort((p, q) => (typeof p === 'number' ? p - q : p < q ? -1 : p > q ? 1 : 0));
        return;
      }
      case 'CLEAR':
      case 'RESET': {
        const r = resRef(o.res, o.line);
        if (r.array) r.set(dft(r.d)); else r.set(dft(r.d));
        return;
      }
      case 'CALL': {
        const pgm = String(valueOf(o.f2, o.line)).trim().toUpperCase();
        const vals = [];
        for (const p of x.parms || []) {
          const r = resRef(p.res, p.line);
          if (p.f2) r.set(resolveFig(valueOf(p.f2, p.line), r.d));
          vals.push(r.get());
        }
        if (pending.length) yield { info: pending.splice(0).join('\n') };
        try {
          if (pgm === 'QCMDEXC') {
            const res = env.exec(String(vals[0] ?? '').trim());
            if (res?.panel) yield { panel: res.panel };
            if (res?.program) yield* res.program;
          } else yield* env.call({ lib: '*LIBL', obj: pgm }, vals);
          setInd(o.lo, false);
        } catch (e) {
          if (e instanceof CpfError && o.lo) { setInd(o.lo, true); env.joblog?.(e); return; }
          throw e;
        }
        return;
      }
    }
    throw fail('RPG0100', `Operation ${o.op} is not supported.`, 100, o.line);
  }

  // ----- De cyclus -----
  (prog.entry || []).forEach((res, i) => {
    if (i >= args.length) return;
    const r = resRef(res, 0);
    let v = args[i];
    if (r.d.type === 'num') {
      if (typeof v !== 'number') v = Number(String(v).trim()) || 0;
      r.set(fixNum(r.d, v, false));
    } else r.set(String(v).padEnd(r.d.len).slice(0, r.d.len));
  });

  setInd('1P', true);
  const primary = prog.primary ? fstate[prog.primary] : null;
  let prevCtl = null;
  let firstRead = true;
  const recInd = prog.recInds;

  try {
    if (prog.subrs['*INZSR']) yield* exsr('*INZSR', 0);
    for (;;) {
      if (++steps > 1000000) {
        throw fail('RPG9999', prog.primary ? 'Program ended: too many cycles.'
          : 'Program ended: the RPG cycle keeps repeating. Set on LR (SETON LR) to end the program.', 9999, 0);
      }
      // 1. Kop- en detailuitvoer
      output(['H', 'D']);
      setInd('1P', false);
      // 2. Indicatoren uit, volgend record lezen
      for (const i of Object.values(recInd)) setInd(i, false);
      for (let l = 1; l <= 9; l++) setInd('L' + l, false);
      let row = null;
      let skipTotals = false;
      if (!isOn('LR') && primary) {
        const L = listOf(primary);
        const i = primary.positioned ? primary.pos : (primary.curRow ? L.indexOf(primary.curRow) + 1 : primary.pos);
        row = L[i] || null;
        if (!row) {
          setInd('LR', true);
          for (let l = 1; l <= 9; l++) setInd('L' + l, true);
          primary.curRow = null;
        } else {
          primary.curRow = row;
          primary.positioned = false;
          if (recInd[primary.def.name]) setInd(recInd[primary.def.name], true);
          // Niveaubreuk: vergelijk de besturingsvelden met het vorige record
          const ctl = prog.ctl.map((c) => c.fields.map((f) => {
            const idx = primary.def.map.indexOf(f);
            const v = row[idx];
            return typeof v === 'string' ? v.trimEnd() : v;
          }));
          if (prevCtl === null) {
            for (const c of prog.ctl) for (let l = 1; l <= c.level; l++) setInd('L' + l, true);
            skipTotals = true;
          } else {
            let top = 0;
            prog.ctl.forEach((c, k) => { if (JSON.stringify(ctl[k]) !== JSON.stringify(prevCtl[k])) top = Math.max(top, c.level); });
            for (let l = 1; l <= top; l++) setInd('L' + l, true);
          }
          prevCtl = ctl;
        }
      }
      if (firstRead && row) skipTotals = true;
      if (row) firstRead = false;
      // 3 en 4. Totaalberekeningen en totaaluitvoer
      if (!skipTotals) {
        yield* runCode(prog.total);
        output(['T']);
      }
      // Overloop: kop- en detailregels met de overloopindicator
      for (const st of Object.values(fstate)) {
        if (st.def.device === 'PRINTER' && st.def.ovf && isOn(st.def.ovf)) {
          output(['H', 'D'], (rec) => rec.fileName === st.def.name && rec.cond.some((g) => g.some((c) => !c.n && c.ind === st.def.ovf)));
          setInd(st.def.ovf, false);
        }
      }
      // 5. LR aan: einde
      if (isOn('LR')) break;
      // 6. Velden van het record overnemen
      if (row) loadRow(primary, row);
      // 7. Detailberekeningen
      yield* runCode(prog.detail);
    }
  } catch (e) {
    if (!(e instanceof Ret)) {
      if (e instanceof CpfError && prog.subrs['*PSSR'] && !e.pssr) {
        e.pssr = true;
        env.joblog?.(e);
        try { yield* exsr('*PSSR', 0); } catch (e2) { if (!(e2 instanceof Ret)) throw e2; }
      } else {
        flushPrinters();
        if (e instanceof CpfError && e.line !== undefined && !e.text.includes('(program ')) {
          e.text = e.message = `${e.text} (program ${name}, statement ${env.seq ? env.seq(e.line) : e.line + 1})`;
        }
        throw e;
      }
    }
  }
  flushPrinters();
  if (pending.length && !env.batch) yield { info: pending.splice(0).join('\n') };
  return [];

  function flushPrinters() {
    for (const st of Object.values(fstate)) {
      if (st.def.device === 'PRINTER' && st.lines.length) {
        env.spool(st.def.name, st.lines.splice(0), name, st.pages);
      }
    }
  }
}
