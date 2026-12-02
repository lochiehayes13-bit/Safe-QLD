import {
  calculateBattery, calculateCharger, FC_DEFAULT, L_DESIGN, L_IN_SERVICE, TA_DEFAULT,
  type BatteryInput, type BatteryResult, type ChargerResult, type Issue, type LoadItem,
} from '@/calc/battery';
import { draftFromFigures, hasLoadFigures, loadsFromDrafts, parseFigure } from '@/calc/batteryLoads';
import {
  amplifierLoad, AMPLIFIER_LOAD_GUIDE, circuitWatts, DEFAULT_LINE_VOLTAGE, expectedOhms, impedanceCheck,
  IMPEDANCE_TOLERANCE_GUIDE, impliedWatts, type AmplifierLoad, type ImpedanceCheck,
} from '@/calc/speakerLine';
import type { BatteryReadings, EwisDetails, FipLoad } from '@/domain/commissioning';
import { qldDay } from '@/domain/qldTime';

/**
 * Load sizing on a commissioning report: the FIP's standby battery and the
 * EWIS's amplifiers, speaker lines and battery.
 *
 * Nothing here re-derives the battery arithmetic. The capacity, the standby
 * period, the alarm de-rating and every warning come from the app's battery
 * calculator (calc/battery.ts), called with the readings taken on site, and
 * its answer is carried through untouched for the screen and the PDF to show.
 * This module decides only what a commissioning adds to the calculator's
 * question: which deterioration factor the battery's age allows, whether the
 * battery actually fitted is enough, and whether its charger can recharge it.
 */

// ---------------------------------------------------------------------------
// Battery age
// ---------------------------------------------------------------------------

export interface BatteryAge {
  L: number;
  label: string;
  why: string;
}

/** The ISO day twelve months before another, by the calendar (29 Feb falls back to 28). */
function yearBefore(day: string): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return undefined;
  const y = Number(m[1]) - 1;
  const mo = Number(m[2]);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const d = Math.min(Number(m[3]), last);
  return `${y}-${m[2]}-${String(d).padStart(2, '0')}`;
}

const isDay = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s.trim());

/**
 * Which deterioration factor the battery's age allows.
 *
 * L = 1.1 is permitted only for a battery that has been in service for over
 * twelve months; anything else is sized at 1.25. So the reduced factor is
 * taken only from the install date. A manufacture date says how old the
 * battery is, not how long it has been in service — a battery that sat on a
 * shelf for a year and went in today is a new installation — and leaning on it
 * would size a new battery with the allowance for a worn one. Where nothing
 * says the battery has been in service that long, the new-battery factor is
 * used, which is the safe direction.
 */
export function batteryAgeing(b: Pick<BatteryReadings, 'ageing' | 'installed' | 'made'>, testDate?: string): BatteryAge {
  const isNew: BatteryAge = { L: L_DESIGN, label: 'New battery', why: '' };
  const inService: BatteryAge = { L: L_IN_SERVICE, label: 'In service over 12 months', why: '' };
  const installed = b.installed?.trim();
  const cutoff = isDay(testDate) ? yearBefore(testDate.trim()) : undefined;
  // Written as the technician and the PDF write a date, not as it is stored.
  const day = isDay(installed) ? qldDay(installed) ?? installed : undefined;

  if (b.ageing === 'new') return { ...isNew, why: 'Marked as a new battery.' };
  if (b.ageing === 'in-service') {
    /*
     * The chip cannot outvote a date on the same report. A battery installed
     * within twelve months of the test is not in service over twelve months,
     * and taking the chip's word would size it with the allowance for a worn
     * one — the same report printing "Installed" a month ago beside L = 1.1.
     * The date is the record; a wrong date is fixed on the date.
     */
    if (isDay(installed) && cutoff && installed >= cutoff) {
      return {
        ...isNew,
        why: `Marked as over 12 months, but installed ${day}, within 12 months of the test, so the new-battery `
          + 'factor is used. Correct the install date if it is wrong.',
      };
    }
    return { ...inService, why: 'Marked as in service for over 12 months.' };
  }

  if (isDay(installed) && cutoff) {
    return installed < cutoff
      ? { ...inService, why: `Installed ${day}, more than 12 months before the test.` }
      : { ...isNew, why: `Installed ${day}, within 12 months of the test.` };
  }
  if (isDay(b.made?.trim())) {
    return {
      ...isNew,
      why: 'No install date, so the new-battery factor is used: a manufacture date does not say how long the '
        + 'battery has been in service.',
    };
  }
  return { ...isNew, why: 'Battery age not known, so the new-battery factor is used (the safe direction).' };
}

