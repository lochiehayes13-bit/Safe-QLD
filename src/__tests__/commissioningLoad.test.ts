import { calculateBattery, FC_DEFAULT, L_DESIGN, L_IN_SERVICE } from '@/calc/battery';
import { draftFromFigures } from '@/calc/batteryLoads';
import {
  emptyEwis, emptyFipLoad, newAmplifier, newCircuit, type EwisDetails, type FipLoad,
} from '@/domain/commissioning';
import {
  batteryAgeing, currentLooksLikeMilliamps, EWIS_ALARM_NOTE, EWIS_LOAD_SOURCE, ewisBatteryCheck, ewisCheck,
  FIP_LOAD_SOURCE, fipLoadCheck, milliampHint,
} from '@/domain/commissioningLoad';

/**
 * Load sizing on a commissioning report, built on the battery calculator.
 *
 * The numbers are the calculator's own worked examples (battery.test.ts):
 * 0.5 A standby and 0.8 A in alarm needs 16.0 Ah monitored, 46.0 Ah
 * unmonitored, and 14.08 Ah for a battery in service over twelve months. If
 * the report ever disagrees with those, it has stopped using the calculator.
 */

const TEST_DAY = '2026-11-20';

/** The calculator's example load, read at the panel, on a battery fitted today. */
function fip(over: Partial<FipLoad> = {}): FipLoad {
  return {
    ...emptyFipLoad(),
    quiescentA: '0.5',
    alarmA: '0.8',
    ah: '17',
    made: '2026-10-01',
    installed: TEST_DAY,
    monitored: true,
    ...over,
  };
}

