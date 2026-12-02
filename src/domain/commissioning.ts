/**
 * Commissioning report for service works: a fire indicator panel replaced or
 * newly installed, detectors replaced, an EWIS or OWS replaced or added.
 *
 * Built from the company's "TEST RESULTS, BASELINE DATA" sheet, which the
 * baseline module (domain/baseline.ts) still reproduces field for field for
 * new installations. This is the same sheet cut to what service works
 * actually do: the work types picked at the top decide which sections a
 * technician sees, so somebody swapping twelve smoke detectors is never asked
 * about amplifier loading.
 *
 * What the office asks of the record — which job, which site, whether it has
 * been completed, whether the PDF reached the job and Lochie — is plain
 * fields. The sections are typed text, held exactly as typed (a figure is read
 * off its text only when something is worked out from it, the battery
 * calculator's lesson), and stored whole as JSON parts.
 *
 * Everything that judges the record lives in domain/commissioningCheck.ts and
 * domain/commissioningLoad.ts; this file is the shape and the vocabulary, so
 * those two can import it without importing each other's screen.
 */

import type { LoadDraft } from '@/calc/batteryLoads';
import { TA_DEFAULT } from '@/calc/battery';
import { AMPLIFIER_LOAD_GUIDE, IMPEDANCE_TOLERANCE_GUIDE } from '@/calc/speakerLine';
import type { YesNo, ZoneTestRow } from '@/domain/baseline';
import { qldIsoDay } from '@/domain/qldTime';
import type { DeviceType } from '@/domain/types';
import { DEVICE_TYPE_LABEL } from '@/parsers/deviceType';

export type { YesNo, ZoneTestRow } from '@/domain/baseline';

// ---------------------------------------------------------------------------
// Work types and sections
// ---------------------------------------------------------------------------

export type WorkType = 'fip-replacement' | 'new-fip' | 'detection' | 'ewis';

export const WORK_TYPES: readonly { key: WorkType; label: string; blurb: string }[] = [
  { key: 'fip-replacement', label: 'FIP replacement', blurb: 'Existing panel swapped for a new one' },
  { key: 'new-fip', label: 'New FIP', blurb: 'A new panel installed' },
  { key: 'detection', label: 'Detection replacement', blurb: 'Detectors or bases replaced' },
  { key: 'ewis', label: 'EWIS / OWS', blurb: 'ECP, amplifiers, speakers or strobes' },
];

export function workTypeLabel(key: WorkType): string {
  return WORK_TYPES.find((w) => w.key === key)?.label ?? key;
}

/** Either panel work type: the two that put a panel, its battery and its ancillaries in front of the tech. */
export const FIP_WORK: readonly WorkType[] = ['fip-replacement', 'new-fip'];

/** Which work types a section, checklist line or photo applies to. 'all' is every job. */
export type Applies = readonly WorkType[] | 'all';

export function applies(appliesTo: Applies, workTypes: readonly WorkType[]): boolean {
  return appliesTo === 'all' || appliesTo.some((w) => workTypes.includes(w));
}

export function hasFipWork(workTypes: readonly WorkType[]): boolean {
  return FIP_WORK.some((w) => workTypes.includes(w));
}

export type SectionKey = 'job' | 'panel' | 'detection' | 'zones' | 'fipLoad' | 'ewis'
  | 'equipment' | 'confirmations' | 'photos' | 'signoff';

export interface SectionDef {
  key: SectionKey;
  title: string;
  blurb: string;
  appliesTo: Applies;
}

