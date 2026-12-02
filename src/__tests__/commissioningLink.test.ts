import { emptyCommissioning, type CommissioningRecord } from '@/domain/commissioning';
import {
  COMMISSIONING_INBOX, commissioningAttachmentName, commissioningEmailBody, commissioningFileBase, commissioningFromJob,
  commissioningJobCopy, commissioningSearchFields, commissioningSubject, guessLine, guessWorkTypes, panelMakeChoices,
  panelModelChoices, type JobForCommissioning,
} from '@/domain/commissioningLink';
import { followUpMatches } from '@/domain/formFollowUp';
import { FORM72_INBOX, jobCopyState } from '@/domain/form72Link';
import type { Site } from '@/domain/types';

/**
 * A commissioning report and its job. Every job, site and person here is
 * invented, and job numbers stay well clear of the office's real range.
 */

describe('work types from the job\'s own words', () => {
  const guess = (title: string, descriptionText?: string) => guessWorkTypes({ title, descriptionText }).workTypes;

  it.each([
    ['FIP Replacement - Ampac FireFinder to Pertronic F220', ['fip-replacement']],
    ['Supply and install new FIP', ['new-fip']],
    ['Replace FIP with new Pertronic F220', ['fip-replacement']],
    ['Defect Repair - 6 x Smoke Detectors', ['detection']],
    ['Detector replacement L1 & L2 (end of life)', ['detection']],
    ['Replace EWIS amplifier', ['ewis']],
    ['FIP and EWIS replacement', ['fip-replacement', 'ewis']],
    ['Panel replacement', ['fip-replacement']],
    ['Replace EWIS panel', ['ewis']],
    ['Change over 12 x thermals to multi criteria', ['detection']],
    ['New fire indicator panel install', ['new-fip']],
  ])('reads "%s" as %j', (title, expected) => {
    expect(guess(title)).toEqual(expected);
  });

  it.each([
    'Six-monthly routine - FIP & EWIS',
    'Annual service',
    'Replace door panel',
    'Replace FIP batteries',
    'Monthly inspection - detectors',
    'Defect Repair - 1 x EEL + 2 x Extinguisher Signs',
    '',
  ])('guesses nothing from "%s"', (title) => {
    expect(guess(title)).toEqual([]);
  });

  it('reads the job type with the name', () => {
    expect(guessWorkTypes({ title: 'Level 3', jobTypeRaw: 'Detector replacement' }).workTypes).toEqual(['detection']);
  });

  it('reads the description only when the name says nothing, and says which it read', () => {
    const fromDescription = guessWorkTypes({
      title: 'Order 7781',
      descriptionText: 'Attend site. Replace FIP with new Pertronic panel. Test all devices.',
    });
    expect(fromDescription).toEqual({
      workTypes: ['fip-replacement'],
      from: 'job description',
      evidence: 'Replace FIP with new Pertronic panel',
    });
    const fromName = guessWorkTypes({ title: 'Replace EWIS amplifier', descriptionText: 'Also replace FIP.' });
    expect(fromName.from).toBe('job name');
    expect(fromName.workTypes).toEqual(['ewis']);
  });

  it('says where the guess came from, for the line under the chips', () => {
    expect(guessLine(guessWorkTypes({ title: 'Panel replacement' })))
      .toBe('Picked from the job name: “Panel replacement”. Change them if the works were different.');
    expect(guessLine({ workTypes: [] })).toBeUndefined();
  });
});

const job = (over: Partial<JobForCommissioning> = {}): JobForCommissioning => ({
  id: 'job-local-1',
  externalId: '12345',
  siteId: 'site-1',
  siteName: 'Example Tower',
  title: 'FIP Replacement - Ampac to Pertronic',
  address: '1 Sample Street',
  customerName: 'Example Body Corporate',
  status: 'in-progress',
  ...over,
});

