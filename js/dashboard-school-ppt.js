/* ═══════════════════════════════════════════════════════════
   dashboard-school-ppt.js — NuMAPS School Assessment Report (PowerPoint)

   Admin dashboard, Insights page: "Download school report (PPT)".
   One deck per school or branch, built in the browser with PptxGenJS from
   GET /api/dashboard/school-report, the same student facts and definitions
   every dashboard panel uses, so the deck always matches the screen.

   Slides (layout follows the NuMAPS School Assessment Report template):
     Cover · Executive summary · School assessment overview · Class-wise
     snapshot · Assessment results · Insights: what needs attention · SEAA at
     a glance · Career interest profile · one "at a glance" slide per class ·
     Yearly progress (only with completed students in 2+ academic years) ·
     Recommended solutions: social, emotional, academic, integrated ·
     Summary & next steps.

   Labels for parts, levels, SEAA groups and target standings come from the
   report payload (parameters, bands, seaa_levels, standings), not from here.

   Library: PptxGenJS, self-hosted in js/vendor/ (loaded on first use).

   Exposes NM.downloadSchoolPpt(); js/dashboard-insights.js shows the button.
   ═══════════════════════════════════════════════════════════ */

import { CPI_AREAS } from './engine/cpi.js';

// PptxGenJS 3.12.0 (MIT), served by this app: cdnjs does not host it. The
// bundle also defines window.JSZip, used to re-pack the file below.
const PPTX_SRC = './js/vendor/pptxgen.bundle.js';
const LOGO_SRC = './assets/numind-logo.png';
const LOGO_RATIO = 772 / 250;           // width / height of the logo file
const FONT = 'Calibri';
const TABLE_ROWS = 11;                  // class rows per table slide before it continues on the next

const C = {
  navy: '1E1B4B', ink: '334155', mute: '64748B', faint: '94A3B8', line: 'E2E8F0', card: 'F8FAFC', white: 'FFFFFF',
  teal: '0D9488', tealBg: 'E6F7F4', blue: '2563EB', blueBg: 'EAF2FF', purple: '7C3AED', purpleBg: 'F3EEFF',
  amber: 'D97706', amberBg: 'FFF6E5', pink: 'DB2777', pinkBg: 'FDEDF4', red: 'DC2626', redBg: 'FDECEC',
};
// Colour of each target standing and of each level band (bands in the order the report lists them: best first).
const STANDING_COLOR = { met: [C.teal, C.tealBg], behind: [C.amber, C.amberBg], far_behind: [C.red, C.redBg] };
const BAND_COLORS = [C.teal, C.blue, C.amber];
const W = 13.333, M = 0.45;             // slide width and side margin, inches

