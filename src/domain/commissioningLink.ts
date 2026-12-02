import {
  currentRevision, hasFipWork, WORK_TYPES, type CommissioningRecord, type CommissioningZoneRow, type NewCommissioning,
  type PanelDetails, type WorkType,
} from '@/domain/commissioning';
import { commissioningLoads, headlineText, revisionNote, workTypesText, type CommissioningLoads } from '@/domain/commissioningCheck';
import { testDateFromJob, testDateSource, type JobForForm } from '@/domain/form72FromJob';
import { FORM72_INBOX, jobCopyState, type JobCopyState } from '@/domain/form72Link';
import { qldDay } from '@/domain/qldTime';
import type { Site } from '@/domain/types';
import { safeFileName } from '@/export/fileNames';

/**
 * A commissioning report and the job it belongs to: starting one from the
 * job card, naming the PDF that goes onto the job, and the email to Lochie.
 *
 * The job already knows the site, the address, the customer and usually what
 * the works were — "FIP Replacement - Ampac to Pertronic" says two of the four
 * work types outright. So a report started from a job arrives with those
 * filled, and each filled value says where it came from, the rule Form 72's
 * job mapping (form72FromJob.ts) is written on. Where the job does not say
 * plainly, nothing is guessed: a work type ticked from a vague title shows the
 * technician sections that do not apply and hides the ones that do.
 */

/** Lochie's inbox. The same address Form 72s go to, by reference, never retyped. */
export const COMMISSIONING_INBOX = FORM72_INBOX;

// ---------------------------------------------------------------------------
// Work types from a job's words
// ---------------------------------------------------------------------------

/*
 * Each rule needs a works word beside its equipment word, in the same clause,
 * so a routine or service title ("Six-monthly routine - FIP & EWIS") guesses
 * nothing: the equipment is named, nothing was done to it. The patterns carry
 * a \b on every alternative for the reason looksLikeHydrantWork gives.
 */
const FIP_WORD = /\b(?:fip|fdcie|fire\s+(?:indicator|alarm|detection)\s+panel|fire\s+panel)\b/i;
const REPLACE_WORD = /\b(?:replace(?:ment|d|s)?|change\s*-?\s*over|swap(?:ped)?|swap\s*out|upgrade[ds]?)\b/i;
const NEW_WORD = /\b(?:new|install(?:ation|ed|s)?|supply\s+(?:and|&)\s+install)\b/i;
const DETECTOR_WORD = /\b(?:detectors?|detection|smoke\s+alarms?|thermals?|multi[-\s]?(?:criteria|sensors?)|dets?)\b/i;
const LIFE_WORD = /\b(?:end\s+of\s+life|10\s*-?\s*y(?:ea)?rs?|ten\s+years?)\b/i;
const EWIS_WORD = /\b(?:ewis|ews|ows|ecp|evac(?:uation)?\s+(?:system|panel)|amplifiers?|amps?|speakers?|strobes?|warden\s+(?:intercom\s+)?phones?|wips?|pa\s+system)\b/i;
const WORKS_WORD = /\b(?:replace(?:ment|d|s)?|change\s*-?\s*over|swap(?:ped)?|upgrade[ds]?|install(?:ation|ed|s)?|supply\s+(?:and|&)\s+install|new|commission(?:ing|ed)?|alteration)\b/i;
const DEFECT_REPAIR = /\bdefect\s+repairs?\b/i;
/** "Panel replacement" on its own is a FIP replacement in this company's jobs; "Replace door panel" is not. */
const BARE_PANEL = /\bpanel\s+(?:replace(?:ment|d)?|change\s*-?\s*over|swap|upgrade)\b|\b(?:replace(?:ment\s+of)?|change\s*-?\s*over|swap|upgrade)\s+(?:the\s+)?panel\b/i;
/** "Replace FIP batteries" is battery work, not a panel replacement. */
const BATTERY_WORD = /\bbatter(?:y|ies)\b/i;

/** Clauses: the job name's own separators, and sentences in a description. */
function clauses(text: string): string[] {
  return text.split(/[.;:\n|,()]+|\s[-–—]\s/).map((c) => c.trim()).filter(Boolean);
}