/** In the order the screen and the PDF show them. */
export const SECTIONS: readonly SectionDef[] = [
  { key: 'job', title: 'Job and site', blurb: 'Premises, client and the job the works were done under', appliesTo: 'all' },
  { key: 'panel', title: 'Fire indicator panel', blurb: 'Old and new panel, monitoring', appliesTo: FIP_WORK },
  { key: 'detection', title: 'Detection replacements', blurb: 'What was removed, what went in, and why', appliesTo: ['detection'] },
  { key: 'zones', title: 'Zone test results', blurb: 'Devices tested in each zone', appliesTo: [...FIP_WORK, 'detection'] },
  { key: 'fipLoad', title: 'FIP load and battery', blurb: 'Measured currents and the standby battery', appliesTo: FIP_WORK },
  { key: 'ewis', title: 'EWIS / OWS', blurb: 'Amplifiers, speaker circuits and the ECP battery', appliesTo: ['ewis'] },
  { key: 'equipment', title: 'Equipment and ancillaries', blurb: 'What is fitted and connected', appliesTo: [...FIP_WORK, 'ewis'] },
  { key: 'confirmations', title: 'Confirmations', blurb: 'What was checked before leaving', appliesTo: 'all' },
  { key: 'photos', title: 'Photos', blurb: 'Before, after and the labels that date things', appliesTo: 'all' },
  { key: 'signoff', title: 'Sign off', blurb: 'Who tested it, and when', appliesTo: 'all' },
];

export function sectionTitle(key: SectionKey): string {
  return SECTIONS.find((s) => s.key === key)?.title ?? key;
}

/**
 * The sections a record with these work types shows. With none picked, only
 * the ones every job has.
 *
 * The FIP's battery is also sized on EWIS work whose EWIS runs off the FIP's
 * supply: an amplifier added to an in-panel OWS is alarm load the FIP battery
 * has to carry, and without this an EWIS-only report sized no battery at all
 * while saying the FIP's covered it. Like slotsFor, that one depends on the
 * record rather than the work types, so it takes the EWIS power answer.
 */
export function sectionsFor(workTypes: readonly WorkType[], ewisPower: EwisPower = ''): SectionDef[] {
  const shown = SECTIONS.filter((s) => applies(s.appliesTo, workTypes));
  if (shown.some((s) => s.key === 'fipLoad') || !ewisRunsOffFip(workTypes, ewisPower)) return shown;
  /*
   * Here only because of the EWIS section's power answer, so it comes straight
   * after that section. In its usual place it appeared above the section the
   * technician was in, and Next, which only looks further down, never reached it.
   */
  const at = shown.findIndex((s) => s.key === 'ewis');
  const fipLoad = SECTIONS.find((s) => s.key === 'fipLoad')!;
  return [...shown.slice(0, at + 1), fipLoad, ...shown.slice(at + 1)];
}