const NM = () => window.NM;
const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const pct = (n, d) => (d ? Math.round(n / d * 100) : 0);
const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : (many || one + 's')}`;
const dateText = (iso) => iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const periodText = (p) => p.from ? `${dateText(p.from)} – ${p.to ? dateText(p.to) : 'to date'}` : '—';
const listText = (items) => items.length <= 1 ? (items[0] || '') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
const classesText = (list) => list.map(c => `${c.label} (${fmt(c.count)})`).join(', ');
const chunk = (list, n) => list.reduce((out, x, i) => (i % n ? out[out.length - 1].push(x) : out.push([x]), out), []);
// Whole-number shares of `values` that add up to exactly `to` (largest remainder).
function shares(values, to = 100) {
  const total = values.reduce((a, b) => a + b, 0);
  if (!total) return values.map(() => 0);
  const raw = values.map(v => v / total * to), fl = raw.map(Math.floor);
  let left = to - fl.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - fl[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { fl[i]++; left--; } });
  return fl;
}

/* ── reading the report ─────────────────────────────────────────── */
const supportBand = (r) => r.bands[r.bands.length - 1];
const strongBand = (r) => r.bands[0];
const standingOf = (r, key) => (key && r.standings[key]) || null;
// Share of assessed students in a band, for one part of one profile.
const bandShare = (p, key, band) => { const x = p.results[key]; return x && x.assessed ? pct(x[band], x.assessed) : null; };
// The parts other than SEAA (SEAA is read from its adjustment levels instead).
const coreParts = (r) => r.parameters.filter(x => x.key !== 'seaa');
const seaaNeed = (p) => p.seaa.intervention + p.seaa.critical;
const topArea = (p) => p.seaa.areas.slice().sort((a, b) => b.count - a.count)[0];
// The whole school in the same shape as one class (by_class entry).
const schoolProfile = (r) => Object.assign({}, r.totals, { results: r.results, seaa: r.seaa, careers: r.careers });

/* Recommended actions, most urgent first, for the school (`p` = the school
   profile) or one class. Each: what to do, a suggested owner, and why. */
function actions(r, p, { forClass = false } = {}) {
  const out = [], t = r.totals.target_pct, sup = supportBand(r);
  const remaining = p.in_progress + p.not_started;
  if (p.standing && p.standing !== 'met') {
    const need = Math.max(0, Math.ceil(p.registered * t / 100) - p.completed);
    const lagging = forClass ? [] : r.by_class.filter(c => c.standing === 'far_behind').map(c => c.label);
    out.push({ text: `Get ${plural(need, 'more student')} through the assessment to reach the ${t}% target`
        + (lagging.length ? `; start with ${listText(lagging.slice(0, 3))}${lagging.length > 3 ? ' and others' : ''}.` : '.'),
      owner: 'School coordinator, class teachers', why: `${p.completion_pct}% complete; ${fmt(remaining)} not finished.` });
  } else if (remaining) {
    out.push({ text: `Help the remaining ${plural(remaining, 'student')} finish the assessment.`, owner: 'Class teachers', why: `Target met at ${p.completion_pct}%.` });
  }
  if (p.seaa.critical) {
    out.push({ text: `Start individual support plans for ${plural(p.seaa.critical, `${r.seaa_levels.critical.label.toLowerCase()} student`)}`
        + (forClass || !r.seaa.critical_classes.length ? '.' : ` (${classesText(r.seaa.critical_classes)}).`),
      owner: 'Counsellor, NuMind expert', why: r.seaa_levels.critical.description });
  }
  if (p.seaa.intervention) {
    const a = topArea(p);
    out.push({ text: `Run targeted ${a.title.toLowerCase()} sessions; ${plural(p.seaa.intervention, 'student')} ${p.seaa.intervention === 1 ? 'needs' : 'need'} intervention.`,
      owner: 'Counsellor', why: `${a.title}: ${plural(a.count, 'student')} need support.` });
  }
  const weak = coreParts(r).map(x => ({ x, s: bandShare(p, x.key, sup) })).filter(o => o.s).sort((a, b) => b.s - a.s)[0];
  if (weak) {
    out.push({ text: `Plan small-group work on ${weak.x.label.toLowerCase()}: ${weak.s}% of assessed students are at "${sup}".`,
      owner: 'Class teachers, counsellor', why: `Largest support need among the assessment parts.` });
  }
  if (!forClass && p.careers.length) {
    const covered = new Set(p.careers.map(c => c.label)), quiet = CPI_AREAS.filter(a => !covered.has(a.label)).length;
    out.push({ text: `Run career-guidance sessions built on ${p.careers[0].label}${quiet ? ` and give exposure to the ${plural(quiet, 'domain')} no student leads with` : ''}.`,
      owner: 'Career counsellor', why: `${p.careers[0].label} is the most common top interest.` });
  }
  return out;
}

/* ── libraries + logo ───────────────────────────────────────────── */
const _libs = new Map();
function _script(src, global) {
  if (window[global]) return Promise.resolve(window[global]);
  if (!_libs.has(src)) {
    _libs.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => window[global] ? resolve(window[global]) : reject(new Error('The PowerPoint library did not start. Reload the page and try again.'));
      s.onerror = () => { _libs.delete(src); s.remove(); reject(new Error('Could not load the PowerPoint library. Reload the page and try again.')); };
      document.head.appendChild(s);
    }));
  }
  return _libs.get(src);
}
async function _logo() {
  const r = await fetch(LOGO_SRC);
  if (!r.ok) return null;
  const b = await r.blob();
  return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(b); });
}

/* ── drawing helpers ────────────────────────────────────────────── */
function makeDeck(Pptx, r, logo) {
  const pres = new Pptx();
  pres.layout = 'LAYOUT_WIDE';
  pres.author = 'NuMind MAPS';
  pres.company = 'NuMind';
  pres.title = `NuMAPS School Assessment Report — ${r.school}`;
  pres.theme = { headFontFace: FONT, bodyFontFace: FONT };
  let page = 0, section = null;

  const text = (s, str, o) => s.addText(str, Object.assign({ fontFace: FONT, fontSize: 12, color: C.ink, margin: 0, valign: 'top', isTextBox: true }, o));
  const box = (s, x, y, w, h, fill, line) => s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.12,
    fill: { color: fill || C.card }, line: { color: line || C.line, width: 0.75 } });
  // Sections group the slides in PowerPoint's slide sorter.
  const slide = (sec) => {
    if (sec !== section) { pres.addSection({ title: sec }); section = sec; }
    const s = pres.addSlide({ sectionTitle: sec });
    s.background = { color: C.white };
    page++;
    return s;
  };
  const content = (sec, title, sub) => {
    const s = slide(sec);
    text(s, title, { x: M, y: 0.28, w: 10.2, h: 0.6, fontSize: 28, bold: true, color: C.navy, valign: 'middle' });
    if (sub) text(s, sub, { x: M, y: 0.9, w: 10.2, h: 0.32, fontSize: 11.5, color: C.mute });
    if (logo) s.addImage({ data: logo, x: W - M - 1.9, y: 0.3, w: 1.9, h: 1.9 / LOGO_RATIO });
    text(s, 'NuMind | Nurturing Minds, Achieving Outcomes | School Assessment Report', { x: M, y: 7.08, w: 8, h: 0.25, fontSize: 8, color: C.faint });
    text(s, String(page).padStart(2, '0'), { x: W - M - 0.6, y: 7.08, w: 0.6, h: 0.25, fontSize: 8, color: C.faint, align: 'right' });
    return s;
  };
  // Label over a big number with an optional coloured percentage.
  const kpi = (s, x, y, w, h, label, value, share, color, bg) => {
    box(s, x, y, w, h, bg, bg);
    text(s, label.toUpperCase(), { x: x + 0.2, y: y + 0.14, w: w - 0.4, h: 0.28, fontSize: 9.5, bold: true, color: C.mute, charSpacing: 1 });
    s.addText([{ text: typeof value === 'number' ? fmt(value) : value, options: { fontSize: 26, bold: true, color: C.navy } },
               ...(share == null ? [] : [{ text: `  (${share}%)`, options: { fontSize: 14, bold: true, color } }])],
      { x: x + 0.2, y: y + 0.42, w: w - 0.4, h: 0.55, fontFace: FONT, margin: 0, valign: 'middle', isTextBox: true });
  };
  // Coloured pill with the completion standing (On target, Behind target, …).
  const badge = (s, x, y, w, key, h) => {
    const st = standingOf(r, key), [fg, bg] = STANDING_COLOR[key] || [C.mute, C.card];
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h: h || 0.36, rectRadius: (h || 0.36) / 2, fill: { color: bg }, line: { color: fg, width: 1 } });
    text(s, st ? st.label : 'No target', { x, y, w, h: h || 0.36, fontSize: 11, bold: true, color: fg, align: 'center', valign: 'middle' });
  };
  const heading = (s, str, x, y, w, color) => text(s, str, { x, y, w, h: 0.32, fontSize: 14, bold: true, color: color || C.navy });
  const bullets = (s, items, o) => s.addText(items.map((t, i) => ({ text: t, options: { bullet: { indent: 12 }, breakLine: i < items.length - 1, paraSpaceAfter: (o && o.paraSpaceAfter) || 5 } })),
    Object.assign({ fontFace: FONT, fontSize: 11.5, color: C.ink, margin: 0, valign: 'top', isTextBox: true }, o));
  // Numbered circles with a line of text each.
  const steps = (s, items, x, y, w, gap, color) => items.forEach((t, i) => {
    const yy = y + i * gap;
    s.addShape(pres.shapes.OVAL, { x, y: yy, w: 0.36, h: 0.36, fill: { color }, line: { color } });
    text(s, String(i + 1), { x, y: yy, w: 0.36, h: 0.36, fontSize: 12, bold: true, color: C.white, align: 'center', valign: 'middle' });
    text(s, t, { x: x + 0.5, y: yy - 0.04, w: w - 0.5, h: gap - 0.06, fontSize: 11.5, color: C.navy });
  });
  const chartText = { catAxisLabelFontFace: FONT, valAxisLabelFontFace: FONT, dataLabelFontFace: FONT, legendFontFace: FONT,
    catAxisLabelColor: C.mute, valAxisLabelColor: C.mute, catAxisLabelFontSize: 9, valAxisLabelFontSize: 9, dataLabelFontSize: 9 };
  // Each part as one 100% bar split into the level bands, for one profile.
  const resultsChart = (s, p, x, y, w, h, o) => {
    // Reversed: a bar chart draws its first category at the bottom.
    const parts = r.parameters.filter(x2 => p.results[x2.key]).reverse();
    const labels = parts.map(x2 => `${x2.label} (n = ${fmt(p.results[x2.key].assessed)})`);
    const sh = parts.map(x2 => shares(r.bands.map(b => p.results[x2.key][b])));
    s.addChart(pres.charts.BAR, r.bands.map((name, k) => ({ name, labels, values: sh.map(v => v[k]) })),
      Object.assign({}, chartText, { x, y, w, h, barDir: 'bar', barGrouping: 'stacked', barGapWidthPct: 55,
        chartColors: BAND_COLORS.slice(0, r.bands.length), showValue: true, dataLabelPosition: 'ctr', dataLabelColor: C.white, dataLabelFormatCode: '0"%";;;',
        valAxisMaxVal: 100, valAxisMinVal: 0, valAxisLabelFormatCode: '0"%"', valGridLine: { color: C.line, size: 0.5 }, catGridLine: { style: 'none' },
        showLegend: true, legendPos: 'b', legendFontSize: 9, legendColor: C.mute }, o));
  };
  const cell = (t, o) => ({ text: String(t), options: Object.assign({ fontFace: FONT, fontSize: 10.5, color: C.ink, valign: 'middle', align: 'center' }, o) });
  const headCell = (t, o) => cell(t, Object.assign({ bold: true, color: C.white, fill: { color: C.navy }, fontSize: 10 }, o));
  return { pres, text, box, slide, content, kpi, badge, heading, bullets, steps, chartText, resultsChart, cell, headCell };
}

/* ── cover ──────────────────────────────────────────────────────── */
function slideCover(d, r, logo) {
  const { pres, text, slide } = d;
  const s = slide('Overview');
  if (logo) s.addImage({ data: logo, x: M + 0.1, y: 0.45, w: 2.3, h: 2.3 / LOGO_RATIO });
  text(s, 'NuMAPS SCHOOL ASSESSMENT REPORT', { x: M + 0.1, y: 1.55, w: 9, h: 0.6, fontSize: 30, bold: true, color: C.navy });
  text(s, 'Student Development & Insight Report', { x: M + 0.1, y: 2.15, w: 9, h: 0.35, fontSize: 15, bold: true, italic: true, color: C.purple });
  text(s, 'A consolidated view of student strengths, learning-related abilities, career interests and adjustment needs — designed to help schools make informed decisions and plan meaningful student support.',
    { x: M + 0.1, y: 2.55, w: 8.2, h: 0.6, fontSize: 12, color: C.ink });
  const grouped = !!r.group;
  const classes = r.by_class.map(c => c.label.replace(/^Class /, ''));
  const rows = [
    ['SCHOOL', grouped ? r.group : r.school, C.teal],
    ['BRANCH', grouped ? r.school : 'Not applicable', C.purple],
    ['CLASSES', classes.length ? (r.by_class.every(c => /^Class /.test(c.label)) ? 'Classes ' : '') + listText(classes) : '—', C.teal],
    ['ASSESSMENT PERIOD', `${periodText(r.period)}  (Academic year ${r.year_label})`, C.purple],
    ['STUDENTS ASSESSED', `${fmt(r.totals.completed)} of ${fmt(r.totals.registered)} registered`, C.teal],
  ];
  rows.forEach(([k, v, col], i) => {
    const y = 3.55 + i * 0.52;
    s.addShape(pres.shapes.OVAL, { x: M + 0.12, y: y + 0.08, w: 0.16, h: 0.16, fill: { color: col }, line: { color: col } });
    text(s, k, { x: M + 0.45, y, w: 2.3, h: 0.32, fontSize: 10, bold: true, color: C.mute, valign: 'middle', charSpacing: 1 });
    text(s, v, { x: M + 2.85, y, w: 9.2, h: 0.32, fontSize: 13, bold: true, color: C.navy, valign: 'middle' });
  });
  s.addShape(pres.shapes.RECTANGLE, { x: 0, y: 6.75, w: W, h: 0.75, fill: { color: C.navy }, line: { color: C.navy } });
  text(s, 'UNDERSTANDING STRENGTHS     |     IDENTIFYING NEEDS     |     PLANNING FOR GROWTH',
    { x: 0, y: 6.75, w: W, h: 0.75, fontSize: 11, bold: true, color: C.white, align: 'center', valign: 'middle', charSpacing: 1 });
}

/* ── executive summary ──────────────────────────────────────────── */
function findings(r) {
  const t = r.totals, sa = r.seaa, sup = supportBand(r), str = strongBand(r);
  const cls = r.by_class.filter(c => c.registered).slice().sort((a, b) => b.completion_pct - a.completion_pct);
  const st = standingOf(r, t.standing);
  const out = [`Completion: ${fmt(t.completed)} of ${fmt(t.registered)} students (${t.completion_pct}%) against a ${t.target_pct}% target${st ? ` — ${st.label.toLowerCase()}` : ''}.`];
  if (cls.length > 1) out.push(cls[0].completion_pct === cls[cls.length - 1].completion_pct
    ? `Classes: all ${cls.length} classes are at ${cls[0].completion_pct}% completion.`
    : `Classes: ${cls[0].label} leads at ${cls[0].completion_pct}%; ${cls[cls.length - 1].label} trails at ${cls[cls.length - 1].completion_pct}%.`);
  if (t.completed) {
    const parts = coreParts(r).map(x => ({ x, hi: bandShare(r, x.key, str), lo: bandShare(r, x.key, sup) })).filter(o => o.hi != null);
    const best = parts.slice().sort((a, b) => b.hi - a.hi)[0], worst = parts.slice().sort((a, b) => b.lo - a.lo)[0];
    const need = worst && worst.lo ? `most support needed in ${worst.x.label} (${worst.lo}% at "${sup}")` : '';
    if (best && best.hi) out.push(`Strongest part: ${best.x.label} (${best.hi}% at "${str}")${need ? '; ' + need : ''}.`);
    else if (parts.length) out.push(`No student is at "${str}" in any part yet${need ? '; ' + need : ''}.`);
    if (sa.assessed) {
      const a = topArea(r);
      out.push(`Wellbeing: ${plural(seaaNeed(r), 'student')} (${pct(seaaNeed(r), sa.assessed)}% of assessed) need adjustment support, ${fmt(sa.critical)} ${r.seaa_levels.critical.label.toLowerCase()}`
        + (a && a.count ? `; most often in ${a.title.toLowerCase()}.` : '.'));
    }
    if (r.careers.length) out.push(`Careers: ${r.careers[0].label} is the most common top interest (${pct(r.careers[0].count, t.completed)}% of completed students).`);
  } else {
    out.push('Results appear once students complete the assessment.');
  }
  return out;
}
function slideSummary(d, r) {
  const { text, box, content, kpi, badge, heading, bullets, steps } = d;
  const t = r.totals, sa = r.seaa;
  const s = content('Overview', 'Executive Summary', `${r.group ? `${r.group} — ` : ''}${r.school}   |   Academic year ${r.year_label}`);
  const [fg, bg] = STANDING_COLOR[t.standing] || [C.mute, C.card];
  box(s, M, 1.35, W - 2 * M, 0.6, bg, bg);
  text(s, 'OVERALL STATUS', { x: M + 0.25, y: 1.35, w: 2, h: 0.6, fontSize: 10, bold: true, color: C.mute, valign: 'middle', charSpacing: 1 });
  badge(s, M + 2.2, 1.47, 2.1, t.standing);
  const st = standingOf(r, t.standing);
  text(s, `${t.completion_pct}% of registered students have completed the assessment against a ${t.target_pct}% target.${st ? ' ' + st.description : ''}`,
    { x: M + 4.5, y: 1.35, w: W - 2 * M - 4.7, h: 0.6, fontSize: 12, bold: true, color: fg, valign: 'middle' });
  const kw = (W - 2 * M - 0.45) / 4;
  kpi(s, M, 2.1, kw, 1.05, 'Students registered', t.registered, null, C.navy, C.blueBg);
  kpi(s, M + (kw + 0.15), 2.1, kw, 1.05, 'Assessment completed', t.completed, t.completion_pct, C.teal, C.tealBg);
  kpi(s, M + 2 * (kw + 0.15), 2.1, kw, 1.05, 'Need adjustment support', seaaNeed(r), pct(seaaNeed(r), sa.assessed), C.amber, C.amberBg);
  kpi(s, M + 3 * (kw + 0.15), 2.1, kw, 1.05, r.seaa_levels.critical.label, sa.critical, pct(sa.critical, sa.assessed), C.red, C.pinkBg);
  const lw = 7.2;
  box(s, M, 3.3, lw, 3.6);
  heading(s, 'Key Findings', M + 0.25, 3.45, lw - 0.5);
  bullets(s, findings(r), { x: M + 0.25, y: 3.9, w: lw - 0.5, h: 2.9, fontSize: 12, paraSpaceAfter: 8 });
  const x2 = M + lw + 0.25, w2 = W - M - x2;
  box(s, x2, 3.3, w2, 3.6, C.purpleBg, C.purpleBg);
  heading(s, 'Priority Actions', x2 + 0.25, 3.45, w2 - 0.5, C.purple);
  const top = actions(r, schoolProfile(r)).slice(0, 3);
  if (top.length) steps(s, top.map(a => a.text), x2 + 0.25, 3.98, w2 - 0.5, 0.95, C.purple);
  else text(s, 'No action needed now: completion is on target and no student needs support.', { x: x2 + 0.25, y: 4.0, w: w2 - 0.5, h: 0.8, fontSize: 12, color: C.navy });
}

/* ── school assessment overview ─────────────────────────────────── */
function slideOverview(d, r, school) {
  const { pres, text, box, content, kpi, heading, chartText } = d;
  const t = r.totals;
  const s = content('Overview', 'School Assessment Overview',
    `Reporting period: ${periodText(r.period)}   |   School: ${school}   |   Academic year: ${r.year_label}`);
  const kw = (W - 2 * M - 0.45) / 4;
  kpi(s, M, 1.35, kw, 1.05, 'Total students registered', t.registered, null, C.navy, C.blueBg);
  kpi(s, M + (kw + 0.15), 1.35, kw, 1.05, 'Assessment completed', t.completed, pct(t.completed, t.registered), C.teal, C.tealBg);
  kpi(s, M + 2 * (kw + 0.15), 1.35, kw, 1.05, 'In progress', t.in_progress, pct(t.in_progress, t.registered), C.amber, C.amberBg);
  kpi(s, M + 3 * (kw + 0.15), 1.35, kw, 1.05, 'Not started', t.not_started, pct(t.not_started, t.registered), C.pink, C.pinkBg);

  // Overall completion: doughnut with the rate in the middle.
  box(s, M, 2.6, 4.75, 4.3);
  heading(s, 'Overall Assessment Completion', M + 0.25, 2.75, 4.3);
  s.addChart(pres.charts.DOUGHNUT, [{ name: 'Students', labels: ['Completed', 'In progress', 'Not started'], values: [t.completed, t.in_progress, t.not_started] }],
    Object.assign({}, chartText, { x: M + 0.15, y: 3.15, w: 2.6, h: 2.6, holeSize: 62, chartColors: [C.teal, C.amber, C.pink], showLegend: false,
      showValue: false, showPercent: false, showLabel: false, dataBorder: { pt: 1, color: C.white } }));
  text(s, `${t.completion_pct}%`, { x: M + 0.15, y: 4.05, w: 2.6, h: 0.5, fontSize: 24, bold: true, color: C.navy, align: 'center', valign: 'middle' });
  text(s, 'Completion rate', { x: M + 0.15, y: 4.5, w: 2.6, h: 0.3, fontSize: 9.5, color: C.mute, align: 'center' });
  [['Completed', t.completed, C.teal], ['In progress', t.in_progress, C.amber], ['Not started', t.not_started, C.pink]].forEach(([k, v, col], i) => {
    const y = 3.75 + i * 0.45;
    s.addShape(pres.shapes.RECTANGLE, { x: M + 2.95, y: y + 0.07, w: 0.16, h: 0.16, fill: { color: col }, line: { color: col } });
    text(s, k, { x: M + 3.2, y, w: 1.3, h: 0.3, fontSize: 10.5, color: C.ink, valign: 'middle' });
    text(s, `${fmt(v)} (${pct(v, t.registered)}%)`, { x: M + 3.2, y: y + 0.2, w: 1.4, h: 0.25, fontSize: 10, bold: true, color: C.navy });
  });
  box(s, M + 0.2, 6.05, 4.35, 0.65, C.tealBg, C.tealBg);
  text(s, `${t.completion_pct}% of registered students have completed the assessment (target ${t.target_pct}%).`,
    { x: M + 0.35, y: 6.05, w: 4.1, h: 0.65, fontSize: 10.5, color: C.navy, valign: 'middle' });

  // Class-wise completion: 100% stacked columns.
  const cx = M + 4.95, cw = W - M - cx;
  box(s, cx, 2.6, cw, 4.3);
  heading(s, 'Class-wise Assessment Completion', cx + 0.25, 2.75, cw - 0.5);
  const cls = r.by_class;
  if (!cls.length) { text(s, 'No students registered in this period.', { x: cx + 0.25, y: 3.3, w: cw - 0.5, h: 0.4, fontSize: 11, color: C.mute }); return; }
  // Completed is the class's completion rate as the server rounds it, so the chart matches the tables.
  const sh = cls.map(c => [c.completion_pct, ...shares([c.in_progress, c.not_started], 100 - c.completion_pct)]);
  const labels = cls.map(c => `${c.label} (n = ${fmt(c.registered)})`);
  s.addChart(pres.charts.BAR, ['Completed', 'In progress', 'Not started'].map((name, k) => ({ name, labels, values: sh.map(x => x[k]) })),
    Object.assign({}, chartText, { x: cx + 0.15, y: 3.15, w: cw - 0.3, h: 3.65, barDir: 'col', barGrouping: 'stacked', barGapWidthPct: 60,
      chartColors: [C.teal, C.amber, C.pink], showValue: true, dataLabelPosition: 'ctr', dataLabelColor: C.white, dataLabelFormatCode: '0"%";;;',
      valAxisMaxVal: 100, valAxisMinVal: 0, valAxisLabelFormatCode: '0"%"', valGridLine: { color: C.line, size: 0.5 }, catGridLine: { style: 'none' },
      showLegend: true, legendPos: 'b', legendFontSize: 9, legendColor: C.mute }));
}

/* ── class-wise snapshot (one table; continues on more slides for many classes) ── */
function slideClassSnapshot(d, r) {
  const { pres, text, content, cell, headCell } = d;
  const lv = r.seaa_levels;
  const head = ['Class', 'Registered', 'Completed', 'Completion', 'In progress', 'Not started', lv.intervention.label, lv.critical.label, 'Top career interest', 'Status']
    .map((h, i) => headCell(h, { align: i ? 'center' : 'left' }));
  const colW = [1.45, 1.0, 1.0, 1.05, 1.0, 1.0, 1.25, 0.9, 2.3, 1.48];
  const pages = r.by_class.length ? chunk(r.by_class, TABLE_ROWS) : [[]];
  pages.forEach((rows, pi) => {
    const s = content('Classes', `Class-wise Snapshot${pages.length > 1 ? ` (${pi + 1} of ${pages.length})` : ''}`,
      'Every class at a glance: participation, students needing support and completion status against the target.');
    if (!rows.length) { text(s, 'No students registered in this period.', { x: M, y: 1.6, w: 8, h: 0.4, fontSize: 13, color: C.mute }); return; }
    const body = rows.map((c, i) => {
      const fill = { color: i % 2 ? C.card : C.white };
      const st = standingOf(r, c.standing), [fg, bg] = STANDING_COLOR[c.standing] || [C.mute, C.card];
      return [
        cell(c.label, { fill, bold: true, color: C.navy, align: 'left' }),
        cell(fmt(c.registered), { fill }), cell(fmt(c.completed), { fill }),
        cell(`${c.completion_pct}%`, { fill, bold: true, color: C.navy }),
        cell(fmt(c.in_progress), { fill }), cell(fmt(c.not_started), { fill }),
        cell(fmt(c.seaa.intervention), { fill, color: c.seaa.intervention ? C.amber : C.ink, bold: !!c.seaa.intervention }),
        cell(fmt(c.seaa.critical), { fill: c.seaa.critical ? { color: C.redBg } : fill, color: c.seaa.critical ? C.red : C.ink, bold: !!c.seaa.critical }),
        cell(c.careers[0] ? c.careers[0].label : '—', { fill, fontSize: 9.5 }),
        cell(st ? st.label : '—', { fill: { color: bg }, color: fg, bold: true, fontSize: 9.5 }),
      ];
    });
    s.addTable([head, ...body], { x: M, y: 1.4, w: W - 2 * M, colW, rowH: 0.4, border: { type: 'solid', pt: 0.5, color: C.line }, margin: 0.06 });
    if (pi === pages.length - 1) {
      const y = Math.min(6.55, 1.4 + 0.4 * (rows.length + 1) + 0.25);
      s.addShape(pres.shapes.RECTANGLE, { x: M, y, w: 0.12, h: 0.36, fill: { color: C.purple }, line: { color: C.purple } });
      text(s, `Status compares each class's completion with the ${r.totals.target_pct}% target: `
        + Object.values(r.standings).map(x => `${x.label} — ${x.description.replace(/\.$/, '').toLowerCase()}`).join('; ') + '.',
        { x: M + 0.25, y, w: W - 2 * M - 0.3, h: 0.36, fontSize: 9.5, italic: true, color: C.mute, valign: 'middle' });
    }
  });
}

