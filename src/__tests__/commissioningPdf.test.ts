import {
  CONFIRMATION_ITEMS, emptyCommissioning, EQUIPMENT_ITEMS, itemsFor, newAmplifier, newCircuit, newDetectionRow,
  type CommissioningRecord, type WorkType,
} from '@/domain/commissioning';
import { commissioningLoads, validateCommissioning, worksSummary } from '@/domain/commissioningCheck';
import { fipLoadCheck } from '@/domain/commissioningLoad';
import { commissioningHtml, commissioningPageBox, type CommissioningPdfPhoto } from '@/export/commissioning';
import { company } from '@/theme/brand';

/**
 * The commissioning report's PDF: what is on the page, and what never is.
 *
 * Read as markup, because that is what the print engine is handed. Every
 * name, address, job number and signature here is made up.
 */

const AT = '2026-11-27T05:30:00.000Z'; // 3:30 pm on the 27th in Brisbane
const DAY = '2026-11-27';
const ALL: WorkType[] = ['fip-replacement', 'new-fip', 'detection', 'ewis'];
const SIG = 'data:image/svg+xml;utf8,%3Csvg%3E%3C%2Fsvg%3E';

function record(workTypes: WorkType[] = ALL): CommissioningRecord {
  const r = emptyCommissioning({
    id: 'c1', now: '2026-11-26T22:00:00.000Z', premisesName: 'Example Tower',
    premisesAddress: '1 Sample Street, Exampleton QLD 4000', clientName: 'Example Body Corporate',
    jobExternalId: '31207', jobTitle: 'FIP Replacement - example', workTypes, testerNames: 'A. Technician',
  });
  r.panel = {
    ...r.panel,
    oldMake: 'Ampac', oldModel: 'FireFinder', oldFate: 'removed',
    newMake: 'Pertronic', newModel: 'F220', firmware: '2.4', serial: 'SN-1', location: 'the ground floor fire control room',
    loops: '2', zones: '12',
    monitored: 'YES', monitoringProvider: 'Example Monitoring', brigadeId: 'ASE 0000',
    signalReceived: 'YES', signalTime: '14:42', signalOperator: 'J. Operator',
  };
  r.detection = [
    newDetectionRow('d1', { zone: '1', location: 'Carpark', oldType: 'Smoke (Ion)', newType: 'Heat', qty: '8', reason: 'unsuitable', tested: 'YES' }),
    newDetectionRow('d2', { zone: '2', location: 'Corridor', oldType: 'Smoke (Photo)', newType: 'Smoke (Photo)', qty: '12', reason: 'end-of-life', tested: 'YES' }),
    newDetectionRow('d3', { zone: '9', location: 'Plant room', oldType: 'Smoke (Photo)', newType: 'Multisensor', qty: '4', reason: 'faulty', tested: 'NO', note: 'Room locked; return visit booked.' }),
  ];
  r.zoneResults = [
    { zone: 2, qty: '14', deviceTypes: '12 smoke, 2 MCP' },
    { zone: 1, qty: '8', deviceTypes: '8 heat' },
    { zone: 3, qty: '', deviceTypes: '' },
  ];
  r.fipLoad = {
    ...r.fipLoad, quiescentA: '0.215', alarmA: '1.10', ah: '24', made: '2026-09-15', installed: DAY,
    psuRatingA: '3', chargeCurrentA: '1.2', primarySupply: '230 V from DB-G circuit 14',
  };
  r.ewis = {
    ...r.ewis,
    ecpMake: 'Example', ecpModel: 'ECP-1',
    amplifiers: [newAmplifier('a1', { make: 'Example', model: 'Amp 240', ratingW: '240' }), newAmplifier('a2', { make: 'Example', model: 'Amp 120', ratingW: '120' })],
    circuits: [
      newCircuit('c1', { name: 'Level 1 east', ampId: 'a1', speakers: '10', tapW: '6', measuredOhms: '162' }),
      newCircuit('c2', { name: 'Level 1 west', ampId: 'a1', speakers: '8', tapW: '6', measuredOhms: '140' }),
      newCircuit('c3', { name: 'Fire stairs', ampId: 'a2', totalW: '12', measuredOhms: '1100' }),
    ],
    strobesInternal: '14',
    power: 'own',
    battery: {
      ...r.ewis.battery, quiescentA: '0.35', alarmA: '2.4', ah: '7', made: '2026-08-01', installed: DAY, monitored: true,
    },
    failNote: 'An 18 Ah set is quoted to the client.',
  };
  for (const i of itemsFor(EQUIPMENT_ITEMS, workTypes)) r.equipment[i.key] = 'YES';
  r.equipment['ev-shutdown'] = 'N/A';
  for (const i of itemsFor(CONFIRMATION_ITEMS, workTypes)) r.confirmations[i.key] = { answer: 'YES', note: '' };
  r.confirmations['all-devices-tested'] = { answer: 'NO', note: 'Four in the plant room not tested.' };
  r.technicianSignature = SIG;
  r.clientRepName = 'Pat Example';
  r.clientSignature = SIG;
  return r;
}