describe('the FIP battery, from currents measured at the panel', () => {
  it('matches the calculator\'s 16.0 Ah example for a monitored system and a new battery', () => {
    const s = fipLoadCheck(fip(), TEST_DAY);
    expect(s.state).toBe('pass');
    expect(s.result?.standbyHours).toBe(24);
    expect(s.result?.requiredAh).toBeCloseTo(16, 6);
    expect(s.result?.recommendedAh).toBe(17);
    expect(s.L).toBe(L_DESIGN);
    expect(s.capacityPasses).toBe(true);
    expect(s.spareAh).toBeCloseTo(1, 6);
    expect(s.sparePct).toBe(6);
  });

  it('matches the 46.0 Ah example when the supply failure is not monitored, and 72 h is the default', () => {
    expect(emptyFipLoad().monitored).toBe(false);
    const s = fipLoadCheck(fip({ monitored: false, ah: '50' }), TEST_DAY);
    expect(s.result?.standbyHours).toBe(72);
    expect(s.result?.requiredAh).toBeCloseTo(46, 6);
    expect(s.state).toBe('pass');
    expect(s.working.find((w) => w.label.startsWith('Tq'))?.value).toBe('72 h (supply failure not monitored)');
  });

  it('matches the 14.08 Ah in-service example for a battery installed over a year before the test', () => {
    const s = fipLoadCheck(fip({ installed: '2025-06-01', made: '2025-03-01' }), TEST_DAY);
    expect(s.L).toBe(L_IN_SERVICE);
    expect(s.result?.requiredAh).toBeCloseTo(14.08, 6);
    expect(s.infos.join(' ')).toMatch(/Reduced deterioration factor/);
  });

  it('is the calculator\'s own answer: the same input given straight to it gives the same figures', () => {
    const s = fipLoadCheck(fip({ psuRatingA: '3', tempC: '22', panelMaxAh: '40', alarmMinutes: '45' }), TEST_DAY);
    const direct = calculateBattery({
      mode: 'service',
      loads: [{ id: 'm', label: 'Measured', quantity: 1, standbyMa: 500, alarmMa: 800, isAse: true }],
      monitored: true,
      alarmHours: 0.75,
      deteriorationFactor: L_DESIGN,
      capacityDerating: FC_DEFAULT,
      averageTempC: 22,
      installedBatteryAh: 17,
      panelMaxBatteryAh: 40,
      psuOutputA: 3,
    });
    for (const k of ['quiescentA', 'alarmA', 'standbyHours', 'alarmHours', 'standbyAh', 'alarmAh', 'subtotalAh', 'requiredAh', 'recommendedAh', 'installedPasses'] as const) {
      expect({ k, v: s.result?.[k] }).toEqual({ k, v: direct[k] });
    }
    expect(s.input?.mode).toBe('service');
    expect(s.input?.installedBatteryAh).toBe(17);
  });

  it('fails an undersized battery in the calculator\'s words, and says how far short', () => {
    const s = fipLoadCheck(fip({ ah: '12' }), TEST_DAY);
    expect(s.state).toBe('fail');
    expect(s.capacityPasses).toBe(false);
    expect(s.failures.join(' ')).toMatch(/Installed battery is undersized/);
    expect(s.working.find((w) => w.label === 'Fitted')?.value).toBe('12 Ah — NOT ENOUGH, 4 Ah short');
  });

  it('uses the calculator\'s alarm period when the box is blank, and the one typed when not', () => {
    expect(fipLoadCheck(fip({ alarmMinutes: '' }), TEST_DAY).result?.alarmHours).toBe(0.5);
    expect(fipLoadCheck(fip({ alarmMinutes: '60', ah: '24' }), TEST_DAY).result?.alarmHours).toBe(1);
  });

  it('checks the charger against the battery fitted, not the size the calculator would pick', () => {
    // 40 Ah fitted needs 0.8 × 40 × 1.2 / 24 = 1.6 A. Checked against the 17 Ah
    // the load calls for, the same 0.7 A charger would pass at 0.68 A.
    const s = fipLoadCheck(fip({ ah: '40', chargeCurrentA: '0.7', psuRatingA: '3' }), TEST_DAY);
    expect(s.charger?.basisAh).toBe(40);
    expect(s.charger?.minimumChargeA).toBeCloseTo(1.6, 3);
    expect(s.charger?.rechargeOk).toBe(false);
    expect(s.state).toBe('fail');
    expect(s.failures.join(' ')).toMatch(/Charger cannot recharge in time/);

    const ok = fipLoadCheck(fip({ ah: '17', chargeCurrentA: '0.7', psuRatingA: '3' }), TEST_DAY);
    expect(ok.charger?.minimumChargeA).toBeCloseTo(0.68, 2);
    expect(ok.charger?.rechargeOk).toBe(true);
    expect(ok.charger?.simultaneousOk).toBe(true);
    expect(ok.state).toBe('pass');
  });

  it('fails a supply that cannot carry the load and charge together', () => {
    const s = fipLoadCheck(fip({ ah: '17', chargeCurrentA: '2.1', psuRatingA: '2' }), TEST_DAY);
    expect(s.charger?.simultaneousOk).toBe(false);
    expect(s.state).toBe('fail');
  });

  it('says the charger was not checked rather than passing it when nothing was typed', () => {
    const s = fipLoadCheck(fip(), TEST_DAY);
    expect(s.charger?.rechargeOk).toBeNull();
    expect(s.working.find((w) => w.label === 'Charger')?.value).toMatch(/charge current not given/);
  });

  it('fails a required battery that will not fit the cabinet', () => {
    const s = fipLoadCheck(fip({ monitored: false, ah: '50', panelMaxAh: '26' }), TEST_DAY);
    expect(s.state).toBe('fail');
    expect(s.failures.join(' ')).toMatch(/will not fit/);
  });

  it('does not ask for an ASE line on a measured current, which already includes it', () => {
    const s = fipLoadCheck(fip(), TEST_DAY);
    expect(s.warnings.join(' ')).not.toMatch(/alarm signalling equipment/);
  });

  it('shows the working from the result, and cites its source', () => {
    const s = fipLoadCheck(fip(), TEST_DAY);
    const w = Object.fromEntries(s.working.map((l) => [l.label, l.value]));
    expect(w.Formula).toBe('C20 = L × [(Iq × Tq) + Fc × (Ia × Ta)]');
    expect(w['Iq, quiescent current']).toBe('0.500 A (measured at the panel)');
    expect(w['Tq, standby period']).toBe('24 h (supply failure monitored)');
    expect(w['Ta, alarm period']).toBe('30 min (0.5 h)');
    expect(w['L, deterioration factor']).toBe('1.25 (new battery)');
    expect(w['Standby term Iq × Tq']).toBe('12.00 Ah');
    expect(w['Alarm term Fc × Ia × Ta']).toBe('0.80 Ah');
    expect(w['Required C20 = L × subtotal']).toBe('16.00 Ah');
    expect(w['Next standard size']).toBe('17 Ah');
    expect(w.Fitted).toBe('17 Ah — PASS, 1 Ah spare (6%)');
    expect(s.source).toBe(FIP_LOAD_SOURCE);
    expect(FIP_LOAD_SOURCE).toMatch(/AS 1670\.1 and the panel manual/);
  });

  it('shows the float voltage beside the maker\'s figure and never judges it', () => {
    expect(fipLoadCheck(fip({ floatV: '27.3', floatSpecV: '27.6' }), TEST_DAY).float)
      .toEqual({ measuredV: 27.3, makerV: 27.6, note: 'Measured 27.3 V against the battery maker\'s 27.6 V.' });
    expect(fipLoadCheck(fip({ floatV: '27.3' }), TEST_DAY).float?.note).toMatch(/Check against the battery maker/);
    expect(fipLoadCheck(fip(), TEST_DAY).float).toBeUndefined();
  });

  it('is incomplete, naming what is missing, until the currents and the battery are in', () => {
    const blank = fipLoadCheck(emptyFipLoad(), TEST_DAY);
    expect(blank.state).toBe('incomplete');
    expect(blank.result).toBeUndefined();
    expect(blank.missing).toEqual(['Quiescent current (A)', 'Full alarm current (A)', 'Battery capacity fitted (Ah)']);
    expect(fipLoadCheck(fip({ ah: '' }), TEST_DAY).missing).toEqual(['Battery capacity fitted (Ah)']);
  });
});

