import { zoneQtyTotal } from '@/domain/baseline';
import {
  CONFIRMATION_ITEMS, currentRevision, detectionTotals, EQUIPMENT_ITEMS, hasFipWork, itemsFor, reasonLabel,
  revisionLabel, sectionsFor, sectionTitle, slotsFor, unconfirmedZoneRows, wholeQty, workTypeLabel, WORK_TYPES,
  type CommissioningRecord, type SectionKey,
} from '@/domain/commissioning';
import {
  ewisCheck, failedChecks, fipLoadCheck, sizingWord, type EwisCheck, type LoadSizing,
} from '@/domain/commissioningLoad';
import type { JobCopyState } from '@/domain/form72Link';
import { qldDay } from '@/domain/qldTime';

/**
 * What a commissioning report still needs, and what it says once it has it.
 *
 * One gate, as Form 72 has one: the screen's Outstanding list, the Complete
 * button, the repository's refusal to issue and the PDF's draft stamp all read
 * validateCommissioning, so the four can never disagree about whether a
 * report is ready.
 *
 * The rules are the ones the office would chase a technician for, and no
 * more. Nothing is required while the record is being filled in; only
 * Complete is gated. A load sizing that fails does not stop the report — the
 * battery that is too small is exactly what the office needs to hear about —
 * but it has to be acknowledged in words before it goes.
 *
 * The summary sentences are built only from what was recorded. A sentence the
 * record cannot support is left out rather than softened, so the PDF never
 * says the system was left normal because nobody said otherwise.
 */

export interface CommissioningIssue {
  section: SectionKey;
  message: string;
  /** Blocking issues stop Complete. The rest are "worth a look". */
  blocking: boolean;
}

const has = (s: string | undefined): boolean => !!s && !!s.trim();

