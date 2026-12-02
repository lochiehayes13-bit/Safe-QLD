import { zoneQtyTotal } from '@/domain/baseline';
import {
  CONFIRMATION_ITEMS, currentRevision, detectionTotals, EQUIPMENT_ITEMS, hasFipWork, itemsFor, PHOTO_SLOTS,
  photoSlotLabel, reasonLabel, sectionsFor, sectionTitle, unconfirmedZoneRows, wholeQty, WORK_TYPES,
  type BatteryReadings, type CommissioningRecord, type FipLoad, type PhotoSlot, type SectionKey, type YesNo,
} from '@/domain/commissioning';
import {
  commissioningLoads, headline, revisionNote, validateCommissioning, worksSummary, type CommissioningLoads,
  type HeadlineTile,
} from '@/domain/commissioningCheck';
import { EWIS_ALARM_NOTE, ohmsText, sizingWord, type EwisCheck, type LoadSizing } from '@/domain/commissioningLoad';
import { qldMoment } from '@/domain/qldTime';
import { brand, company } from '@/theme/brand';
import { letterheaded } from './letterhead';
import { formatAuDate } from './sheets';

/**
 * The commissioning report, on the Safe QLD letterhead.
 *
 * This is the document the office files on the job and Lochie reads in his
 * inbox, so it is laid out for a reader who was not there: the result first
 * (what was done, whether the battery and the amplifiers pass, whether the
 * system was left normal), then the evidence section by section, then the
 * signatures, then the photographs as an appendix.
 *
 * Nothing is worked out here. Every figure is the record's own typed text or
 * an answer from domain/commissioningLoad.ts, which in turn is the battery
 * calculator's answer carried through untouched; every sentence of the summary
 * is worksSummary's, which writes only what the record supports. A builder that
 * did its own arithmetic would be a second answer to "does the battery pass",
 * and the day the two disagreed the PDF would be the one that was wrong.
 *
 * The record decides whether this is a draft, in one place: a completed
 * revision never carries the outstanding list or the DRAFT marks, whatever
 * today's rules would say about it (Form 72's reprint lesson).
 *
 * Pure: no React Native, no file system, no clock. Photographs arrive as URIs
 * something else has already resolved and shrunk, and the time comes in as
 * `generatedAt`, so the same record always renders the same document.
 */

/** A photograph ready for the page: something an <img> can load. */
export interface CommissioningPdfPhoto {
  /** A file URI on the phone, a data URI in the browser. */
  uri: string;
  slot: PhotoSlot;
  caption: string;
  takenAt?: string;
}