// ---------------------------------------------------------------------------
// Battery sizing
// ---------------------------------------------------------------------------

export const BATTERY_FORMULA = 'C20 = L × [(Iq × Tq) + Fc × (Ia × Ta)]';

/** The battery tool's own words for where its answer comes from. */
export const FIP_LOAD_SOURCE = `Battery capacity formula ${BATTERY_FORMULA}, worked by the app's battery calculator. `
  + 'Confirm against AS 1670.1 and the panel manual.';

/** Clause numbers as the app's standards library (domain/standardsExtra.ts) holds them. */
export const EWIS_LOAD_SOURCE = 'AS 1670.4:2018 cl 3.5.4 to 3.5.6 (power supply rating, standby capacity, battery '
  + 'equation), worked by the app\'s battery calculator. Confirm against the ECP maker\'s battery calculation.';

/** Said beside the EWIS alarm period, because the figure in the box is the calculator's default and nothing more. */
export const EWIS_ALARM_NOTE = '30 minutes is the calculator\'s default, not a figure taken from AS 1670.4. '
  + 'AS 1670.4:2018 cl 3.5.5 sets the emergency period for an EWS — confirm it there and against the ECP maker\'s '
  + 'battery calculation.';

/** Above this a "current" typed in amps is almost certainly milliamps. No single panel draws ten amps. */
export const MILLIAMP_SUSPICION_A = 10;

/** Whether a current typed in amps reads like a milliamp figure ("215" for 215 mA). */
export function currentLooksLikeMilliamps(text: string | undefined): boolean {
  const n = parseFigure(text);
  return n !== undefined && n > MILLIAMP_SUSPICION_A;
}

/** The hint the screen shows when it does, with the converted figure to offer. */
export function milliampHint(text: string | undefined): { message: string; amps: string } | undefined {
  if (!currentLooksLikeMilliamps(text)) return undefined;
  const n = parseFigure(text)!;
  const amps = String(Number((n / 1000).toFixed(4)));
  return { message: `That reads as ${n} A. Did you mean ${n} mA (${amps} A)?`, amps };
}

export type LoadState = 'incomplete' | 'pass' | 'fail';

export interface WorkingLine {
  label: string;
  value: string;
}

export interface LoadSizing {
  state: LoadState;
  /** What still has to be entered, when incomplete. */
  missing: string[];
  /** The calculator's own input and answer, untouched. */
  input?: BatteryInput;
  result?: BatteryResult;
  /** Whether the battery fitted meets the requirement, by itself. */
  capacityPasses?: boolean;
  fittedAh?: number;
  /** Fitted − required, and as a percentage of required: the battery's spare capacity. Negative when short. */
  spareAh?: number;
  sparePct?: number;
  /** The charger, checked against the battery actually fitted. */
  charger?: ChargerResult & { basisAh: number };
  L: number;
  ageing: BatteryAge;
  /** The calculator's issues, in its words, by level. */
  failures: string[];
  warnings: string[];
  infos: string[];
  /** The working, line by line, from the result's own fields. */
  working: WorkingLine[];
  /** Shown, never judged: the app holds no float voltage tolerance to judge it by. */
  float?: { measuredV: number; makerV?: number; note: string };
  source: string;
}

const issueText = (i: Issue): string => `${i.title}. ${i.detail}`;

/** What failed beside the capacity, by the calculator's own titles, in the word the verdict carries. */
const FAILED_CHECK: readonly { starts: string; word: string }[] = [
  { starts: 'Charger cannot recharge', word: 'charger' },
  { starts: 'Supply ', word: 'supply' },
  { starts: 'Battery will not fit', word: 'cabinet' },
];

/**
 * The one word a sizing is summed up by, wherever it is summed up: the
 * headline tile, the email, the section's line and the PDF's verdict.
 *
 * PASS only when nothing failed. A battery big enough on a charger that
 * cannot recharge it does not pass, and saying PASS in large type above a
 * "does not pass" callout is the report contradicting itself on the first
 * thing a reader looks at. So the capacity's own verdict is NOT ENOUGH, and a
 * capacity that is fine beside a check that fails names that check.
 */
