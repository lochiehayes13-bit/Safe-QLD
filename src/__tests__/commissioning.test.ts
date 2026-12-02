import {
  CONFIRMATION_ITEMS, currentRevision, detectionTotals, detectionTypeChoices, emptyCommissioning, EQUIPMENT_ITEMS,
  confirmZoneRows, itemsFor, markUnansweredTested, newAmplifier, newCircuit, newDetectionRow, photoSlotsShown,
  revisionLabel, sectionsFor, slotsFor, unansweredTestRows, unconfirmedZoneRows, wholeQty,
  type CommissioningRecord, type ConfirmationKey, type WorkType,
} from '@/domain/commissioning';
import {
  blockingText, canComplete, commissioningChips, devicesTested, headline, headlineText, revisionNote,
  sectionIssueCounts, validateCommissioning, worksSummary, workTypesText,
} from '@/domain/commissioningCheck';

/**
 * The commissioning record: what a technician sees for each kind of works,
 * what Complete asks for, and what the report then says.
 *
 * Every name, address and job number here is made up.
 */

const NOW = '2026-11-19T22:30:00.000Z'; // 8:30 am on the 20th in Brisbane
const DAY = '2026-11-20';

function blank(workTypes: WorkType[] = []): CommissioningRecord {
  return emptyCommissioning({
    id: 'c1', now: NOW, premisesName: 'Example Tower', premisesAddress: '1 Sample Street, Exampleton QLD 4000',
    workTypes,
  });
}

/** Everything every section asks for, for whichever work types are given. */
function complete(workTypes: WorkType[]): CommissioningRecord {
  const r = blank(workTypes);
  r.jobExternalId = '12345';
  r.panel = {
    ...r.panel,
    oldMake: 'Ampac', oldModel: 'FireFinder', oldFate: 'removed',
    newMake: 'Pertronic', newModel: 'F220', firmware: '1.2', location: 'the ground floor fire control room',
    loops: '2', zones: '16',
    monitored: 'YES', monitoringProvider: 'Example Monitoring', brigadeId: 'ASE 0000',
    signalReceived: 'YES', signalTime: '10:42', signalOperator: 'Sam',
  };
  r.detection = [
    newDetectionRow('d1', { zone: '1', oldType: 'Smoke (Photo)', newType: 'Smoke (Photo)', qty: '30', reason: 'end-of-life', tested: 'YES' }),
    newDetectionRow('d2', { zone: '4', oldType: 'Heat', newType: 'Heat', qty: '6', reason: 'faulty', tested: 'YES' }),
  ];
  r.zoneResults = [
    { zone: 1, qty: '30', deviceTypes: '30 smoke (photo)' },
    { zone: 2, qty: '12', deviceTypes: '10 smoke (photo), 2 mcp' },
  ];
  r.fipLoad = {
    ...r.fipLoad, quiescentA: '0.5', alarmA: '0.8', ah: '17', monitored: true, made: '2026-10-01', installed: DAY,
  };
  r.ewis = {
    ...r.ewis,
    ecpMake: 'Example', ecpModel: 'ECP-1',
    amplifiers: [newAmplifier('a1', { ratingW: '120', qty: '2' })],
    circuits: [
      newCircuit('c1', { name: 'Zone 1', speakers: '10', tapW: '6', measuredOhms: '166' }),
      newCircuit('c2', { name: 'Zone 2', speakers: '12', tapW: '5', measuredOhms: '166' }),
      newCircuit('c3', { name: 'Zone 3', totalW: '34', measuredOhms: '294' }),
    ],
    power: 'fip',
  };
  for (const i of itemsFor(EQUIPMENT_ITEMS, workTypes)) r.equipment[i.key] = 'N/A';
  for (const i of itemsFor(CONFIRMATION_ITEMS, workTypes)) r.confirmations[i.key] = { answer: 'YES', note: '' };
  r.photos = slotsFor(workTypes, r.ewis.power).filter((s) => s.suggested)
    .map((s, i) => ({ id: `p${i}`, slot: s.key, path: `photos/p${i}.jpg`, caption: '', takenAt: NOW }));
  r.testerNames = 'A. Technician';
  r.technicianSignature = 'data:image/svg+xml;base64,AAA';
  r.clientSignature = 'data:image/svg+xml;base64,BBB';
  return r;
}