/* ── assessment results ─────────────────────────────────────────── */
function slideResults(d, r) {
  const { text, box, content, heading, resultsChart, cell, headCell } = d;
  const sup = supportBand(r);
  const s = content('Overview', 'Assessment Results Overview',
    `Level reached in each part by students who completed the assessment: ${listText(r.bands.map(b => `"${b}"`))}.`);
  const lw = 6.6;
  box(s, M, 1.35, lw, 5.55);
  heading(s, 'School-wide Results by Part', M + 0.25, 1.48, lw - 0.5);
  if (!r.totals.completed) { text(s, 'No completed assessments yet.', { x: M + 0.25, y: 2.0, w: lw - 0.5, h: 0.4, fontSize: 12, color: C.mute }); }
  else resultsChart(s, r, M + 0.1, 1.85, lw - 0.2, 4.95);
  // Where the support need sits: share at the support band, per class and part.
  const x2 = M + lw + 0.25, w2 = W - M - x2;
  box(s, x2, 1.35, w2, 5.55);
  heading(s, `"${sup}" by Class`, x2 + 0.25, 1.48, w2 - 0.5);
  text(s, 'Share of assessed students in each class at this level; darker cells need the most attention.', { x: x2 + 0.25, y: 1.8, w: w2 - 0.5, h: 0.3, fontSize: 9.5, color: C.mute });
  const parts = r.parameters, rows = r.by_class.filter(c => c.completed);
  if (!rows.length) { text(s, 'No class has completed assessments yet.', { x: x2 + 0.25, y: 2.3, w: w2 - 0.5, h: 0.4, fontSize: 12, color: C.mute }); return; }
  const shown = rows.slice(0, TABLE_ROWS);
  const vals = shown.map(c => parts.map(x => bandShare(c, x.key, sup)));
  const max = Math.max(1, ...vals.flat().filter(v => v != null));
  // Shade relative to the highest share in this table.
  const shade = (v) => v == null || !v ? C.white : v >= max * 2 / 3 ? C.pinkBg : v >= max / 3 ? C.amberBg : C.card;
  const colW = [1.4, ...parts.map(() => (w2 - 0.5 - 1.4) / parts.length)];
  s.addTable([
    [headCell('Class', { align: 'left' }), ...parts.map(x => headCell(x.label))],
    ...shown.map((c, i) => [cell(c.label, { bold: true, color: C.navy, align: 'left', fill: { color: C.white } }),
      ...vals[i].map(v => cell(v == null ? '—' : `${v}%`, { fill: { color: shade(v) }, bold: v === max, color: v === max ? C.red : C.ink }))]),
  ], { x: x2 + 0.25, y: 2.2, w: w2 - 0.5, colW, rowH: 0.34, border: { type: 'solid', pt: 0.5, color: C.line }, margin: 0.05 });
  if (rows.length > shown.length) text(s, `${plural(rows.length - shown.length, 'more class', 'more classes')}: see the class slides.`,
    { x: x2 + 0.25, y: 6.5, w: w2 - 0.5, h: 0.3, fontSize: 9.5, italic: true, color: C.mute });
}