export function sizingWord(s: Pick<LoadSizing, 'state' | 'capacityPasses' | 'failures'>): string | undefined {
  if (s.state === 'incomplete') return undefined;
  if (!s.capacityPasses) return 'NOT ENOUGH';
  if (s.state === 'pass') return 'PASS';
  const what = failedChecks(s);
  return what.length ? `FAIL (${what.join(', ')})` : 'FAIL';
}

/** The checks other than capacity that failed, by name and always in this order: "charger", "supply", "cabinet". */
export function failedChecks(s: Pick<LoadSizing, 'failures'>): string[] {
  return FAILED_CHECK.filter((c) => s.failures.some((f) => f.startsWith(c.starts))).map((c) => c.word);
}

const fixed = (n: number, dp: number): string => n.toFixed(dp);

function plain(n: number): string {
  return String(Number(n.toFixed(2)));
}

/** Ohms as a meter shows them: one decimal place. */
export function ohmsText(n: number): string {
  return String(Number(n.toFixed(1)));
}

interface SizeArgs {
  readings: BatteryReadings;
  loads: LoadItem[];
  /** How the currents were arrived at, for the working: "measured at the panel" or "sum of 4 load lines". */
  currentsFrom: string;
  /** Missing measured currents, named; the itemised list has its own test. */
  missing: string[];
  testDate?: string;
  source: string;
}

function sizeBattery(a: SizeArgs): LoadSizing {
  const r = a.readings;
  const ageing = batteryAgeing(r, a.testDate);
  const fitted = parseFigure(r.ah);
  const missing = [...a.missing];
  if (!hasLoadFigures(a.loads) && !missing.length) missing.push('The load: a quiescent or alarm current');
  if (fitted === undefined || fitted <= 0) missing.push('Battery capacity fitted (Ah)');

  const base: LoadSizing = {
    state: 'incomplete', missing, L: ageing.L, ageing, failures: [], warnings: [], infos: [], working: [],
    source: a.source,
  };
  const floatV = parseFigure(r.floatV);
  if (floatV !== undefined && floatV > 0) {
    const makerV = parseFigure(r.floatSpecV);
    base.float = {
      measuredV: floatV,
      makerV: makerV !== undefined && makerV > 0 ? makerV : undefined,
      note: makerV !== undefined && makerV > 0
        ? `Measured ${plain(floatV)} V against the battery maker's ${plain(makerV)} V.`
        : 'Check against the battery maker\'s float voltage.',
    };
  }
  if (missing.length || fitted === undefined || fitted <= 0) return base;

  const minutes = parseFigure(r.alarmMinutes);
  const alarmHours = minutes !== undefined && minutes > 0 ? minutes / 60 : TA_DEFAULT;
  const positiveOrUndefined = (text: string): number | undefined => {
    const n = parseFigure(text);
    return n !== undefined && n > 0 ? n : undefined;
  };
  const psuOutputA = positiveOrUndefined(r.psuRatingA);
  const chargeA = positiveOrUndefined(r.chargeCurrentA);

  /*
   * The charger is checked against the battery that is fitted, not the size
   * the calculator would recommend. The calculator asks "what battery does
   * this need, and can the supply charge that one"; a commissioning asks
   * whether the supply can recharge the battery in the cabinet, and a 40 Ah
   * battery on a supply sized for 17 Ah is exactly the fault it exists to
   * catch. So the charge current is held back from the main call and the
   * calculator's own charger check is run once more on the fitted capacity.
   */
  const input: BatteryInput = {
    mode: 'service',
    loads: a.loads,
    monitored: r.monitored,
    alarmHours,
    deteriorationFactor: ageing.L,
    capacityDerating: FC_DEFAULT,
    averageTempC: parseFigure(r.tempC),
    installedBatteryAh: fitted,
    panelMaxBatteryAh: positiveOrUndefined(r.panelMaxAh),
    psuOutputA,
  };
  const result = calculateBattery(input);
  const chargerIssues: Issue[] = [];
  const charger = calculateCharger(fitted, result.quiescentA, psuOutputA, chargeA, chargerIssues);
  const issues = [...result.issues, ...chargerIssues];

  const failures = issues.filter((i) => i.level === 'error').map(issueText);
  const warnings = issues.filter((i) => i.level === 'warning').map(issueText);
  const infos = issues.filter((i) => i.level === 'info').map(issueText);

  const spareAh = Number((fitted - result.requiredAh).toFixed(2));
  const sparePct = result.requiredAh > 0 ? Number(((spareAh / result.requiredAh) * 100).toFixed(0)) : undefined;
  const capacityPasses = result.installedPasses === true;

  const working: WorkingLine[] = [
    { label: 'Formula', value: BATTERY_FORMULA },
    { label: 'Iq, quiescent current', value: `${fixed(result.quiescentA, 3)} A (${a.currentsFrom})` },
    {
      label: 'Tq, standby period',
      value: `${result.standbyHours} h (${r.monitored ? 'supply failure monitored' : 'supply failure not monitored'})`,
    },
    { label: 'Ia, full alarm current', value: `${fixed(result.alarmA, 3)} A` },
    { label: 'Ta, alarm period', value: `${plain(result.alarmHours * 60)} min (${plain(result.alarmHours)} h)` },
    { label: 'Fc, alarm de-rating', value: plain(FC_DEFAULT) },
    { label: 'L, deterioration factor', value: `${plain(ageing.L)} (${ageing.label.toLowerCase()})` },
    { label: 'Standby term Iq × Tq', value: `${fixed(result.standbyAh, 2)} Ah` },
    { label: 'Alarm term Fc × Ia × Ta', value: `${fixed(result.alarmAh, 2)} Ah` },
    { label: 'Subtotal', value: `${fixed(result.subtotalAh, 2)} Ah` },
    { label: 'Required C20 = L × subtotal', value: `${fixed(result.requiredAh, 2)} Ah` },
    {
      label: 'Next standard size',
      value: result.recommendedAh !== null ? `${result.recommendedAh} Ah` : 'Above the standard sizes',
    },
    {
      label: 'Fitted',
      value: capacityPasses
        ? `${plain(fitted)} Ah — PASS, ${plain(spareAh)} Ah spare${sparePct !== undefined ? ` (${sparePct}%)` : ''}`
        : `${plain(fitted)} Ah — NOT ENOUGH, ${plain(-spareAh)} Ah short`,
    },
    {
      label: 'Charger',
      value: `needs ${fixed(charger.minimumChargeA, 2)} A to recharge 80% of ${plain(fitted)} Ah in 24 h; `
        + (chargeA === undefined ? 'charge current not given'
          : `charges at ${plain(chargeA)} A ${charger.rechargeOk ? '✓' : '✗'}`),
    },
    {
      label: 'Supply',
      value: `needs ${fixed(charger.requiredContinuousA, 2)} A to carry the standby load and charge together; `
        + (psuOutputA === undefined ? 'rating not given'
          : `rated ${plain(psuOutputA)} A${charger.simultaneousOk === null ? '' : charger.simultaneousOk ? ' ✓' : ' ✗'}`),
    },
  ];

  return {
    ...base,
    state: failures.length ? 'fail' : 'pass',
    input,
    result,
    capacityPasses,
    fittedAh: fitted,
    spareAh,
    sparePct,
    charger: { ...charger, basisAh: fitted },
    failures,
    warnings,
    infos,
    working,
  };
}

