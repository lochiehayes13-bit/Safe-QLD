import { autofillBaseline } from '@/services/baselineAutofill';
import {
  detectionOffers, detectionRowFromOffer, offerRowUntouched, rowForOffer, sitePanelWords, zoneResultsFromConfig,
} from '@/services/commissioningAutofill';
import { emptyBaseline } from '@/domain/baseline';
import type { Point, Site, Zone } from '@/domain/types';

/**
 * A commissioning report filled from the site's imported panel config.
 *
 * The zone table goes through the same function as the baseline form's, so
 * the tests below hold both to the one rule: blanks are filled, anything typed
 * is the technician's and is left alone.
 */

let n = 0;
function point(zoneNumber: number | undefined, deviceType: Point['deviceType'], over: Partial<Point> = {}): Point {
  n += 1;
  return { id: `p${n}`, panelId: 'panel-1', text: `Device ${n}`, deviceType, zoneNumber, unused: false, ...over };
}

const points: Point[] = [
  ...Array.from({ length: 3 }, () => point(1, 'smoke-photo')),
  point(1, 'heat'),
  point(1, 'mcp'),
  point(1, 'sounder'),
  ...Array.from({ length: 2 }, () => point(3, 'heat', { zoneText: 'Kitchen' })),
  point(3, 'smoke-photo', { unused: true }),
  point(undefined, 'smoke-photo'),
];

const zones: Zone[] = [
  { id: 'z1', panelId: 'panel-1', number: 1, text: 'Ground floor lobby', unused: false },
];

describe('the zone test table from the config', () => {
  it('builds rows up to the highest zone and fills each from its devices', () => {
    const { rows, filled } = zoneResultsFromConfig([], points);
    // Each row the fill wrote is the config's word until the technician confirms it.
    expect(rows).toEqual([
      { zone: 1, qty: '6', deviceTypes: '3 smoke (photo), 1 heat, 1 mcp, 1 sounder', fromConfig: true },
      { zone: 2, qty: '', deviceTypes: '' },
      { zone: 3, qty: '2', deviceTypes: '2 heat', fromConfig: true },
    ]);
    expect(filled).toEqual(['2 zone test rows', 'Table extended to zone 3']);
  });

  it('never touches a row a technician has typed in, and never changes the rows it was given', () => {
    const typed = [{ zone: 1, qty: '7', deviceTypes: 'as found' }];
    const { rows } = zoneResultsFromConfig(typed, points);
    expect(rows[0]).toEqual({ zone: 1, qty: '7', deviceTypes: 'as found' });
    expect(rows[2]).toEqual({ zone: 3, qty: '2', deviceTypes: '2 heat', fromConfig: true });
    expect(typed).toEqual([{ zone: 1, qty: '7', deviceTypes: 'as found' }]);
  });

  it('is the baseline form\'s fill, which still behaves as it did', () => {
    const site: Site = { id: 's', name: 'Example Tower', createdAt: '', updatedAt: '' };
    const base = emptyBaseline('s', 'b', '2026-11-20T00:00:00.000Z');
    const { baseline, filled } = autofillBaseline(base, { site, zones, points });
    expect(baseline.zoneResults).toHaveLength(32);
    expect(baseline.zoneResults[0]).toEqual({ zone: 1, qty: '6', deviceTypes: '3 smoke (photo), 1 heat, 1 mcp, 1 sounder' });
    expect(filled).toEqual(['Name of premises', '2 zone test rows']);
    // The record handed in is left as it was.
    expect(base.zoneResults[0]).toEqual({ zone: 1, qty: '', deviceTypes: '' });
  });
});

describe('detection rows offered from the config', () => {
  it('offers detectors only, by zone and type, with the zone\'s text', () => {
    const offers = detectionOffers(points, zones);
    expect(offers).toEqual([
      { zone: 1, zoneText: 'Ground floor lobby', deviceType: 'smoke-photo', label: 'Smoke (Photo)', qty: 3 },
      { zone: 1, zoneText: 'Ground floor lobby', deviceType: 'heat', label: 'Heat', qty: 1 },
      { zone: 1, zoneText: 'Ground floor lobby', deviceType: 'mcp', label: 'MCP', qty: 1 },
      { zone: 3, zoneText: 'Kitchen', deviceType: 'heat', label: 'Heat', qty: 2 },
    ]);
  });

  it('turns an offer into a row the technician finishes: like for like, with the quick-add reason', () => {
    const offer = detectionOffers(points, zones)[0]!;
    expect(detectionRowFromOffer(offer, 'd1')).toEqual({
      id: 'd1', zone: '1', location: 'Ground floor lobby', oldType: 'Smoke (Photo)', newType: 'Smoke (Photo)', qty: '3',
      reason: '', dateCode: '', tested: '', note: '', reasonNote: '',
    });
    expect(detectionRowFromOffer(offer, 'd2', { reason: 'end-of-life' }).reason).toBe('end-of-life');
  });

  it('knows which offers already have a row, so a second tap takes it off rather than doubling the count', () => {
    const [smoke, heat] = detectionOffers(points, zones);
    const rows = [detectionRowFromOffer(smoke!, 'd1')];
    expect(rowForOffer(rows, smoke!)?.id).toBe('d1');
    expect(rowForOffer(rows, heat!)).toBeUndefined();
  });

  it('lets a chip take off only a row still as it made it; one answered, edited or typed in is asked about', () => {
    const [smoke] = detectionOffers(points, zones);
    const made = detectionRowFromOffer(smoke!, 'd1', { reason: 'end-of-life' });
    expect(offerRowUntouched(made, smoke!)).toBe(true);
    // The reason is not held against it: the chip gave it whatever the quick-add line said then.
    expect(offerRowUntouched({ ...made, reason: 'faulty' }, smoke!)).toBe(true);
    expect(offerRowUntouched({ ...made, tested: 'YES' }, smoke!)).toBe(false);
    expect(offerRowUntouched({ ...made, note: 'Ladder needed' }, smoke!)).toBe(false);
    expect(offerRowUntouched({ ...made, qty: '2' }, smoke!)).toBe(false);
    // A quick-add row matching the chip's zone and type, with its own count and no zone text.
    const typed = { ...made, id: 'q1', qty: '4', location: '' };
    expect(rowForOffer([typed], smoke!)?.id).toBe('q1');
    expect(offerRowUntouched(typed, smoke!)).toBe(false);
    // A row written before reasonNote existed.
    const { reasonNote: _gone, ...old } = made;
    expect(offerRowUntouched(old, smoke!)).toBe(true);
  });
});

describe('the site\'s panel as words', () => {
  it('uses the catalogue\'s label where the screen passes one', () => {
    expect(sitePanelWords({ brand: 'ampac', model: 'FireFinder PLUS', location: 'Lobby', firmware: '' }, 'Ampac'))
      .toEqual({ make: 'Ampac', model: 'FireFinder PLUS', location: 'Lobby', firmware: '' });
  });

  it('spells the brand itself otherwise, and never calls a make "other"', () => {
    expect(sitePanelWords({ brand: 'pertronic', model: 'F220' })?.make).toBe('Pertronic');
    expect(sitePanelWords({ brand: 'other', model: 'X1' })).toEqual({ make: '', model: 'X1', location: '', firmware: '' });
    expect(sitePanelWords({ brand: 'other' })).toBeUndefined();
    expect(sitePanelWords(null)).toBeUndefined();
  });
});