const site: Site = {
  id: 'site-1', name: 'Example Tower', address: '1 Sample Street', suburb: 'Exampleton', state: 'QLD', postcode: '4000',
  contactName: 'Pat Manager', contactMobile: '0400 000 000', contactEmail: 'pat@example.invalid',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('a report started from a job', () => {
  it('fills what the job and the site know, and says where each came from', () => {
    const out = commissioningFromJob(job(), {
      today: '2026-11-20', site, technicianName: 'A. Technician',
      sitePanel: { make: 'Ampac', model: 'FireFinder PLUS' },
    });
    expect(out.input).toMatchObject({
      siteId: 'site-1', jobExternalId: '12345', jobLocalId: 'job-local-1', jobTitle: 'FIP Replacement - Ampac to Pertronic',
      premisesName: 'Example Tower', premisesAddress: '1 Sample Street Exampleton QLD 4000',
      clientName: 'Example Body Corporate', clientContact: 'Pat Manager · 0400 000 000 · pat@example.invalid',
      workTypes: ['fip-replacement'], testerNames: 'A. Technician', testDate: '2026-11-20',
      panel: { oldMake: 'Ampac', oldModel: 'FireFinder PLUS' },
    });
    expect(out.input.workTypesFrom).toMatch(/^Picked from the job name/);
    expect(out.filled).toEqual([
      'Premises from the site record — Example Tower',
      'Address from the site record — 1 Sample Street Exampleton QLD 4000',
      'Client from the job — Example Body Corporate',
      'Contact from the site record — Pat Manager · 0400 000 000 · pat@example.invalid',
      'Test date 20/11/2026, from today — change it if the test was done on another day',
      'Tester from your settings — A. Technician',
      'Work types from the job name — FIP replacement',
      'Old panel from the site\'s imported panel — Ampac FireFinder PLUS',
    ]);
    expect(out.notFilled).toEqual([]);
  });

  it('prefers the job\'s own site contact, and falls back to the job\'s address and the signed-in user', () => {
    const out = commissioningFromJob(job({ siteId: undefined }), {
      today: '2026-11-20', siteContact: { name: 'Lee Example', email: 'lee@example.invalid' }, sessionLabel: 'B. Signedin',
    });
    expect(out.input.premisesAddress).toBe('1 Sample Street');
    expect(out.input.clientContact).toBe('Lee Example · lee@example.invalid');
    expect(out.input.testerNames).toBe('B. Signedin');
    expect(out.filled).toContain('Address from the job — 1 Sample Street');
    expect(out.filled).toContain('Tester from the signed-in Simpro user — B. Signedin');
  });

  it('dates a completed job by its completion, not today', () => {
    const out = commissioningFromJob(job({ status: 'complete', completedDate: '2026-11-18' }), { today: '2026-11-20' });
    expect(out.input.testDate).toBe('2026-11-18');
  });

  it('fills the old panel only on a replacement, and leaves the work types to the tech when the job is vague', () => {
    const out = commissioningFromJob(job({ title: 'Annual service' }), {
      today: '2026-11-20', sitePanel: { make: 'Ampac', model: 'FireFinder' },
    });
    expect(out.input.workTypes).toEqual([]);
    expect(out.input.panel).toBeUndefined();
    expect(out.notFilled).toEqual([
      'Tester name. Set yours in Settings so it fills itself in.',
      'The work types. The job does not say plainly — pick them at the top.',
    ]);
  });

  it('carries the zone table worked out from the panel config, marked as the config\'s, only when it holds something', () => {
    const rows = [{ zone: 1, qty: '24', deviceTypes: '24 smoke' }, { zone: 2, qty: '', deviceTypes: '' }];
    const out = commissioningFromJob(job(), { today: '2026-11-20', zoneResults: rows });
    expect(out.input.zoneResults).toEqual([{ ...rows[0], fromConfig: true }, rows[1]]);
    expect(out.filled).toContain('Zone test table from the site\'s panel config — 1 zone. Confirm it in Zone test results.');
    expect(commissioningFromJob(job(), { today: '2026-11-20', zoneResults: [{ zone: 1, qty: '', deviceTypes: '' }] }).input.zoneResults)
      .toBeUndefined();
  });

  it('leaves the zone table to the technician on a detector swap: the config\'s zones are not what was tested today', () => {
    const rows = [{ zone: 1, qty: '24', deviceTypes: '24 smoke' }];
    const out = commissioningFromJob(job({ title: 'Defect Repair - 6 x Smoke Detectors' }), { today: '2026-11-20', zoneResults: rows });
    expect(out.input.workTypes).toEqual(['detection']);
    expect(out.input.zoneResults).toBeUndefined();
    expect(out.filled.join('\n')).not.toMatch(/Zone test table/);
  });
});

function record(over: Partial<CommissioningRecord> = {}): CommissioningRecord {
  return {
    ...emptyCommissioning({
      id: 'c1', now: '2026-11-20T00:00:00.000Z', premisesName: 'Example Tower', premisesAddress: '1 Sample Street',
      jobExternalId: '12345', workTypes: ['detection'],
    }),
    ...over,
  };
}

describe('the PDF\'s name and the email', () => {
  it('names the issued PDF by job and premises, with the revision from the second on', () => {
    expect(commissioningAttachmentName(record({ status: 'issued', revision: 1 })))
      .toBe('Commissioning Report - 12345 - Example Tower.pdf');
    expect(commissioningAttachmentName(record({ status: 'issued', revision: 2 })))
      .toBe('Commissioning Report - 12345 - Example Tower - Rev 2.pdf');
    expect(commissioningAttachmentName(record({ status: 'issued', revision: 1, jobExternalId: undefined, premisesName: 'Plant Room 3/4: East' })))
      .toBe('Commissioning Report - No job - Plant Room 3-4- East.pdf');
  });

  it('gives a draft preview a name that can never overwrite a queued file', () => {
    expect(commissioningFileBase(record())).toBe('Commissioning Report - 12345 - Example Tower (draft)');
    expect(commissioningFileBase(record({ revision: 1 }))).toBe('Commissioning Report - 12345 - Example Tower - Rev 2 (draft)');
  });

  it('goes to Lochie, at the address Form 72 already uses', () => {
    expect(COMMISSIONING_INBOX).toBe(FORM72_INBOX);
    expect(COMMISSIONING_INBOX).toBe('lachlan@safeqld.com.au');
  });

  it('subjects the email with the premises, the job and any revision', () => {
    expect(commissioningSubject(record({ status: 'issued', revision: 1 }))).toBe('Commissioning report — Example Tower — Job 12345');
    expect(commissioningSubject(record({ status: 'issued', revision: 3, jobExternalId: undefined })))
      .toBe('Commissioning report — Example Tower — no job linked (revision 3)');
  });

  it('writes a body that says what the attachment is without opening it', () => {
    const r = record({
      status: 'issued', revision: 2, jobTitle: 'Defect Repair - 6 x Smoke Detectors', testerNames: 'A. Technician',
      testDate: '2026-11-20', revisionReason: undefined,
      issueHistory: [
        { revision: 1, issuedAt: '2026-11-19T02:00:00.000Z' },
        { revision: 2, issuedAt: '2026-11-20T02:00:00.000Z', reason: 'Zone 4 added' },
      ],
      confirmations: { 'left-normal': { answer: 'YES', note: '' } },
    });
    expect(commissioningEmailBody(r)).toBe([
      'Commissioning report for Example Tower, 1 Sample Street.',
      'Simpro job 12345 — Defect Repair - 6 x Smoke Detectors.',
      'Revision 2. Supersedes revision 1 completed 19/11/2026. Reason: Zone 4 added.',
      'Works: Detection replacement.',
      'System left normal.',
      'Tested by A. Technician on 20/11/2026.',
      '',
      'Sent from the Safe QLD app.',
    ].join('\n'));
  });

  it('carries an acknowledged failure into the body', () => {
    const r = record({ workTypes: ['new-fip'] });
    r.fipLoad = { ...r.fipLoad, quiescentA: '0.5', alarmA: '0.8', ah: '12', monitored: true, failNote: 'Larger battery quoted.' };
    expect(commissioningEmailBody(r)).toContain('FIP battery sizing does not pass — Larger battery quoted.');
  });
});

describe('the job copy line', () => {
  it('speaks of a report rather than a form before anything is queued', () => {
    const none = commissioningJobCopy({ issued: false, hasRow: false, row: undefined });
    expect(none.line).toMatch(/this report against the job the works were done under/);
    expect(none.line).toMatch(/when the report is completed/);
    expect(none.chip).toEqual({ label: 'No job', tone: 'warn' });
    expect(commissioningJobCopy({ jobExternalId: '12345', issued: true, hasRow: false, row: undefined }))
      .toMatchObject({ line: 'Completed, and not yet on the job. Queue the PDF to put it there.', chip: { label: 'Not on the job' } });
    expect(commissioningJobCopy({ jobExternalId: '12345', issued: false, hasRow: false, row: undefined }).line)
      .toBe('The PDF goes onto this job when the report is completed.');
  });

  it('passes every queue state through exactly as Form 72 words it', () => {
    const base = { jobExternalId: '12345', issued: true, attachedAt: '2026-11-20T04:14:00.000Z', queuedAt: '2:14 pm', hasRow: true };
    for (const row of [
      { status: 'pending' as const }, { status: 'sending' as const }, { status: 'sent' as const },
      { status: 'failed' as const, lastError: 'Too large.' }, { status: 'unknown' as const }, null, undefined,
    ]) {
      expect(commissioningJobCopy({ ...base, row })).toEqual(jobCopyState({ ...base, row }));
    }
  });
});

describe('panel makes', () => {
  const catalogue = [
    { brandLabel: 'Ampac', models: ['FireFinder PLUS', 'FireFinder'] },
    { brandLabel: 'Notifier (VeriFire database)', models: ['NFS2-3030'] },
    { brandLabel: 'NCF site file (brand unconfirmed)', models: [] },
    { brandLabel: 'Incite / Kentec', models: ['Syncro'] },
    { brandLabel: 'Pertronic', models: ['F220', 'F100A'] },
  ];

  it('offers what the caller adds first, then the common makes, then clean catalogue names, once each', () => {
    const makes = panelMakeChoices(catalogue.map((c) => c.brandLabel), ['Example Brand', 'ampac']);
    expect(makes.slice(0, 2)).toEqual(['Example Brand', 'ampac']);
    expect(makes).toEqual(expect.arrayContaining(['Pertronic', 'Notifier', 'Simplex', 'Bosch']));
    expect(makes.filter((m) => m.toLowerCase() === 'ampac')).toHaveLength(1);
    expect(makes.some((m) => m.includes('('))).toBe(false);
    expect(makes).not.toContain('Incite / Kentec');
  });

  it('offers the catalogue\'s models for a make', () => {
    expect(panelModelChoices(catalogue, 'pertronic')).toEqual(['F220', 'F100A']);
    expect(panelModelChoices(catalogue, 'Bosch')).toEqual([]);
    expect(panelModelChoices(catalogue, '')).toEqual([]);
  });
});

describe('the list\'s search box', () => {
  it('finds a report by premises, job, work type, client and the site as it is now', () => {
    const r = { ...record({ clientName: 'Example Body Corporate', jobTitle: 'Detector replacement' }), siteNow: { postcode: '4000' } };
    const fields = commissioningSearchFields(r);
    for (const q of ['example tower', '12345', 'detection', 'body corporate', '4000', 'sample street']) {
      expect({ q, found: followUpMatches(fields, q) }).toEqual({ q, found: true });
    }
    expect(followUpMatches(fields, 'hydrant')).toBe(false);
  });
});