/** The measured currents as the calculator's one load line, or the names of what is missing. */
function measuredLoads(r: BatteryReadings, where: string): { loads: LoadItem[]; missing: string[] } {
  const q = parseFigure(r.quiescentA);
  const a = parseFigure(r.alarmA);
  const missing: string[] = [];
  if (q === undefined) missing.push('Quiescent current (A)');
  if (a === undefined) missing.push('Full alarm current (A)');
  if (missing.length) return { loads: [], missing };
  /*
   * One line, the shape the battery tool's own "measured" entry builds. It is
   * marked as carrying the alarm signalling equipment because a current read at
   * the panel cannot leave the ASE out: the calculator's "add the ASE line"
   * prompt belongs to an itemised list, where forgetting it is possible.
   */
  const draft = draftFromFigures('measured', {
    label: `Measured at ${where}`,
    quantity: 1,
    standbyMa: q! * 1000,
    alarmMa: a! * 1000,
    isAse: true,
    note: `Measured at ${where}, so it includes the ASE and everything else ${where} powers.`,
  });
  return { loads: loadsFromDrafts([draft]), missing: [] };
}

/** The FIP's standby battery, from the measured currents or the itemised load list. */
export function fipLoadCheck(fip: FipLoad, testDate?: string): LoadSizing {
  if (fip.mode === 'itemised') {
    const loads = loadsFromDrafts(fip.loads);
    const lines = loads.filter((l) => l.quantity > 0 && (l.standbyMa > 0 || l.alarmMa > 0)).length;
    return sizeBattery({
      readings: fip,
      loads,
      currentsFrom: `sum of ${lines} load line${lines === 1 ? '' : 's'}`,
      missing: hasLoadFigures(loads) ? [] : ['The load list: at least one line with a quantity and a current'],
      testDate,
      source: FIP_LOAD_SOURCE,
    });
  }
  const { loads, missing } = measuredLoads(fip, 'the panel');
  return sizeBattery({ readings: fip, loads, currentsFrom: 'measured at the panel', missing, testDate, source: FIP_LOAD_SOURCE });
}