const ALL: WorkType[] = ['fip-replacement', 'new-fip', 'detection', 'ewis'];
const blocking = (r: CommissioningRecord) => validateCommissioning(r).filter((i) => i.blocking);
const messages = (r: CommissioningRecord) => blocking(r).map((i) => `${i.section}: ${i.message}`);

describe('a new record', () => {
  it('starts with the defaults the calculators and the guides use', () => {
    const r = blank();
    expect(r.status).toBe('draft');
    expect(r.revision).toBe(0);
    // The Queensland day, not the UTC one.
    expect(r.testDate).toBe(DAY);
    expect(r.ewis.lineVoltage).toBe('100');
    expect(r.ewis.tolerancePct).toBe('20');
    expect(r.ewis.loadGuidePct).toBe('80');
    expect(r.fipLoad.voltage).toBe('24');
    expect(r.fipLoad.type).toBe('Sealed lead acid');
    expect(r.fipLoad.monitored).toBe(false);
    expect(r.fipLoad.alarmMinutes).toBe('30');
    expect(r.fipLoad.mode).toBe('measured');
    expect(r.ewis.power).toBe('');
    expect(r.detection).toEqual([]);
    expect(r.zoneResults).toEqual([]);
  });

  it('takes a prefilled old panel without losing the rest of the panel\'s fields', () => {
    const r = emptyCommissioning({ id: 'x', now: NOW, premisesName: 'A', premisesAddress: 'B', panel: { oldMake: 'Ampac' } });
    expect(r.panel.oldMake).toBe('Ampac');
    expect(r.panel.newMake).toBe('');
    expect(r.panel.monitored).toBe('');
  });
});

