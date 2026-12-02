import { solveOhms } from './electrical';

/**
 * Constant-voltage speaker lines: the arithmetic behind an EWIS commissioning.
 *
 * An occupant warning amplifier drives its speakers on a 100 V (or 70 V, or
 * 50 V) line, and each speaker is tapped at a wattage. Two things follow from
 * Ohm's law and are worth more on site than any table:
 *
 *  - The load on a circuit is the sum of its taps, and the impedance a meter
 *    should read across it is V² / P. Ten 6 W speakers on a 100 V line are
 *    60 W and should read about 167 Ω.
 *  - A reading well below that is more load than the taps add up to — a tap
 *    set higher than recorded, a speaker added, or a partial short. A reading
 *    well above it is less load: an open circuit, a speaker missing or
 *    disconnected, or a lower tap.
 *
 * How far "well" is, and how much of an amplifier's rating a commissioning
 * should leave spare, are not figures any standard gives. They are Safe QLD's
 * working guides, editable on the screen, and labelled as guides wherever they
 * are printed — the app never passes one of its own rules of thumb off as a
 * requirement.
 *
 * The V² / P and V² / Z steps are Ohm's law and are worked by the app's own
 * Ohm's law solver (calc/electrical.ts) rather than written out again here.
 */

/** Line voltages an amplifier output is commonly set to. 100 V is the default. */
export const LINE_VOLTAGES = [100, 70, 50] as const;
export type LineVoltageValue = (typeof LINE_VOLTAGES)[number];
export const DEFAULT_LINE_VOLTAGE: LineVoltageValue = 100;

/** ±20 %: how far a measured impedance may sit from the taps' figure before it is flagged. A Safe QLD guide. */
export const IMPEDANCE_TOLERANCE_GUIDE = 0.2;

/** 80 %: the share of an amplifier's rating a commissioning is expected to stay within. A Safe QLD guide. */
export const AMPLIFIER_LOAD_GUIDE = 0.8;

/** Printed beside either guide, so neither reads as a figure from a standard. */
export const GUIDE_NOTE = 'A Safe QLD guide, not a figure from a standard.';

const positive = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n) && n > 0;

/**
 * The load on one speaker circuit, in watts.
 *
 * A total typed by the technician wins, because it is what they read off the
 * schedule or added up themselves; otherwise speakers × tap. Anything short of
 * a usable figure is undefined rather than zero — a circuit with no load
 * recorded is a question, and zero is an answer.
 */
export function circuitWatts(c: { speakers?: number; tapW?: number; totalW?: number }): number | undefined {
  if (positive(c.totalW)) return c.totalW;
  if (positive(c.speakers) && positive(c.tapW)) return c.speakers * c.tapW;
  return undefined;
}

/** The impedance the taps say the circuit should present: Z = V² / P. */
export function expectedOhms(lineV: number, watts: number | undefined): number | undefined {
  if (!positive(lineV) || !positive(watts)) return undefined;
  return solveOhms({ volts: lineV, watts })?.ohms;
}

/** The load a measured impedance implies on that line: P = V² / Z. */
export function impliedWatts(lineV: number, ohms: number | undefined): number | undefined {
  if (!positive(lineV) || !positive(ohms)) return undefined;
  return solveOhms({ volts: lineV, ohms })?.watts;
}

export type ImpedanceFlag = 'ok' | 'low' | 'high' | 'no-reading' | 'no-load';

export interface ImpedanceCheck {
  flag: ImpedanceFlag;
  /** Measured ÷ expected, where both exist. */
  ratio?: number;
  /** The band the reading was held to, in ohms. */
  lowOhms?: number;
  highOhms?: number;
  /** One plain sentence for the screen and the PDF. */
  meaning: string;
}

/**
 * A measured impedance against the one the taps predict.
 *
 * The tolerance is a fraction (0.2 for ±20 %). A tolerance that is not a
 * usable positive number falls back to the guide rather than flagging every
 * circuit, or none.
 */
export function impedanceCheck(
  expected: number | undefined,
  measured: number | undefined,
  tolerance: number = IMPEDANCE_TOLERANCE_GUIDE,
): ImpedanceCheck {
  if (!positive(expected)) {
    return { flag: 'no-load', meaning: 'No load recorded for this circuit, so there is nothing to compare the reading with.' };
  }
  const tol = positive(tolerance) && tolerance < 1 ? tolerance : IMPEDANCE_TOLERANCE_GUIDE;
  const lowOhms = expected * (1 - tol);
  const highOhms = expected * (1 + tol);
  if (!positive(measured)) {
    return { flag: 'no-reading', lowOhms, highOhms, meaning: 'No impedance reading recorded.' };
  }
  const ratio = measured / expected;
  if (measured < lowOhms) {
    return {
      flag: 'low', ratio, lowOhms, highOhms,
      meaning: 'More load than the taps add up to, or a partial short. Check the taps and the cable.',
    };
  }
  if (measured > highOhms) {
    return {
      flag: 'high', ratio, lowOhms, highOhms,
      meaning: 'Less load than the taps add up to: an open circuit, a missing or disconnected speaker, or a lower tap.',
    };
  }
  return { flag: 'ok', ratio, lowOhms, highOhms, meaning: 'Within the expected band for the taps recorded.' };
}

export type AmplifierVerdict = 'pass' | 'over-guide' | 'overloaded';

export interface AmplifierLoad {
  /** Rating × quantity, in watts. */
  capacityW: number;
  loadW: number;
  /** Load ÷ capacity. 0.64 is 64 %. */
  fraction: number;
  /** Capacity − load. Negative when overloaded. */
  headroomW: number;
  verdict: AmplifierVerdict;
}

/**
 * The speaker load against what the amplifier can deliver.
 *
 * Over its rating is a fail. Between the guide and the rating passes, with a
 * caution: the amplifier does the job, with less spare for the speaker the
 * next tenancy fit-out adds than the company likes to leave.
 */
export function amplifierLoad(
  ratingW: number,
  qty: number,
  loadW: number,
  guide: number = AMPLIFIER_LOAD_GUIDE,
): AmplifierLoad | undefined {
  if (!positive(ratingW)) return undefined;
  const count = positive(qty) ? qty : 1;
  const capacityW = ratingW * count;
  const load = Number.isFinite(loadW) && loadW > 0 ? loadW : 0;
  const fraction = load / capacityW;
  const limit = positive(guide) && guide <= 1 ? guide : AMPLIFIER_LOAD_GUIDE;
  const verdict: AmplifierVerdict = fraction > 1 + 1e-9 ? 'overloaded' : fraction > limit + 1e-9 ? 'over-guide' : 'pass';
  return { capacityW, loadW: load, fraction, headroomW: capacityW - load, verdict };
}