/** The EWIS's own battery, where it has one. Undefined when it runs off the FIP's supply or nobody has said. */
export function ewisBatteryCheck(ewis: EwisDetails, testDate?: string): LoadSizing | undefined {
  if (ewis.power !== 'own') return undefined;
  const { loads, missing } = measuredLoads(ewis.battery, 'the ECP');
  return sizeBattery({
    readings: ewis.battery, loads, currentsFrom: 'measured at the ECP', missing, testDate, source: EWIS_LOAD_SOURCE,
  });
}

// ---------------------------------------------------------------------------
// EWIS amplifiers and speaker lines
// ---------------------------------------------------------------------------

export interface CircuitCheck {
  id: string;
  name: string;
  ampId: string;
  loadW?: number;
  expectedOhms?: number;
  measuredOhms?: number;
  /** The load the reading implies: V² / Z. */
  impliedW?: number;
  check: ImpedanceCheck;
}

export interface AmpCheck {
  /** The amplifier row's id, or 'all' for the pooled row. */
  id: string;
  label: string;
  ratingW?: number;
  qty: number;
  circuitIds: string[];
  /** Undefined where the row has no rating to judge against. */
  load?: AmplifierLoad;
}

export interface EwisCheck {
  lineV: number;
  /** As fractions: 0.2 and 0.8. */
  tolerance: number;
  guide: number;
  circuits: CircuitCheck[];
  /** Per amplifier where the circuits say which they are on; one pooled row where they do not. */
  amps: AmpCheck[];
  pooled: boolean;
  totalW: number;
  capacityW: number;
  /** The amplifiers' loading by itself. */
  amplifierState: LoadState;
  battery?: LoadSizing;
  /** Amplifiers and battery together: what the record is judged on. */
  state: LoadState;
  missing: string[];
  cautions: string[];
}

/**
 * A percentage box as a fraction, or the guide's own figure where the box
 * holds nothing the check can use. `upTo100` for the amplifier load guide,
 * where 100% (the rating itself, no margin) is a real choice and the
 * calculator takes it; an impedance band of 100% would flag nothing, and the
 * calculator does not take it either.
 */
const pct = (text: string, fallback: number, upTo100 = false): number => {
  const n = parseFigure(text);
  return n !== undefined && n > 0 && (n < 100 || (upTo100 && n === 100)) ? n / 100 : fallback;
};

/** "Ampac EvacU 120", or "Amplifier 2" where nothing is typed. */
export function amplifierLabel(a: { make: string; model: string }, index: number): string {
  return [a.make.trim(), a.model.trim()].filter(Boolean).join(' ') || `Amplifier ${index + 1}`;
}

/**
 * The EWIS: each circuit's load and impedance, and each amplifier's loading.
 *
 * With one amplifier row every circuit is on it. With several, each circuit
 * says which it is on; while any loaded circuit does not, the amplifiers are
 * judged together as one pool and the screen says why, because a per-amplifier
 * figure built from half the circuits would be a confident wrong answer.
 */