describe('what a technician sees', () => {
  const keys = (types: WorkType[]) => sectionsFor(types).map((s) => s.key);

  it('shows only the sections every job has until a work type is picked', () => {
    expect(keys([])).toEqual(['job', 'confirmations', 'photos', 'signoff']);
  });

  it('shows a detection-only job no panel, no battery and no EWIS', () => {
    expect(keys(['detection'])).toEqual(['job', 'detection', 'zones', 'confirmations', 'photos', 'signoff']);
  });

  it('shows a FIP replacement the panel, the zone tests, the battery and the ancillaries', () => {
    expect(keys(['fip-replacement'])).toEqual(['job', 'panel', 'zones', 'fipLoad', 'equipment', 'confirmations', 'photos', 'signoff']);
  });

  it('shows EWIS works the EWIS and the equipment list, and not the FIP battery', () => {
    expect(keys(['ewis'])).toEqual(['job', 'ewis', 'equipment', 'confirmations', 'photos', 'signoff']);
    expect(sectionsFor(['ewis'], 'own').map((s) => s.key)).not.toContain('fipLoad');
  });

  it('sizes the FIP battery on EWIS works whose EWIS runs off the FIP, because it carries the EWS', () => {
    // Straight after the EWIS section whose answer brought it in, so Next goes there rather than past it.
    expect(sectionsFor(['ewis'], 'fip').map((s) => s.key))
      .toEqual(['job', 'ewis', 'fipLoad', 'equipment', 'confirmations', 'photos', 'signoff']);
    // With FIP work as well it is in its usual place.
    expect(sectionsFor(['new-fip', 'ewis'], 'fip').map((s) => s.key).filter((k) => k === 'fipLoad' || k === 'ewis'))
      .toEqual(['fipLoad', 'ewis']);
    const r = complete(['ewis']);
    r.fipLoad = { ...r.fipLoad, quiescentA: '', alarmA: '', ah: '' };
    expect(messages(r)).toEqual([
      'fipLoad: Quiescent current (A)',
      'fipLoad: Full alarm current (A)',
      'fipLoad: Battery capacity fitted (Ah)',
    ]);
  });

  it('filters the checklists to the works', () => {
    expect(itemsFor(EQUIPMENT_ITEMS, ['ewis']).map((i) => i.key))
      .toEqual(['ows-amplifiers', 'external-strobe', 'internal-strobes', 'warden-phones']);
    expect(itemsFor(EQUIPMENT_ITEMS, ['new-fip'])).toHaveLength(EQUIPMENT_ITEMS.length);
    expect(itemsFor(CONFIRMATION_ITEMS, ['detection']).map((i) => i.key)).toEqual([
      'all-devices-tested', 'zoning-correct', 'block-plan-updated', 'log-book', 'old-equipment-removed',
      'detectors-suit-environment', 'left-normal',
    ]);
    // A new panel has no old equipment to dispose of.
    expect(itemsFor(CONFIRMATION_ITEMS, ['new-fip']).map((i) => i.key)).not.toContain('old-equipment-removed');
  });

  it('suggests the battery-label photo for EWIS works only where the report sizes a battery', () => {
    const slots = (power: 'own' | 'fip' | '') => slotsFor(['ewis'], power).map((s) => s.key);
    expect(slots('own')).toContain('battery-labels');
    // Off the FIP's supply the FIP battery is sized on the report (sectionsFor), so its labels are wanted.
    expect(slots('fip')).toContain('battery-labels');
    expect(slots('')).not.toContain('battery-labels');
    expect(slotsFor(['fip-replacement']).map((s) => s.key)).toEqual(expect.arrayContaining(['old-panel', 'battery-labels']));
  });

  it('keeps a photo on screen when its slot goes off the list, because the PDF still prints it', () => {
    const shown = (types: WorkType[], power: 'own' | 'fip' | '', slots: string[]) =>
      photoSlotsShown(types, power, slots.map((slot) => ({ slot: slot as never }))).map((s) => s.key);
    // FIP replacement unticked for New FIP: the old-panel photo still shows, in its usual place.
    expect(shown(['new-fip'], '', [])).not.toContain('old-panel');
    expect(shown(['new-fip'], '', ['old-panel']).slice(0, 2)).toEqual(['old-panel', 'new-panel-open']);
    // EWIS power cleared after the battery labels were taken.
    expect(shown(['ewis'], '', ['battery-labels'])).toContain('battery-labels');
    expect(shown(['ewis'], '', [])).toEqual(slotsFor(['ewis'], '').map((s) => s.key));
  });

  it('marks only the unanswered rows tested, and leaves a No with its reason', () => {
    const rows = [
      newDetectionRow('a', { qty: '4', tested: 'NO', note: 'Locked plant room, no access' }),
      newDetectionRow('b', { qty: '3' }),
      newDetectionRow('c', { qty: '2', tested: 'YES' }),
      newDetectionRow('d', { qty: '' }),
    ];
    expect(unansweredTestRows(rows).map((r) => r.id)).toEqual(['b']);
    const marked = markUnansweredTested(rows);
    expect(marked.map((r) => r.tested)).toEqual(['NO', 'YES', 'YES', '']);
    expect(marked[0]).toBe(rows[0]);
    expect(detectionTotals(marked)).toMatchObject({ devices: 9, tested: 5 });
  });

  it('offers the detector labels the rest of the app uses, and a base', () => {
    expect(detectionTypeChoices()).toEqual(expect.arrayContaining(['Smoke (Photo)', 'Heat', 'Multisensor', 'Detector base']));
    expect(detectionTypeChoices()).not.toContain('Sounder');
  });
});