/** EWIS work whose EWIS has no battery of its own: the FIP's battery carries it. */
export function ewisRunsOffFip(workTypes: readonly WorkType[], ewisPower: EwisPower): boolean {
  return workTypes.includes('ewis') && ewisPower === 'fip';
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export type OldPanelFate = 'removed' | 'left-on-site' | '';

export interface PanelDetails {
  oldMake: string;
  oldModel: string;
  oldFate: OldPanelFate;
  newMake: string;
  newModel: string;
  firmware: string;
  serial: string;
  location: string;
  /** Text boxes, read with parseFigure where a number is wanted. */
  loops: string;
  zones: string;
  /** Whether the panel is monitored by a monitoring provider at all. */
  monitored: YesNo;
  monitoringProvider: string;
  /** The brigade or ASE identifier the provider knows the site by. */
  brigadeId: string;
  /** Whether the provider confirmed the alarm signal arrived. */
  signalReceived: YesNo;
  /** HH:MM, Queensland time, as typedClock reads it. */
  signalTime: string;
  signalOperator: string;
  /** Required when the signal was not received: what happened instead. */
  signalNote: string;
}

// ---------------------------------------------------------------------------
// Detection replacements
// ---------------------------------------------------------------------------

export type ReplacementReason = 'end-of-life' | 'faulty' | 'unsuitable' | 'upgrade' | 'other';

export const REPLACEMENT_REASONS: readonly { key: ReplacementReason; label: string }[] = [
  { key: 'end-of-life', label: 'End of life (10 yr)' },
  { key: 'faulty', label: 'Faulty' },
  { key: 'unsuitable', label: 'Unsuitable for environment' },
  { key: 'upgrade', label: 'Upgrade' },
  { key: 'other', label: 'Other' },
];

export function reasonLabel(key: ReplacementReason | ''): string {
  return REPLACEMENT_REASONS.find((r) => r.key === key)?.label ?? '';
}

export interface DetectionRow {
  id: string;
  /** Zone or loop as the tech writes it: "3", "L1 Z3". */
  zone: string;
  location: string;
  /** The type removed. */
  oldType: string;
  /** The type and/or model fitted. */
  newType: string;
  qty: string;
  reason: ReplacementReason | '';
  /** The removed device's date code, which is usually the reason it went. */
  dateCode: string;
  tested: YesNo;
  /** Required when the device was not tested: why not. */
  note: string;
  /**
   * Required when the reason is Other: the reason in words. Its own field,
   * because a row can be both Other and not tested, and one note answering
   * both lost the reason. Absent on rows written before it existed.
   */
  reasonNote?: string;
}

/**
 * The device types a detection replacement is about, in the order a
 * technician reaches for them. Sounders and modules are not here: replacing
 * those is not detection work, and a chip for them would invite the record to
 * say otherwise.
 */
export const DETECTION_DEVICE_TYPES: readonly DeviceType[] = [
  'smoke-photo', 'smoke-ion', 'smoke', 'heat', 'multi', 'beam', 'flame', 'duct', 'aspirating', 'mcp',
];

/** The chips for "removed" and "fitted": the detector labels the rest of the app uses, and a base. */
export function detectionTypeChoices(): string[] {
  return [...DETECTION_DEVICE_TYPES.map((t) => DEVICE_TYPE_LABEL[t]), 'Detector base'];
}

/** A blank detection row; a quick-add fills qty, type and zone. */
export function newDetectionRow(id: string, fields: Partial<Omit<DetectionRow, 'id'>> = {}): DetectionRow {
  return {
    id, zone: '', location: '', oldType: '', newType: '', qty: '', reason: '', dateCode: '', tested: '', note: '',
    reasonNote: '',
    ...fields,
  };
}

/** A whole-number quantity off a text box. Blank, nonsense, fractions and negatives are nothing. */
export function wholeQty(text: string | undefined): number {
  const t = (text ?? '').trim();
  if (!/^\d+$/.test(t)) return 0;
  return Number(t);
}

export interface DetectionTotals {
  rows: number;
  devices: number;
  tested: number;
  /** Devices by fitted type (or removed type where nothing fitted is recorded), largest first. */
  byType: { type: string; qty: number }[];
  byReason: { reason: ReplacementReason; qty: number }[];
}

export function detectionTotals(rows: readonly DetectionRow[]): DetectionTotals {
  let devices = 0;
  let tested = 0;
  let counted = 0;
  const byType = new Map<string, number>();
  const byReason = new Map<ReplacementReason, number>();
  for (const r of rows) {
    const q = wholeQty(r.qty);
    if (!q) continue;
    counted++;
    devices += q;
    if (r.tested === 'YES') tested += q;
    const type = r.newType.trim() || r.oldType.trim() || 'Device';
    byType.set(type, (byType.get(type) ?? 0) + q);
    if (r.reason) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + q);
  }
  return {
    rows: counted,
    devices,
    tested,
    byType: [...byType.entries()].map(([type, qty]) => ({ type, qty })).sort((a, b) => b.qty - a.qty),
    byReason: REPLACEMENT_REASONS.filter((r) => byReason.has(r.key)).map((r) => ({ reason: r.key, qty: byReason.get(r.key)! })),
  };
}

/**
 * The rows "Mark tested" answers: rows with devices on them and no Tested
 * answer yet.
 *
 * Unanswered only, as "The other N are N/A" fills only unanswered equipment
 * lines. A row answered No carries its reason ("locked plant room, no
 * access"), and a sweep that turned it into Yes printed TESTED over that
 * reason and told the office every device was tested.
 */
export function unansweredTestRows(rows: readonly DetectionRow[]): DetectionRow[] {
  return rows.filter((r) => wholeQty(r.qty) > 0 && !r.tested);
}

/** The rows with every unanswered one marked tested, and the No answers left as they are. */
export function markUnansweredTested(rows: readonly DetectionRow[]): DetectionRow[] {
  const unanswered = new Set(unansweredTestRows(rows).map((r) => r.id));
  return rows.map((r) => (unanswered.has(r.id) ? { ...r, tested: 'YES' as const } : r));
}