/** Everything outstanding, in the order the sections appear. */
export function validateCommissioning(r: CommissioningRecord): CommissioningIssue[] {
  const out: CommissioningIssue[] = [];
  const block = (section: SectionKey, message: string) => out.push({ section, message, blocking: true });
  const caution = (section: SectionKey, message: string) => out.push({ section, message, blocking: false });
  const types = r.workTypes;
  const shown = new Set(sectionsFor(types, r.ewis.power).map((s) => s.key));

  // Job and site, with the work types at the top of it.
  if (!types.length) block('job', 'Pick the work done: FIP replacement, new FIP, detection replacement or EWIS / OWS.');
  if (!has(r.premisesName)) block('job', 'Name of the premises.');
  if (!has(r.premisesAddress)) block('job', 'Premises address.');
  if (!has(r.jobExternalId)) caution('job', 'No Simpro job linked, so the PDF will only go to Lochie.');

  if (shown.has('panel')) {
    const p = r.panel;
    if (types.includes('fip-replacement')) {
      if (!has(p.oldMake) || !has(p.oldModel)) block('panel', 'The old panel\'s make and model.');
      if (!p.oldFate) block('panel', 'Whether the old panel was removed or left on site.');
    }
    if (!has(p.newMake) || !has(p.newModel)) block('panel', 'The new panel\'s make and model.');
    if (!p.monitored) block('panel', 'Whether the panel is monitored.');
    if (p.monitored === 'YES') {
      if (!has(p.monitoringProvider)) block('panel', 'The monitoring provider.');
      if (!p.signalReceived) block('panel', 'Whether the monitoring provider received the alarm signal.');
      if (p.signalReceived === 'NO' && !has(p.signalNote)) {
        block('panel', 'The monitoring signal was not received: say what happened and what was arranged.');
      }
      if (p.signalReceived === 'YES' && !has(p.signalTime)) caution('panel', 'No time recorded for the monitoring signal.');
    }
  }

  if (shown.has('detection')) {
    const totals = detectionTotals(r.detection);
    if (!totals.devices) block('detection', 'At least one replacement with a quantity.');
    r.detection.forEach((d, i) => {
      const blank = !has(d.qty) && !has(d.newType) && !has(d.oldType) && !d.reason && !d.tested;
      if (blank) return;
      const name = `Row ${i + 1}${has(d.zone) ? ` (zone ${d.zone.trim()})` : ''}`;
      if (!wholeQty(d.qty)) block('detection', `${name}: how many.`);
      if (!has(d.newType)) block('detection', `${name}: the type or model fitted.`);
      if (!d.reason) block('detection', `${name}: why they were replaced.`);
      if (!d.tested) block('detection', `${name}: whether they were tested.`);
      if (d.tested === 'NO' && !has(d.note)) block('detection', `${name}: not tested — say why.`);
      if (d.reason === 'other' && !has(d.reasonNote)) block('detection', `${name}: the reason, in a few words.`);
    });
  }

  if (shown.has('zones')) {
    const zoned = r.zoneResults.some((z) => wholeQty(z.qty) > 0);
    const unconfirmed = unconfirmedZoneRows(r.zoneResults).length;
    if (unconfirmed) {
      const one = unconfirmed === 1;
      block('zones', `${unconfirmed} zone row${one ? ' was' : 's were'} filled from the panel config: `
        + `confirm ${one ? 'it is' : 'they are'} what was tested, or change ${one ? 'it' : 'them'}.`);
    } else if (!zoned) {
      if (hasFipWork(types)) block('zones', 'The zone test results: at least one zone with a quantity.');
      else caution('zones', 'No zone test results recorded.');
    }
  }

  if (shown.has('fipLoad')) {
    const fip = fipLoadCheck(r.fipLoad, r.testDate);
    for (const m of fip.missing) block('fipLoad', m);
    if (!has(r.fipLoad.made)) block('fipLoad', 'Battery manufacture date.');
    if (!has(r.fipLoad.installed)) block('fipLoad', 'Battery install date.');
    if (fip.state === 'fail' && !has(r.fipLoad.failNote)) {
      block('fipLoad', 'The battery sizing does not pass: add a note saying what was done or agreed about it.');
    }
    for (const w of fip.warnings) caution('fipLoad', w);
  }

  if (shown.has('ewis')) {
    const e = ewisCheck(r.ewis, r.testDate);
    for (const m of e.missing) block('ewis', m);
    for (const c of e.circuits) {
      if (c.loadW !== undefined && c.measuredOhms === undefined) {
        block('ewis', `${c.name || 'A circuit'}: the measured impedance (Ω).`);
      }
    }
    if (e.battery) {
      for (const m of e.battery.missing) block('ewis', `EWIS battery: ${m.charAt(0).toLowerCase()}${m.slice(1)}`);
      if (!has(r.ewis.battery.made)) block('ewis', 'EWIS battery manufacture date.');
      if (!has(r.ewis.battery.installed)) block('ewis', 'EWIS battery install date.');
      for (const w of e.battery.warnings) caution('ewis', `EWIS battery: ${w}`);
    }
    if (e.state === 'fail' && !has(r.ewis.failNote)) {
      block('ewis', `${e.amplifierState === 'fail' ? 'An amplifier is overloaded' : 'The EWIS battery sizing does not pass'}: `
        + 'add a note saying what was done or agreed about it.');
    }
    for (const c of e.cautions) caution('ewis', c);
  }

  if (shown.has('equipment')) {
    const unanswered = itemsFor(EQUIPMENT_ITEMS, types).filter((i) => !r.equipment[i.key]);
    if (unanswered.length) {
      block('equipment', `Answer ${unanswered.length === 1 ? unanswered[0]!.label : `${unanswered.length} items`} (Yes, No or N/A).`);
    }
  }

  for (const item of itemsFor(CONFIRMATION_ITEMS, types)) {
    const c = r.confirmations[item.key];
    if (!c?.answer) block('confirmations', `${item.label}: Yes, No or N/A.`);
    else if (c.answer === 'NO' && !has(c.note)) block('confirmations', `${item.label}: answered No — add a short note.`);
  }

  const taken = new Set(r.photos.map((p) => p.slot));
  const missingPhotos = slotsFor(types, r.ewis.power).filter((s) => s.suggested && !taken.has(s.key));
  if (missingPhotos.length) {
    caution('photos', `Suggested photo${missingPhotos.length === 1 ? '' : 's'} not taken: `
      + `${missingPhotos.map((s) => s.label.toLowerCase()).join('; ')}.`);
  }

  if (!has(r.testerNames)) block('signoff', 'Tester name(s).');
  if (!has(r.testDate)) block('signoff', 'Test date.');
  if (!has(r.technicianSignature)) block('signoff', 'Technician signature.');
  if (!has(r.clientSignature)) caution('signoff', 'Not signed by a client representative.');

  return out;
}