/* ── insights: what needs attention ─────────────────────────────── */
function insightText(r) {
  const t = r.totals, cls = r.by_class.filter(c => c.registered), sup = supportBand(r);
  const byRate = cls.slice().sort((a, b) => b.completion_pct - a.completion_pct);
  const hi = byRate[0], lo = byRate[byRate.length - 1];
  const stalled = r.alerts.find(a => a.type === 'stalled'), pending = r.alerts.find(a => a.type === 'report_pending');
  const done = t.completed;
  const out = {
    completion: [
      `${fmt(done)} of ${fmt(t.registered)} students have completed the assessment (${t.completion_pct}%).`,
      t.completion_pct >= t.target_pct ? `The ${t.target_pct}% completion target is met.`
        : (() => { const n = Math.max(0, Math.ceil(t.registered * t.target_pct / 100) - done);
          return `${plural(n, 'more completion')} ${n === 1 ? 'is' : 'are'} needed to reach the ${t.target_pct}% target.`; })(),
    ],
    classes: cls.length < 2 ? [hi ? `${hi.label}: ${hi.completion_pct}% complete.` : 'No class data yet.']
      : hi.completion_pct === lo.completion_pct ? [`All ${cls.length} classes are at ${hi.completion_pct}% completion.`] : [
      `Highest completion: ${hi.label} (${hi.completion_pct}%).`,
      `${lo.label} (${lo.completion_pct}%) shows the lowest completion and needs follow-up.`,
    ],
    followup: [
      ...(t.in_progress ? [`${plural(t.in_progress, 'student')} ${t.in_progress === 1 ? 'is' : 'are'} in progress — encourage timely completion.`] : []),
      ...(t.not_started ? [`${plural(t.not_started, 'student')} ${t.not_started === 1 ? 'has' : 'have'} not started yet — they need a reminder or a lab session.`] : []),
      ...(stalled ? [`${plural(stalled.count, 'student')} stalled part-way through.`] : []),
      ...(pending ? [`${plural(pending.count, 'student')} finished every part but have no report yet.`] : []),
    ],
    followupCount: t.in_progress + t.not_started,
    // One row per part: share at the support band; SEAA by its adjustment levels.
    priority: [
      ...coreParts(r).map(x => [x.label, bandShare(r, x.key, sup), `at "${sup}" in ${x.label.toLowerCase()}`]),
      ['SEAA', r.seaa.assessed ? pct(seaaNeed(r), r.seaa.assessed) : null,
        `need adjustment support (${fmt(r.seaa.critical)} ${r.seaa_levels.critical.label.toLowerCase()}, ${fmt(r.seaa.intervention)} ${r.seaa_levels.intervention.label.toLowerCase()})`],
    ].filter(([, p]) => p != null),
  };
  const top = out.priority.slice().sort((a, b) => b[1] - a[1])[0];
  out.summary = done
    ? `${t.completion_pct}% of registered students have completed the assessment${t.completion_pct < t.target_pct ? `, below the ${t.target_pct}% target` : ''}.`
      + (cls.length > 1 && hi.completion_pct > lo.completion_pct ? ` ${lo.label} needs the most follow-up on completion.` : '')
      + (top ? ` The largest support need is ${top[0]}: ${top[1]}% of assessed students.` : '')
      + ` Focus next on completing the remaining ${fmt(out.followupCount)} students and on planned support for students with identified needs.`
    : 'No student has completed the assessment in this period yet. Focus first on getting registered students started.';
  return out;
}
function slideInsights(d, r, ai) {
  const { text, box, content, heading, bullets } = d;
  const s = content('Overview', 'Insights: What Needs Attention', 'Key takeaways from assessment participation, results and student support needs.');
  const it = insightText(r);
  const cw = (W - 2 * M - 0.25) / 2;
  const card = (x, y, h, title, color, bg, items) => {
    box(s, x, y, cw, h, bg, bg);
    heading(s, title, x + 0.25, y + 0.15, cw - 0.5, color);
    bullets(s, items, { x: x + 0.25, y: y + 0.6, w: cw - 0.5, h: h - 0.7, fontSize: 13, paraSpaceAfter: 8 });
  };
  card(M, 1.35, 2.05, 'Completion & Participation', C.teal, C.tealBg, it.completion);
  card(M + cw + 0.25, 1.35, 2.05, 'Class-wise Patterns', C.blue, C.blueBg, it.classes);
  card(M, 3.55, 2.15, 'Assessment Follow-up', C.amber, C.amberBg, it.followup.length ? it.followup : ['Every registered student has completed the assessment.']);
  const px = M + cw + 0.25;
  box(s, px, 3.55, cw, 2.15, C.pinkBg, C.pinkBg);
  heading(s, 'Priority Observations', px + 0.25, 3.7, cw - 0.5, C.pink);
  if (!it.priority.length) text(s, 'Results appear once students complete the assessment.', { x: px + 0.25, y: 4.15, w: cw - 0.5, h: 0.4, fontSize: 11, color: C.ink });
  it.priority.forEach(([k, p, what], i) => {
    const y = 4.12 + i * 0.37;
    text(s, k, { x: px + 0.25, y, w: 1.45, h: 0.34, fontSize: 11, bold: true, color: C.navy, valign: 'middle' });
    text(s, `${p}% of assessed students ${what}.`, { x: px + 1.7, y, w: cw - 1.95, h: 0.34, fontSize: 10.5, color: C.ink, valign: 'middle' });
  });
  // Summary: the AI paragraph when one was written, else the rule-based one.
  box(s, M, 5.85, W - 2 * M, 1.05, C.purpleBg, C.purpleBg);
  s.addText([{ text: ai ? 'AI summary: ' : 'Key takeaway: ', options: { bold: true, color: C.purple } }, { text: ai || it.summary, options: { color: C.navy } }],
    { x: M + 0.25, y: 5.9, w: W - 2 * M - 0.5, h: 0.95, fontFace: FONT, fontSize: 11, margin: 0, valign: 'middle', isTextBox: true, fit: 'shrink' });
}