// ---------------------------------------------------------------------------
// Zone test results
// ---------------------------------------------------------------------------

/**
 * A zone test row, and whether it came from the site's panel config rather
 * than the technician.
 *
 * The config says what is on each zone, not what was tested today, and on a
 * panel replacement it is the old panel's import. A row filled from it is
 * marked until the technician confirms the table or changes the row, and a
 * marked row stops Complete: a test record of devices nobody tested is worse
 * than a blank one.
 */
export interface CommissioningZoneRow extends ZoneTestRow {
  fromConfig?: boolean;
}

/** Rows filled from the config and not yet confirmed, that say anything. */
export function unconfirmedZoneRows(rows: readonly CommissioningZoneRow[]): CommissioningZoneRow[] {
  return rows.filter((z) => z.fromConfig && (z.qty.trim() || z.deviceTypes.trim()));
}

/** The table with every row confirmed as tested. */
export function confirmZoneRows(rows: readonly CommissioningZoneRow[]): CommissioningZoneRow[] {
  return rows.map(({ fromConfig: _, ...z }) => z);
}

// ---------------------------------------------------------------------------
// FIP load and battery
// ---------------------------------------------------------------------------

/** New battery, in service over 12 months, or '' to decide from the dates. */
export type BatteryAgeing = 'new' | 'in-service' | '';

/** A battery as it is read on site. Every figure is the text typed; amps, not milliamps, as the template has them. */
export interface BatteryReadings {
  quiescentA: string;
  alarmA: string;
  /** Nominal battery voltage, '24' for two 12 V units in series. */
  voltage: string;
  /** Capacity fitted, Ah at the 20 h rate. */
  ah: string;
  type: string;
  /** ISO days. */
  made: string;
  installed: string;
  ageing: BatteryAgeing;
  /** Whether the power-supply-failure signal is continuously monitored: 24 h standby when it is, 72 h when not. */
  monitored: boolean;
  /** Alarm period in minutes. Blank is the calculator's 30. */
  alarmMinutes: string;
  /** Power supply continuous rating and charge current, amps. */
  psuRatingA: string;
  chargeCurrentA: string;
  /** Float voltage measured at the battery, and the battery maker's figure where typed. */
  floatV: string;
  floatSpecV: string;
  /** The largest battery the cabinet takes, Ah; optional. */
  panelMaxAh: string;
  /** Average battery temperature, °C; optional. */
  tempC: string;
}

export type LoadMode = 'measured' | 'itemised';

export interface FipLoad extends BatteryReadings {
  /** Measured currents at the panel, or the battery calculator's own load list. */
  mode: LoadMode;
  /** Itemised mode only: the calculator's load rows, as text. */
  loads: LoadDraft[];
  /** The template's "Primary power and source": "230 V a.c. from DB-G, circuit 14". */
  primarySupply: string;
  /** Required when the sizing fails: what was done or agreed about it. */
  failNote: string;
}

// ---------------------------------------------------------------------------
// EWIS / OWS
// ---------------------------------------------------------------------------

export type LineVoltage = '100' | '70' | '50';

export interface Amplifier {
  id: string;
  make: string;
  model: string;
  ratingW: string;
  /** How many of this amplifier share the circuits assigned to the row. Blank is one. */
  qty: string;
}

export interface EwisCircuit {
  id: string;
  /** "Zone 1", "Level 2 east". */
  name: string;
  /** The amplifier row the circuit is on; '' when not assigned. */
  ampId: string;
  speakers: string;
  tapW: string;
  /** A total typed wins over speakers × tap. */
  totalW: string;
  measuredOhms: string;
  note: string;
}

/** Whether the EWIS carries its own battery, or runs off the FIP's (which the FIP sizing then covers). */
export type EwisPower = 'own' | 'fip' | '';

