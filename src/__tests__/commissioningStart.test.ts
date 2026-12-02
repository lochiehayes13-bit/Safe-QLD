import { getCommissioning } from '@/db/commissioningRepo';
import { upsertJob } from '@/db/opsRepo';
import { createSite, importParsedConfig } from '@/db/repo';
import type { Point } from '@/domain/types';
import { findOrStartForJob, startWithoutJob } from '@/services/commissioningStart';
import { openMigrated, type NodeSqliteDb } from './support/nodeSqlite';

jest.mock('@/db/index', () => jest.requireActual('./support/nodeSqlite'));
jest.mock('@/app-prefs', () => ({ loadPrefs: jest.fn(async () => ({ technicianName: 'A. Technician', companyName: 'Example Co' })) }));
jest.mock('@/simpro/userSession', () => ({ readUserSession: jest.fn(async () => null) }));

/**
 * Starting a commissioning report from the job card or the list: what the
 * phone already holds goes in, and a second tap opens the same report rather
 * than starting another. Made-up sites, jobs and people throughout.
 */

let db: NodeSqliteDb;

const point = (zoneNumber: number, deviceType: Point['deviceType'], n: number): Omit<Point, 'id' | 'panelId'> => ({
  loopNumber: 1, address: n, text: `Device ${n}`, deviceType, zoneNumber, unused: false,
});

beforeEach(async () => {
  db = openMigrated();
  await createSite({
    id: 'site-1', name: 'Example Tower', address: '1 Sample Street', suburb: 'Exampleton', state: 'QLD', postcode: '4000',
    clientName: 'Example Body Corporate', externalId: '901', externalSource: 'simpro',
  });
  await importParsedConfig('site-1', {
    brand: 'ampac', model: 'FireFinder PLUS', parser: 'test', warnings: [],
    panels: [{
      name: 'FIP', brand: 'ampac', model: 'FireFinder PLUS',
      zones: [{ number: 1, text: 'Ground floor', unused: false }, { number: 2, text: 'Level 1', unused: false }],
      points: [point(1, 'smoke-photo', 1), point(1, 'smoke-photo', 2), point(1, 'heat', 3), point(2, 'smoke-photo', 4)],
      loops: [],
      causeEffect: [],
    }],
  });
});

afterEach(async () => {
  await db.closeAsync();
});

describe('starting from a job', () => {
  it('fills the report from the job, the site and its panel config, and says where each came from', async () => {
    const job = await upsertJob({
      id: 'job-1', externalId: '12345', siteId: 'site-1', siteName: 'Example Tower',
      title: 'FIP Replacement - Ampac FireFinder to Pertronic F220', status: 'scheduled',
      customerName: 'Example Owner',
    });
    const started = await findOrStartForJob(job);
    expect(started.created).toBe(true);
    expect(started.record).toMatchObject({
      siteId: 'site-1', jobExternalId: '12345', jobLocalId: 'job-1',
      premisesName: 'Example Tower', premisesAddress: '1 Sample Street Exampleton QLD 4000',
      clientName: 'Example Owner', testerNames: 'A. Technician', workTypes: ['fip-replacement'],
    });
    // The panel on the phone is the one coming out.
    expect(started.record.panel).toMatchObject({ oldMake: 'Ampac', oldModel: 'FireFinder PLUS', newMake: '' });
    // Filled, and marked as the config's until the technician confirms the zone tests.
    expect(started.record.zoneResults.filter((z) => z.qty)).toEqual([
      { zone: 1, qty: '3', deviceTypes: expect.any(String), fromConfig: true },
      { zone: 2, qty: '1', deviceTypes: expect.any(String), fromConfig: true },
    ]);
    expect(started.filled.join('\n')).toMatch(/Premises from the site record/);
    expect(started.filled.join('\n')).toMatch(/Old panel from the site's imported panel/);
    expect(await getCommissioning(started.record.id)).toEqual(started.record);
  });

  it('opens the same report on a second tap rather than starting another', async () => {
    const job = await upsertJob({ id: 'job-1', externalId: '12345', siteId: 'site-1', siteName: 'Example Tower', title: 'Detector replacement', status: 'scheduled' });
    const first = await findOrStartForJob(job);
    const second = await findOrStartForJob(job);
    expect(second.created).toBe(false);
    expect(second.record.id).toBe(first.record.id);
  });

  it('finds the site by the office\'s id when the job has no local link', async () => {
    const job = await upsertJob({
      id: 'job-2', externalId: '12346', siteExternalId: '901', siteName: 'Example Tower (office name)',
      title: 'Replace EWIS amplifier', status: 'scheduled',
    });
    const started = await findOrStartForJob(job);
    expect(started.record).toMatchObject({ siteId: 'site-1', premisesName: 'Example Tower', workTypes: ['ewis'] });
  });

  it('still starts for a job whose site is not on the phone, from the job\'s own words', async () => {
    const job = await upsertJob({
      id: 'job-3', externalId: '12347', siteName: 'Sample Plaza', address: '9 Sample Road', title: 'Annual service', status: 'scheduled',
    });
    const started = await findOrStartForJob(job);
    expect(started.record).toMatchObject({ siteId: undefined, premisesName: 'Sample Plaza', premisesAddress: '9 Sample Road', workTypes: [] });
    expect(started.notFilled.join('\n')).toMatch(/work types/);
  });
});

describe('starting without a job', () => {
  it('takes the premises from a site, and offers the zone table rather than filling it before the work is known', async () => {
    const started = await startWithoutJob('site-1');
    expect(started.record).toMatchObject({
      siteId: 'site-1', premisesName: 'Example Tower', clientName: 'Example Body Corporate', jobExternalId: undefined,
      testerNames: 'A. Technician', zoneResults: [],
    });
    expect(started.notFilled.join('\n')).toMatch(/zone test table/);
  });

  it('starts blank, with the tester, when there is no site either', async () => {
    const started = await startWithoutJob();
    expect(started.record).toMatchObject({ siteId: undefined, premisesName: '', testerNames: 'A. Technician', zoneResults: [] });
    expect(started.notFilled.length).toBeGreaterThan(0);
  });
});