/* ── SEAA at a glance ───────────────────────────────────────────── */
function slideSeaa(d, r) {
  const { pres, text, box, content, kpi, heading, chartText } = d;
  const sa = r.seaa, a = sa.assessed, lv = r.seaa_levels;
  const s = content('Wellbeing & Careers', 'SEAA at a Glance', 'Social, Emotional and Academic Adjustment — student summary for the selected school / branch.');
  const kw = (W - 2 * M - 0.3) / 3;
  kpi(s, M, 1.35, kw, 1.05, 'Students assessed', a, null, C.navy, C.blueBg);
  kpi(s, M + kw + 0.15, 1.35, kw, 1.05, lv.intervention.label, sa.intervention, pct(sa.intervention, a), C.amber, C.amberBg);
  kpi(s, M + 2 * (kw + 0.15), 1.35, kw, 1.05, lv.critical.label, sa.critical, pct(sa.critical, a), C.red, C.pinkBg);
  const cw = (W - 2 * M - 0.25) / 2;
  box(s, M, 2.6, cw, 3.55, C.amberBg, C.amberBg);
  heading(s, lv.intervention.label, M + 0.25, 2.72, cw - 0.5, C.amber);
  text(s, `${lv.intervention.description} These students need targeted support.`, { x: M + 0.25, y: 3.05, w: cw - 0.5, h: 0.5, fontSize: 10, color: C.ink });
  text(s, `${pct(sa.intervention, a)}%`, { x: M + 0.25, y: 3.75, w: 1.6, h: 0.6, fontSize: 30, bold: true, color: C.amber, align: 'center', valign: 'middle' });
  text(s, plural(sa.intervention, 'student'), { x: M + 0.25, y: 4.35, w: 1.6, h: 0.3, fontSize: 10, color: C.mute, align: 'center' });
  text(s, 'Students needing support, by domain', { x: M + 2.1, y: 3.62, w: cw - 2.35, h: 0.28, fontSize: 10.5, bold: true, color: C.navy });
  const bx = M + 2.1, bw = cw - 2.35;
  sa.areas.forEach((ar, i) => {
    const y = 3.98 + i * 0.52, p = pct(ar.count, a);
    text(s, ar.title, { x: bx, y, w: bw - 1.0, h: 0.24, fontSize: 10, color: C.ink, valign: 'middle' });
    text(s, `${fmt(ar.count)} (${p}%)`, { x: bx + bw - 1.0, y, w: 1.0, h: 0.24, fontSize: 10, bold: true, color: C.navy, align: 'right', valign: 'middle' });
    s.addShape(pres.shapes.RECTANGLE, { x: bx, y: y + 0.27, w: bw, h: 0.13, fill: { color: C.white }, line: { color: C.line, width: 0.5 } });
    if (p) s.addShape(pres.shapes.RECTANGLE, { x: bx, y: y + 0.27, w: Math.max(0.04, bw * p / 100), h: 0.13, fill: { color: C.amber }, line: { color: C.amber } });
  });
  text(s, 'A student who needs support in two domains is counted in both.', { x: M + 0.25, y: 5.6, w: cw - 0.5, h: 0.3, fontSize: 9, italic: true, color: C.mute });
  const x2 = M + cw + 0.25;
  box(s, x2, 2.6, cw, 3.55, C.pinkBg, C.pinkBg);
  heading(s, lv.critical.label, x2 + 0.25, 2.72, cw - 0.5, C.red);
  text(s, `${lv.critical.description} These students require intensive support.`, { x: x2 + 0.25, y: 3.05, w: cw - 0.5, h: 0.5, fontSize: 10, color: C.ink });
  if (sa.critical_classes.length) {
    s.addChart(pres.charts.BAR, [{ name: lv.critical.label, labels: sa.critical_classes.map(c => c.label), values: sa.critical_classes.map(c => c.count) }],
      Object.assign({}, chartText, { x: x2 + 0.15, y: 3.6, w: cw - 0.3, h: 2.45, barDir: 'col', barGapWidthPct: 70, chartColors: [C.pink], showValue: true,
        dataLabelPosition: 'outEnd', dataLabelColor: C.navy, valAxisHidden: true, valGridLine: { style: 'none' }, catGridLine: { style: 'none' },
        showLegend: false, showTitle: true, title: `Class-wise distribution (${lv.critical.label.toLowerCase()})`, titleFontFace: FONT, titleFontSize: 10, titleColor: C.navy }));
  } else {
    text(s, `No student is in the ${lv.critical.label.toLowerCase()} group.`, { x: x2 + 0.25, y: 4.3, w: cw - 0.5, h: 0.4, fontSize: 12, bold: true, color: C.teal, align: 'center' });
  }
  box(s, M, 6.3, W - 2 * M, 0.6, C.tealBg, C.tealBg);
  s.addText([{ text: 'Key insight: ', options: { bold: true, color: C.teal } },
    { text: a ? `${pct(seaaNeed(r), a)}% of assessed students need targeted support in at least one adjustment area, and ${pct(sa.critical, a)}% need intensive, comprehensive support across all three.`
      : 'No wellbeing results yet. They appear once students complete the assessment.', options: { color: C.navy } }],
    { x: M + 0.25, y: 6.3, w: W - 2 * M - 0.5, h: 0.6, fontFace: FONT, fontSize: 11, margin: 0, valign: 'middle', isTextBox: true });
}