export interface WorkTypeGuess {
  workTypes: WorkType[];
  /** Where it was read from, for the line under the chips. */
  from?: 'job name' | 'job description';
  /** The words it was read from. */
  evidence?: string;
}

function guessFrom(text: string): { types: Set<WorkType>; evidence: string[] } {
  const types = new Set<WorkType>();
  const evidence: string[] = [];
  let replacement = false;
  let fresh = false;
  for (const c of clauses(text)) {
    const before = types.size + Number(replacement) + Number(fresh);
    const batteryOnly = BATTERY_WORD.test(c) && !/\bpanel\b/i.test(c);
    if (FIP_WORD.test(c) && !batteryOnly) {
      if (REPLACE_WORD.test(c)) replacement = true;
      else if (NEW_WORD.test(c)) fresh = true;
    }
    if (!EWIS_WORD.test(c) && !batteryOnly && BARE_PANEL.test(c)) replacement = true;
    if (DETECTOR_WORD.test(c) && (REPLACE_WORD.test(c) || LIFE_WORD.test(c))) types.add('detection');
    if (EWIS_WORD.test(c) && WORKS_WORD.test(c)) types.add('ewis');
    if (types.size + Number(replacement) + Number(fresh) > before) evidence.push(c);
  }
  // "Defect Repair - 6 x Smoke Detectors": the works word and the equipment
  // sit either side of the job name's dash, which is how the office names them.
  if (DEFECT_REPAIR.test(text)) {
    const n = types.size;
    if (DETECTOR_WORD.test(text)) types.add('detection');
    if (EWIS_WORD.test(text)) types.add('ewis');
    if (types.size > n) evidence.splice(0, evidence.length, text.trim());
  }
  // A replacement that names the new panel ("Replace FIP with new Pertronic")
  // is a replacement, not two jobs.
  if (replacement) types.add('fip-replacement');
  else if (fresh) types.add('new-fip');
  return { types, evidence };
}

const ordered = (types: Set<WorkType>): WorkType[] => WORK_TYPES.map((w) => w.key).filter((k) => types.has(k));

function clip(text: string, max = 160): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The work types a job's own words make obvious, and nothing else.
 *
 * The name (with the job type) is read first; the description only when the
 * name says nothing, because a description is long enough to mention every
 * system on the site in passing.
 */
export function guessWorkTypes(job: { title?: string; jobType?: string; jobTypeRaw?: string; descriptionText?: string }): WorkTypeGuess {
  const name = [job.title, job.jobTypeRaw, job.jobType].filter((s) => s && s.trim()).join(' · ');
  const fromName = guessFrom(name);
  if (fromName.types.size) {
    return { workTypes: ordered(fromName.types), from: 'job name', evidence: clip(name) };
  }
  const description = job.descriptionText?.trim();
  if (description) {
    const fromDescription = guessFrom(description);
    if (fromDescription.types.size) {
      return { workTypes: ordered(fromDescription.types), from: 'job description', evidence: clip(fromDescription.evidence.join(' · ')) };
    }
  }
  return { workTypes: [] };
}

/** The line under the chips: "Picked from the job name: “FIP Replacement - …”". */
export function guessLine(guess: WorkTypeGuess): string | undefined {
  if (!guess.workTypes.length || !guess.from) return undefined;
  return `Picked from the ${guess.from}: “${guess.evidence ?? ''}”. Change them if the works were different.`;
}

// ---------------------------------------------------------------------------
// A new report from a job
// ---------------------------------------------------------------------------

/** The job fields this reads: Form 72's, plus the local id and the description. */
export interface JobForCommissioning extends JobForForm {
  /** The job row's local id, for a job that has no Simpro number yet. */
  id?: string;
  descriptionText?: string;
}

/** A contact as the job mirror holds one. */
export interface ContactLike {
  name: string;
  email?: string;
  workPhone?: string;
  mobile?: string;
}

export interface CommissioningContext {
  /** Today's Queensland day, yyyy-mm-dd. */
  today: string;
  /** The local site record, where the job's site resolved to one. */
  site?: Site | null;
  /** The job's site contact, from the mirror. */
  siteContact?: ContactLike | null;
  /** From the app's settings. */
  technicianName?: string;
  /** The signed-in Simpro user's name, used when settings hold none. */
  sessionLabel?: string;
  /** The site's imported panel, as make and model words. */
  sitePanel?: { make: string; model: string };
  /** The zone table worked out from the site's panel config (commissioningAutofill). */
  zoneResults?: CommissioningZoneRow[];
}