export interface EwisDetails {
  ecpMake: string;
  ecpModel: string;
  ecpLocation: string;
  lineVoltage: LineVoltage;
  amplifiers: Amplifier[];
  circuits: EwisCircuit[];
  /** Impedance tolerance, percent. A Safe QLD guide, editable. */
  tolerancePct: string;
  /** Amplifier loading guide, percent. A Safe QLD guide, editable. */
  loadGuidePct: string;
  strobesInternal: string;
  strobesExternal: string;
  wardenPhones: string;
  power: EwisPower;
  battery: BatteryReadings;
  /** Required when an amplifier is overloaded or the EWIS battery fails. */
  failNote: string;
}

export function newAmplifier(id: string, fields: Partial<Omit<Amplifier, 'id'>> = {}): Amplifier {
  return { id, make: '', model: '', ratingW: '', qty: '', ...fields };
}

export function newCircuit(id: string, fields: Partial<Omit<EwisCircuit, 'id'>> = {}): EwisCircuit {
  return { id, name: '', ampId: '', speakers: '', tapW: '', totalW: '', measuredOhms: '', note: '', ...fields };
}

// ---------------------------------------------------------------------------
// Checklists
// ---------------------------------------------------------------------------

export type EquipmentKey = 'ows-amplifiers' | 'external-strobe' | 'internal-strobes' | 'warden-phones'
  | 'mech-plant-shutdown' | 'ev-shutdown' | 'security-interface' | 'door-release' | 'lift-homing'
  | 'gas-plant-shutdown' | 'pump-run-signal' | 'smoke-control';

export type ConfirmationKey = 'all-devices-tested' | 'zoning-correct' | 'monitoring-end-to-end'
  | 'ancillaries-tested' | 'block-plan-updated' | 'log-book' | 'old-equipment-removed'
  | 'detectors-suit-environment' | 'ews-tones-correct' | 'left-normal' | 'baseline-in-manual';

export interface ChecklistItem<K extends string> {
  key: K;
  label: string;
  appliesTo: Applies;
}

const FIP_EWIS: readonly WorkType[] = [...FIP_WORK, 'ewis'];
const FIP_DETECTION: readonly WorkType[] = [...FIP_WORK, 'detection'];

/** The template's EQUIPMENT FITTED list, then the ancillaries service works touch. */
export const EQUIPMENT_ITEMS: readonly ChecklistItem<EquipmentKey>[] = [
  { key: 'ows-amplifiers', label: 'OWS amplifiers', appliesTo: FIP_EWIS },
  { key: 'external-strobe', label: 'External strobe', appliesTo: FIP_EWIS },
  { key: 'internal-strobes', label: 'Internal strobes', appliesTo: FIP_EWIS },
  { key: 'warden-phones', label: 'Warden phones', appliesTo: FIP_EWIS },
  { key: 'mech-plant-shutdown', label: 'Mechanical plant shutdown', appliesTo: FIP_WORK },
  { key: 'ev-shutdown', label: 'EV shutdown', appliesTo: FIP_WORK },
  { key: 'security-interface', label: 'Security interface', appliesTo: FIP_WORK },
  { key: 'door-release', label: 'Door release / hold-open', appliesTo: FIP_WORK },
  { key: 'lift-homing', label: 'Lift homing', appliesTo: FIP_WORK },
  { key: 'gas-plant-shutdown', label: 'Gas / plant shutdown', appliesTo: FIP_WORK },
  { key: 'pump-run-signal', label: 'Sprinkler / hydrant pump run signal', appliesTo: FIP_WORK },
  { key: 'smoke-control', label: 'Smoke exhaust / stair pressurisation', appliesTo: FIP_WORK },
];