export function ewisCheck(ewis: EwisDetails, testDate?: string): EwisCheck {
  const lineV = parseFigure(ewis.lineVoltage) ?? DEFAULT_LINE_VOLTAGE;
  const tolerance = pct(ewis.tolerancePct, IMPEDANCE_TOLERANCE_GUIDE);
  const guide = pct(ewis.loadGuidePct, AMPLIFIER_LOAD_GUIDE, true);
  const missing: string[] = [];
  const cautions: string[] = [];

  const circuits: CircuitCheck[] = ewis.circuits.map((c) => {
    const loadW = circuitWatts({ speakers: parseFigure(c.speakers), tapW: parseFigure(c.tapW), totalW: parseFigure(c.totalW) });
    const exp = expectedOhms(lineV, loadW);
    const measured = parseFigure(c.measuredOhms);
    const measuredOhms = measured !== undefined && measured > 0 ? measured : undefined;
    return {
      id: c.id, name: c.name.trim(), ampId: c.ampId, loadW, expectedOhms: exp, measuredOhms,
      impliedW: impliedWatts(lineV, measuredOhms), check: impedanceCheck(exp, measuredOhms, tolerance),
    };
  });
  const loaded = circuits.filter((c) => c.loadW !== undefined);
  const totalW = loaded.reduce((n, c) => n + (c.loadW ?? 0), 0);

  const rows = ewis.amplifiers.map((a, i) => {
    const rating = parseFigure(a.ratingW);
    const q = parseFigure(a.qty);
    return {
      id: a.id,
      label: amplifierLabel(a, i),
      ratingW: rating !== undefined && rating > 0 ? rating : undefined,
      qty: q !== undefined && q > 0 ? q : 1,
    };
  });
  const rated = rows.filter((a) => a.ratingW !== undefined);
  const capacityW = rated.reduce((n, a) => n + a.ratingW! * a.qty, 0);

  if (!rows.length) missing.push('An amplifier with its rating (W)');
  for (const a of rows) if (a.ratingW === undefined) missing.push(`Amplifier rating (W) for ${a.label}`);
  if (!loaded.length) missing.push('A speaker circuit with its load: speakers × tap, or a total (W)');

  const known = new Set(rows.map((a) => a.id));
  const unassigned = rows.length > 1 ? loaded.filter((c) => !known.has(c.ampId)) : [];
  const pooled = unassigned.length > 0;
  let amps: AmpCheck[];
  if (rows.length === 1) {
    const a = rows[0]!;
    amps = [{
      ...a, circuitIds: circuits.map((c) => c.id),
      load: a.ratingW !== undefined ? amplifierLoad(a.ratingW, a.qty, totalW, guide) : undefined,
    }];
  } else if (pooled) {
    amps = rated.length ? [{
      id: 'all', label: 'All amplifiers together', ratingW: undefined, qty: rated.length,
      circuitIds: circuits.map((c) => c.id),
      load: amplifierLoad(capacityW, 1, totalW, guide),
    }] : [];
    cautions.push(`${unassigned.length} circuit${unassigned.length === 1 ? ' is' : 's are'} not assigned to an amplifier, `
      + 'so the amplifiers are checked together. Assign each circuit to check each amplifier.');
  } else {
    amps = rows.map((a) => {
      const mine = circuits.filter((c) => c.ampId === a.id);
      const w = mine.reduce((n, c) => n + (c.loadW ?? 0), 0);
      return {
        ...a, circuitIds: mine.map((c) => c.id),
        load: a.ratingW !== undefined ? amplifierLoad(a.ratingW, a.qty, w, guide) : undefined,
      };
    });
  }

  for (const c of circuits) {
    const name = c.name || 'A circuit';
    if (c.check.flag === 'low' || c.check.flag === 'high') {
      cautions.push(`${name}: reads ${ohmsText(c.measuredOhms!)} Ω against ${ohmsText(c.expectedOhms!)} Ω expected. ${c.check.meaning}`);
    }
  }
  for (const a of amps) {
    if (a.load?.verdict === 'over-guide') {
      cautions.push(`${a.label} is at ${Math.round(a.load.fraction * 100)}% of its rating, above the ${Math.round(guide * 100)}% `
        + 'Safe QLD guide. It passes, with little spare for the next fit-out.');
    }
  }

  const amplifierState: LoadState = missing.length
    ? 'incomplete'
    : amps.some((a) => a.load?.verdict === 'overloaded') ? 'fail' : 'pass';

  const battery = ewisBatteryCheck(ewis, testDate);
  if (ewis.power === '') missing.push('Whether the EWIS has its own battery or runs off the FIP');
  const batteryState: LoadState = ewis.power === 'own' ? battery!.state : ewis.power === 'fip' ? 'pass' : 'incomplete';

  const state: LoadState = amplifierState === 'fail' || batteryState === 'fail'
    ? 'fail'
    : amplifierState === 'incomplete' || batteryState === 'incomplete' ? 'incomplete' : 'pass';

  return {
    lineV, tolerance, guide, circuits, amps, pooled, totalW, capacityW, amplifierState, battery, state, missing, cautions,
  };
}