function issued(r: CommissioningRecord, revision = 1): CommissioningRecord {
  return {
    ...r, status: 'issued', revision, issuedAt: AT,
    issueHistory: Array.from({ length: revision }, (_, i) => ({
      revision: i + 1, issuedAt: i + 1 === revision ? AT : '2026-11-20T05:00:00.000Z',
      reason: i + 1 === revision && revision > 1 ? 'Battery dates corrected' : undefined,
    })),
  };
}

const html = (r: CommissioningRecord, photos: CommissioningPdfPhoto[] = [], missingPhotos = 0) =>
  commissioningHtml({ record: r, companyName: 'Safe QLD Fire Protection', generatedAt: AT, photos, missingPhotos });

/** What a reader sees: the body's text, tags dropped, the stylesheet left out. */
function text(doc: string): string {
  return doc.slice(doc.indexOf('<body>'))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');
}

const photo = (slot: CommissioningPdfPhoto['slot'], caption: string, takenAt?: string): CommissioningPdfPhoto => ({
  uri: `file:///photos/${slot}-${caption.length}.jpg`, slot, caption, takenAt,
});

describe('page one', () => {
  const doc = html(issued(record()));
  const words = text(doc);

  it('is on the letterhead, masthead and entity line', () => {
    expect(doc).toContain('lh-header');
    expect(doc).toContain('lh-entity');
    expect(doc).toContain(company.abn);
  });

  it('names the report, the job, the site and the revision', () => {
    expect(words).toContain('Commissioning Report — Service Works');
    expect(words).toContain('Job 31207');
    expect(words).toContain('Example Tower');
    expect(words).toContain('1 Sample Street, Exampleton QLD 4000');
    expect(words).toContain('Example Body Corporate');
    expect(words).toContain('Revision 1 · Completed 27/11/2026');
    expect(words).toContain('Completed');
  });

  it('shows the work types as chips, in their canonical order', () => {
    const chips = [...doc.matchAll(/<span class="chip">([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(chips).toEqual(['FIP replacement', 'New FIP', 'Detection replacement', 'EWIS / OWS']);
  });

  it('carries the headline tiles the record supports', () => {
    expect(words).toMatch(/System Left normal/);
    expect(words).toMatch(/FIP battery PASS 24 Ah fitted · 20\.7 Ah needed/);
    expect(words).toMatch(/Detection 24 replaced, 20 tested/);
    expect(words).toMatch(/Monitoring Signal received 14:42/);
  });

  it('prints the summary of works sentence for sentence, and nothing it did not say', () => {
    const r = issued(record());
    for (const sentence of worksSummary(r, commissioningLoads(r))) {
      expect(words).toContain(sentence.replace(/\s+/g, ' '));
    }
    const listed = [...doc.matchAll(/<ul class="works">([\s\S]*?)<\/ul>/g)][0]![1]!.match(/<li>/g)!.length;
    expect(listed).toBe(worksSummary(r).length);
  });

  it('puts the acknowledged FAIL where the office sees it first', () => {
    expect(words).toContain('EWIS battery sizing does not pass');
    expect(words).toContain('Acknowledged: An 18 Ah set is quoted to the client.');
  });
});

describe('the sections', () => {
  const r = issued(record());
  const doc = html(r);
  const words = text(doc);

  it('numbers only the sections the work types show', () => {
    const titles = [...doc.matchAll(/<h2><span class="n">(\d+)<\/span>([^<]+)<\/h2>/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(titles).toEqual([
      '1 Fire indicator panel', '2 Detection replacements', '3 Zone test results', '4 FIP load and standby battery',
      '5 EWIS / OWS', '6 Equipment and ancillaries', '7 Confirmations', '8 Sign-off',
    ]);
    const detectionOnly = html(issued(record(['detection'])));
    const only = [...detectionOnly.matchAll(/<h2><span class="n">\d+<\/span>([^<]+)<\/h2>/g)].map((m) => m[1]);
    expect(only).toEqual(['Detection replacements', 'Zone test results', 'Confirmations', 'Sign-off']);
    expect(text(detectionOnly)).not.toContain('Amplifier loading');
  });

  it('shows the panel swap, old to new, and the monitoring signal', () => {
    expect(words).toMatch(/Removed Ampac FireFinder Removed from site → Fitted Pertronic F220 Firmware 2\.4 · Serial SN-1/);
    expect(words).toMatch(/Alarm signal RECEIVED at 14:42, operator J\. Operator/);
  });

  it('totals the detection replacements and says how many were tested', () => {
    expect(words).toMatch(/Total replaced 24 20 of 24/);
    expect(words).toContain('Why not tested: Room locked; return visit booked.');
    expect(words).toMatch(/Plant room Smoke \(Photo\) Multisensor 4 Faulty — NOT TESTED/);
  });

  it('lists the zones in order, leaves out the empty ones, and totals them', () => {
    expect(words).toMatch(/Zone 1 8 8 heat Zone 2 14 12 smoke, 2 MCP Total 22 2 zones tested/);
    expect(words).not.toContain('Zone 3');
  });

  it('prints a hospital\'s zone table in reading order, a block of two columns at a time', () => {
    const big = record();
    big.zoneResults = Array.from({ length: 120 }, (_, i) => ({ zone: i + 1, qty: '3', deviceTypes: '3 smoke' }));
    const bigDoc = html(issued(big));
    const zones = [...text(bigDoc).matchAll(/Zone (\d+) 3 3 smoke/g)].map((m) => Number(m[1]));
    // Each block is read down its left column then its right, and each block is kept whole on a page.
    expect(zones).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
    expect(bigDoc.match(/<div class="cols"[^>]*>\s*<div><table class="grid">\s*<thead><tr><th style="width:16%">Zone/g)).toHaveLength(3);
    expect(text(bigDoc)).toContain('Total 360 120 zones tested');
  });

  it('marks zone rows still as the panel config filled them, on a draft', () => {
    const d = record();
    d.zoneResults = [{ zone: 1, qty: '8', deviceTypes: '8 heat', fromConfig: true }];
    expect(text(html(d))).toMatch(/Zone 1 CONFIG 8 8 heat Total 8 1 zone, 1 from the panel config, not confirmed/);
  });

  it('prints an Other reason in its own words beside the not-tested note', () => {
    const d = record();
    d.detection = [newDetectionRow('d1', {
      zone: '4', qty: '2', oldType: 'Heat', newType: 'Heat', reason: 'other', reasonNote: 'Water damage', tested: 'NO',
      note: 'Ceiling access locked',
    })];
    expect(text(html(issued(d)))).toMatch(/Other: Water damage — NOT TESTED Why not tested: Ceiling access locked/);
  });

  it("shows the FIP battery working with the calculator's own figures", () => {
    const sizing = fipLoadCheck(r.fipLoad, r.testDate);
    expect(sizing.state).toBe('pass');
    expect(words).toContain('C20 = L × [(Iq × Tq) + Fc × (Ia × Ta)]');
    expect(words).toContain(`= 1.25 × [(0.215 × 72) + 2 × (1.100 × 0.5)]`);
    expect(words).toContain(`= ${sizing.result!.requiredAh.toFixed(2)} Ah`);
    for (const w of sizing.working.filter((x) => x.label !== 'Formula')) {
      expect(words).toContain(`${w.label} ${w.value}`);
    }
    expect(words).toMatch(/PASS FIP standby battery\. 24 Ah fitted · 20\.73 Ah required · 3\.27 Ah spare \(16%\)/);
    expect(words).toContain(sizing.source);
    expect(words).toContain('230 V from DB-G circuit 14');
  });

  it('says NOT ENOUGH, short by how much, when the battery fitted is too small', () => {
    expect(words).toMatch(/NOT ENOUGH ECP standby battery\. 7 Ah fitted · 13\.5 Ah required · 6\.5 Ah short; next standard size \d+ Ah/);
    expect(words).toContain('Acknowledged by the technician An 18 Ah set is quoted to the client.');
    expect(words).toContain('30 minutes is the calculator\'s default, not a figure taken from AS 1670.4.');
  });

  it('prints the itemised load list when the FIP was sized from one', () => {
    const itemised = record(['new-fip']);
    itemised.fipLoad = {
      ...itemised.fipLoad, mode: 'itemised',
      loads: [{ id: 'l1', label: 'Door holders', quantity: '6', standbyMa: '25', alarmMa: '0' }],
    };
    const words2 = text(html(itemised));
    expect(words2).toContain('Itemised load list, 1 line');
    expect(words2).toMatch(/Load list Item Qty Standby \(mA each\) Alarm \(mA each\) Door holders 6 25 0/);
  });

  it('shows each amplifier and circuit, flags the readings, and labels the guides as guides', () => {
    expect(words).toMatch(/A1 Example Amp 240 240 W × 1 240 W 108 W 45% 132 W PASS/);
    expect(words).toMatch(/A2 Example Amp 120 120 W × 1 120 W 12 W 10% 108 W PASS/);
    expect(words).toMatch(/Level 1 east A1 10 × 6 W 60 W 166\.7 Ω 162 Ω OK/);
    expect(words).toMatch(/Level 1 west A1 8 × 6 W 48 W 208\.3 Ω 140 Ω LOW/);
    expect(words).toMatch(/Fire stairs A2 12 W total 12 W 833\.3 Ω 1100 Ω HIGH/);
    expect(words).toMatch(/Total speaker load 120 W/);
    expect(words).toContain('Safe QLD guides, not figures from a standard');
    expect(words).toContain('Internal strobes 14');
  });

  it('marks an overloaded amplifier and one over the guide differently', () => {
    const heavy = record(['ewis']);
    heavy.ewis.circuits[0]!.speakers = '20';
    heavy.ewis.circuits[1]!.speakers = '24';
    heavy.ewis.circuits[2]!.totalW = '100';
    const words2 = text(html(heavy));
    expect(words2).toMatch(/A1 Example Amp 240 .* OVERLOADED/);
    expect(words2).toMatch(/A2 Example Amp 120 .* PASS · OVER GUIDE/);
    expect(words2).toContain('is at 83% of its rating, above the 80% Safe QLD loading guide');
  });

  it('prints the checklists with a mark each, and the note under a No', () => {
    expect(words).toMatch(/OWS amplifiers ✓ Yes/);
    expect(words).toMatch(/EV shutdown N\/A/);
    expect(words).toMatch(/100% of new and replaced devices tested Four in the plant room not tested\. ✗ No/);
    expect(words).toMatch(/Site left clean and system left normal — no faults, no isolations ✓ Yes/);
  });

  it('signs off with the signatures as pictures, and a typed one as words', () => {
    expect(doc).toContain(`<img src="${SIG}" alt="Technician signature" />`);
    expect(doc).toContain(`<img src="${SIG}" alt="Client representative signature" />`);
    const typed = issued({ ...record(), technicianSignature: 'A. Technician (typed)', clientSignature: '' });
    const words2 = text(html(typed));
    expect(words2).toContain('A. Technician (typed)');
    expect(words2).toContain('Not signed by a client representative');
  });
});

describe('a battery that fails on something other than its capacity', () => {
  // Plenty of capacity; a charger far too small for the battery fitted.
  const r = record(['new-fip']);
  r.fipLoad = { ...r.fipLoad, ah: '40', alarmA: '1.4', monitored: true, chargeCurrentA: '0.5', failNote: 'Charger to be upgraded.' };
  const words = text(html(issued(r)));

  it('says FAIL (charger) on the tile and the verdict, never PASS above a callout saying it does not pass', () => {
    expect(words).toMatch(/FIP battery FAIL \(charger\) 40 Ah fitted · 8\.2 Ah needed/);
    expect(words).toMatch(/FAIL \(charger\) FIP standby battery\. 40 Ah fitted/);
    expect(words).not.toMatch(/FIP battery PASS/);
    expect(words).toContain('FIP battery sizing does not pass');
  });
});

describe('an EWIS off the FIP\'s supply on an EWIS-only job', () => {
  const r = record(['ewis']);
  r.ewis = { ...r.ewis, power: 'fip', failNote: '' };
  const doc = html(issued(r));
  const words = text(doc);

  it('sizes the FIP battery above the EWIS, so "sized above" is true', () => {
    const titles = [...doc.matchAll(/<h2><span class="n">\d+<\/span>([^<]+)<\/h2>/g)].map((m) => m[1]);
    expect(titles.slice(0, 2)).toEqual(['FIP load and standby battery', 'EWIS / OWS']);
    expect(words).toContain('its load is carried by the FIP standby battery sized above');
    expect(words).toMatch(/FIP battery PASS 24 Ah fitted/);
  });
});

describe('a draft', () => {
  it('says DRAFT and lists what is outstanding, by section', () => {
    const r = record();
    r.technicianSignature = '';
    r.ewis.failNote = '';
    const doc = html(r);
    const words = text(doc);
    expect(words).toContain('Draft — not complete');
    expect(words).toContain('DRAFT — not complete.');
    for (const issue of validateCommissioning(r).filter((i) => i.blocking)) expect(words).toContain(issue.message);
    expect(words).toContain('Check before completing');
    expect(words).toContain('Printed 27/11/2026');
    expect(words).not.toContain('Revision 1 · Completed');
  });

  it('never stamps a completed revision, whatever is outstanding by today\'s rules', () => {
    const r = issued(record());
    r.technicianSignature = '';
    const words = text(html(r));
    expect(words).not.toContain('DRAFT');
    expect(words).not.toContain('Check before completing');
  });

  it('says what is not sized yet rather than printing empty working', () => {
    const r = record(['new-fip']);
    r.fipLoad = { ...r.fipLoad, ah: '' };
    const words = text(html(r));
    expect(words).toContain('FIP standby battery: not sized yet Still needed: Battery capacity fitted (Ah).');
    expect(html(r)).not.toContain('<div class="formula">');
  });

  it('renders an empty record without throwing, and without inventing anything', () => {
    const blank = emptyCommissioning({ id: 'b', now: AT, premisesName: '', premisesAddress: '' });
    const words = text(html(blank));
    expect(words).toContain('Nothing recorded yet.');
    expect(words).toContain('No Simpro job linked');
    expect(words).not.toContain('Left normal');
    expect(words).not.toContain('The system was left normal');
  });
});

describe('a revision', () => {
  it('says which revision it supersedes and why', () => {
    const words = text(html(issued(record(), 2)));
    expect(words).toContain('Revision 2 · Completed 27/11/2026');
    expect(words).toContain('Revised report Revision 2. Supersedes revision 1 completed 20/11/2026. Reason: Battery dates corrected.');
  });
});

describe('the photographs', () => {
  const r = issued(record());

  it('come last, on a page of their own, two to a row, in the guided order', () => {
    const photos = [
      photo('new-detectors', 'Level 1 corridor', '2026-11-27T01:40:00.000Z'),
      photo('old-panel', 'As found', '2026-11-26T21:35:00.000Z'),
      photo('other', 'Riser cupboard'),
      photo('new-panel-open', 'Loop cards', '2026-11-27T03:20:00.000Z'),
    ];
    const doc = html(r, photos);
    expect(doc).toMatch(/<div class="appendix"><h2>Photographs<\/h2>/);
    expect(doc).toMatch(/\.appendix \{ break-before: page; page-break-before: always; \}/);
    expect(doc).toMatch(/\.photo \{ width: 49%;[^}]*break-inside: avoid/);
    expect((doc.match(/<div class="photo">/g) ?? []).length).toBe(4);
    const captions = [...doc.matchAll(/<span class="n">(\d+)<\/span>([^<]+)/g)].filter((m) => /—|Riser/.test(m[2]!))
      .map((m) => `${m[1]} ${m[2]}`);
    expect(captions).toEqual([
      '1 Old panel before removal — As found',
      '2 New panel, door open — Loop cards',
      '3 New detectors fitted — Level 1 corridor',
      '4 Riser cupboard',
    ]);
    expect(text(doc)).toContain('Taken 27/11/2026 07:35 (Qld)');
    // After the sign-off, before the entity line.
    expect(doc.indexOf('class="appendix"')).toBeGreaterThan(doc.indexOf('Sign-off'));
    expect(doc.indexOf('class="appendix"')).toBeLessThan(doc.indexOf('lh-entity"'));
  });

  it('centre the picture without object-fit, which the web raster does not draw', () => {
    const doc = html(r, [photo('old-panel', 'x')]);
    expect(doc).toMatch(/\.photo \.frame img \{ max-width: 100%; max-height: 100%;/);
    expect(doc).not.toContain('object-fit');
  });

  it('say how many could not be found rather than look complete without them', () => {
    const words = text(html(r, [photo('old-panel', 'x')], 2));
    expect(words).toContain('2 photos not included');
  });

  it('leave no empty page when there are none', () => {
    expect(html(r)).not.toContain('class="appendix"');
    expect(html(r)).not.toContain('<h2>Photographs</h2>');
  });

  it('follow the sign-off, with their heading, when there are only one or two', () => {
    const doc = html(r, [photo('old-panel', 'x'), photo('new-panel-open', 'y')]);
    expect(doc).not.toContain('class="appendix"');
    expect(doc).toContain('<div class="keep"><h2>Photographs</h2>');
    expect((doc.match(/<div class="photo">/g) ?? []).length).toBe(2);
  });
});

describe('what the page will not carry', () => {
  it('escapes everything typed, in the body and the title', () => {
    const r = record(['detection']);
    r.premisesName = 'Tower <script>alert(1)</script>';
    r.worksNote = '<img src=x onerror=alert(2)> & "quoted"';
    r.detection[0]!.location = '<b>bold</b>';
    const doc = html(r);
    expect(doc).not.toContain('<script>alert(1)</script>');
    expect(doc).not.toContain('<img src=x');
    expect(doc).not.toContain('<b>bold</b>');
    expect(doc).toContain('Tower &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(doc).toContain('&lt;img src=x onerror=alert(2)&gt; &amp; &quot;quoted&quot;');
  });

  it('prints no cost, price, markup, margin or profit, whatever rides along on the record', () => {
    const r = issued(record()) as CommissioningRecord & Record<string, unknown>;
    r.costPrice = 1234.56;
    r.sellPrice = 2345.67;
    r.markup = 0.3;
    r.marginPct = 22;
    const words = text(html(r));
    expect(words).not.toMatch(/\b(cost|price|markup|margin|profit)s?\b/i);
    expect(words).not.toMatch(/1234|2345|\$/);
  });
});

describe('the page box', () => {
  it('carries the job number and the page count in the running foot', () => {
    const box = commissioningPageBox(issued(record()));
    expect(box).toBe('size: A4; margin: 8mm 10mm 14mm; '
      + '@bottom-left { content: "Commissioning report · Job 31207"; font-family: Helvetica, Arial, sans-serif; font-size: 7px; color: #6B6B6B; } '
      + '@bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: Helvetica, Arial, sans-serif; font-size: 7px; color: #6B6B6B; }');
    expect(html(issued(record()))).toContain(`@page { ${box} }`);
  });

  it('marks every page of a draft', () => {
    expect(commissioningPageBox(record())).toContain('content: "DRAFT · Commissioning report · Job 31207"');
  });

  it('cannot be broken out of by a job number', () => {
    const box = commissioningPageBox({ status: 'issued', jobExternalId: '1"; } </style><script>x</script>' });
    expect(box).not.toMatch(/[<>\\]/);
    // Two around the left-hand words, four around "Page " and " of ": nothing the job number added.
    expect(box.match(/"/g)!.length).toBe(6);
    expect(commissioningPageBox({ status: 'issued' })).toContain('"Commissioning report · No job linked"');
  });
});