/* ── career interest profile ────────────────────────────────────── */
function slideCareers(d, r, school, branch) {
  const { pres, text, box, content, heading, bullets, chartText } = d;
  const counted = new Map(r.careers.map(c => [c.label, c.count]));
  // All ten domains, highest first, with the colours the student report uses.
  const rows = CPI_AREAS.map(a => ({ label: a.label, color: a.color.replace('#', '').toUpperCase(), count: counted.get(a.label) || 0 }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const n = rows.reduce((t, x) => t + x.count, 0);
  const s = content('Wellbeing & Careers', 'Career Interest Profile',
    `School: ${school}   |   Branch: ${branch || 'Not applicable'}   |   Classes: all   |   Students assessed: ${fmt(n)}`);
  const cw = 8.5;
  box(s, M, 1.35, cw, 4.25);
  heading(s, 'Career Interest by Domain', M + 0.25, 1.48, cw - 0.5);
  text(s, 'Number of students whose strongest interest is in each domain', { x: M + 0.25, y: 1.8, w: cw - 0.5, h: 0.25, fontSize: 10, color: C.mute });
  s.addChart(pres.charts.BAR, [{ name: 'Students', labels: rows.map(x => x.label), values: rows.map(x => x.count) }],
    Object.assign({}, chartText, { x: M + 0.1, y: 2.1, w: cw - 0.2, h: 3.45, barDir: 'col', barGapWidthPct: 45, chartColors: rows.map(x => x.color),
      showValue: true, dataLabelPosition: 'outEnd', dataLabelColor: C.navy, valGridLine: { color: C.line, size: 0.5 }, catGridLine: { style: 'none' },
      showLegend: false, catAxisLabelFontSize: 8, catAxisLabelRotate: 0 }));
  const x2 = M + cw + 0.25, w2 = W - M - x2, top = rows[0];
  box(s, x2, 1.35, w2, 4.25, C.purpleBg, C.purpleBg);
  heading(s, 'Ruling Domain', x2 + 0.25, 1.48, w2 - 0.5, C.purple);
  if (n) {
    text(s, top.label, { x: x2 + 0.25, y: 1.95, w: w2 - 0.5, h: 0.85, fontSize: 22, bold: true, color: C.navy, valign: 'middle' });
    const second = rows.filter(x => x.count && x !== top).slice(0, 2);
    text(s, `The highest proportion of students (${pct(top.count, n)}%) show their strongest interest in ${top.label}`
      + (second.length ? `, followed by ${listText(second.map(x => `${x.label} (${pct(x.count, n)}%)`))}.` : '.'),
      { x: x2 + 0.25, y: 2.95, w: w2 - 0.5, h: 1.6, fontSize: 11.5, color: C.ink });
  } else {
    text(s, 'No completed assessments yet.', { x: x2 + 0.25, y: 2.0, w: w2 - 0.5, h: 0.5, fontSize: 13, bold: true, color: C.mute });
  }
  text(s, `Students represented: ${fmt(n)}`, { x: x2 + 0.25, y: 5.1, w: w2 - 0.5, h: 0.35, fontSize: 11.5, bold: true, color: C.navy });
  box(s, M, 5.75, W - 2 * M, 1.15, C.tealBg, C.tealBg);
  heading(s, 'Key Insights', M + 0.25, 5.82, 2, C.teal);
  const quiet = rows.filter(x => !x.count).map(x => x.label);
  bullets(s, n ? [
    `${top.label} is the ruling domain (${pct(top.count, n)}% of students).`,
    rows[1] && rows[1].count ? `Continued interest in ${listText(rows.slice(1, 3).filter(x => x.count).map(x => `${x.label} (${pct(x.count, n)}%)`))}.` : 'Interest is concentrated in one domain.',
    quiet.length ? `No student's strongest interest is in ${listText(quiet.slice(0, 3))}${quiet.length > 3 ? ' and others' : ''}: an opportunity for career exposure.` : 'Every domain has students with a strong interest in it.',
  ] : ['Career interest appears once students complete the assessment.'], { x: M + 2.3, y: 5.85, w: W - 2 * M - 2.55, h: 1.0, fontSize: 11 });
}

/* ── one slide per class ────────────────────────────────────────── */
function slideClass(d, r, c, school) {
  const { text, box, content, kpi, badge, heading, bullets, steps, resultsChart } = d;
  const lv = r.seaa_levels, st = standingOf(r, c.standing);
  const s = content('Classes', `${c.label} at a Glance`, `${school}   |   Academic year ${r.year_label}   |   ${plural(c.registered, 'student')} registered`);
  const kw = (W - 2 * M - 0.6) / 5;
  kpi(s, M, 1.35, kw, 1.05, 'Registered', c.registered, null, C.navy, C.blueBg);
  kpi(s, M + (kw + 0.15), 1.35, kw, 1.05, 'Completed', c.completed, c.completion_pct, C.teal, C.tealBg);
  kpi(s, M + 2 * (kw + 0.15), 1.35, kw, 1.05, 'In progress', c.in_progress, pct(c.in_progress, c.registered), C.amber, C.amberBg);
  kpi(s, M + 3 * (kw + 0.15), 1.35, kw, 1.05, 'Not started', c.not_started, pct(c.not_started, c.registered), C.pink, C.pinkBg);
  const [, sbg] = STANDING_COLOR[c.standing] || [C.mute, C.card];
  const sx = M + 4 * (kw + 0.15);
  box(s, sx, 1.35, kw, 1.05, sbg, sbg);
  text(s, 'STATUS', { x: sx + 0.2, y: 1.49, w: kw - 0.4, h: 0.28, fontSize: 9.5, bold: true, color: C.mute, charSpacing: 1 });
  badge(s, sx + 0.2, 1.84, kw - 0.4, c.standing, 0.4);
  // Results by part (left), wellbeing (right top), careers (left bottom), actions (right bottom).
  const lw = 6.45, x2 = M + lw + 0.25, w2 = W - M - x2;
  box(s, M, 2.55, lw, 2.95);
  heading(s, 'Assessment Results by Part', M + 0.25, 2.66, lw - 0.5);
  if (c.completed) resultsChart(s, c, M + 0.1, 2.98, lw - 0.2, 2.45, { legendFontSize: 8 });
  else text(s, 'No student in this class has completed the assessment yet.', { x: M + 0.25, y: 3.2, w: lw - 0.5, h: 0.4, fontSize: 11.5, color: C.mute });
  box(s, M, 5.62, lw, 1.28);
  heading(s, 'Top Career Interests', M + 0.25, 5.72, lw - 0.5);
  const cc = c.careers.slice(0, 3);
  if (cc.length) {
    const tw = (lw - 0.5 - 0.3) / 3;
    cc.forEach((x, i) => {
      const xx = M + 0.25 + i * (tw + 0.15);
      box(s, xx, 6.1, tw, 0.65, C.purpleBg, C.purpleBg);
      text(s, x.label, { x: xx + 0.12, y: 6.12, w: tw - 0.24, h: 0.34, fontSize: 10.5, bold: true, color: C.navy, valign: 'middle', fit: 'shrink' });
      text(s, `${plural(x.count, 'student')} (${pct(x.count, c.completed)}%)`, { x: xx + 0.12, y: 6.44, w: tw - 0.24, h: 0.25, fontSize: 9.5, color: C.purple });
    });
  } else text(s, 'Career interest appears once students complete the assessment.', { x: M + 0.25, y: 6.15, w: lw - 0.5, h: 0.4, fontSize: 11, color: C.mute });

  box(s, x2, 2.55, w2, 2.1, C.amberBg, C.amberBg);
  heading(s, 'Wellbeing (SEAA)', x2 + 0.25, 2.66, w2 - 0.5, C.amber);
  const half = (w2 - 0.6) / 2;
  [[lv.intervention.label, c.seaa.intervention, C.amber], [lv.critical.label, c.seaa.critical, C.red]].forEach(([k, v, col], i) => {
    const xx = x2 + 0.25 + i * (half + 0.1);
    text(s, fmt(v), { x: xx, y: 3.0, w: 0.9, h: 0.5, fontSize: 24, bold: true, color: col, valign: 'middle' });
    text(s, `${k}${c.seaa.assessed ? ` (${pct(v, c.seaa.assessed)}%)` : ''}`, { x: xx + 0.9, y: 3.0, w: half - 0.9, h: 0.5, fontSize: 10.5, bold: true, color: C.navy, valign: 'middle' });
  });
  bullets(s, c.seaa.assessed
    ? c.seaa.areas.map(a => `${a.title}: ${plural(a.count, 'student')}`)
    : ['No wellbeing results yet.'], { x: x2 + 0.25, y: 3.62, w: w2 - 0.5, h: 0.95, fontSize: 10.5, paraSpaceAfter: 2 });

  box(s, x2, 4.8, w2, 2.1, C.purpleBg, C.purpleBg);
  heading(s, 'What to Do Next', x2 + 0.25, 4.9, w2 - 0.5, C.purple);
  const todo = actions(r, c, { forClass: true }).slice(0, 3).map(a => a.text);
  if (todo.length) steps(s, todo, x2 + 0.25, 5.33, w2 - 0.5, 0.52, C.purple);
  else text(s, `${st ? st.label : 'On track'}: no student in this class needs support right now. Keep monitoring.`, { x: x2 + 0.25, y: 5.35, w: w2 - 0.5, h: 0.6, fontSize: 11.5, color: C.navy });
}

/* ── yearly progress ────────────────────────────────────────────── */
function slideYearly(d, r) {
  const { pres, text, box, content, heading, chartText } = d;
  const ys = r.yearly;
  const s = content('Progress', 'Yearly Progress Snapshot', 'A year-on-year view of students across the key assessment areas.');
  const first = ys[0], last = ys[ys.length - 1];
  const classes = [...new Set(ys.flatMap(y => y.classes))];
  box(s, M, 1.3, W - 2 * M, 0.45, C.blueBg, C.blueBg);
  text(s, `Student group: ${listText(classes)} — ${fmt(ys.reduce((t, y) => t + y.completed, 0))} completed assessments   |   Years compared: ${ys.map(y => y.label).join(' vs ')}`,
    { x: M + 0.25, y: 1.3, w: W - 2 * M - 0.5, h: 0.45, fontSize: 11.5, bold: true, color: C.navy, valign: 'middle' });
  const areas = r.parameters;
  const cw = 8.3;
  box(s, M, 1.95, cw, 4.95);
  heading(s, 'Student Progress Across Assessment Areas', M + 0.25, 2.07, cw - 0.5);
  text(s, `Share of completed students at the ${listText(r.bands.slice(0, -1).reverse().map(b => `"${b}"`))} level`,
    { x: M + 0.25, y: 2.4, w: cw - 0.5, h: 0.25, fontSize: 10, color: C.mute });
  const palette = [C.faint, C.blue, C.teal, C.purple];
  s.addChart(pres.charts.BAR, ys.map(y => ({ name: `${y.label} (n = ${fmt(y.completed)})`, labels: areas.map(a => a.label), values: areas.map(a => y[a.key] || 0) })),
    Object.assign({}, chartText, { x: M + 0.1, y: 2.7, w: cw - 0.2, h: 4.1, barDir: 'col', barGrouping: 'clustered', barGapWidthPct: 60,
      chartColors: palette.slice(-ys.length), showValue: true, dataLabelPosition: 'outEnd', dataLabelColor: C.navy, dataLabelFormatCode: '0"%"',
      valAxisMaxVal: 100, valAxisMinVal: 0, valAxisLabelFormatCode: '0"%"', valGridLine: { color: C.line, size: 0.5 }, catGridLine: { style: 'none' },
      showLegend: true, legendPos: 'b', legendFontSize: 9, legendColor: C.mute }));
  // Key takeaways: change from the first to the last year, in points.
  const ch = areas.map(a => ({ l: a.label, v: (last[a.key] != null && first[a.key] != null) ? last[a.key] - first[a.key] : null })).filter(x => x.v != null);
  const avg = ch.length ? Math.round(ch.reduce((t, x) => t + x.v, 0) / ch.length) : 0;
  const best = ch.slice().sort((a, b) => b.v - a.v)[0], worst = ch.slice().sort((a, b) => a.v - b.v)[0];
  const sign = (v) => (v > 0 ? '+' : '') + v;
  const x2 = M + cw + 0.25, w2 = W - M - x2;
  box(s, x2, 1.95, w2, 4.95);
  heading(s, 'Key Takeaways', x2 + 0.25, 2.07, w2 - 0.5);
  [[`Overall change across all areas: ${sign(avg)} points`, avg >= 0 ? C.tealBg : C.pinkBg],
   [best ? `Strongest change in ${best.l} (${sign(best.v)} points).` : 'Not enough data to compare.', C.blueBg],
   [worst && worst.v < 0 ? `Focus needed on ${worst.l} (${sign(worst.v)} points).` : `No area declined between ${first.label} and ${last.label}.`, C.amberBg],
  ].forEach(([t, bg], i) => {
    box(s, x2 + 0.2, 2.55 + i * 1.12, w2 - 0.4, 0.95, bg, bg);
    text(s, t, { x: x2 + 0.4, y: 2.55 + i * 1.12, w: w2 - 0.8, h: 0.95, fontSize: 12, bold: true, color: C.navy, valign: 'middle' });
  });
  text(s, 'Each year counts the students who completed that year; a student assessed in both years appears in both.',
    { x: x2 + 0.2, y: 5.95, w: w2 - 0.4, h: 0.8, fontSize: 9, italic: true, color: C.mute });
}

/* ── recommended solutions ──────────────────────────────────────── */
const SOLUTIONS = [
  { key: 'S', title: 'Social Adjustment', focus: 'SOCIAL ADJUSTMENT', color: C.teal, bg: C.tealBg, items: [
    'Progressive group workshops on peer relationships, collaboration, communication and belonging.',
    'Structured activities to practise teamwork, conflict resolution and healthy friendships.',
    'One-to-one counselling for students requiring individualised support.',
    'Parent / teacher consultation, where appropriate, to reinforce strategies across settings.'],
    schedule: ['Workshop series: [NO. OF SESSIONS] over [DURATION]', 'Individual counselling: [NO. OF SESSIONS / FREQUENCY]', 'Review checkpoint: [DATE]'] },
  { key: 'E', title: 'Emotional Adjustment', focus: 'EMOTIONAL ADJUSTMENT', color: C.purple, bg: C.purpleBg, items: [
    'Progressive workshops on emotional awareness, emotional regulation, resilience and coping strategies.',
    'Guided practice in identifying emotions, managing stress and seeking help.',
    'One-to-one counselling with a curated, student-specific support plan.',
    'Parent / teacher guidance to support consistent, safe and supportive responses.'],
    schedule: ['Workshop series: [NO. OF SESSIONS] over [DURATION]', 'Individual counselling: [NO. OF SESSIONS / FREQUENCY]', 'Review checkpoint: [DATE]'] },
  { key: 'A', title: 'Academic Adjustment', focus: 'ACADEMIC ADJUSTMENT', color: C.blue, bg: C.blueBg, items: [
    'Workshops on study skills, goal setting, time management, motivation and learning strategies.',
    'Individual learning-needs discussion and practical academic action planning.',
    'One-to-one counselling / mentoring for students requiring focused support.',
    'Coordination with teachers and parents to monitor progress and remove learning barriers.'],
    schedule: ['Workshop series: [NO. OF SESSIONS] over [DURATION]', 'Individual counselling / mentoring: [FREQUENCY]', 'Review checkpoint: [DATE]'] },
  { key: 'SEA', title: 'Integrated Support', focus: 'SOCIAL + EMOTIONAL + ACADEMIC ADJUSTMENT', color: C.red, bg: C.pinkBg, items: [
    'A coordinated, individualised intervention plan addressing all three adjustment domains.',
    'Progressive small-group workshops with clearly defined goals and review points.',
    'Regular one-to-one counselling with a customised schedule based on student needs.',
    'Parent, teacher and counsellor review meetings to monitor progress and adjust support.',
    'Escalation / referral to an appropriately qualified professional when assessment or safeguarding concerns indicate it is needed.'],
    schedule: ['Individual support plan: [PLAN / OWNER]', 'Counselling schedule: [FREQUENCY / DURATION]', 'Multi-stakeholder review: [DATE]'] },
];
function slideSolution(d, r, sol) {
  const { text, box, content, heading, bullets } = d;
  const lv = r.seaa_levels;
  const s = content('Recommended Solutions', `Recommended Solutions: ${sol.title}`, 'Recommendations are indicative and should be personalised following review of each student\'s assessment and context.');
  const area = sol.key === 'SEA'
    ? { count: r.seaa.critical, critical: r.seaa.critical, classes: r.seaa.critical_classes, title: lv.critical.label }
    : r.seaa.areas.find(a => a.key === sol.key);
  const lw = 3.6;
  box(s, M, 1.35, lw, 5.55, sol.bg, sol.bg);
  text(s, 'FOCUS AREA', { x: M + 0.25, y: 1.55, w: lw - 0.5, h: 0.28, fontSize: 10, bold: true, color: C.mute, charSpacing: 1 });
  text(s, sol.focus, { x: M + 0.25, y: 1.85, w: lw - 0.5, h: 1.0, fontSize: 18, bold: true, color: sol.color });
  text(s, 'Students', { x: M + 0.25, y: 3.0, w: 1.4, h: 0.28, fontSize: 10.5, bold: true, color: C.mute });
  text(s, fmt(area.count), { x: M + 0.25, y: 3.28, w: 1.4, h: 0.6, fontSize: 30, bold: true, color: C.navy });
  text(s, 'Need level', { x: M + 1.75, y: 3.0, w: lw - 2, h: 0.28, fontSize: 10.5, bold: true, color: C.mute });
  const level = sol.key === 'SEA' ? lv.critical.label
    : !area.count ? 'None identified'
    : area.critical ? `${lv.intervention.label}: ${fmt(area.count - area.critical)}\n${lv.critical.label}: ${fmt(area.critical)}` : lv.intervention.label;
  text(s, level, { x: M + 1.75, y: 3.3, w: lw - 2, h: 0.6, fontSize: 11, bold: true, color: sol.color });
  text(s, 'Target group', { x: M + 0.25, y: 4.15, w: lw - 0.5, h: 0.28, fontSize: 10.5, bold: true, color: C.mute });
  text(s, area.count ? classesText(area.classes) : 'No student currently needs support in this area.',
    { x: M + 0.25, y: 4.43, w: lw - 0.5, h: 1.3, fontSize: 11.5, bold: true, color: C.navy, fit: 'shrink' });
  text(s, `Student list: dashboard → Insights → Wellbeing at a glance → ${area.title} → Export list (CSV).`,
    { x: M + 0.25, y: 5.95, w: lw - 0.5, h: 0.7, fontSize: 9, italic: true, color: C.mute });
  const x2 = M + lw + 0.25, w2 = W - M - x2;
  box(s, x2, 1.35, w2, 3.4);
  heading(s, 'Recommended Interventions', x2 + 0.25, 1.5, w2 - 0.5, sol.color);
  bullets(s, sol.items, { x: x2 + 0.25, y: 2.0, w: w2 - 0.5, h: 2.65, fontSize: 13.5, paraSpaceAfter: 10 });
  box(s, x2, 4.95, w2, 1.95);
  heading(s, 'Suggested Customised Schedule', x2 + 0.25, 5.08, w2 - 0.5, sol.color);
  bullets(s, sol.schedule, { x: x2 + 0.25, y: 5.52, w: w2 - 0.5, h: 1.3, fontSize: 13, paraSpaceAfter: 6 });
}

/* ── summary & next steps ───────────────────────────────────────── */
function slideNextSteps(d, r) {
  const { pres, text, content, cell, headCell } = d;
  const s = content('Next Steps', 'Summary & Next Steps', 'Actions from this report, most urgent first. Owners are suggestions; dates are for the school and NuMind to agree.');
  const list = actions(r, schoolProfile(r)).concat([{ text: 'Review progress against this report and plan the next assessment cycle.', owner: 'Principal, NuMind', why: 'Keeps the plan on track.' }]);
  const rows = list.map((a, i) => {
    const fill = { color: i % 2 ? C.card : C.white };
    return [cell(String(i + 1), { fill, bold: true, color: C.purple }), cell(a.text, { fill, align: 'left', color: C.navy }),
      cell(a.why, { fill, align: 'left', fontSize: 9.5, color: C.mute }), cell(a.owner, { fill, fontSize: 10 }), cell('[DATE]', { fill, color: C.faint, bold: true })];
  });
  s.addTable([[headCell('#'), headCell('Action', { align: 'left' }), headCell('Why', { align: 'left' }), headCell('Suggested owner'), headCell('By when')], ...rows],
    { x: M, y: 1.4, w: W - 2 * M, colW: [0.5, 5.6, 3.1, 2.1, 1.13], rowH: 0.62, border: { type: 'solid', pt: 0.5, color: C.line }, margin: 0.08 });
  const y = Math.min(6.4, 1.4 + 0.62 * (rows.length + 1) + 0.3);
  s.addShape(pres.shapes.RECTANGLE, { x: 0, y, w: W, h: 0.55, fill: { color: C.navy }, line: { color: C.navy } });
  text(s, 'UNDERSTANDING STRENGTHS     |     IDENTIFYING NEEDS     |     PLANNING FOR GROWTH',
    { x: 0, y, w: W, h: 0.55, fontSize: 11, bold: true, color: C.white, align: 'center', valign: 'middle', charSpacing: 1 });
}

/* ── build + download ───────────────────────────────────────────── */
async function buildDeck(r, { ai } = {}) {
  const [Pptx, logo] = await Promise.all([_script(PPTX_SRC, 'PptxGenJS'), _logo().catch(() => null)]);
  const JSZip = window.JSZip;
  const d = makeDeck(Pptx, r, logo);
  const school = r.group || r.school, branch = r.group ? r.school : null;
  const named = branch ? `${school} — ${branch}` : school;
  slideCover(d, r, logo);
  slideSummary(d, r);
  slideOverview(d, r, named);
  slideResults(d, r);
  slideInsights(d, r, ai);
  slideClassSnapshot(d, r);
  r.by_class.forEach(c => slideClass(d, r, c, named));
  slideSeaa(d, r);
  slideCareers(d, r, school, branch);
  if (r.yearly.length >= 2) slideYearly(d, r);
  SOLUTIONS.forEach(sol => slideSolution(d, r, sol));
  slideNextSteps(d, r);
  const safe = r.school.replace(/[^A-Za-z0-9 _-]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Re-pack without the folder entries the library writes: Google Drive and
  // SharePoint refuse to open or co-edit a .pptx that contains them.
  const src = await JSZip.loadAsync(await d.pres.write({ outputType: 'arraybuffer' }));
  const zip = new JSZip();
  // [Content_Types].xml first, as Office writes it; then every file, no folders.
  const names = Object.keys(src.files).filter(k => !src.files[k].dir)
    .sort((a, b) => (b === '[Content_Types].xml') - (a === '[Content_Types].xml'));
  for (const k of names) zip.file(k, await src.files[k].async('uint8array'), { createFolders: false });
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `NuMAPS School Report - ${safe} - ${r.year_label.replace(/[^0-9a-z]+/gi, '-')}.pptx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// The AI paragraph: the analysis headline plus its first finding.
async function aiParagraph(school) {
  const nm = NM();
  const metrics = (nm.cat.insight_metrics || []).filter(m => m.default).map(m => m.id);
  const r = await nm.fetchInsights({ metrics, school }, { how: 'run' });
  const first = r && r.insights && r.insights[0];
  return [r && r.headline, first && first.what_we_see].filter(Boolean).join(' ') || null;
}

/* Dialog: school (or branch), academic year, AI summary; then the deck. */
async function openDialog() {
  const nm = NM();
  await nm.ready();
  const esc = nm.esc;
  const schools = (nm.cat.schools || []).slice().sort((a, b) => a.localeCompare(b));
  if (!schools.length) return nm.toast('No school has students yet.', 'error');
  const m = nm.modal({ title: 'Download school report (PPT)', sub: 'One editable PowerPoint for one school or branch, from the same numbers as the dashboard.', small: true, footer: true });
  const lab = (t) => `<label style="display:block;font-size:12px;font-weight:700;color:var(--ink3);margin:0 0 4px">${t}</label>`;
  m.body.innerHTML = lab('School or branch')
    // One deck per school or branch, so groups are headings here, not choices.
    + `<select class="nm-in" data-f="school" style="width:100%;margin-bottom:12px">${nm.schoolOptions(schools, { withGroups: false })}</select>`
    + lab('Academic year') + '<select class="nm-in" data-f="year" style="width:100%;margin-bottom:12px"></select>'
    + (nm.cat.ai_enabled ? '<label style="display:flex;gap:8px;align-items:center;font-size:13px"><input type="checkbox" data-f="ai" checked> Add an AI-written summary to the Insights slide</label>' : '')
    + '<p data-f="note" style="font-size:12px;color:var(--ink5);margin:10px 0 0"></p>';
  m.foot.innerHTML = '<button class="nm-btn" data-f="cancel">Cancel</button><button class="nm-btn pri" data-f="go" disabled>Download PPT</button>';
  const $ = (f) => m.el.querySelector(`[data-f="${f}"]`);
  const schoolSel = $('school'), yearSel = $('year'), note = $('note'), go = $('go');
  // Start from the school chosen in the top bar (a group starts at its first branch).
  schoolSel.value = schools.find(x => nm.inScope(x)) || schools[0];
  let report = null;
  const load = async () => {
    go.disabled = true; note.textContent = 'Loading…';
    try {
      const y = yearSel.value;
      report = await nm.api('GET', '/api/dashboard/school-report?' + nm.qs({ school: schoolSel.value, year: y || '' }));
      yearSel.innerHTML = report.years.slice().reverse().map(x => `<option value="${x.year}">${esc(x.label)}</option>`).join('') + '<option value="all">All years</option>';
      yearSel.value = report.year == null ? 'all' : String(report.year);
      note.textContent = `${fmt(report.totals.registered)} registered, ${fmt(report.totals.completed)} completed in ${report.year_label}; `
        + `${plural(report.by_class.length, 'class slide', 'class slides')}.`
        + (report.yearly.length >= 2 ? ' Includes the yearly progress slide.' : ' The yearly progress slide needs completed students in two academic years.');
      go.disabled = false;
    } catch (e) { report = null; note.textContent = e.message; }
  };
  schoolSel.addEventListener('change', () => { yearSel.innerHTML = ''; load(); });
  yearSel.addEventListener('change', load);
  m.foot.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    if (b.dataset.f === 'cancel') return m.close();
    if (b.dataset.f !== 'go' || !report) return;
    go.disabled = true;
    try {
      let ai = null;
      if ($('ai') && $('ai').checked) {
        go.textContent = 'Writing AI summary…';
        try { ai = await aiParagraph(report.school); }
        catch (err) { nm.toast('AI summary skipped: ' + err.message, 'error'); }
      }
      go.textContent = 'Building PPT…';
      await buildDeck(report, { ai });
      m.close();
      nm.toast('School report downloaded.', 'success');
    } catch (err) { nm.toast('Could not build the report: ' + err.message, 'error'); go.disabled = false; go.textContent = 'Download PPT'; }
  });
  await load();
}

if (window.NM) window.NM.downloadSchoolPpt = openDialog;
export { buildDeck };