/** What a tech confirms before leaving. A NO needs a short note. */
export const CONFIRMATION_ITEMS: readonly ChecklistItem<ConfirmationKey>[] = [
  { key: 'all-devices-tested', label: '100% of new and replaced devices tested', appliesTo: 'all' },
  { key: 'zoning-correct', label: 'Zoning correct per the block plan and AS 1670.1', appliesTo: FIP_DETECTION },
  { key: 'monitoring-end-to-end', label: 'Monitoring / brigade signal tested end to end', appliesTo: FIP_WORK },
  { key: 'ancillaries-tested', label: 'Ancillary controls tested', appliesTo: FIP_EWIS },
  { key: 'block-plan-updated', label: 'Zone chart / block plan updated', appliesTo: FIP_DETECTION },
  { key: 'log-book', label: 'Log book entry made', appliesTo: 'all' },
  { key: 'old-equipment-removed', label: 'Old equipment removed and disposed of', appliesTo: ['fip-replacement', 'detection', 'ewis'] },
  { key: 'detectors-suit-environment', label: 'Detectors suit the environmental conditions', appliesTo: FIP_DETECTION },
  { key: 'ews-tones-correct', label: 'Alert and evacuation tones and messages correct in every zone', appliesTo: ['ewis'] },
  { key: 'left-normal', label: 'Site left clean and system left normal — no faults, no isolations', appliesTo: 'all' },
  { key: 'baseline-in-manual', label: 'Baseline data provided in the client manual', appliesTo: FIP_EWIS },
];

export interface Confirmation {
  answer: YesNo;
  note: string;
}