export function blockingIssues(r: CommissioningRecord): CommissioningIssue[] {
  return validateCommissioning(r).filter((i) => i.blocking);
}

export function canComplete(r: CommissioningRecord): boolean {
  return blockingIssues(r).length === 0;
}

/** Every blocking reason, bulleted by section, for a refusal or an alert. */
export function blockingText(r: CommissioningRecord): string {
  return blockingIssues(r).map((i) => `• ${sectionTitle(i.section)} — ${i.message}`).join('\n');
}

/** Each section's count of blocking issues, for the ✓ / ! on its header. */
export function sectionIssueCounts(r: CommissioningRecord): Partial<Record<SectionKey, number>> {
  const out: Partial<Record<SectionKey, number>> = {};
  for (const i of validateCommissioning(r)) {
    if (i.blocking) out[i.section] = (out[i.section] ?? 0) + 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// What the report says
// ---------------------------------------------------------------------------

export interface DevicesTested {
  /** Detection replacements. */
  replaced: number;
  replacedTested: number;
  /** The zone table's total. */
  zoneDevices: number;
  zones: number;
}

export function devicesTested(r: CommissioningRecord): DevicesTested {
  const t = detectionTotals(r.detection);
  // Only rows the technician stands behind: a row still as the config filled it is not a test.
  const zones = r.zoneResults.filter((z) => !z.fromConfig);
  return {
    replaced: t.devices,
    replacedTested: t.tested,
    zoneDevices: zoneQtyTotal(zones),
    zones: zones.filter((z) => wholeQty(z.qty) > 0).length,
  };
}

export type Tone = 'pass' | 'fail' | 'warn' | 'default';

export interface HeadlineTile {
  key: 'left-normal' | 'fip-battery' | 'ewis' | 'ewis-battery' | 'devices' | 'monitoring';
  label: string;
  value: string;
  tone: Tone;
}

/** Everything the record's load sizing says, worked once for the headline, the summary and the PDF. */
export interface CommissioningLoads {
  fip?: LoadSizing;
  ewis?: EwisCheck;
}

export function commissioningLoads(r: CommissioningRecord): CommissioningLoads {
  const shown = new Set(sectionsFor(r.workTypes, r.ewis.power).map((s) => s.key));
  return {
    fip: shown.has('fipLoad') ? fipLoadCheck(r.fipLoad, r.testDate) : undefined,
    ewis: shown.has('ewis') ? ewisCheck(r.ewis, r.testDate) : undefined,
  };
}

const plain = (n: number): string => String(Number(n.toFixed(1)));

/**
 * The headline panel: what an office reader wants before anything else.
 *
 * Only tiles the record can support. "System left normal" appears only when
 * the confirmation was answered, and says ✗ when it was answered No.
 */
export function headline(r: CommissioningRecord, loads: CommissioningLoads = commissioningLoads(r)): HeadlineTile[] {
  const tiles: HeadlineTile[] = [];
  const normal = r.confirmations['left-normal']?.answer;
  if (normal === 'YES') tiles.push({ key: 'left-normal', label: 'System', value: 'Left normal', tone: 'pass' });
  if (normal === 'NO') tiles.push({ key: 'left-normal', label: 'System', value: 'Not left normal', tone: 'fail' });

  /*
   * A battery's tile takes its word from the whole sizing (sizingWord), not
   * from the capacity alone: a big enough battery on a charger that cannot
   * recharge it reads FAIL (charger) here, in the email and on the screen,
   * never PASS above a callout saying it does not pass.
   */
  const batteryTile = (key: 'fip-battery' | 'ewis-battery', label: string, s: LoadSizing | undefined) => {
    const word = s ? sizingWord(s) : undefined;
    if (!s || !word || !s.result || s.fittedAh === undefined) return;
    tiles.push({
      key,
      label,
      value: `${word} — ${plain(s.fittedAh)} Ah fitted · ${plain(s.result.requiredAh)} Ah needed`,
      tone: s.state === 'pass' ? 'pass' : 'fail',
    });
  };
  batteryTile('fip-battery', 'FIP battery', loads.fip);

  const ewis = loads.ewis;
  if (ewis && ewis.amplifierState !== 'incomplete' && ewis.capacityW > 0) {
    tiles.push({
      key: 'ewis',
      label: 'EWIS',
      value: `${Math.round((ewis.totalW / ewis.capacityW) * 100)}% of ${plain(ewis.capacityW)} W`,
      tone: ewis.amplifierState === 'fail' ? 'fail' : ewis.amps.some((a) => a.load?.verdict === 'over-guide') ? 'warn' : 'pass',
    });
  }
  // The ECP's own battery is judged on its own tile: the amplifiers' loading says nothing about it.
  if (ewis?.battery) batteryTile('ewis-battery', 'EWIS battery', ewis.battery);

  const d = devicesTested(r);
  // Replacements only on a report about them: rows left from an unpicked work type are not printed, so not counted.
  if (d.replaced && r.workTypes.includes('detection')) {
    tiles.push({
      key: 'devices',
      label: 'Detection',
      value: d.replacedTested === d.replaced
        ? `${d.replaced} replaced and tested`
        : `${d.replaced} replaced, ${d.replacedTested} tested`,
      tone: d.replacedTested === d.replaced ? 'pass' : 'warn',
    });
  } else if (d.zoneDevices) {
    tiles.push({ key: 'devices', label: 'Zone tests', value: `${d.zoneDevices} devices in ${d.zones} zone${d.zones === 1 ? '' : 's'}`, tone: 'default' });
  }

  if (hasFipWork(r.workTypes) && r.panel.monitored === 'YES') {
    const p = r.panel;
    if (p.signalReceived === 'YES') {
      tiles.push({ key: 'monitoring', label: 'Monitoring', value: `Signal received${p.signalTime.trim() ? ` ${p.signalTime.trim()}` : ''}`, tone: 'pass' });
    } else if (p.signalReceived === 'NO') {
      tiles.push({ key: 'monitoring', label: 'Monitoring', value: 'Signal not received', tone: 'fail' });
    }
  }
  return tiles;
}

/** The headline as one line, for an email or a list card: "System left normal · FIP battery PASS · 36 replaced and tested". */
export function headlineText(r: CommissioningRecord, loads?: CommissioningLoads): string {
  return headline(r, loads).map((t) => {
    if (t.key === 'left-normal') return `System ${t.value.toLowerCase()}`;
    if (t.key === 'fip-battery' || t.key === 'ewis-battery') return `${t.label} ${t.value.split(' — ')[0]}`;
    if (t.key === 'ewis') return `EWIS at ${t.value}`;
    return t.value;
  }).join(' · ');
}

/** Said after "meets the required capacity" where something else in the sizing does not pass. */
function capacityButFails(s: LoadSizing): string | undefined {
  if (!s.capacityPasses || s.state !== 'fail') return undefined;
  const what = failedChecks(s);
  return `The capacity is enough, but the sizing does not pass${what.length ? ` on the ${list(what)} check` : ''}.`;
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function panelName(make: string, model: string): string {
  return [make.trim(), model.trim()].filter(Boolean).join(' ');
}

/**
 * The summary of works, in plain sentences, from the record and nothing else.
 *
 * Each sentence needs its facts; a fact not recorded drops its clause, and a
 * sentence with no facts left is not written.
 */
export function worksSummary(r: CommissioningRecord, loads: CommissioningLoads = commissioningLoads(r)): string[] {
  const out: string[] = [];
  const types = r.workTypes;
  const p = r.panel;
  const newPanel = panelName(p.newMake, p.newModel);
  const oldPanel = panelName(p.oldMake, p.oldModel);
  const where = p.location.trim() ? ` in ${p.location.trim()}` : '';
  const firmware = p.firmware.trim() ? ` (firmware ${p.firmware.trim()})` : '';

  if (types.includes('fip-replacement')) {
    const removed = oldPanel ? `The existing ${oldPanel} fire indicator panel` : 'The existing fire indicator panel';
    const fitted = newPanel ? ` with a ${newPanel}${firmware}` : '';
    out.push(`${removed} was replaced${fitted}${where}.`);
    if (p.oldFate === 'removed') out.push('The old panel was removed from site.');
    if (p.oldFate === 'left-on-site') out.push('The old panel was left on site.');
  } else if (types.includes('new-fip')) {
    out.push(`A new ${newPanel ? `${newPanel}${firmware} ` : ''}fire indicator panel was installed${where}.`);
  }
  if (hasFipWork(types)) {
    const loops = wholeQty(p.loops);
    const zones = wholeQty(p.zones);
    const parts = [loops ? `${loops} loop${loops === 1 ? '' : 's'}` : '', zones ? `${zones} zone${zones === 1 ? '' : 's'}` : ''].filter(Boolean);
    if (parts.length) out.push(`The panel is configured with ${list(parts)}.`);
  }

  if (types.includes('detection')) {
    const t = detectionTotals(r.detection);
    if (t.devices) {
      const zones = [...new Set(r.detection.filter((d) => wholeQty(d.qty) && d.zone.trim()).map((d) => d.zone.trim()))];
      const kinds = t.byType.map((b) => `${b.qty} × ${b.type}`);
      out.push(`${t.devices} device${t.devices === 1 ? ' was' : 's were'} replaced${zones.length ? ` in zone${zones.length === 1 ? '' : 's'} ${list(zones)}` : ''}: ${list(kinds)}.`);
      if (t.byReason.length) {
        out.push(`Reason${t.byReason.length === 1 ? '' : 's'}: ${list(t.byReason.map((b) => `${b.qty} ${reasonLabel(b.reason).toLowerCase()}`))}.`);
      }
      out.push(t.tested === t.devices ? `All ${t.devices} were tested.` : `${t.tested} of ${t.devices} were tested.`);
    }
  }

  const d = devicesTested(r);
  if (d.zoneDevices && hasFipWork(types)) {
    out.push(`The zone tests cover ${d.zoneDevices} device${d.zoneDevices === 1 ? '' : 's'} across ${d.zones} zone${d.zones === 1 ? '' : 's'}.`);
  }

  const fip = loads.fip;
  if (fip?.result && fip.fittedAh !== undefined && fip.state !== 'incomplete') {
    const v = r.fipLoad.voltage.trim();
    const verdict = fip.capacityPasses ? 'meets' : 'is below';
    out.push(`The FIP standby battery (${v ? `${v} V, ` : ''}${plain(fip.fittedAh)} Ah fitted) ${verdict} the required `
      + `${plain(fip.result.requiredAh)} Ah for ${fip.result.standbyHours} h standby and ${plain(fip.result.alarmHours * 60)} min in alarm.`);
    const also = capacityButFails(fip);
    if (also) out.push(also);
  }

  const ewis = loads.ewis;
  if (ewis) {
    const e = r.ewis;
    const ecp = panelName(e.ecpMake, e.ecpModel);
    const ampCount = e.amplifiers.reduce((n, a) => n + (wholeQty(a.qty) || 1), 0);
    const loaded = ewis.circuits.filter((c) => c.loadW !== undefined).length;
    const bits: string[] = [];
    if (ampCount && ewis.capacityW) bits.push(`${ampCount} amplifier${ampCount === 1 ? '' : 's'} (${plain(ewis.capacityW)} W)`);
    if (loaded) bits.push(`${loaded} speaker circuit${loaded === 1 ? '' : 's'} totalling ${plain(ewis.totalW)} W on a ${plain(ewis.lineV)} V line`);
    if (bits.length) {
      const share = ewis.capacityW ? `, ${Math.round((ewis.totalW / ewis.capacityW) * 100)}% of capacity` : '';
      out.push(`The ${ecp ? `${ecp} ` : ''}EWIS has ${list(bits)}${loaded && ewis.capacityW ? share : ''}.`);
    }
    if (e.power === 'fip') out.push('The EWIS runs off the FIP\'s supply, so the FIP battery sizing carries its load.');
    const b = ewis.battery;
    if (b?.result && b.fittedAh !== undefined && b.state !== 'incomplete') {
      out.push(`The EWIS battery (${plain(b.fittedAh)} Ah fitted) ${b.capacityPasses ? 'meets' : 'is below'} the required `
        + `${plain(b.result.requiredAh)} Ah for ${b.result.standbyHours} h standby and ${plain(b.result.alarmHours * 60)} min in alarm.`);
      const also = capacityButFails(b);
      if (also) out.push(also);
    }
  }

  if (hasFipWork(types) && p.monitored === 'YES') {
    const provider = p.monitoringProvider.trim();
    if (p.signalReceived === 'YES') {
      out.push(`${provider ? `The monitoring provider (${provider})` : 'The monitoring provider'} received the alarm signal`
        + `${p.signalTime.trim() ? ` at ${p.signalTime.trim()}` : ''}${p.signalOperator.trim() ? `, operator ${p.signalOperator.trim()}` : ''}.`);
    } else if (p.signalReceived === 'NO') {
      out.push(`The alarm signal was not confirmed by the monitoring provider${p.signalNote.trim() ? `: ${p.signalNote.trim().replace(/\.$/, '')}` : ''}.`);
    }
  }

  if (r.confirmations['left-normal']?.answer === 'YES') out.push('The system was left normal, with no faults and no isolations.');
  return out;
}

// ---------------------------------------------------------------------------
// State chips
// ---------------------------------------------------------------------------

export interface StateChip {
  label: string;
  tone: Tone;
}

/**
 * The chips the job card and the list show: the revision state, where the
 * PDF is, and whether Lochie has it.
 *
 * `jobCopy` is the queue's own account (commissioningJobCopy), where the caller
 * has read the row; without it the chip says only what the record knows.
 */
export function commissioningChips(r: CommissioningRecord, jobCopy?: Pick<JobCopyState, 'chip'>): StateChip[] {
  const chips: StateChip[] = [{ label: revisionLabel(r), tone: r.status === 'issued' ? 'pass' : 'default' }];
  if (r.status !== 'issued') return chips;
  if (jobCopy) chips.push(jobCopy.chip);
  else if (!r.jobExternalId?.trim()) chips.push({ label: 'No job', tone: 'warn' });
  else chips.push(r.attachedAt ? { label: 'Queued', tone: 'pass' } : { label: 'Not on the job', tone: 'warn' });
  chips.push(r.emailedAt ? { label: 'Emailed', tone: 'pass' } : { label: 'Not emailed', tone: 'warn' });
  return chips;
}

/** "Revision 2, reopened because: …" for the PDF and the email, or nothing on a first issue. */
export function revisionNote(r: CommissioningRecord): string | undefined {
  const rev = currentRevision(r);
  if (rev < 2) return undefined;
  const before = r.issueHistory.find((h) => h.revision === rev - 1);
  const reason = r.issueHistory.find((h) => h.revision === rev)?.reason ?? r.revisionReason;
  const completed = before ? qldDay(before.issuedAt) : undefined;
  return `Revision ${rev}. Supersedes revision ${rev - 1}${completed ? ` completed ${completed}` : ''}`
    + `${reason?.trim() ? `. Reason: ${reason.trim().replace(/\.$/, '')}` : ''}.`;
}

/** The work types as words, in their canonical order. */
export function workTypesText(r: Pick<CommissioningRecord, 'workTypes'>): string {
  return WORK_TYPES.filter((w) => r.workTypes.includes(w.key)).map((w) => workTypeLabel(w.key)).join(', ');
}