describe('the FIP battery, from the calculator\'s itemised load list', () => {
  const doorHolders = (): FipLoad => fip({
    mode: 'itemised',
    quiescentA: '',
    alarmA: '',
    ah: '40',
    loads: [
      draftFromFigures('p', { label: 'Panel', quantity: 1, standbyMa: 150, alarmMa: 250 }),
      draftFromFigures('d', { label: 'Door holders', quantity: 20, standbyMa: 55, alarmMa: 0 }),
      draftFromFigures('a', { label: 'ASE', quantity: 1, standbyMa: 50, alarmMa: 100, isAse: true }),
    ],
  });

  it('sums the lines the way the calculator does: door holders in standby only', () => {
    const s = fipLoadCheck(doorHolders(), TEST_DAY);
    expect(s.result?.quiescentA).toBeCloseTo((150 + 20 * 55 + 50) / 1000, 6);
    expect(s.result?.alarmA).toBeCloseTo((250 + 100) / 1000, 6);
    expect(s.warnings.join(' ')).toMatch(/Alarm current is below standby current/);
    expect(s.working.find((w) => w.label.startsWith('Iq'))?.value).toBe('1.300 A (sum of 3 load lines)');
  });

  it('asks for the ASE line when an itemised list leaves it out', () => {
    const noAse = doorHolders();
    noAse.loads = noAse.loads.filter((l) => !l.isAse);
    expect(fipLoadCheck(noAse, TEST_DAY).warnings.join(' ')).toMatch(/alarm signalling equipment/);
  });

  it('is incomplete with an empty list', () => {
    const s = fipLoadCheck(fip({ mode: 'itemised', loads: [] }), TEST_DAY);
    expect(s.state).toBe('incomplete');
    expect(s.missing[0]).toMatch(/load list/);
  });
});

describe('battery age', () => {
  it('takes the reduced factor only from an install date over twelve months before the test', () => {
    expect(batteryAgeing({ ageing: '', installed: '2025-11-19', made: '' }, '2026-11-20').L).toBe(L_IN_SERVICE);
    expect(batteryAgeing({ ageing: '', installed: '2026-01-15', made: '' }, '2026-11-20').L).toBe(L_DESIGN);
    // Exactly twelve months is not over twelve months.
    expect(batteryAgeing({ ageing: '', installed: '2025-11-20', made: '' }, '2026-11-20').L).toBe(L_DESIGN);
  });

  it('never reads a manufacture date as time in service', () => {
    // Made six years ago and fitted today is a new battery installation.
    const a = batteryAgeing({ ageing: '', installed: '', made: '2020-02-01' }, '2026-11-20');
    expect(a.L).toBe(L_DESIGN);
    expect(a.why).toMatch(/manufacture date does not say how long/);
  });

  it('uses the new-battery factor when nothing is known, and says so', () => {
    const a = batteryAgeing({ ageing: '', installed: '', made: '' }, '2026-11-20');
    expect(a.L).toBe(L_DESIGN);
    expect(a.why).toMatch(/safe direction/);
  });

  it('takes the technician\'s answer over the dates', () => {
    expect(batteryAgeing({ ageing: 'new', installed: '2019-01-01', made: '' }, '2026-11-20').L).toBe(L_DESIGN);
    expect(batteryAgeing({ ageing: 'in-service', installed: '', made: '' }, '2026-11-20').L).toBe(L_IN_SERVICE);
    expect(batteryAgeing({ ageing: 'in-service', installed: '2025-06-01', made: '' }, '2026-11-20').L).toBe(L_IN_SERVICE);
  });

  it('never lets "over 12 months" outvote an install date within twelve months of the test', () => {
    const a = batteryAgeing({ ageing: 'in-service', installed: '2026-11-20', made: '2024-01-01' }, '2026-11-20');
    expect(a.L).toBe(L_DESIGN);
    expect(a.why).toMatch(/Marked as over 12 months, but installed 20\/11\/2026, within 12 months of the test/);
    // The battery that was NOT ENOUGH stays NOT ENOUGH: 17.91 Ah required, not 15.76.
    const s = fipLoadCheck({
      ...emptyFipLoad(), quiescentA: '0.1795', alarmA: '1.4', ah: '17', ageing: 'in-service', installed: '2026-11-20',
    }, '2026-11-20');
    expect(s.result?.requiredAh).toBeCloseTo(17.905, 2);
    expect(s.capacityPasses).toBe(false);
  });

  it('handles a test on 29 February', () => {
    expect(batteryAgeing({ ageing: '', installed: '2027-02-27', made: '' }, '2028-02-29').L).toBe(L_IN_SERVICE);
    expect(batteryAgeing({ ageing: '', installed: '2027-02-28', made: '' }, '2028-02-29').L).toBe(L_DESIGN);
  });
});