export interface CommissioningFromJob {
  input: NewCommissioning;
  guess: WorkTypeGuess;
  /** What was filled and where each value came from, one line each. */
  filled: string[];
  /** What the job could not supply. */
  notFilled: string[];
}

function contactText(c: ContactLike | null | undefined): string | undefined {
  if (!c?.name?.trim()) return undefined;
  return [c.name.trim(), c.mobile?.trim() || c.workPhone?.trim(), c.email?.trim()].filter(Boolean).join(' · ');
}

function siteContactText(site: Site | null | undefined): string | undefined {
  if (!site?.contactName?.trim()) return undefined;
  return [site.contactName.trim(), site.contactMobile?.trim() || site.contactWorkPhone?.trim(), site.contactEmail?.trim()]
    .filter(Boolean).join(' · ');
}

/**
 * The whole mapping, from the job and what the phone holds about its site.
 *
 * The site record wins for the name and address because it holds the suburb
 * and postcode as fields; the job's address is the fallback. Which source
 * actually supplied each value is what the `filled` lines say.
 */
export function commissioningFromJob(job: JobForCommissioning, ctx: CommissioningContext): CommissioningFromJob {
  const filled: string[] = [];
  const notFilled: string[] = [];
  const site = ctx.site ?? undefined;

  const nameFromSite = site?.name?.trim() || undefined;
  const nameFromJob = job.siteName?.trim() || undefined;
  const premisesName = nameFromSite ?? nameFromJob ?? '';
  if (premisesName) filled.push(`Premises from the ${nameFromSite ? 'site record' : 'job'} — ${premisesName}`);
  else notFilled.push('Name of the premises. Neither the job nor the site record names one.');

  const addressFromSite = site
    ? [site.address, site.suburb, site.state, site.postcode].filter((s) => s && s.trim()).join(' ') || undefined
    : undefined;
  const addressFromJob = job.address?.trim() || undefined;
  const premisesAddress = addressFromSite ?? addressFromJob ?? '';
  if (premisesAddress) filled.push(`Address from the ${addressFromSite ? 'site record' : 'job'} — ${premisesAddress}`);
  else notFilled.push('Premises address. Neither the job nor the site record holds one.');

  const clientFromJob = job.customerName?.trim() || undefined;
  const clientFromSite = site?.clientName?.trim() || undefined;
  const clientName = clientFromJob ?? clientFromSite ?? '';
  if (clientName) filled.push(`Client from the ${clientFromJob ? 'job' : 'site record'} — ${clientName}`);

  const contactFromJob = contactText(ctx.siteContact);
  const contactFromSite = siteContactText(site);
  const clientContact = contactFromJob ?? contactFromSite ?? '';
  if (clientContact) filled.push(`Contact from the ${contactFromJob ? 'job\'s site contact' : 'site record'} — ${clientContact}`);

  const testDate = testDateFromJob(job, ctx.today);
  filled.push(`Test date ${qldDay(testDate) ?? testDate}, from ${testDateSource(job, ctx.today)}`);

  const fromSettings = ctx.technicianName?.trim() || undefined;
  const fromSession = ctx.sessionLabel?.trim() || undefined;
  const testerNames = fromSettings ?? fromSession ?? '';
  if (testerNames) filled.push(`Tester from ${fromSettings ? 'your settings' : 'the signed-in Simpro user'} — ${testerNames}`);
  else notFilled.push('Tester name. Set yours in Settings so it fills itself in.');

  const guess = guessWorkTypes(job);
  if (guess.workTypes.length) filled.push(`Work types from the ${guess.from} — ${workTypesText({ workTypes: guess.workTypes })}`);
  else notFilled.push('The work types. The job does not say plainly — pick them at the top.');

  const panel: Partial<PanelDetails> = {};
  if (guess.workTypes.includes('fip-replacement') && ctx.sitePanel && (ctx.sitePanel.make.trim() || ctx.sitePanel.model.trim())) {
    // The panel on the phone is the one the site's config was taken from,
    // which on a replacement job is the panel coming out.
    panel.oldMake = ctx.sitePanel.make.trim();
    panel.oldModel = ctx.sitePanel.model.trim();
    filled.push(`Old panel from the site's imported panel — ${[panel.oldMake, panel.oldModel].filter(Boolean).join(' ')}`);
  }

  /*
   * The zone table goes in only on panel work, where every zone is tested, and
   * goes in marked as the config's until the technician confirms it
   * (CommissioningZoneRow). On a detector swap the config's zones are not what
   * was tested today, and a table nobody looked at would print as tested; the
   * Zone test results section offers the fill instead.
   */
  const configZones = ctx.zoneResults?.filter((z) => z.qty.trim() || z.deviceTypes.trim()).length ? ctx.zoneResults : undefined;
  const zoneResults = configZones && hasFipWork(guess.workTypes)
    ? configZones.map((z) => (z.qty.trim() || z.deviceTypes.trim() ? { ...z, fromConfig: true } : { ...z }))
    : undefined;
  if (zoneResults) {
    const n = zoneResults.filter((z) => z.qty.trim()).length;
    filled.push(`Zone test table from the site's panel config — ${n} zone${n === 1 ? '' : 's'}. Confirm it in Zone test results.`);
  }

  return {
    input: {
      siteId: job.siteId ?? site?.id,
      jobExternalId: job.externalId?.trim() || undefined,
      jobLocalId: job.id,
      jobTitle: job.title?.trim() || undefined,
      premisesName,
      premisesAddress,
      clientName,
      clientContact,
      workTypes: guess.workTypes,
      workTypesFrom: guess.workTypes.length ? guessLine(guess) : undefined,
      testerNames,
      testDate,
      panel: Object.keys(panel).length ? panel : undefined,
      zoneResults,
    },
    guess,
    filled,
    notFilled,
  };
}