describe('what Complete asks for', () => {
  it('passes a fully filled record for every combination of works', () => {
    for (const types of [['fip-replacement'], ['new-fip'], ['detection'], ['ewis'], ALL] as WorkType[][]) {
      expect({ types, blocking: messages(complete(types)) }).toEqual({ types, blocking: [] });
      expect(canComplete(complete(types))).toBe(true);
    }
  });

  it('asks for the work types first', () => {
    expect(messages(blank())[0]).toMatch(/^job: Pick the work done/);
  });

  it('asks a FIP replacement for the old panel and what became of it, and a new FIP for neither', () => {
    const r = complete(['fip-replacement']);
    r.panel.oldMake = '';
    r.panel.oldFate = '';
    expect(messages(r)).toEqual([
      'panel: The old panel\'s make and model.',
      'panel: Whether the old panel was removed or left on site.',
    ]);
    const n = complete(['new-fip']);
    n.panel.oldMake = '';
    n.panel.oldFate = '';
    expect(messages(n)).toEqual([]);
  });

  it('wants a note when the monitoring signal was not received', () => {
    const r = complete(['new-fip']);
    r.panel.signalReceived = 'NO';
    expect(messages(r)).toEqual(['panel: The monitoring signal was not received: say what happened and what was arranged.']);
    r.panel.signalNote = 'Provider line down; retest booked.';
    expect(canComplete(r)).toBe(true);
  });

  it('asks nothing about monitoring for an unmonitored panel', () => {
    const r = complete(['new-fip']);
    r.panel = { ...r.panel, monitored: 'NO', monitoringProvider: '', signalReceived: '' };
    expect(canComplete(r)).toBe(true);
  });

  it('holds each detection row to its quantity, type fitted, reason and test, and a NO to a note', () => {
    const r = complete(['detection']);
    r.detection.push(newDetectionRow('d3', { zone: '7', oldType: 'Smoke (Ion)', tested: 'NO' }));
    expect(messages(r)).toEqual([
      'detection: Row 3 (zone 7): how many.',
      'detection: Row 3 (zone 7): the type or model fitted.',
      'detection: Row 3 (zone 7): why they were replaced.',
      'detection: Row 3 (zone 7): not tested — say why.',
    ]);
  });

  it('ignores a detection row nobody has typed in', () => {
    const r = complete(['detection']);
    r.detection.push(newDetectionRow('d9'));
    expect(canComplete(r)).toBe(true);
  });

  it('needs at least one detection replacement', () => {
    const r = complete(['detection']);
    r.detection = [];
    expect(messages(r)).toContain('detection: At least one replacement with a quantity.');
  });

  it('needs zone results for panel works, and only cautions a detection-only job', () => {
    const fip = complete(['new-fip']);
    fip.zoneResults = [];
    expect(messages(fip)).toEqual(['zones: The zone test results: at least one zone with a quantity.']);
    const det = complete(['detection']);
    det.zoneResults = [];
    expect(canComplete(det)).toBe(true);
    expect(validateCommissioning(det).some((i) => i.section === 'zones' && !i.blocking)).toBe(true);
  });

  it('holds zone rows filled from the panel config until the technician confirms or changes them', () => {
    const r = complete(['new-fip']);
    r.zoneResults = r.zoneResults.map((z) => ({ ...z, fromConfig: true }));
    expect(messages(r)).toEqual([
      'zones: 2 zone rows were filled from the panel config: confirm they are what was tested, or change them.',
    ]);
    r.zoneResults = r.zoneResults.map((z, i) => ({ ...z, fromConfig: i === 0 }));
    expect(messages(r)).toEqual([
      'zones: 1 zone row was filled from the panel config: confirm it is what was tested, or change it.',
    ]);
    r.zoneResults = r.zoneResults.map((z) => ({ ...z, fromConfig: true }));
    // Not counted as tested while unconfirmed.
    expect(devicesTested(r)).toMatchObject({ zoneDevices: 0, zones: 0 });
    r.zoneResults = confirmZoneRows(r.zoneResults);
    expect(canComplete(r)).toBe(true);
    expect(r.zoneResults[0]).toEqual({ zone: 1, qty: '30', deviceTypes: '30 smoke (photo)' });
    expect(unconfirmedZoneRows([{ zone: 3, qty: '', deviceTypes: '', fromConfig: true }])).toEqual([]);
  });

  it('keeps the Other reason and the not-tested note apart', () => {
    const r = complete(['detection']);
    r.detection[0] = { ...r.detection[0]!, reason: 'other', tested: 'NO', note: 'Ceiling access locked' };
    expect(messages(r)).toEqual(['detection: Row 1 (zone 1): the reason, in a few words.']);
    r.detection[0]!.reasonNote = 'Water damage from a roof leak';
    expect(canComplete(r)).toBe(true);
  });

  it('needs the battery readings and dates', () => {
    const r = complete(['new-fip']);
    r.fipLoad = { ...r.fipLoad, quiescentA: '', ah: '', made: '', installed: '' };
    expect(messages(r)).toEqual([
      'fipLoad: Quiescent current (A)',
      'fipLoad: Battery capacity fitted (Ah)',
      'fipLoad: Battery manufacture date.',
      'fipLoad: Battery install date.',
    ]);
  });

  it('lets a failed battery sizing go only once it is acknowledged in words', () => {
    const r = complete(['fip-replacement']);
    r.fipLoad.ah = '12';
    expect(messages(r)).toEqual(['fipLoad: The battery sizing does not pass: add a note saying what was done or agreed about it.']);
    r.fipLoad.failNote = 'Larger battery quoted to the client; existing left in service.';
    expect(canComplete(r)).toBe(true);
  });

  it('needs every loaded EWIS circuit measured, and an overloaded amplifier acknowledged', () => {
    const r = complete(['ewis']);
    r.ewis.circuits[0]!.measuredOhms = '';
    expect(messages(r)).toEqual(['ewis: Zone 1: the measured impedance (Ω).']);
    r.ewis.circuits[0]!.measuredOhms = '166';
    r.ewis.amplifiers = [newAmplifier('a1', { ratingW: '120' })];
    expect(messages(r)).toEqual(['ewis: An amplifier is overloaded: add a note saying what was done or agreed about it.']);
    r.ewis.failNote = 'Second amplifier on order.';
    expect(canComplete(r)).toBe(true);
  });

  it('asks whether the EWIS has its own battery, and sizes it when it does', () => {
    const r = complete(['ewis']);
    r.ewis.power = '';
    expect(messages(r)).toEqual(['ewis: Whether the EWIS has its own battery or runs off the FIP']);
    r.ewis.power = 'own';
    expect(messages(r)).toEqual([
      'ewis: EWIS battery: quiescent current (A)',
      'ewis: EWIS battery: full alarm current (A)',
      'ewis: EWIS battery: battery capacity fitted (Ah)',
      'ewis: EWIS battery manufacture date.',
      'ewis: EWIS battery install date.',
    ]);
  });

  it('needs every shown checklist line answered, and a note on a confirmation answered No', () => {
    const r = complete(['detection']);
    delete r.confirmations['log-book'];
    r.confirmations['left-normal'] = { answer: 'NO', note: '' };
    expect(messages(r)).toEqual([
      'confirmations: Log book entry made: Yes, No or N/A.',
      'confirmations: Site left clean and system left normal — no faults, no isolations: answered No — add a short note.',
    ]);
  });

  it('does not ask about a checklist line the works do not show', () => {
    const r = complete(['detection']);
    // EWIS tones are not a detection job's business.
    expect((r.confirmations as Record<ConfirmationKey, unknown>)['ews-tones-correct']).toBeUndefined();
    expect(canComplete(r)).toBe(true);
  });

  it('needs the sign-off', () => {
    const r = complete(['ewis']);
    r.testerNames = ' ';
    r.testDate = undefined;
    r.technicianSignature = '';
    expect(messages(r)).toEqual(['signoff: Tester name(s).', 'signoff: Test date.', 'signoff: Technician signature.']);
  });

  it('never blocks on a caution: missing photos, no client signature, no job', () => {
    const r = complete(['fip-replacement']);
    r.photos = [];
    r.clientSignature = '';
    r.jobExternalId = undefined;
    expect(canComplete(r)).toBe(true);
    const cautions = validateCommissioning(r).filter((i) => !i.blocking).map((i) => i.message);
    expect(cautions).toEqual(expect.arrayContaining([
      'No Simpro job linked, so the PDF will only go to Lochie.',
      'Not signed by a client representative.',
    ]));
    expect(cautions.join(' ')).toMatch(/Suggested photos not taken: old panel before removal/);
  });

  it('lists every blocking reason by section, and counts them per section', () => {
    const r = blank(['new-fip']);
    expect(blockingText(r)).toMatch(/^• Fire indicator panel — The new panel's make and model\./m);
    expect(blockingText(r)).toMatch(/^• Sign off — Technician signature\./m);
    expect(sectionIssueCounts(r).fipLoad).toBe(5);
  });
});

describe('what the report says', () => {
  it('summarises only facts that were recorded', () => {
    const s = worksSummary(complete(ALL));
    expect(s).toEqual([
      'The existing Ampac FireFinder fire indicator panel was replaced with a Pertronic F220 (firmware 1.2) in the ground floor fire control room.',
      'The old panel was removed from site.',
      'The panel is configured with 2 loops and 16 zones.',
      '36 devices were replaced in zones 1 and 4: 30 × Smoke (Photo) and 6 × Heat.',
      'Reasons: 30 end of life (10 yr) and 6 faulty.',
      'All 36 were tested.',
      'The zone tests cover 42 devices across 2 zones.',
      'The FIP standby battery (24 V, 17 Ah fitted) meets the required 16 Ah for 24 h standby and 30 min in alarm.',
      'The Example ECP-1 EWIS has 2 amplifiers (240 W) and 3 speaker circuits totalling 154 W on a 100 V line, 64% of capacity.',
      'The EWIS runs off the FIP\'s supply, so the FIP battery sizing carries its load.',
      'The monitoring provider (Example Monitoring) received the alarm signal at 10:42, operator Sam.',
      'The system was left normal, with no faults and no isolations.',
    ]);
  });

  it('says nothing about monitoring or a normal system that nobody answered', () => {
    const r = complete(['new-fip']);
    r.panel.monitored = '';
    r.panel.signalReceived = '';
    delete r.confirmations['left-normal'];
    const s = worksSummary(r).join(' ');
    expect(s).not.toMatch(/monitoring/i);
    expect(s).not.toMatch(/left normal/);
  });

  it('leaves out a panel it was not told about rather than inventing one', () => {
    const r = blank(['fip-replacement']);
    expect(worksSummary(r)).toEqual(['The existing fire indicator panel was replaced.']);
  });

  it('says a battery is short when it is', () => {
    const r = complete(['new-fip']);
    r.fipLoad.ah = '12';
    expect(worksSummary(r).join(' ')).toMatch(/12 Ah fitted\) is below the required 16 Ah/);
  });

  it('puts the headline in the order the office reads it', () => {
    const tiles = headline(complete(ALL));
    expect(tiles.map((t) => [t.key, t.value, t.tone])).toEqual([
      ['left-normal', 'Left normal', 'pass'],
      ['fip-battery', 'PASS — 17 Ah fitted · 16 Ah needed', 'pass'],
      ['ewis', '64% of 240 W', 'pass'],
      ['devices', '36 replaced and tested', 'pass'],
      ['monitoring', 'Signal received 10:42', 'pass'],
    ]);
    expect(headlineText(complete(ALL))).toBe(
      'System left normal · FIP battery PASS · EWIS at 64% of 240 W · 36 replaced and tested · Signal received 10:42',
    );
  });

  it('shows a failed sizing and an untested device in the headline', () => {
    const r = complete(['fip-replacement', 'detection']);
    r.fipLoad.ah = '12';
    r.detection[1]!.tested = 'NO';
    const t = Object.fromEntries(headline(r).map((x) => [x.key, x]));
    expect(t['fip-battery']).toMatchObject({ value: 'NOT ENOUGH — 12 Ah fitted · 16 Ah needed', tone: 'fail' });
    expect(t.devices).toMatchObject({ value: '36 replaced, 30 tested', tone: 'warn' });
  });

  it('never says PASS for a battery whose sizing fails on the charger, the supply or the cabinet', () => {
    // A new FIP: plenty of capacity, a charger far too small for it.
    const r = complete(['new-fip']);
    r.fipLoad = { ...r.fipLoad, quiescentA: '0.215', alarmA: '1.4', ah: '40', monitored: true, psuRatingA: '3', chargeCurrentA: '0.5' };
    const tile = headline(r).find((t) => t.key === 'fip-battery')!;
    expect(tile).toMatchObject({ value: 'FAIL (charger) — 40 Ah fitted · 8.2 Ah needed', tone: 'fail' });
    expect(headlineText(r)).toContain('FIP battery FAIL (charger)');
    expect(headlineText(r)).not.toMatch(/PASS/);
    expect(worksSummary(r).join(' ')).toMatch(/capacity is enough, but the sizing does not pass on the charger check/);

    // Standby over the supply's rating, and a cabinet too small for the battery needed.
    r.fipLoad = { ...r.fipLoad, quiescentA: '2.5', alarmA: '3', psuRatingA: '2', chargeCurrentA: '', ah: '100', panelMaxAh: '40' };
    expect(headline(r).find((t) => t.key === 'fip-battery')!.value).toMatch(/^FAIL \(supply, cabinet\) — /);
    expect(headlineText(r)).not.toMatch(/PASS/);
  });

  it('gives the EWIS battery a tile of its own, so a battery that fails is not hidden behind amplifiers that pass', () => {
    const r = complete(['ewis']);
    r.ewis = {
      ...r.ewis, power: 'own',
      battery: { ...r.ewis.battery, quiescentA: '0.5', alarmA: '4', ah: '7', made: '2026-10-01', installed: DAY },
    };
    const t = Object.fromEntries(headline(r).map((x) => [x.key, x]));
    expect(t.ewis).toMatchObject({ tone: 'pass' });
    expect(t['ewis-battery']).toMatchObject({ label: 'EWIS battery', tone: 'fail' });
    expect(t['ewis-battery']!.value).toMatch(/^NOT ENOUGH — 7 Ah fitted/);
    expect(headlineText(r)).toContain('EWIS battery NOT ENOUGH');
  });

  it('counts the zone table when nothing was replaced', () => {
    const r = complete(['new-fip']);
    expect(devicesTested(r)).toEqual({ replaced: 36, replacedTested: 36, zoneDevices: 42, zones: 2 });
    r.detection = [];
    expect(headline(r).find((t) => t.key === 'devices')?.value).toBe('42 devices in 2 zones');
  });

  it('names the work types in their own order', () => {
    expect(workTypesText({ workTypes: ['ewis', 'fip-replacement'] })).toBe('FIP replacement, EWIS / OWS');
  });
});

