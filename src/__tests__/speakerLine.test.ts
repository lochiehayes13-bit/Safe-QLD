import {
  amplifierLoad, AMPLIFIER_LOAD_GUIDE, circuitWatts, expectedOhms, GUIDE_NOTE, impedanceCheck,
  IMPEDANCE_TOLERANCE_GUIDE, impliedWatts, LINE_VOLTAGES,
} from '@/calc/speakerLine';

/**
 * Constant-voltage speaker lines, worked by hand.
 *
 * Every figure below is Ohm's law on a 100, 70 or 50 V line, so each can be
 * checked on a calculator: Z = V² / P and P = V² / Z. The two thresholds are
 * Safe QLD's own guides, and the tests hold that they stay labelled as such.
 */

describe('expected impedance, Z = V² / P', () => {
  it('gives 200 Ω for the classic loads on each line voltage', () => {
    expect(expectedOhms(100, 50)).toBeCloseTo(200, 6);
    expect(expectedOhms(70, 24.5)).toBeCloseTo(200, 6);
    expect(expectedOhms(50, 12.5)).toBeCloseTo(200, 6);
  });

  it('gives about 167 Ω for ten 6 W speakers on a 100 V line', () => {
    const w = circuitWatts({ speakers: 10, tapW: 6 });
    expect(w).toBe(60);
    expect(expectedOhms(100, w)).toBeCloseTo(166.667, 2);
  });

  it('answers nothing, never 0 Ω or infinity, without a load', () => {
    expect(expectedOhms(100, undefined)).toBeUndefined();
    expect(expectedOhms(100, 0)).toBeUndefined();
    expect(expectedOhms(0, 60)).toBeUndefined();
    expect(expectedOhms(100, Number.NaN)).toBeUndefined();
  });
});

describe('implied load, P = V² / Z', () => {
  it('turns a reading back into watts', () => {
    expect(impliedWatts(100, 200)).toBeCloseTo(50, 6);
    expect(impliedWatts(100, 120)).toBeCloseTo(83.333, 2);
  });

  it('answers nothing for a missing or zero reading', () => {
    expect(impliedWatts(100, undefined)).toBeUndefined();
    expect(impliedWatts(100, 0)).toBeUndefined();
  });
});

describe('circuit load', () => {
  it('takes a typed total over speakers × tap', () => {
    expect(circuitWatts({ speakers: 10, tapW: 6, totalW: 45 })).toBe(45);
  });

  it('is undefined, not zero, when the circuit has no usable figures', () => {
    expect(circuitWatts({})).toBeUndefined();
    expect(circuitWatts({ speakers: 10 })).toBeUndefined();
    expect(circuitWatts({ speakers: 0, tapW: 6 })).toBeUndefined();
    expect(circuitWatts({ totalW: 0 })).toBeUndefined();
  });
});

describe('measured impedance against the taps', () => {
  const expected = expectedOhms(100, 60)!; // 166.7 Ω

  it('flags a reading well below as more load than the taps say, or a short', () => {
    const c = impedanceCheck(expected, 120);
    expect(c.flag).toBe('low');
    expect(c.ratio).toBeCloseTo(0.72, 2);
    expect(c.meaning).toMatch(/more load|short/i);
  });

  it('flags a reading well above as an open circuit or a missing speaker', () => {
    const c = impedanceCheck(expected, 210);
    expect(c.flag).toBe('high');
    expect(c.ratio).toBeCloseTo(1.26, 2);
    expect(c.meaning).toMatch(/open circuit|missing/i);
  });

  it('passes a reading inside the band', () => {
    expect(impedanceCheck(expected, 180).flag).toBe('ok');
    expect(impedanceCheck(expected, 150).flag).toBe('ok');
  });

  it('holds the band to the tolerance given, which is editable', () => {
    // 180 Ω is +8 %: inside ±20 %, outside ±5 %.
    expect(impedanceCheck(expected, 180, 0.05).flag).toBe('high');
    const band = impedanceCheck(expected, 180, 0.1);
    expect(band.lowOhms).toBeCloseTo(150, 0);
    expect(band.highOhms).toBeCloseTo(183.3, 1);
  });

  it('falls back to the guide for a tolerance that is not usable', () => {
    for (const bad of [0, -0.2, 1.5, Number.NaN]) {
      expect(impedanceCheck(expected, 120, bad).lowOhms).toBeCloseTo(expected * (1 - IMPEDANCE_TOLERANCE_GUIDE), 6);
    }
  });

  it('says there is no reading, or no load, rather than judging nothing', () => {
    expect(impedanceCheck(expected, undefined).flag).toBe('no-reading');
    expect(impedanceCheck(expected, 0).flag).toBe('no-reading');
    expect(impedanceCheck(undefined, 120).flag).toBe('no-load');
  });
});

describe('amplifier loading', () => {
  it('passes 154 W on two 120 W amplifiers at 64 % with 86 W spare', () => {
    const a = amplifierLoad(120, 2, 154)!;
    expect(a.capacityW).toBe(240);
    expect(a.fraction).toBeCloseTo(0.6417, 3);
    expect(a.headroomW).toBe(86);
    expect(a.verdict).toBe('pass');
  });

  it('passes with a caution above the guide and inside the rating', () => {
    const a = amplifierLoad(240, 1, 200)!;
    expect(a.fraction).toBeCloseTo(0.833, 3);
    expect(a.verdict).toBe('over-guide');
  });

  it('fails over the rating', () => {
    const a = amplifierLoad(240, 1, 260)!;
    expect(a.verdict).toBe('overloaded');
    expect(a.headroomW).toBe(-20);
  });

  it('treats exactly the guide and exactly the rating as inside them', () => {
    expect(amplifierLoad(100, 1, 80)!.verdict).toBe('pass');
    expect(amplifierLoad(100, 1, 100)!.verdict).toBe('over-guide');
  });

  it('takes an edited guide', () => {
    expect(amplifierLoad(100, 1, 75, 0.7)!.verdict).toBe('over-guide');
    expect(amplifierLoad(100, 1, 75)!.verdict).toBe('pass');
  });

  it('cannot judge an amplifier with no rating, and counts a blank quantity as one', () => {
    expect(amplifierLoad(0, 1, 50)).toBeUndefined();
    expect(amplifierLoad(120, 0, 50)!.capacityW).toBe(120);
  });
});

describe('the guides', () => {
  it('are 100 V by default with 70 and 50 offered, ±20 % and 80 %', () => {
    expect(LINE_VOLTAGES[0]).toBe(100);
    expect([...LINE_VOLTAGES]).toEqual([100, 70, 50]);
    expect(IMPEDANCE_TOLERANCE_GUIDE).toBe(0.2);
    expect(AMPLIFIER_LOAD_GUIDE).toBe(0.8);
  });

  it('say they are a Safe QLD guide and not a standard', () => {
    expect(GUIDE_NOTE).toMatch(/Safe QLD guide/);
    expect(GUIDE_NOTE).toMatch(/not a figure from a standard/);
  });
});