// ---------------------------------------------------------------------------
// The PDF's name, and the email
// ---------------------------------------------------------------------------

/**
 * The PDF's name without the extension.
 *
 * Each revision has its own name, so a revision is a new file on the job and a
 * new item on the queue rather than an overwrite of the one the office already
 * holds. A draft preview carries "(draft)", so it can never land on top of a
 * file that was queued.
 */
export function commissioningFileBase(
  r: Pick<CommissioningRecord, 'jobExternalId' | 'premisesName' | 'status' | 'revision'>,
  opts: { draft?: boolean } = {},
): string {
  const rev = currentRevision(r);
  const job = r.jobExternalId?.trim() || 'No job';
  const premises = r.premisesName.trim() || 'Site';
  const draft = opts.draft ?? r.status !== 'issued';
  return safeFileName(
    `Commissioning Report - ${job} - ${premises}${rev >= 2 ? ` - Rev ${rev}` : ''}${draft ? ' (draft)' : ''}`,
    'Commissioning Report',
  );
}

/** The issued PDF's name on the job: "Commissioning Report - 12345 - Example Tower.pdf". */
export function commissioningAttachmentName(
  r: Pick<CommissioningRecord, 'jobExternalId' | 'premisesName' | 'status' | 'revision'>,
): string {
  return `${commissioningFileBase(r, { draft: false })}.pdf`;
}

export function commissioningSubject(r: Pick<CommissioningRecord, 'jobExternalId' | 'premisesName' | 'status' | 'revision'>): string {
  const rev = currentRevision(r);
  const job = r.jobExternalId?.trim();
  return `Commissioning report — ${r.premisesName.trim() || 'Site'} — ${job ? `Job ${job}` : 'no job linked'}`
    + `${rev >= 2 ? ` (revision ${rev})` : ''}`;
}

/**
 * The email to Lochie: enough to know what the attachment is and whether it
 * needs him, without opening it.
 */