describe('detection totals', () => {
  it('counts whole quantities only', () => {
    expect(wholeQty('12')).toBe(12);
    for (const bad of ['', '1.5', '-2', 'six', ' ']) expect(wholeQty(bad)).toBe(0);
    const t = detectionTotals([
      newDetectionRow('a', { qty: '3', newType: 'Heat', reason: 'faulty', tested: 'YES' }),
      newDetectionRow('b', { qty: 'x', newType: 'Heat' }),
      newDetectionRow('c', { qty: '2', oldType: 'Smoke (Ion)', reason: 'upgrade' }),
    ]);
    expect(t).toEqual({
      rows: 2, devices: 5, tested: 3,
      byType: [{ type: 'Heat', qty: 3 }, { type: 'Smoke (Ion)', qty: 2 }],
      byReason: [{ reason: 'faulty', qty: 3 }, { reason: 'upgrade', qty: 2 }],
    });
  });
});

describe('revisions', () => {
  it('labels each state', () => {
    expect(revisionLabel({ status: 'draft', revision: 0 })).toBe('Draft');
    expect(revisionLabel({ status: 'issued', revision: 1 })).toBe('Issued');
    expect(revisionLabel({ status: 'draft', revision: 1 })).toBe('Revision 2 draft');
    expect(revisionLabel({ status: 'issued', revision: 2 })).toBe('Issued (rev 2)');
    expect(currentRevision({ status: 'draft', revision: 1 })).toBe(2);
    expect(currentRevision({ status: 'issued', revision: 1 })).toBe(1);
  });

  it('says what a revision supersedes and why', () => {
    const r = complete(['detection']);
    expect(revisionNote(r)).toBeUndefined();
    r.revision = 1;
    r.revisionReason = 'Two more detectors replaced in zone 4.';
    r.issueHistory = [{ revision: 1, issuedAt: '2026-11-20T03:00:00.000Z' }];
    expect(revisionNote(r)).toBe('Revision 2. Supersedes revision 1 completed 20/11/2026. Reason: Two more detectors replaced in zone 4.');
  });

  it('gives the job card and the list their chips', () => {
    const r = complete(['detection']);
    expect(commissioningChips(r)).toEqual([{ label: 'Draft', tone: 'default' }]);
    r.status = 'issued';
    r.revision = 1;
    expect(commissioningChips(r).map((c) => c.label)).toEqual(['Issued', 'Not on the job', 'Not emailed']);
    r.attachedAt = NOW;
    r.emailedAt = NOW;
    expect(commissioningChips(r).map((c) => c.label)).toEqual(['Issued', 'Queued', 'Emailed']);
    expect(commissioningChips(r, { chip: { label: 'On the job', tone: 'pass' } }).map((c) => c.label))
      .toEqual(['Issued', 'On the job', 'Emailed']);
    r.jobExternalId = undefined;
    expect(commissioningChips(r).map((c) => c.label)).toContain('No job');
  });
});