describe('a current typed in milliamps', () => {
  it('is spotted above ten amps and offered back in amps', () => {
    expect(currentLooksLikeMilliamps('215')).toBe(true);
    expect(milliampHint('215')).toEqual({ message: 'That reads as 215 A. Did you mean 215 mA (0.215 A)?', amps: '0.215' });
  });

  it('is left alone at panel-sized figures', () => {
    for (const t of ['0.215', '2.4', '9.5', '', 'abc']) expect(currentLooksLikeMilliamps(t)).toBe(false);
    expect(milliampHint('0.4')).toBeUndefined();
  });
});

/** Two 120 W amplifiers on one row, three circuits totalling 154 W, on a 100 V line. */
function ewis(over: Partial<EwisDetails> = {}): EwisDetails {
  return {
    ...emptyEwis(),
    amplifiers: [newAmplifier('a1', { make: 'Example', model: 'AMP-120', ratingW: '120', qty: '2' })],
    circuits: [
      newCircuit('c1', { name: 'Zone 1', speakers: '10', tapW: '6', measuredOhms: '160' }),
      newCircuit('c2', { name: 'Zone 2', speakers: '12', tapW: '5', measuredOhms: '120' }),
      newCircuit('c3', { name: 'Zone 3', totalW: '34', measuredOhms: '300' }),
    ],
    power: 'fip',
    ...over,
  };
}