export function commissioningEmailBody(r: CommissioningRecord, loads: CommissioningLoads = commissioningLoads(r)): string {
  const job = r.jobExternalId?.trim();
  const tested = r.testDate ? qldDay(r.testDate) : undefined;
  const lines = [
    `Commissioning report for ${r.premisesName.trim() || 'the site'}${r.premisesAddress.trim() ? `, ${r.premisesAddress.trim()}` : ''}.`,
    job ? `Simpro job ${job}${r.jobTitle?.trim() ? ` — ${r.jobTitle.trim()}` : ''}.` : 'Not linked to a Simpro job.',
    revisionNote(r) ?? '',
    r.workTypes.length ? `Works: ${workTypesText(r)}.` : '',
    headlineText(r, loads) ? `${headlineText(r, loads)}.` : '',
    r.testerNames.trim() ? `Tested by ${r.testerNames.trim()}${tested ? ` on ${tested}` : ''}.` : '',
    loads.fip?.state === 'fail' && r.fipLoad.failNote.trim() ? `FIP battery sizing does not pass — ${r.fipLoad.failNote.trim()}` : '',
    loads.ewis?.state === 'fail' && r.ewis.failNote.trim() ? `EWIS does not pass — ${r.ewis.failNote.trim()}` : '',
  ].filter(Boolean);
  return [...lines, '', 'Sent from the Safe QLD app.'].join('\n');
}

// ---------------------------------------------------------------------------
// The job copy line
// ---------------------------------------------------------------------------

/**
 * Form 72's job-copy sentence, in a commissioning report's words.
 *
 * Every queue-row state is Form 72's own (jobCopyState): what became of the
 * upload is the same question for any PDF. Only the lines that name "the
 * form" — no job yet, and linked but not yet queued — are said again here.
 */
export function commissioningJobCopy(input: Parameters<typeof jobCopyState>[0]): JobCopyState {
  const state = jobCopyState(input);
  if (!input.jobExternalId?.trim()) {
    return {
      ...state,
      line: 'The office files this report against the job the works were done under. Link it and the PDF goes onto it '
        + `${input.issued ? 'straight away' : 'when the report is completed'}.`,
    };
  }
  if (!input.attachedAt) {
    return {
      ...state,
      line: input.issued
        ? 'Completed, and not yet on the job. Queue the PDF to put it there.'
        : 'The PDF goes onto this job when the report is completed.',
    };
  }
  return state;
}

// ---------------------------------------------------------------------------
// Panel makes, and the search box
// ---------------------------------------------------------------------------

/**
 * Makes the company meets, before anything the phone has seen. The import
 * catalogue knows the brands whose files it reads; Bosch and the rest still
 * get replaced.
 */
export const COMMON_PANEL_MAKES = [
  'Ampac', 'Pertronic', 'Notifier', 'Simplex', 'Vigilant', 'Bosch', 'Siemens', 'Fusion', 'Brooks', 'Kentec',
] as const;

/** A catalogue label that is a make, not a description of a file ("NCF site file (brand unconfirmed)"). */
const looksLikeMake = (label: string): boolean => /^[A-Za-z][A-Za-z0-9-]*( [A-Za-z0-9-]+)?$/.test(label.trim());

/**
 * The make chips: the common makes, the import catalogue's, and any the
 * caller adds (the site's panel, earlier reports), once each.
 */
export function panelMakeChoices(catalogueLabels: readonly string[], extra: readonly string[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...extra, ...COMMON_PANEL_MAKES, ...catalogueLabels.filter(looksLikeMake)]) {
    const make = raw.trim();
    const key = make.toLowerCase();
    if (!make || seen.has(key)) continue;
    seen.add(key);
    out.push(make);
  }
  return out;
}

/** The catalogue's models for a make, where it knows any. */
export function panelModelChoices(
  catalogue: readonly { brandLabel: string; models: readonly string[] }[],
  make: string,
): string[] {
  const key = make.trim().toLowerCase();
  if (!key) return [];
  const models = catalogue.filter((p) => p.brandLabel.trim().toLowerCase() === key).flatMap((p) => p.models);
  return [...new Set(models)];
}

/** The fields the list's search box reads (followUpMatches), off a commissioning record. */
export function commissioningSearchFields<T extends CommissioningRecord & { siteNow?: Record<string, string | null | undefined> }>(r: T): {
  siteName: string; siteAddress: string; systemLabel: string; jobExternalId?: string; jobTitle?: string;
  siteNow?: Record<string, string | null | undefined>;
} {
  return {
    siteName: r.premisesName,
    siteAddress: r.premisesAddress,
    systemLabel: [workTypesText(r), r.clientName].filter(Boolean).join(' '),
    jobExternalId: r.jobExternalId,
    jobTitle: r.jobTitle,
    siteNow: r.siteNow,
  };
}