/** The lines of a checklist these work types show. */
export function itemsFor<K extends string>(
  items: readonly ChecklistItem<K>[],
  workTypes: readonly WorkType[],
): ChecklistItem<K>[] {
  return items.filter((i) => applies(i.appliesTo, workTypes));
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

export type PhotoSlot = 'old-panel' | 'new-panel-open' | 'new-panel-closed' | 'battery-labels'
  | 'old-detectors' | 'new-detectors' | 'amplifier-ecp' | 'block-plan' | 'monitoring' | 'log-book' | 'other';

export interface PhotoSlotDef {
  key: PhotoSlot;
  label: string;
  appliesTo: Applies;
  /** Shown as suggested, and a gentle caution when none was taken. Never blocking. */
  suggested: boolean;
}

export const PHOTO_SLOTS: readonly PhotoSlotDef[] = [
  { key: 'old-panel', label: 'Old panel before removal', appliesTo: ['fip-replacement'], suggested: true },
  { key: 'new-panel-open', label: 'New panel, door open', appliesTo: FIP_WORK, suggested: true },
  { key: 'new-panel-closed', label: 'New panel, door closed and normal', appliesTo: FIP_WORK, suggested: true },
  { key: 'battery-labels', label: 'Battery labels showing the dates', appliesTo: FIP_EWIS, suggested: true },
  { key: 'old-detectors', label: 'Old detectors / date codes', appliesTo: ['detection'], suggested: false },
  { key: 'new-detectors', label: 'New detectors fitted', appliesTo: ['detection'], suggested: true },
  { key: 'amplifier-ecp', label: 'Amplifier / ECP', appliesTo: ['ewis'], suggested: true },
  { key: 'block-plan', label: 'Block plan / zone chart', appliesTo: FIP_DETECTION, suggested: true },
  { key: 'monitoring', label: 'Monitoring sign-off / ASE', appliesTo: FIP_WORK, suggested: false },
  { key: 'log-book', label: 'Log book entry', appliesTo: 'all', suggested: false },
  { key: 'other', label: 'Other', appliesTo: 'all', suggested: false },
];

/**
 * The photo slots these work types show.
 *
 * The battery-label photo is suggested for EWIS work only where the report
 * sizes a battery: the ECP's own, or the FIP's where the EWIS runs off it
 * (sectionsFor). That one depends on the record rather than the work types, so
 * it takes the EWIS power answer.
 */
export function slotsFor(workTypes: readonly WorkType[], ewisPower: EwisPower = ''): PhotoSlotDef[] {
  return PHOTO_SLOTS.filter((s) => {
    if (s.key === 'battery-labels') return hasFipWork(workTypes) || (workTypes.includes('ewis') && ewisPower !== '');
    return applies(s.appliesTo, workTypes);
  });
}

/**
 * The photo slots the Photos section draws: the ones these works suggest,
 * plus any other slot that already holds a photo.
 *
 * The PDF prints every photo on the record. A slot that went off the list
 * when the work types or the EWIS power changed (an old-panel photo, then FIP
 * replacement unticked) took its photos off the screen with it, where they
 * could not be captioned or removed, and they still printed under its label.
 */
export function photoSlotsShown(
  workTypes: readonly WorkType[],
  ewisPower: EwisPower,
  photos: readonly Pick<CommissioningPhoto, 'slot'>[],
): PhotoSlotDef[] {
  const listed = new Set(slotsFor(workTypes, ewisPower).map((s) => s.key));
  const holding = new Set(photos.map((p) => p.slot));
  return PHOTO_SLOTS.filter((s) => listed.has(s.key) || holding.has(s.key));
}

export function photoSlotLabel(key: PhotoSlot): string {
  return PHOTO_SLOTS.find((s) => s.key === key)?.label ?? 'Photo';
}

export interface CommissioningPhoto {
  id: string;
  slot: PhotoSlot;
  /** Within the app's documents directory, or a data URI on the browser build. */
  path: string;
  caption: string;
  takenAt: string;
}

// ---------------------------------------------------------------------------
// The record
// ---------------------------------------------------------------------------

export type CommissioningStatus = 'draft' | 'issued';

/** One completed revision, kept when the record is reopened. */
export interface IssueEvent {
  revision: number;
  issuedAt: string;
  issuedBy?: string;
  /** Why the revision before it was reopened. Absent on revision 1. */
  reason?: string;
  /** Snapshotted when this revision was reopened, so its sending is not lost. */
  attachedAt?: string;
  emailedAt?: string;
  revisedAt?: string;
}

export interface CommissioningRecord {
  id: string;
  /** Absent where a job card started one for a job whose site is not on the phone. */
  siteId?: string;
  jobExternalId?: string;
  jobLocalId?: string;
  jobTitle?: string;
  premisesName: string;
  premisesAddress: string;
  clientName: string;
  clientContact: string;
  workTypes: WorkType[];
  /** The words the work types were guessed from, shown under the chips. */
  workTypesFrom?: string;
  /** The technician's own line about the works, printed as theirs. */
  worksNote: string;
  panel: PanelDetails;
  detection: DetectionRow[];
  zoneResults: CommissioningZoneRow[];
  fipLoad: FipLoad;
  ewis: EwisDetails;
  equipment: Partial<Record<EquipmentKey, YesNo>>;
  confirmations: Partial<Record<ConfirmationKey, Confirmation>>;
  photos: CommissioningPhoto[];
  testerNames: string;
  /** ISO day. Absent while the box is cleared. */
  testDate?: string;
  /** SVG data URIs from the signature pad. */
  technicianSignature: string;
  clientRepName: string;
  clientSignature: string;
  status: CommissioningStatus;
  /** 0 = never completed. Issued: this is revision N. A draft with N ≥ 1 is revision N + 1 in progress. */
  revision: number;
  /** Why the last completed revision was reopened. */
  revisionReason?: string;
  issuedAt?: string;
  issueHistory: IssueEvent[];
  /** The current revision's PDF: when it was queued onto the job, and which queue row carries it. */
  attachedAt?: string;
  attachmentQueueId?: string;
  emailedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** What a new record can be started with. */
export type NewCommissioning = Pick<CommissioningRecord, 'premisesName' | 'premisesAddress'>
  & Partial<Pick<CommissioningRecord, 'siteId' | 'jobExternalId' | 'jobLocalId' | 'jobTitle' | 'clientName'
    | 'clientContact' | 'workTypes' | 'workTypesFrom' | 'testerNames' | 'testDate' | 'zoneResults'>>
  & { panel?: Partial<PanelDetails> };

export const DEFAULT_BATTERY_TYPE = 'Sealed lead acid';

/** The calculator's own alarm period, in minutes, as the box's default. */
export const DEFAULT_ALARM_MINUTES = String(TA_DEFAULT * 60);

export function emptyPanel(): PanelDetails {
  return {
    oldMake: '', oldModel: '', oldFate: '',
    newMake: '', newModel: '', firmware: '', serial: '', location: '', loops: '', zones: '',
    monitored: '', monitoringProvider: '', brigadeId: '',
    signalReceived: '', signalTime: '', signalOperator: '', signalNote: '',
  };
}

export function emptyBattery(): BatteryReadings {
  return {
    quiescentA: '', alarmA: '', voltage: '24', ah: '', type: DEFAULT_BATTERY_TYPE,
    made: '', installed: '', ageing: '',
    // 72 hours until somebody says the supply failure is monitored: the
    // calculator's own default, because assuming monitoring undersizes the
    // battery about threefold.
    monitored: false,
    alarmMinutes: DEFAULT_ALARM_MINUTES,
    psuRatingA: '', chargeCurrentA: '', floatV: '', floatSpecV: '', panelMaxAh: '', tempC: '',
  };
}

export function emptyFipLoad(): FipLoad {
  return { ...emptyBattery(), mode: 'measured', loads: [], primarySupply: '', failNote: '' };
}

export function emptyEwis(): EwisDetails {
  return {
    ecpMake: '', ecpModel: '', ecpLocation: '',
    lineVoltage: '100',
    amplifiers: [], circuits: [],
    tolerancePct: String(Math.round(IMPEDANCE_TOLERANCE_GUIDE * 100)),
    loadGuidePct: String(Math.round(AMPLIFIER_LOAD_GUIDE * 100)),
    strobesInternal: '', strobesExternal: '', wardenPhones: '',
    power: '', battery: emptyBattery(), failNote: '',
  };
}

export function emptyCommissioning(input: NewCommissioning & { id: string; now: string }): CommissioningRecord {
  return {
    id: input.id,
    siteId: input.siteId,
    jobExternalId: input.jobExternalId,
    jobLocalId: input.jobLocalId,
    jobTitle: input.jobTitle,
    premisesName: input.premisesName,
    premisesAddress: input.premisesAddress,
    clientName: input.clientName ?? '',
    clientContact: input.clientContact ?? '',
    workTypes: [...(input.workTypes ?? [])],
    workTypesFrom: input.workTypesFrom,
    worksNote: '',
    panel: { ...emptyPanel(), ...(input.panel ?? {}) },
    detection: [],
    zoneResults: (input.zoneResults ?? []).map((z) => ({ ...z })),
    fipLoad: emptyFipLoad(),
    ewis: emptyEwis(),
    equipment: {},
    confirmations: {},
    photos: [],
    testerNames: input.testerNames ?? '',
    // The Queensland day: a report started at half past seven in the morning
    // is still yesterday in UTC.
    testDate: input.testDate ?? qldIsoDay(input.now),
    technicianSignature: '',
    clientRepName: '',
    clientSignature: '',
    status: 'draft',
    revision: 0,
    issueHistory: [],
    createdAt: input.now,
    updatedAt: input.now,
  };
}

// ---------------------------------------------------------------------------
// Revision state
// ---------------------------------------------------------------------------

/** What an issued record refuses, in the words the screen shows. */
export function issuedRefusal(revision: number): string {
  return 'This report has been completed and sent. Tap Revise to change it — the change goes out as '
    + `revision ${revision + 1}.`;
}

/** The refusal for a record whose revision is not known to the caller. */
export const COMMISSIONING_ISSUED_REFUSAL = 'This report has been completed and sent. Tap Revise to change it — '
  + 'the change goes out as a new revision.';

/** The revision a draft will be issued as, or the one an issued record is. */
export function currentRevision(r: Pick<CommissioningRecord, 'status' | 'revision'>): number {
  return r.status === 'issued' ? Math.max(1, r.revision) : r.revision + 1;
}

/** "Draft", "Revision 2 draft", "Issued", "Issued (rev 2)". */
export function revisionLabel(r: Pick<CommissioningRecord, 'status' | 'revision'>): string {
  if (r.status === 'issued') return r.revision >= 2 ? `Issued (rev ${r.revision})` : 'Issued';
  return r.revision >= 1 ? `Revision ${r.revision + 1} draft` : 'Draft';
}

/** Whether a record may be deleted: a draft that has never gone to the office. */
export function canDeleteCommissioning(r: Pick<CommissioningRecord, 'status' | 'revision'>): boolean {
  return r.status === 'draft' && r.revision === 0;
}