describe('the EWIS', () => {
  it('works each circuit\'s load and impedance, and the amplifier\'s loading', () => {
    const e = ewisCheck(ewis(), TEST_DAY);
    expect(e.lineV).toBe(100);
    expect(e.circuits.map((c) => c.loadW)).toEqual([60, 60, 34]);
    expect(e.circuits[0]!.expectedOhms).toBeCloseTo(166.67, 1);
    expect(e.circuits.map((c) => c.check.flag)).toEqual(['ok', 'low', 'ok']);
    expect(e.totalW).toBe(154);
    expect(e.capacityW).toBe(240);
    expect(e.amps).toHaveLength(1);
    expect(e.amps[0]!.load?.fraction).toBeCloseTo(0.6417, 3);
    expect(e.amps[0]!.load?.headroomW).toBe(86);
    expect(e.amplifierState).toBe('pass');
    expect(e.state).toBe('pass');
    expect(e.cautions.join(' ')).toMatch(/Zone 2: reads 120 Ω against 166\.7 Ω expected/);
  });

  it('reads the line voltage, so 70 V gives a different expected impedance', () => {
    const e = ewisCheck(ewis({ lineVoltage: '70' }), TEST_DAY);
    expect(e.circuits[0]!.expectedOhms).toBeCloseTo(4900 / 60, 3);
  });

  it('uses the guides typed on the screen', () => {
    // 64 % passes the 80 % guide and is over a 60 % one.
    const e = ewisCheck(ewis({ loadGuidePct: '60' }), TEST_DAY);
    expect(e.amps[0]!.load?.verdict).toBe('over-guide');
    expect(e.cautions.join(' ')).toMatch(/above the 60% Safe QLD guide/);
    expect(ewisCheck(ewis({ tolerancePct: '30' }), TEST_DAY).circuits[1]!.check.flag).toBe('ok');
  });

  it('takes a 100% load guide (the rating, no margin) rather than falling back to 80% unseen', () => {
    expect(ewisCheck(ewis({ loadGuidePct: '100' }), TEST_DAY).guide).toBe(1);
    expect(ewisCheck(ewis({ loadGuidePct: '150' }), TEST_DAY).guide).toBe(0.8);
    // A band of 100% would flag nothing, and the calculator does not take it.
    expect(ewisCheck(ewis({ tolerancePct: '100' }), TEST_DAY).tolerance).toBe(0.2);
  });

  it('fails an overloaded amplifier', () => {
    const e = ewisCheck(ewis({ amplifiers: [newAmplifier('a1', { ratingW: '120', qty: '1' })] }), TEST_DAY);
    expect(e.amps[0]!.load?.verdict).toBe('overloaded');
    expect(e.state).toBe('fail');
  });

  it('checks each amplifier when every circuit says which it is on', () => {
    const e = ewisCheck(ewis({
      amplifiers: [newAmplifier('a1', { ratingW: '120' }), newAmplifier('a2', { ratingW: '60' })],
      circuits: [
        newCircuit('c1', { name: 'Zone 1', speakers: '10', tapW: '6', ampId: 'a1', measuredOhms: '166' }),
        newCircuit('c2', { name: 'Zone 2', speakers: '12', tapW: '5', ampId: 'a1', measuredOhms: '166' }),
        newCircuit('c3', { name: 'Zone 3', totalW: '34', ampId: 'a2', measuredOhms: '294' }),
      ],
    }), TEST_DAY);
    expect(e.pooled).toBe(false);
    expect(e.amps.map((a) => [a.label, a.load?.loadW, a.load?.verdict])).toEqual([
      ['Amplifier 1', 120, 'over-guide'],
      ['Amplifier 2', 34, 'pass'],
    ]);
  });

  it('pools the amplifiers, and says why, while a circuit is not assigned', () => {
    const e = ewisCheck(ewis({
      amplifiers: [newAmplifier('a1', { ratingW: '120' }), newAmplifier('a2', { ratingW: '120' })],
    }), TEST_DAY);
    expect(e.pooled).toBe(true);
    expect(e.amps).toHaveLength(1);
    expect(e.amps[0]!.label).toBe('All amplifiers together');
    expect(e.amps[0]!.load?.capacityW).toBe(240);
    expect(e.cautions.join(' ')).toMatch(/3 circuits are not assigned/);
  });

  it('is incomplete, naming what is missing, without a rated amplifier, a loaded circuit or the power answer', () => {
    const e = ewisCheck(emptyEwis(), TEST_DAY);
    expect(e.state).toBe('incomplete');
    expect(e.missing).toEqual([
      'An amplifier with its rating (W)',
      'A speaker circuit with its load: speakers × tap, or a total (W)',
      'Whether the EWIS has its own battery or runs off the FIP',
    ]);
    expect(ewisCheck(ewis({ amplifiers: [newAmplifier('a1', { make: 'Example' })] }), TEST_DAY).missing)
      .toContain('Amplifier rating (W) for Example');
  });
});

describe('the EWIS battery', () => {
  const own = (): EwisDetails => ewis({
    power: 'own',
    battery: { ...emptyFipLoad(), quiescentA: '0.5', alarmA: '0.8', ah: '17', monitored: true, installed: TEST_DAY },
  });

  it('is sized by the same calculator when the ECP has its own battery', () => {
    const b = ewisBatteryCheck(own(), TEST_DAY)!;
    expect(b.result?.requiredAh).toBeCloseTo(16, 6);
    expect(b.working.find((w) => w.label.startsWith('Iq'))?.value).toBe('0.500 A (measured at the ECP)');
    expect(b.source).toBe(EWIS_LOAD_SOURCE);
    expect(EWIS_LOAD_SOURCE).toMatch(/AS 1670\.4:2018 cl 3\.5\.4 to 3\.5\.6/);
  });

  it('says plainly that the 30 minute alarm period is the calculator\'s default, not the standard\'s', () => {
    expect(EWIS_ALARM_NOTE).toMatch(/not a figure taken from AS 1670\.4/);
    expect(EWIS_ALARM_NOTE).toMatch(/cl 3\.5\.5/);
  });

  it('is not sized separately when the EWIS runs off the FIP, or before anybody says', () => {
    expect(ewisBatteryCheck(ewis({ power: 'fip' }), TEST_DAY)).toBeUndefined();
    expect(ewisBatteryCheck(ewis({ power: '' }), TEST_DAY)).toBeUndefined();
  });

  it('fails the EWIS when its own battery is too small', () => {
    const small = own();
    small.battery.ah = '7';
    const e = ewisCheck(small, TEST_DAY);
    expect(e.amplifierState).toBe('pass');
    expect(e.battery?.state).toBe('fail');
    expect(e.state).toBe('fail');
  });
});