export interface CommissioningHtmlInput {
  record: CommissioningRecord;
  /** The company the technician works for, from settings. The trading name where blank. */
  companyName?: string;
  /** When the document was produced; printed on a draft, and in the closing strip. */
  generatedAt: string;
  photos?: readonly CommissioningPdfPhoto[];
  /** Photographs on the record whose file could not be found, said rather than silently dropped. */
  missingPhotos?: number;
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

function esc(s: string | number | undefined | null): string {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Typed text, escaped; line breaks kept. */
function para(s: string | undefined): string {
  return esc((s ?? '').trim()).replace(/\n/g, '<br/>');
}

const has = (s: string | undefined): boolean => !!s && !!s.trim();

/** A value, or a quiet "Not recorded" that cannot be mistaken for one. */
function val(s: string | undefined, missing = 'Not recorded'): string {
  return has(s) ? para(s) : `<span class="none">${esc(missing)}</span>`;
}

/** A figure with its unit, as typed. */
function withUnit(s: string | undefined, unit: string): string | undefined {
  return has(s) ? `${s!.trim()} ${unit}` : undefined;
}

const plain = (n: number, dp = 1): string => String(Number(n.toFixed(dp)));

type Tone = 'pass' | 'fail' | 'warn' | 'default';

/** ✓ Yes / ✗ No / N/A, or "Not answered" on a draft. */
function mark(answer: YesNo | undefined): string {
  switch (answer) {
    case 'YES': return '<span class="mk yes">✓ Yes</span>';
    case 'NO': return '<span class="mk no">✗ No</span>';
    case 'N/A': return '<span class="mk na">N/A</span>';
    default: return '<span class="mk open">Not answered</span>';
  }
}

function badge(text: string, tone: Tone): string {
  return `<span class="badge ${tone}">${esc(text)}</span>`;
}

/**
 * A signature, as a signature.
 *
 * Stored as an image data URI from the signature pad. Anything else stored
 * there is printed as written, never dropped and never escaped into the box as
 * a wall of base64 (Form 72's lesson).
 */
function signature(uri: string | undefined, who: string): string {
  const v = uri?.trim();
  if (!v) return '<span class="none">Not signed</span>';
  if (!/^data:image\//.test(v)) return esc(v);
  return `<img src="${esc(v)}" alt="${esc(who)} signature" />`;
}

/** Text safe inside a CSS string in a <style> block: no quotes, backslashes or angle brackets. */
function cssText(s: string, max = 60): string {
  const cleaned = s.replace(/[^A-Za-z0-9 .,&'()/#-]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length <= max ? cleaned : `${cleaned.slice(0, max - 1).trimEnd()}…`;
}

// ---------------------------------------------------------------------------
// The page box
// ---------------------------------------------------------------------------

/**
 * The page box, with the running foot every page carries.
 *
 * The letterhead's own furniture is in normal flow — the masthead opens the
 * document and the entity line closes it — because fixed elements are clipped
 * and collide with content (letterhead.ts says why). So the job number and the
 * page count go in the @page margin boxes instead, which is what they are for:
 * "Commissioning report · Job 12345" at the left and "Page 2 of 6" at the
 * right of every sheet, and DRAFT on every sheet of a draft. The bottom margin
 * is a little deeper than the letterhead's to give that line room.
 *
 * Chromium's print engine (the phone's) draws margin boxes. A browser that does
 * not ignores the nested rule and keeps the page size and margins, so the web
 * build's pages are cut the same and simply have no running foot — the closing
 * strip at the end of the document says the same things once.
 *
 * Passed through `letterheaded`'s `page` option, so it replaces the default box
 * rather than competing with it. One line, single-spaced, because the
 * roll-call test reads it back exactly.
 */
export function commissioningPageBox(
  r: Pick<CommissioningRecord, 'jobExternalId' | 'status'>,
): string {
  const job = r.jobExternalId?.trim() ? `Job ${cssText(r.jobExternalId.trim(), 20)}` : 'No job linked';
  const left = `${r.status === 'issued' ? '' : 'DRAFT · '}Commissioning report · ${job}`;
  const foot = 'font-family: Helvetica, Arial, sans-serif; font-size: 7px; color: #6B6B6B;';
  return 'size: A4; margin: 8mm 10mm 14mm;'
    + ` @bottom-left { content: "${left}"; ${foot} }`
    + ` @bottom-right { content: "Page " counter(page) " of " counter(pages); ${foot} }`;
}

// ---------------------------------------------------------------------------
// Stylesheet
// ---------------------------------------------------------------------------

/*
 * Print-first, and written for two engines: the phone's Chromium print and the
 * web build's raster paginator (rasterPdf.web.ts), which reads the same
 * computed break rules. So every box that must not be cut says
 * `break-inside: avoid`, every heading says `break-after: avoid`, and the
 * photograph frame centres its image with max-width/max-height rather than
 * object-fit, which the raster renderer does not draw.
 *
 * The colours are the letterhead's: the orange rule is brand.orange, the ink
 * is brand.charcoal, and a FAIL is the brand red so the document never
 * introduces a red the masthead does not already have.
 */
const INK = brand.charcoal;
const ORANGE = brand.orange;
const MUTED = '#5F6368';
const LINE = '#E1E4E8';
const SOFT = '#F5F6F8';

const CSS = `
  * { box-sizing: border-box; }
  body {
    font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
    color: ${INK}; font-size: 9.5px; line-height: 1.45; margin: 0;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  p { margin: 0; }
  .none { color: #8A8F95; font-style: italic; }

  .top { display: flex; justify-content: space-between; align-items: flex-end; gap: 14px;
         padding-bottom: 9px; border-bottom: 2.5px solid ${ORANGE}; break-inside: avoid; }
  .kicker { font-size: 8px; font-weight: 700; letter-spacing: 1.8px; text-transform: uppercase; color: ${ORANGE}; }
  h1 { font-size: 22px; line-height: 1.12; margin: 3px 0 0; letter-spacing: -0.3px; font-weight: 800; }
  h1 .thin { font-weight: 300; color: ${MUTED}; }
  .chips { margin-top: 7px; }
  .chip { display: inline-block; border: 1px solid ${ORANGE}; color: #B23E15; background: #FFF4EF;
          border-radius: 10px; padding: 1.5px 9px; font-size: 8.5px; font-weight: 700; margin: 0 4px 3px 0; }
  .stamp { text-align: right; white-space: nowrap; }
  .stamp .job { font-size: 16px; font-weight: 800; letter-spacing: -0.2px; }
  .stamp .job small { font-size: 9px; font-weight: 600; color: ${MUTED}; letter-spacing: 0; }
  .stamp .when { font-size: 8.5px; color: ${MUTED}; margin-top: 2px; }
  .state { display: inline-block; margin-top: 4px; padding: 2px 9px; border-radius: 3px; font-size: 8px;
           font-weight: 800; letter-spacing: 1.2px; text-transform: uppercase; }
  .state.done { background: #E6F4EA; color: #1E6B34; border: 1px solid #A8D5B5; }
  .state.draft { background: #FDECEA; color: ${brand.red}; border: 1px solid #F1B0AA; }

  table { width: 100%; border-collapse: collapse; }
  .facts { margin-top: 10px; break-inside: avoid; }
  .facts th { width: 13%; text-align: left; vertical-align: top; font-size: 7px; font-weight: 700;
              letter-spacing: 0.6px; text-transform: uppercase; color: ${MUTED}; background: ${SOFT};
              padding: 5px 7px; border: 1px solid ${LINE}; }
  .facts td { width: 37%; vertical-align: top; padding: 5px 7px; border: 1px solid ${LINE}; font-size: 9.5px; }
  .facts td .sub { display: block; color: ${MUTED}; font-size: 8px; }

  .tiles { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; break-inside: avoid; }
  .tile { flex: 1; min-width: 15%; border: 1px solid ${LINE}; border-top: 3px solid ${INK}; border-radius: 4px;
          padding: 6px 8px 7px; }
  .tile.pass { border-top-color: #1E8E3E; } .tile.fail { border-top-color: ${brand.red}; }
  .tile.warn { border-top-color: #E8A317; }
  .tile .k { font-size: 7px; font-weight: 700; letter-spacing: 0.7px; text-transform: uppercase; color: ${MUTED}; }
  .tile .v { font-size: 13px; font-weight: 800; line-height: 1.2; margin-top: 2px; }
  .tile.pass .v { color: #1E6B34; } .tile.fail .v { color: ${brand.red}; } .tile.warn .v { color: #8A5A00; }
  .tile .s { font-size: 8px; color: ${MUTED}; margin-top: 1px; }

  .summary { margin-top: 10px; padding: 8px 11px 9px; background: #F7F8FA; border-left: 3px solid ${ORANGE};
             border-radius: 0 4px 4px 0; break-inside: avoid; }
  .label { font-size: 7.5px; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; color: ${MUTED};
           margin-bottom: 3px; }
  .summary p { font-size: 10px; line-height: 1.6; }
  .works { margin: 2px 0 0; padding: 0; list-style: none; }
  .works li { position: relative; padding-left: 12px; margin: 2px 0; font-size: 9.5px; line-height: 1.5; }
  .works li::before { content: ""; position: absolute; left: 1px; top: 5.5px; width: 5px; height: 5px;
                      border-radius: 3px; background: ${ORANGE}; }
  .summary .own { margin-top: 6px; padding-top: 6px; border-top: 1px solid ${LINE}; }
  .summary .own p { font-style: italic; }

  .callout { margin-top: 8px; padding: 7px 10px; border-radius: 4px; font-size: 9px; break-inside: avoid; }
  .callout b { display: block; margin-bottom: 2px; font-size: 9.5px; }
  .callout.fail { background: #FDECEA; border: 1px solid #F1B0AA; border-left: 3px solid ${brand.red}; }
  .callout.warn { background: #FFF7E0; border: 1px solid #F2D58A; border-left: 3px solid #E8A317; }
  .callout.info { background: ${SOFT}; border: 1px solid ${LINE}; border-left: 3px solid ${MUTED}; }
  .callout ul { margin: 3px 0 0 14px; padding: 0; }
  .callout li { margin: 1px 0; }

  h2 { font-size: 11px; font-weight: 800; letter-spacing: 0.8px; text-transform: uppercase; margin: 18px 0 7px;
       padding-bottom: 4px; border-bottom: 2px solid ${ORANGE}; break-after: avoid; page-break-after: avoid; }
  h2 .n { display: inline-block; width: 17px; height: 17px; line-height: 17px; border-radius: 9px;
          background: ${INK}; color: #fff; text-align: center; font-size: 9px; margin-right: 6px;
          letter-spacing: 0; vertical-align: 1px; }
  h3 { font-size: 8px; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; color: ${MUTED};
       margin: 11px 0 4px; break-after: avoid; page-break-after: avoid; }
  .keep { break-inside: avoid; page-break-inside: avoid; }

  .grid th { background: ${INK}; color: #fff; font-size: 7px; font-weight: 700; letter-spacing: 0.5px;
             text-transform: uppercase; text-align: left; padding: 4px 6px; border: 1px solid ${INK};
             vertical-align: bottom; }
  .grid td { padding: 4px 6px; border: 1px solid ${LINE}; vertical-align: top; font-size: 9px; }
  .grid tbody tr:nth-child(even) td { background: #FAFBFC; }
  .grid thead { display: table-header-group; }
  .grid tr { break-inside: avoid; page-break-inside: avoid; }
  .grid tr.total td { background: ${SOFT}; font-weight: 700; border-top: 1.5px solid #C9CDD2; }
  .grid tr.sub td { background: #fff; color: ${MUTED}; font-size: 8.5px; font-style: italic; border-top: 0; }
  .num { text-align: right; white-space: nowrap; }
  .ctr { text-align: center; white-space: nowrap; }
  .grid td.mute { color: ${MUTED}; }

  .badge { display: inline-block; padding: 1px 6px; border-radius: 3px; font-size: 7.5px; font-weight: 800;
           letter-spacing: 0.5px; white-space: nowrap; }
  .badge.pass { background: #E6F4EA; color: #1E6B34; }
  .badge.fail { background: #FDECEA; color: ${brand.red}; }
  .badge.warn { background: #FFF4D6; color: #8A5A00; }
  .badge.default { background: #EEF0F2; color: ${MUTED}; }

  .swap { display: flex; align-items: stretch; gap: 8px; break-inside: avoid; }
  .pcard { flex: 1; min-width: 0; border: 1px solid ${LINE}; border-radius: 5px; padding: 7px 10px; }
  .pcard.new { border-color: #F6B49C; background: #FFF8F5; }
  .pcard .k { font-size: 7px; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; color: ${MUTED}; }
  .pcard.new .k { color: #B23E15; }
  .pcard .name { font-size: 13px; font-weight: 800; margin-top: 2px; }
  .pcard .s { font-size: 8.5px; color: ${MUTED}; margin-top: 1px; }
  .arrow { align-self: center; font-size: 17px; font-weight: 700; color: ${ORANGE}; }

  .kv td { padding: 3.5px 6px; border-bottom: 1px solid #EEF0F2; vertical-align: top; font-size: 9px; }
  .kv td:first-child { width: 42%; color: ${MUTED}; }
  .kv tr { break-inside: avoid; }
  .cols { display: flex; gap: 10px; break-inside: avoid; page-break-inside: avoid; }
  .cols > div { flex: 1; min-width: 0; }

  .verdict { display: flex; align-items: center; gap: 10px; padding: 7px 11px; border-radius: 5px;
             margin-bottom: 8px; break-inside: avoid; }
  .verdict.pass { background: #E9F6EC; border: 1px solid #A8D5B5; }
  .verdict.fail { background: #FDECEA; border: 1px solid #F1B0AA; }
  .verdict .word { font-size: 14px; font-weight: 800; letter-spacing: 0.6px; white-space: nowrap; }
  .verdict.pass .word { color: #1E6B34; } .verdict.fail .word { color: ${brand.red}; }
  .verdict .detail { font-size: 9px; line-height: 1.45; }
  .formula { font-family: "Courier New", Courier, monospace; font-size: 8.5px; background: #F7F8FA;
             border: 1px dashed #C9CDD2; border-radius: 3px; padding: 5px 8px; margin-top: 7px; break-inside: avoid; }
  .source { font-size: 7.5px; color: #6B6B6B; font-style: italic; margin-top: 5px; line-height: 1.45; }
  .ref { display: inline-block; min-width: 20px; text-align: center; background: #EEF0F2; color: ${INK};
         border-radius: 3px; padding: 0 4px; margin-right: 5px; font-size: 7.5px; font-weight: 800; }
  .note { font-size: 8px; color: ${MUTED}; margin-top: 4px; line-height: 1.45; }
  .t-pass { color: #1E6B34; } .t-fail { color: ${brand.red}; }
  .issues { margin: 6px 0 0; padding: 0; list-style: none; }
  .issues li { font-size: 8.5px; padding: 3px 8px; margin-top: 3px; border-radius: 3px; break-inside: avoid; }
  .issues li.fail { background: #FDECEA; } .issues li.warn { background: #FFF7E0; } .issues li.info { background: ${SOFT}; }
  .counts { display: flex; gap: 6px; margin-top: 7px; break-inside: avoid; }
  .count { flex: 1; border: 1px solid ${LINE}; border-radius: 4px; padding: 4px 8px; }
  .count .k { font-size: 7px; text-transform: uppercase; letter-spacing: 0.6px; color: ${MUTED}; font-weight: 700; }
  .count .v { font-size: 12px; font-weight: 800; }

  .check td { padding: 4px 6px; border-bottom: 1px solid #EEF0F2; vertical-align: top; font-size: 9px; }
  .check td.m { width: 66px; text-align: right; white-space: nowrap; }
  .check td.gap { width: 14px; border-bottom: 0; }
  .check tr { break-inside: avoid; page-break-inside: avoid; }
  .check .why { display: block; margin-top: 2px; font-size: 8.5px; color: ${brand.red}; font-style: italic; }
  .mk { display: inline-block; min-width: 44px; text-align: center; border-radius: 9px; padding: 1px 7px;
        font-size: 7.5px; font-weight: 800; letter-spacing: 0.3px; }
  .mk.yes { background: #E6F4EA; color: #1E6B34; } .mk.no { background: #FDECEA; color: ${brand.red}; }
  .mk.na { background: #EEF0F2; color: ${MUTED}; } .mk.open { background: #FFF4D6; color: #8A5A00; }

  .sign { display: flex; gap: 10px; break-inside: avoid; page-break-inside: avoid; }
  .sigbox { flex: 1; min-width: 0; border: 1px solid ${LINE}; border-radius: 5px; padding: 8px 11px 9px; }
  .sigbox .name { font-size: 11px; font-weight: 800; margin-top: 2px; }
  .sigbox .line { height: 54px; border-bottom: 1px solid ${INK}; margin: 4px 0 4px; display: flex;
                  align-items: flex-end; }
  .sigbox .line img { max-height: 52px; max-width: 100%; display: block; }
  .sigbox .line .none { padding-bottom: 4px; }
  .sigbox .meta { font-size: 8px; color: ${MUTED}; }
  .declare { font-size: 8.5px; color: ${MUTED}; margin-bottom: 7px; }

  .appendix { break-before: page; page-break-before: always; }
  .photos { display: flex; flex-wrap: wrap; justify-content: space-between; }
  .photo { width: 49%; margin-bottom: 4.5mm; border: 1px solid ${LINE}; border-radius: 5px; overflow: hidden;
           break-inside: avoid; page-break-inside: avoid; }
  .photo .frame { height: 64mm; background: ${SOFT}; display: flex; align-items: center; justify-content: center; }
  .photo .frame img { max-width: 100%; max-height: 100%; display: block; }
  .photo .cap { padding: 5px 8px 6px; font-size: 8.5px; line-height: 1.4; border-top: 1px solid ${LINE}; }
  .photo .cap .n { display: inline-block; background: ${INK}; color: #fff; border-radius: 3px; padding: 0 5px;
                   font-size: 7.5px; font-weight: 700; margin-right: 4px; }
  .photo .cap .t { color: ${MUTED}; font-size: 7.5px; }

  .closing { margin-top: 14px; padding-top: 6px; border-top: 1px solid ${LINE}; display: flex;
             justify-content: space-between; gap: 10px; font-size: 7.5px; color: #8A8F95; break-inside: avoid; }
`;

// ---------------------------------------------------------------------------
// Page 1: who, where, what, and the result
// ---------------------------------------------------------------------------

function titleBlock(r: CommissioningRecord, issued: boolean, generatedAt: string): string {
  const rev = currentRevision(r);
  const job = r.jobExternalId?.trim();
  const chips = WORK_TYPES.filter((w) => r.workTypes.includes(w.key))
    .map((w) => `<span class="chip">${esc(w.label)}</span>`).join('');
  const when = issued
    ? `Revision ${rev} · Completed ${esc(formatAuDate(r.issuedAt) || formatAuDate(generatedAt))}`
    : `${rev >= 2 ? `Revision ${rev} · ` : ''}Printed ${esc(formatAuDate(generatedAt))}`;
  return `<div class="top">
  <div>
    <div class="kicker">Service works</div>
    <h1>Commissioning Report <span class="thin">— Service Works</span></h1>
    ${chips ? `<div class="chips">${chips}</div>` : ''}
  </div>
  <div class="stamp">
    <div class="job">${job ? `<small>Job</small> ${esc(job)}` : '<small>No Simpro job linked</small>'}</div>
    <div class="when">${when}</div>
    <span class="state ${issued ? 'done' : 'draft'}">${issued ? 'Completed' : 'Draft — not complete'}</span>
  </div>
</div>`;
}

function panelWords(make: string, model: string): string {
  return [make.trim(), model.trim()].filter(Boolean).join(' ');
}

function factsTable(r: CommissioningRecord, companyName: string): string {
  const job = r.jobExternalId?.trim();
  const fitted = hasFipWork(r.workTypes)
    ? ['Panel fitted', panelWords(r.panel.newMake, r.panel.newModel)]
    : r.workTypes.includes('ewis')
      ? ['ECP', panelWords(r.ewis.ecpMake, r.ewis.ecpModel)]
      : ['Contractor', companyName];
  const cells: [string, string][] = [
    ['Premises', val(r.premisesName)],
    ['Address', val(r.premisesAddress)],
    ['Client', val(r.clientName)],
    ['Site contact', val(r.clientContact)],
    ['Simpro job', job
      ? `${esc(job)}${has(r.jobTitle) ? `<span class="sub">${esc(r.jobTitle!.trim())}</span>` : ''}`
      : '<span class="none">Not linked</span>'],
    ['Test date', val(formatAuDate(r.testDate))],
    ['Tested by', val(r.testerNames)],
    [fitted[0]!, val(fitted[1])],
  ];
  const rows: string[] = [];
  for (let i = 0; i < cells.length; i += 2) {
    const [a, b] = [cells[i]!, cells[i + 1]!];
    rows.push(`<tr><th>${esc(a[0])}</th><td>${a[1]}</td><th>${esc(b[0])}</th><td>${b[1]}</td></tr>`);
  }
  return `<table class="facts">${rows.join('')}</table>`;
}

/** The headline tile, split so the verdict reads big and its figures read small. */
function tileHtml(t: HeadlineTile): string {
  const [big, small] = t.key === 'fip-battery' || t.key === 'ewis-battery' ? t.value.split(' — ') : [t.value, undefined];
  return `<div class="tile ${t.tone}"><div class="k">${esc(t.label)}</div>`
    + `<div class="v">${esc(big)}</div>${small ? `<div class="s">${esc(small)}</div>` : ''}</div>`;
}

function headlineTiles(r: CommissioningRecord, loads: CommissioningLoads): string {
  const tiles = headline(r, loads);
  return tiles.length ? `<div class="tiles">${tiles.map(tileHtml).join('')}</div>` : '';
}

function summaryBlock(r: CommissioningRecord, loads: CommissioningLoads, issued: boolean): string {
  const sentences = worksSummary(r, loads);
  const body = sentences.length
    ? `<ul class="works">${sentences.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`
    : `<p class="none">${issued ? 'No summary could be written from the record.' : 'Nothing recorded yet.'}</p>`;
  const own = has(r.worksNote)
    ? `<div class="own"><div class="label">Technician's note</div><p>${para(r.worksNote)}</p></div>`
    : '';
  return `<div class="summary"><div class="label">Summary of works</div>${body}${own}</div>`;
}

/** The outstanding list, by section, on a draft only. */
function draftBox(r: CommissioningRecord): string {
  const issues = validateCommissioning(r);
  const blocking = issues.filter((i) => i.blocking);
  const cautions = issues.filter((i) => !i.blocking);
  const bySection = (list: typeof issues): string => {
    const order: SectionKey[] = [];
    for (const i of list) if (!order.includes(i.section)) order.push(i.section);
    return order.flatMap((s) => list.filter((i) => i.section === s)
      .map((i) => `<li><strong>${esc(sectionTitle(s))}</strong> — ${esc(i.message)}</li>`)).join('');
  };
  return `<div class="callout fail"><b>DRAFT — not complete.</b>`
    + `This is a preview. The report is complete once it is signed off with nothing outstanding.`
    + `${blocking.length ? `<ul>${bySection(blocking)}</ul>` : ' Nothing is outstanding: it is ready to complete.'}</div>`
    + (cautions.length
      ? `<div class="callout warn"><b>Check before completing</b><ul>${bySection(cautions)}</ul></div>`
      : '');
}

/** A sizing that does not pass, and the technician's words about it. */
function failCallouts(r: CommissioningRecord, loads: CommissioningLoads): string {
  const out: string[] = [];
  if (loads.fip?.state === 'fail') {
    out.push(`<div class="callout fail"><b>FIP battery sizing does not pass</b>${
      has(r.fipLoad.failNote) ? `Acknowledged: ${para(r.fipLoad.failNote)}` : '<span class="none">No note given yet.</span>'}</div>`);
  }
  if (loads.ewis?.state === 'fail') {
    const what = loads.ewis.amplifierState === 'fail' ? 'An EWIS amplifier is overloaded' : 'EWIS battery sizing does not pass';
    out.push(`<div class="callout fail"><b>${esc(what)}</b>${
      has(r.ewis.failNote) ? `Acknowledged: ${para(r.ewis.failNote)}` : '<span class="none">No note given yet.</span>'}</div>`);
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

/**
 * A box the page may not cut: a heading with the block it introduces, or a
 * table short enough to move whole. A heading left alone at the foot of a page
 * with its table on the next is the commonest way a generated report looks
 * generated; a box taller than a page is cut anyway, by both print engines.
 */
function keep(html: string): string {
  return `<div class="keep">${html}</div>`;
}

/** Tables up to this many rows move to the next page whole rather than leave a header and a row behind. */
const KEEP_ROWS = 12;

function heading(n: number, title: string): string {
  return `<h2><span class="n">${n}</span>${esc(title)}</h2>`;
}

function kvTable(rows: [string, string | undefined][]): string {
  const shown = rows.filter(([, v]) => v !== undefined && v !== '');
  return `<table class="kv">${shown.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join('')}</table>`;
}

function panelSection(n: number, r: CommissioningRecord): string {
  const p = r.panel;
  const replacement = r.workTypes.includes('fip-replacement');
  const oldName = panelWords(p.oldMake, p.oldModel);
  const newName = panelWords(p.newMake, p.newModel);
  const fate = p.oldFate === 'removed' ? 'Removed from site' : p.oldFate === 'left-on-site' ? 'Left on site' : '';
  const newSub = [has(p.firmware) ? `Firmware ${p.firmware.trim()}` : '', has(p.serial) ? `Serial ${p.serial.trim()}` : '']
    .filter(Boolean).join(' · ');
  const cards = replacement
    ? `<div class="swap">
  <div class="pcard"><div class="k">Removed</div><div class="name">${val(oldName)}</div>
    <div class="s">${fate ? esc(fate) : '<span class="none">Fate of the old panel not recorded</span>'}</div></div>
  <div class="arrow">→</div>
  <div class="pcard new"><div class="k">Fitted</div><div class="name">${val(newName)}</div>
    <div class="s">${newSub ? esc(newSub) : '&nbsp;'}</div></div>
</div>`
    : `<div class="swap"><div class="pcard new"><div class="k">New panel installed</div><div class="name">${val(newName)}</div>
    <div class="s">${newSub ? esc(newSub) : '&nbsp;'}</div></div></div>`;

  const config = kvTable([
    ['Location', has(p.location) ? para(p.location) : undefined],
    ['Loops', has(p.loops) ? para(p.loops) : undefined],
    ['Zones', has(p.zones) ? para(p.zones) : undefined],
  ]);
  const signal = p.signalReceived === 'YES'
    ? `${badge('RECEIVED', 'pass')} ${[has(p.signalTime) ? `at ${p.signalTime.trim()}` : '', has(p.signalOperator) ? `operator ${p.signalOperator.trim()}` : '']
      .filter(Boolean).map(esc).join(', ')}`
    : p.signalReceived === 'NO'
      ? `${badge('NOT RECEIVED', 'fail')} ${para(p.signalNote)}`
      : p.signalReceived === 'N/A' ? badge('N/A', 'default') : '<span class="none">Not answered</span>';
  const monitoring = kvTable([
    ['Monitored', p.monitored ? mark(p.monitored) : '<span class="none">Not answered</span>'],
    ['Provider', p.monitored === 'YES' ? val(p.monitoringProvider) : undefined],
    ['Brigade / ASE ID', has(p.brigadeId) ? para(p.brigadeId) : undefined],
    ['Alarm signal', p.monitored === 'YES' ? signal : undefined],
  ]);
  return keep(`${heading(n, 'Fire indicator panel')}
${cards}
<div class="cols" style="margin-top:8px">
  <div><h3>Configuration</h3>${config.includes('<tr>') ? config : '<span class="none">Not recorded</span>'}</div>
  <div><h3>Monitoring</h3>${monitoring}</div>
</div>`);
}

function detectionSection(n: number, r: CommissioningRecord): string {
  const rows = r.detection.filter((d) => has(d.qty) || has(d.newType) || has(d.oldType) || d.reason || d.tested);
  const totals = detectionTotals(r.detection);
  const body = rows.map((d) => {
    const reason = d.reason === 'other' && has(d.reasonNote) ? `Other: ${d.reasonNote!.trim()}`
      : d.reason ? reasonLabel(d.reason) : '';
    const tested = d.tested === 'YES' ? badge('TESTED', 'pass') : d.tested === 'NO' ? badge('NOT TESTED', 'fail')
      : d.tested === 'N/A' ? badge('N/A', 'default') : '<span class="none">—</span>';
    const note = has(d.note)
      ? `<tr class="sub"><td></td><td colspan="7">${d.tested === 'NO' ? 'Why not tested' : 'Note'}: ${para(d.note)}</td></tr>`
      : '';
    return `<tr><td>${val(d.zone, '—')}</td><td>${val(d.location, '—')}</td><td>${val(d.oldType, '—')}</td>`
      + `<td>${val(d.newType, '—')}</td><td class="num">${wholeQty(d.qty) || esc(d.qty.trim()) || '—'}</td>`
      + `<td>${reason ? esc(reason) : '<span class="none">—</span>'}</td><td>${val(d.dateCode, '—')}</td>`
      + `<td class="ctr">${tested}</td></tr>${note}`;
  }).join('');
  const table = rows.length
    ? `<table class="grid">
<thead><tr><th style="width:8%">Zone</th><th style="width:17%">Location</th><th style="width:15%">Removed</th>
<th style="width:17%">Fitted</th><th style="width:6%" class="num">Qty</th><th style="width:14%">Reason</th>
<th style="width:10%">Date code</th><th style="width:13%" class="ctr">Tested</th></tr></thead>
<tbody>${body}
<tr class="total"><td colspan="4">Total replaced</td><td class="num">${totals.devices}</td><td colspan="2"></td>
<td class="ctr">${totals.tested} of ${totals.devices}</td></tr></tbody></table>`
    : '<p class="none">No replacements recorded.</p>';
  const html = `${heading(n, 'Detection replacements')}${table}`;
  return rows.length <= KEEP_ROWS ? keep(html) : html;
}

/** Rows a zone column holds before the next block starts: short enough that a block fills the page it starts on. */
const ZONE_COLUMN_ROWS = 20;

function zoneSection(n: number, r: CommissioningRecord): string {
  const rows = r.zoneResults
    .filter((z) => has(z.qty) || has(z.deviceTypes))
    .sort((a, b) => a.zone - b.zone);
  if (!rows.length) return `${heading(n, 'Zone test results')}<p class="none">No zone test results recorded.</p>`;
  const total = zoneQtyTotal(rows);
  // Only a draft can hold rows still as the config filled them: Complete is blocked on them.
  const unconfirmed = unconfirmedZoneRows(rows).length;
  const tested = unconfirmed
    ? `${rows.length} zone${rows.length === 1 ? '' : 's'}, ${unconfirmed} from the panel config, not confirmed`
    : `${rows.length} zone${rows.length === 1 ? '' : 's'} tested`;
  const table = (part: typeof rows, withTotal: boolean): string => `<table class="grid">
<thead><tr><th style="width:16%">Zone</th><th style="width:14%" class="num">Qty</th><th>Device types</th></tr></thead>
<tbody>${part.map((z) => `<tr><td>Zone ${esc(z.zone)}${z.fromConfig ? ' <span class="badge warn">CONFIG</span>' : ''}</td>`
    + `<td class="num">${val(z.qty, '—')}</td><td>${val(z.deviceTypes, '—')}</td></tr>`).join('')}
${withTotal ? `<tr class="total"><td>Total</td><td class="num">${total}</td><td>${esc(tested)}</td></tr>` : ''}
</tbody></table>`;
  /*
   * Two columns once the table is long. Thirty-two zones down one column is a
   * page of mostly white, and the reader is scanning for a number, not reading.
   *
   * In blocks of two short columns, each kept whole on a page and read left
   * column then right. A pair taller than a page is cut by the print engine at
   * the same height in both columns, so a hundred-zone hospital read zone 44,
   * then 61, with 45 to 60 on the next page.
   */
  if (rows.length <= 10) return keep(`${heading(n, 'Zone test results')}${table(rows, true)}`);
  const blocks: string[] = [];
  for (let at = 0; at < rows.length; at += 2 * ZONE_COLUMN_ROWS) {
    const chunk = rows.slice(at, at + 2 * ZONE_COLUMN_ROWS);
    const last = at + 2 * ZONE_COLUMN_ROWS >= rows.length;
    const half = Math.ceil(chunk.length / 2);
    blocks.push(keep(`${at === 0 ? heading(n, 'Zone test results') : ''}<div class="cols"${at ? ' style="margin-top:8px"' : ''}>
  <div>${table(chunk.slice(0, half), false)}</div>
  <div>${table(chunk.slice(half), last)}</div>
</div>`));
  }
  return blocks.join('\n');
}

/** The battery's readings, as typed, beside the calculator's working. */
function batteryBlock(
  title: string,
  readings: BatteryReadings,
  sizing: LoadSizing,
  opts: {
    primarySupply?: string;
    loadFrom: string;
    itemised?: FipLoad['loads'];
    alarmNote?: string;
    /** The heading the block sits under, kept on the same page as the verdict and the working. */
    lead?: string;
    /** The technician's acknowledgement, kept with the notes it answers. */
    acknowledged?: string;
  },
): string {
  const res = sizing.result;
  const ready = sizing.state !== 'incomplete' && res && sizing.fittedAh !== undefined;

  const verdict = ready
    ? (() => {
      // The same word as the headline tile and the email (sizingWord), so the report says one thing.
      const word = sizingWord(sizing) ?? '';
      const tone = sizing.state === 'pass' ? 'pass' : 'fail';
      const figures = `${plain(sizing.fittedAh!)} Ah fitted · ${plain(res!.requiredAh, 2)} Ah required · `
        + (sizing.capacityPasses
          ? `${plain(sizing.spareAh ?? 0, 2)} Ah spare${sizing.sparePct !== undefined ? ` (${sizing.sparePct}%)` : ''}`
          : `${plain(-(sizing.spareAh ?? 0), 2)} Ah short${res!.recommendedAh !== null ? `; next standard size ${res!.recommendedAh} Ah` : ''}`);
      const why = sizing.capacityPasses && sizing.state !== 'pass' ? ' The capacity is enough; the check marked below does not pass.' : '';
      return `<div class="verdict ${tone}"><div class="word">${esc(word)}</div><div class="detail"><strong>${esc(title)}.</strong> `
        + `${esc(figures)}. ${esc(`${res!.standbyHours} h standby, ${plain(res!.alarmHours * 60)} min in alarm.`)}${esc(why)}</div></div>`;
    })()
    : `<div class="callout info"><b>${esc(title)}: not sized yet</b>${sizing.missing.length
      ? `Still needed: ${esc(sizing.missing.join('; '))}.` : ''}</div>`;

  const battery = [withUnit(readings.voltage, 'V'), withUnit(readings.ah, 'Ah'), readings.type.trim()].filter(Boolean).join(' · ');
  const supply = [
    has(readings.psuRatingA) ? `rated ${readings.psuRatingA.trim()} A` : '',
    has(readings.chargeCurrentA) ? `charges at ${readings.chargeCurrentA.trim()} A` : '',
  ].filter(Boolean).join(', ');
  const readingsTable = kvTable([
    ['Load', esc(opts.loadFrom)],
    ['Quiescent current', has(readings.quiescentA) && !opts.itemised ? esc(withUnit(readings.quiescentA, 'A')) : res ? esc(`${res.quiescentA.toFixed(3)} A`) : undefined],
    ['Full alarm current', has(readings.alarmA) && !opts.itemised ? esc(withUnit(readings.alarmA, 'A')) : res ? esc(`${res.alarmA.toFixed(3)} A`) : undefined],
    ['Battery fitted', battery ? esc(battery) : '<span class="none">Not recorded</span>'],
    ['Manufactured', val(formatAuDate(readings.made))],
    ['Installed', val(formatAuDate(readings.installed))],
    ['Age basis', esc(`${sizing.ageing.label} (L = ${sizing.L}). ${sizing.ageing.why}`.trim())],
    ['Standby basis', esc(`${readings.monitored ? '24 h — supply failure monitored' : '72 h — supply failure not monitored'}`)],
    ['Power supply', supply ? esc(supply) : undefined],
    ['Float voltage', sizing.float ? esc(sizing.float.note) : undefined],
    ['Largest battery the cabinet takes', has(readings.panelMaxAh) ? esc(withUnit(readings.panelMaxAh, 'Ah')) : undefined],
    ['Battery temperature', has(readings.tempC) ? esc(withUnit(readings.tempC, '°C')) : undefined],
    ['Primary supply', has(opts.primarySupply) ? para(opts.primarySupply) : undefined],
  ]);

  const workingTable = ready
    ? `<table class="kv">${sizing.working.filter((w) => w.label !== 'Formula').map((w) => {
      const tone = w.label === 'Fitted' ? (sizing.capacityPasses ? 'pass' : 'fail')
        : /✗/.test(w.value) ? 'fail' : '';
      return `<tr><td>${esc(w.label)}</td><td>${tone ? `<strong class="t-${tone}">` : ''}${esc(w.value)}${tone ? '</strong>' : ''}</td></tr>`;
    }).join('')}</table>`
    : '<p class="none">The working appears once the readings are in.</p>';

  // The formula with the calculator's own figures put into it: the working a
  // reader can check with a pencil, every number taken from the result.
  const formula = ready
    ? `<div class="formula">C20 = L × [(Iq × Tq) + Fc × (Ia × Ta)]<br/>`
      + `&nbsp;&nbsp;&nbsp;&nbsp;= ${esc(plain(sizing.L, 2))} × [(${esc(res!.quiescentA.toFixed(3))} × ${esc(res!.standbyHours)}) + `
      + `${esc(plain(sizing.input?.capacityDerating ?? 2, 2))} × (${esc(res!.alarmA.toFixed(3))} × ${esc(plain(res!.alarmHours, 2))})]<br/>`
      + `&nbsp;&nbsp;&nbsp;&nbsp;= ${esc(plain(sizing.L, 2))} × [${esc(res!.standbyAh.toFixed(2))} + ${esc(res!.alarmAh.toFixed(2))}] `
      + `= <strong>${esc(res!.requiredAh.toFixed(2))} Ah</strong></div>`
    : '';

  const itemised = opts.itemised?.filter((l) => has(l.label) || has(l.quantity) || has(l.standbyMa) || has(l.alarmMa)) ?? [];
  const loadList = itemised.length
    ? `<h3>Load list</h3><table class="grid"><thead><tr><th>Item</th><th class="num" style="width:10%">Qty</th>
<th class="num" style="width:17%">Standby (mA each)</th><th class="num" style="width:17%">Alarm (mA each)</th></tr></thead>
<tbody>${itemised.map((l) => `<tr><td>${val(l.label, '—')}${l.isAse ? ' <span class="badge default">ASE</span>' : ''}</td>`
      + `<td class="num">${val(l.quantity, '—')}</td><td class="num">${val(l.standbyMa, '—')}</td><td class="num">${val(l.alarmMa, '—')}</td></tr>`).join('')}</tbody></table>`
    : '';

  // What the calculator said, in its words: a failure or a warning boxed, and
  // its plain notes ("72 hour standby applied…") as the quiet lines they are.
  const issues = [
    ...sizing.failures.map((f) => `<li class="fail"><strong>Does not pass.</strong> ${esc(f)}</li>`),
    ...sizing.warnings.map((w) => `<li class="warn"><strong>Worth a look.</strong> ${esc(w)}</li>`),
  ];
  const notes = [
    ...sizing.infos,
    ...(opts.alarmNote ? [opts.alarmNote] : []),
  ];
  const tail = `${issues.length ? `<ul class="issues">${issues.join('')}</ul>` : ''}
${opts.acknowledged ?? ''}
${notes.map((x) => `<div class="note">${esc(x)}</div>`).join('')}
<div class="source">${esc(sizing.source)}</div>`;

  return `${keep(`${opts.lead ?? ''}${verdict}
<div class="cols">
  <div><h3>Readings</h3>${readingsTable}</div>
  <div><h3>Working</h3>${workingTable}${formula}</div>
</div>`)}
${loadList}
${keep(tail)}`;
}

function fipLoadSection(n: number, r: CommissioningRecord, sizing: LoadSizing): string {
  const lines = r.fipLoad.loads.filter((l) => has(l.quantity) && (has(l.standbyMa) || has(l.alarmMa))).length;
  const loadFrom = r.fipLoad.mode === 'itemised'
    ? `Itemised load list, ${lines} line${lines === 1 ? '' : 's'}`
    : 'Measured at the panel';
  return batteryBlock('FIP standby battery', r.fipLoad, sizing, {
    primarySupply: r.fipLoad.primarySupply,
    loadFrom,
    itemised: r.fipLoad.mode === 'itemised' ? r.fipLoad.loads : undefined,
    lead: heading(n, 'FIP load and standby battery'),
    acknowledged: sizing.state === 'fail' ? acknowledged(r.fipLoad.failNote) : undefined,
  });
}

/** The technician's words about a sizing that does not pass, beside the figures they answer. */
function acknowledged(note: string): string {
  return `<div class="callout fail"><b>Acknowledged by the technician</b>${val(note, 'No note given yet.')}</div>`;
}

function impedanceBadge(flag: string): string {
  switch (flag) {
    case 'ok': return badge('OK', 'pass');
    case 'low': return badge('LOW', 'fail');
    case 'high': return badge('HIGH', 'fail');
    case 'no-reading': return badge('NO READING', 'warn');
    default: return badge('NO LOAD', 'default');
  }
}

function ewisSection(n: number, r: CommissioningRecord, check: EwisCheck): string {
  const e = r.ewis;
  const ecp = panelWords(e.ecpMake, e.ecpModel);
  const line = `${plain(check.lineV)} V`;
  const manyAmps = e.amplifiers.length > 1;
  // A1, A2…: the circuit table names its amplifier by reference, so a long
  // make and model does not wrap every row of it.
  const ampRef = new Map(e.amplifiers.map((a, i) => [a.id, `A${i + 1}`]));

  const ecpRow = `<div class="swap"><div class="pcard new"><div class="k">ECP / amplifier rack</div>`
    + `<div class="name">${val(ecp)}</div><div class="s">${esc([has(e.ecpLocation) ? e.ecpLocation.trim() : '', `${line} speaker line`]
      .filter(Boolean).join(' · '))}</div></div></div>`;

  const ampRows = check.amps.map((a) => {
    const l = a.load;
    const verdict = !l ? badge('NO RATING', 'warn')
      : l.verdict === 'overloaded' ? badge('OVERLOADED', 'fail')
        : l.verdict === 'over-guide' ? badge('PASS · OVER GUIDE', 'warn') : badge('PASS', 'pass');
    const ref = manyAmps ? ampRef.get(a.id) : undefined;
    return `<tr><td>${ref ? `<span class="ref">${esc(ref)}</span>` : ''}${esc(a.label)}</td>`
      + `<td class="num">${a.ratingW !== undefined ? `${plain(a.ratingW)} W × ${plain(a.qty)}` : a.id === 'all' ? `${plain(a.qty)} amps` : '—'}</td>`
      + `<td class="num">${l ? `${plain(l.capacityW)} W` : '—'}</td><td class="num">${l ? `${plain(l.loadW)} W` : '—'}</td>`
      + `<td class="num">${l ? `${Math.round(l.fraction * 100)}%` : '—'}</td>`
      + `<td class="num">${l ? (l.headroomW >= 0 ? `${plain(l.headroomW)} W` : `${plain(-l.headroomW)} W over`) : '—'}</td>`
      + `<td class="ctr">${verdict}</td></tr>`;
  }).join('');
  const ampTable = check.amps.length
    ? `<table class="grid"><thead><tr><th>Amplifier</th><th class="num" style="width:13%">Rating × qty</th>
<th class="num" style="width:11%">Capacity</th><th class="num" style="width:11%">Speaker load</th><th class="num" style="width:9%">Loading</th>
<th class="num" style="width:12%">Headroom</th><th class="ctr" style="width:17%">Result</th></tr></thead><tbody>${ampRows}</tbody></table>`
    : '<p class="none">No amplifier recorded.</p>';

  const byId = new Map(e.circuits.map((c) => [c.id, c]));
  const circuitRows = check.circuits.map((c, i) => {
    const typed = byId.get(c.id);
    const taps = typed && has(typed.totalW) ? `${typed.totalW.trim()} W total`
      : typed && has(typed.speakers) && has(typed.tapW) ? `${typed.speakers.trim()} × ${typed.tapW.trim()} W` : '—';
    const meaning = c.check.flag === 'low' || c.check.flag === 'high' ? c.check.meaning : '';
    const note = [meaning, typed?.note.trim() ?? ''].filter(Boolean).join(' ');
    return `<tr><td>${esc(c.name || `Circuit ${i + 1}`)}</td>`
      + (manyAmps ? `<td class="ctr">${ampRef.has(c.ampId) ? `<span class="ref">${esc(ampRef.get(c.ampId))}</span>` : '<span class="none">Not assigned</span>'}</td>` : '')
      + `<td>${esc(taps)}</td><td class="num">${c.loadW !== undefined ? `${plain(c.loadW)} W` : '—'}</td>`
      + `<td class="num">${c.expectedOhms !== undefined ? `${ohmsText(c.expectedOhms)} Ω` : '—'}</td>`
      + `<td class="num">${c.measuredOhms !== undefined ? `${ohmsText(c.measuredOhms)} Ω` : '—'}</td>`
      + `<td class="ctr">${impedanceBadge(c.check.flag)}</td></tr>`
      + (note ? `<tr class="sub"><td></td><td colspan="${manyAmps ? 6 : 5}">${esc(note)}</td></tr>` : '');
  }).join('');
  const circuitTable = check.circuits.length
    ? `<table class="grid"><thead><tr><th>Circuit</th>${manyAmps ? '<th class="ctr" style="width:9%">Amp</th>' : ''}
<th style="width:17%">Speakers × tap</th><th class="num" style="width:10%">Load</th><th class="num" style="width:13%">Expected (V²/P)</th>
<th class="num" style="width:11%">Measured</th><th class="ctr" style="width:12%">Impedance</th></tr></thead>
<tbody>${circuitRows}<tr class="total"><td colspan="${manyAmps ? 3 : 2}">Total speaker load</td>
<td class="num">${plain(check.totalW)} W</td><td colspan="3"></td></tr></tbody></table>`
    : '<p class="none">No speaker circuits recorded.</p>';

  const overGuide = check.amps.filter((a) => a.load?.verdict === 'over-guide').map((a) => `<li class="warn">`
    + `<strong>Worth a look.</strong> ${esc(a.label)} is at ${Math.round(a.load!.fraction * 100)}% of its rating, above the `
    + `${Math.round(check.guide * 100)}% Safe QLD loading guide. It passes, with little spare for speakers added later.</li>`);

  const example = check.circuits.find((c) => c.loadW !== undefined && c.expectedOhms !== undefined);
  const guides = `Expected impedance is Z = V² ÷ P from the taps recorded${example
    ? ` (${example.name || 'the first circuit'}: ${plain(check.lineV)}² ÷ ${plain(example.loadW!)} W = ${ohmsText(example.expectedOhms!)} Ω)`
    : ''}. A reading more than ${Math.round(check.tolerance * 100)}% below it is flagged LOW (more load than the taps, or a `
    + `partial short), more than ${Math.round(check.tolerance * 100)}% above it HIGH (an open circuit or a missing speaker). `
    + `The ±${Math.round(check.tolerance * 100)}% band and the ${Math.round(check.guide * 100)}% amplifier loading guide are Safe QLD `
    + 'guides, not figures from a standard.';

  const counts = [
    ['Internal strobes', e.strobesInternal], ['External strobes', e.strobesExternal], ['Warden phones', e.wardenPhones],
  ].filter(([, v]) => has(v));
  const countsHtml = counts.length
    ? `<div class="counts">${counts.map(([k, v]) => `<div class="count"><div class="k">${esc(k)}</div><div class="v">${esc(v!.trim())}</div></div>`).join('')}</div>`
    : '';

  const ack = check.state === 'fail' ? acknowledged(e.failNote) : '';
  const battery = e.power === 'own' && check.battery
    ? batteryBlock('ECP standby battery', e.battery, check.battery, {
      loadFrom: 'Measured at the ECP', alarmNote: EWIS_ALARM_NOTE, lead: '<h3>ECP standby battery</h3>', acknowledged: ack,
    })
    : keep(e.power === 'fip'
      ? '<h3>ECP power</h3><div class="callout info"><b>Runs off the FIP\'s supply</b>The EWIS has no battery of its own; '
        + `its load is carried by the FIP standby battery sized above.</div>${ack}`
      : `<h3>ECP power</h3><p class="none">Not answered: own battery, or off the FIP's supply.</p>${ack}`);

  const circuits = `<h3>Speaker circuits</h3>${circuitTable}<div class="source">${esc(guides)}</div>`;
  return `${keep(`${heading(n, 'EWIS / OWS')}
${ecpRow}
<h3>Amplifier loading</h3>${ampTable}
${overGuide.length ? `<ul class="issues">${overGuide.join('')}</ul>` : ''}
${check.pooled ? '<div class="note">Not every circuit is assigned to an amplifier, so the amplifiers are checked together.</div>' : ''}`)}
${check.circuits.length <= KEEP_ROWS ? keep(circuits) : circuits}
${countsHtml}
${battery}`;
}

function equipmentSection(n: number, r: CommissioningRecord): string {
  const items = itemsFor(EQUIPMENT_ITEMS, r.workTypes);
  const half = Math.ceil(items.length / 2);
  const rows: string[] = [];
  for (let i = 0; i < half; i++) {
    const a = items[i]!;
    const b = items[i + half];
    rows.push(`<tr><td>${esc(a.label)}</td><td class="m">${mark(r.equipment[a.key])}</td><td class="gap"></td>`
      + (b ? `<td>${esc(b.label)}</td><td class="m">${mark(r.equipment[b.key])}</td>` : '<td></td><td></td>')
      + '</tr>');
  }
  return keep(`${heading(n, 'Equipment and ancillaries')}<table class="check">${rows.join('')}</table>`);
}

function confirmationsSection(n: number, r: CommissioningRecord): string {
  const items = itemsFor(CONFIRMATION_ITEMS, r.workTypes);
  return keep(`${heading(n, 'Confirmations')}<table class="check">${items.map((i) => {
    const c = r.confirmations[i.key];
    const why = c?.answer === 'NO'
      ? `<span class="why">${has(c.note) ? para(c.note) : 'Answered No, with no note.'}</span>`
      : has(c?.note) ? `<span class="why" style="color:${MUTED}">${para(c!.note)}</span>` : '';
    return `<tr><td>${esc(i.label)}${why}</td><td class="m">${mark(c?.answer)}</td></tr>`;
  }).join('')}</table>`);
}

function signOffSection(n: number, r: CommissioningRecord, companyName: string, issued: boolean): string {
  const tested = formatAuDate(r.testDate);
  const signedOn = issued ? formatAuDate(r.issuedAt) : '';
  return `<div class="keep">
${heading(n, 'Sign-off')}
<p class="declare">The works described in this report were carried out and tested as recorded above.</p>
<div class="sign">
  <div class="sigbox">
    <div class="label">Technician</div>
    <div class="name">${val(r.testerNames)}</div>
    <div class="line">${signature(r.technicianSignature, 'Technician')}</div>
    <div class="meta">${esc(companyName)}${tested ? ` · Tested ${esc(tested)}` : ''}${signedOn ? ` · Completed ${esc(signedOn)}` : ''}</div>
  </div>
  <div class="sigbox">
    <div class="label">Client representative</div>
    <div class="name">${has(r.clientRepName) ? para(r.clientRepName) : '<span class="none">Not named</span>'}</div>
    <div class="line">${has(r.clientSignature) ? signature(r.clientSignature, 'Client representative')
      : '<span class="none">Not signed by a client representative</span>'}</div>
    <div class="meta">${has(r.clientName) ? esc(r.clientName.trim()) : '&nbsp;'}</div>
  </div>
</div>
</div>`;
}

const SLOT_ORDER = new Map(PHOTO_SLOTS.map((s, i) => [s.key, i]));

function photoAppendix(photos: readonly CommissioningPdfPhoto[], missing: number): string {
  if (!photos.length && !missing) return '';
  // In the order the guided list asks for them — before, after, labels — and
  // in the order taken within a slot, so the pages read as the job went.
  const ordered = photos
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (SLOT_ORDER.get(a.p.slot) ?? 99) - (SLOT_ORDER.get(b.p.slot) ?? 99)
      || (a.p.takenAt ?? '').localeCompare(b.p.takenAt ?? '') || a.i - b.i)
    .map(({ p }) => p);
  const cards = ordered.map((p, i) => {
    const label = p.slot === 'other' ? '' : photoSlotLabel(p.slot);
    const caption = p.caption.trim();
    const title = [label, caption].filter(Boolean).join(' — ') || 'Photo';
    const taken = qldMoment(p.takenAt);
    return `<div class="photo"><div class="frame"><img src="${esc(p.uri)}" alt="${esc(title)}" /></div>`
      + `<div class="cap"><span class="n">${i + 1}</span>${esc(title)}${taken ? `<br/><span class="t">Taken ${esc(taken)}</span>` : ''}</div></div>`;
  }).join('');
  const gone = missing
    ? `<div class="callout warn"><b>${missing} photo${missing === 1 ? '' : 's'} not included</b>`
      + `${missing === 1 ? 'It is' : 'They are'} recorded on the report, but the file could not be found on the device that printed it.</div>`
    : '';
  /*
   * A page of their own once there are enough to fill one: the photographs
   * are an appendix to the record, not part of its sign-off. One or two follow
   * the sign-off instead, kept with their heading, because a sheet of paper
   * carrying a single photograph is the report wasting the reader's time.
   */
  return photos.length > 2
    ? `<div class="appendix"><h2>Photographs</h2>${gone}<div class="photos">${cards}</div></div>`
    : keep(`<h2>Photographs</h2>${gone}<div class="photos">${cards}</div>`);
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

export function commissioningHtml(input: CommissioningHtmlInput): string {
  const r = input.record;
  const issued = r.status === 'issued';
  const companyName = input.companyName?.trim() || company.tradingName;
  const loads = commissioningLoads(r);
  const shown = new Set(sectionsFor(r.workTypes, r.ewis.power).map((s) => s.key));
  const note = revisionNote(r);

  let n = 0;
  const sections: string[] = [];
  if (shown.has('panel')) sections.push(panelSection(++n, r));
  if (shown.has('detection')) sections.push(detectionSection(++n, r));
  if (shown.has('zones')) sections.push(zoneSection(++n, r));
  if (shown.has('fipLoad') && loads.fip) sections.push(fipLoadSection(++n, r, loads.fip));
  if (shown.has('ewis') && loads.ewis) sections.push(ewisSection(++n, r, loads.ewis));
  if (shown.has('equipment')) sections.push(equipmentSection(++n, r));
  sections.push(confirmationsSection(++n, r));
  sections.push(signOffSection(++n, r, companyName, issued));

  const job = r.jobExternalId?.trim();
  const closing = `<div class="closing"><span>${esc(['Commissioning report', r.premisesName.trim(), job ? `Job ${job}` : '']
    .filter(Boolean).join(' · '))}</span><span>${esc(`${issued ? `Revision ${currentRevision(r)}` : 'Draft'} · Printed ${formatAuDate(input.generatedAt)}`)}</span></div>`;

  const title = ['Commissioning Report', job ? `Job ${job}` : '', r.premisesName.trim()].filter(Boolean).join(' - ');

  return letterheaded({
    title,
    css: CSS,
    page: commissioningPageBox(r),
    body: `
${titleBlock(r, issued, input.generatedAt)}
${factsTable(r, companyName)}
${headlineTiles(r, loads)}
${issued ? '' : draftBox(r)}
${note ? `<div class="callout warn"><b>Revised report</b>${esc(note)}</div>` : ''}
${summaryBlock(r, loads, issued)}
${failCallouts(r, loads)}
${sections.join('\n')}
${photoAppendix(input.photos ?? [], input.missingPhotos ?? 0)}
${closing}
`,
  });
}
