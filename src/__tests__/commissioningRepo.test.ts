import {
  commissioningDraftCount, createCommissioning, deleteCommissioning, findCommissioningForJob, getCommissioning,
  issueCommissioning, linkCommissioningJob, listCommissioning, listCommissioningForSite, recentPanelMakes,
  recordCommissioningAttached, recordCommissioningEmailed, reviseCommissioning, updateCommissioning,
  type CommissioningPatch,
} from '@/db/commissioningRepo';
import { enqueueSync, markSynced, syncEntry } from '@/db/opsRepo';
import { createSite } from '@/db/repo';
import {
  CONFIRMATION_ITEMS, itemsFor, newAmplifier, newCircuit, newDetectionRow, type Confirmation, type ConfirmationKey,
} from '@/domain/commissioning';
import { blockingIssues, validateCommissioning } from '@/domain/commissioningCheck';
import { draftFromFigures } from '@/calc/batteryLoads';
import { openMigrated, type NodeSqliteDb } from './support/nodeSqlite';

jest.mock('@/db/index', () => jest.requireActual('./support/nodeSqlite'));
jest.mock('@/simpro/flushSoon', () => ({ flushSoon: () => undefined }));

/**
 * Commissioning reports going into the database and coming back out the same,
 * and the rules about a completed one held where they cannot be walked around.
 *
 * Made-up sites, people and job numbers throughout.
 */

let db: NodeSqliteDb;

beforeEach(async () => {
  db = openMigrated();
  await createSite({ id: 'site-1', name: 'Example Tower', address: '1 Sample Street', postcode: '4000', clientName: 'Example Body Corporate' });
});

afterEach(async () => {
  await db.closeAsync();
});

const start = (over: Parameters<typeof createCommissioning>[0] | object = {}) => createCommissioning({
  siteId: 'site-1', jobExternalId: '12345', jobLocalId: 'job-1', jobTitle: 'Defect Repair - 6 x Smoke Detectors',
  premisesName: 'Example Tower', premisesAddress: '1 Sample Street, Exampleton QLD 4000', workTypes: ['detection'],
  testerNames: 'A. Technician', testDate: '2026-11-20',
  ...over,
});

/** What a detection-only report needs before it can be completed. */
const completable: CommissioningPatch = {
  detection: [newDetectionRow('d1', { zone: '1', newType: 'Smoke (Photo)', qty: '6', reason: 'end-of-life', tested: 'YES' })],
  confirmations: Object.fromEntries(itemsFor(CONFIRMATION_ITEMS, ['detection'])
    .map((i) => [i.key, { answer: 'YES', note: '' }])) as Partial<Record<ConfirmationKey, Confirmation>>,
  technicianSignature: 'data:image/svg+xml;base64,AAA',
};

async function issued(): Promise<string> {
  const r = await start();
  await updateCommissioning(r.id, completable);
  await issueCommissioning(r.id, { at: '2026-11-20T03:00:00.000Z', by: 'A. Technician' });
  return r.id;
}

describe('storing a report', () => {
  it('starts a draft with what the job knew', async () => {
    const r = await start();
    expect(r).toMatchObject({ status: 'draft', revision: 0, siteId: 'site-1', jobExternalId: '12345', workTypes: ['detection'] });
    expect(await getCommissioning(r.id)).toEqual(r);
  });

  it('brings every part back exactly as it was written', async () => {
    const r = await start({ workTypes: ['fip-replacement', 'ewis'], panel: { oldMake: 'Ampac' } });
    const patch: CommissioningPatch = {
      premisesName: 'Example Tower East', premisesAddress: '3 Sample Street', clientName: 'Example Owner',
      clientContact: 'Pat · 0400 000 000', worksNote: 'Old panel taken back to the workshop.',
      workTypes: ['fip-replacement', 'detection', 'ewis'], workTypesFrom: 'Picked from the job name: “x”.',
      panel: { ...r.panel, newMake: 'Pertronic', newModel: 'F220', monitored: 'YES', signalReceived: 'YES', signalTime: '10:42' },
      detection: completable.detection,
      zoneResults: [{ zone: 1, qty: '6', deviceTypes: '6 smoke (photo)' }],
      fipLoad: {
        ...r.fipLoad, mode: 'itemised', ah: '24', monitored: true, failNote: 'n/a',
        loads: [draftFromFigures('l1', { label: 'Panel', quantity: 1, standbyMa: 150, alarmMa: 250, isAse: true })],
      },
      ewis: {
        ...r.ewis, lineVoltage: '70', power: 'own',
        amplifiers: [newAmplifier('a1', { ratingW: '120' })],
        circuits: [newCircuit('c1', { name: 'Zone 1', speakers: '10', tapW: '3', measuredOhms: '160' })],
        battery: { ...r.ewis.battery, ah: '7', made: '2026-10-01' },
      },
      equipment: { 'ows-amplifiers': 'YES', 'lift-homing': 'N/A' },
      confirmations: { 'left-normal': { answer: 'NO', note: 'Zone 4 isolated pending a part.' } },
      photos: [{ id: 'p1', slot: 'new-panel-open', path: 'photos/a.jpg', caption: 'Door open', takenAt: '2026-11-20T01:00:00.000Z' }],
      testerNames: 'A. Technician, B. Apprentice', testDate: '2026-11-19',
      technicianSignature: 'data:image/svg+xml;base64,AAA', clientRepName: 'Pat', clientSignature: 'data:image/svg+xml;base64,BBB',
    };
    await updateCommissioning(r.id, patch);
    const back = await getCommissioning(r.id);
    // Through JSON, as the parts are stored: an undefined field is no field.
    expect(back).toMatchObject(JSON.parse(JSON.stringify(patch)) as CommissioningPatch);
    expect(back?.panel.oldMake).toBe('Ampac');
  });

  it('clears the test date and the site when told to, rather than keeping the old values', async () => {
    const r = await start();
    await updateCommissioning(r.id, { testDate: undefined, siteId: undefined });
    const back = await getCommissioning(r.id);
    expect(back?.testDate).toBeUndefined();
    expect(back?.siteId).toBeUndefined();
  });

  it('keeps only known work types, once each', async () => {
    const r = await start();
    await updateCommissioning(r.id, { workTypes: ['ewis', 'ewis', 'sprinklers' as never, 'detection'] });
    expect((await getCommissioning(r.id))?.workTypes).toEqual(['ewis', 'detection']);
  });

  it('reads a part it cannot parse as empty, and the rest of the report as it was', async () => {
    const r = await start();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    db.raw.prepare("UPDATE commissioning SET ewis = '{not json', detection = 'nope' WHERE id = ?").run(r.id);
    const back = await getCommissioning(r.id);
    expect(back?.ewis.lineVoltage).toBe('100');
    expect(back?.ewis.battery.voltage).toBe('24');
    expect(back?.detection).toEqual([]);
    expect(back?.premisesName).toBe('Example Tower');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('fills a field added since a part was written with its blank, including inside the EWIS battery', async () => {
    const r = await start();
    db.raw.prepare(`UPDATE commissioning SET ewis = '{"lineVoltage":"50","battery":{"ah":"12"}}' WHERE id = ?`).run(r.id);
    const back = await getCommissioning(r.id);
    expect(back?.ewis.lineVoltage).toBe('50');
    expect(back?.ewis.battery.ah).toBe('12');
    expect(back?.ewis.battery.alarmMinutes).toBe('30');
    expect(back?.ewis.amplifiers).toEqual([]);
  });
});

describe('completing a report', () => {
  it('refuses, listing every reason by section, until it is ready', async () => {
    const r = await start();
    await expect(issueCommissioning(r.id)).rejects.toThrow(/cannot be completed yet:[\s\S]*• Detection replacements — At least one replacement with a quantity\.[\s\S]*• Sign off — Technician signature\./);
    expect((await getCommissioning(r.id))?.status).toBe('draft');
  });

  it('completes as revision 1, records who and when, and is idempotent', async () => {
    const id = await issued();
    const r = await getCommissioning(id);
    expect(r).toMatchObject({ status: 'issued', revision: 1, issuedAt: '2026-11-20T03:00:00.000Z' });
    expect(r?.issueHistory).toEqual([{ revision: 1, issuedAt: '2026-11-20T03:00:00.000Z', issuedBy: 'A. Technician' }]);
    expect(await issueCommissioning(id)).toEqual(r);
  });

  it('refuses an edit to a completed report, and says how to change it', async () => {
    const id = await issued();
    await expect(updateCommissioning(id, { worksNote: 'changed' })).rejects.toThrow(/Tap Revise to change it — the change goes out as revision 2\./);
  });

  it('records the PDF on the job and the email to Lochie, on a completed report only', async () => {
    const draft = await start();
    await expect(recordCommissioningAttached(draft.id, '2026-11-20T04:00:00.000Z', 'q1')).rejects.toThrow(/Only a completed report/);
    await expect(recordCommissioningEmailed(draft.id)).rejects.toThrow(/Only a completed report/);

    const id = await issued();
    await recordCommissioningAttached(id, '2026-11-20T04:00:00.000Z', 'q1');
    await recordCommissioningEmailed(id, '2026-11-20T04:01:00.000Z');
    expect(await getCommissioning(id)).toMatchObject({
      attachedAt: '2026-11-20T04:00:00.000Z', attachmentQueueId: 'q1', emailedAt: '2026-11-20T04:01:00.000Z',
    });
  });
});

describe('revising a completed report', () => {
  it('needs a reason, and only applies to a completed report', async () => {
    const draft = await start();
    await expect(reviseCommissioning(draft.id, 'x')).rejects.toThrow(/still a draft/);
    const id = await issued();
    await expect(reviseCommissioning(id, '   ')).rejects.toThrow(/Say why/);
  });

  it('reopens it as the next revision, keeps what was sent in the history, and goes out as revision 2', async () => {
    const id = await issued();
    await recordCommissioningAttached(id, '2026-11-20T04:00:00.000Z', 'q1');
    await recordCommissioningEmailed(id, '2026-11-20T04:01:00.000Z');

    const reopened = await reviseCommissioning(id, ' Two more in zone 4. ', '2026-11-21T00:00:00.000Z');
    expect(reopened).toMatchObject({ status: 'draft', revision: 1, revisionReason: 'Two more in zone 4.' });
    const stored = await getCommissioning(id);
    expect(stored).toMatchObject({ status: 'draft', revision: 1, revisionReason: 'Two more in zone 4.' });
    expect(stored?.issuedAt).toBeUndefined();
    expect(stored?.attachedAt).toBeUndefined();
    expect(stored?.attachmentQueueId).toBeUndefined();
    expect(stored?.emailedAt).toBeUndefined();
    expect(stored?.issueHistory).toEqual([{
      revision: 1, issuedAt: '2026-11-20T03:00:00.000Z', issuedBy: 'A. Technician',
      attachedAt: '2026-11-20T04:00:00.000Z', emailedAt: '2026-11-20T04:01:00.000Z', revisedAt: '2026-11-21T00:00:00.000Z',
    }]);

    // Editable again, and completing it makes revision 2 with the reason on it.
    await updateCommissioning(id, { worksNote: 'Zone 4 added.' });
    const second = await issueCommissioning(id, { at: '2026-11-21T02:00:00.000Z' });
    expect(second).toMatchObject({ status: 'issued', revision: 2, revisionReason: undefined });
    expect(second.issueHistory.map((h) => [h.revision, h.reason])).toEqual([[1, undefined], [2, 'Two more in zone 4.']]);
    expect((await getCommissioning(id))?.revisionReason).toBeUndefined();
  });
});

describe('the job a report is filed against', () => {
  it('finds a job\'s report by its Simpro number, then by its local id', async () => {
    const a = await start();
    const local = await start({ jobExternalId: undefined, jobLocalId: 'job-9' });
    expect((await findCommissioningForJob({ externalId: '12345', localId: 'job-9' }))?.id).toBe(a.id);
    expect((await findCommissioningForJob({ externalId: '34567', localId: 'job-9' }))?.id).toBe(local.id);
    expect(await findCommissioningForJob({ externalId: '34567' })).toBeNull();
    expect(await findCommissioningForJob({})).toBeNull();
  });

  it('can change on a completed report, and a new job clears "on the job"', async () => {
    const id = await issued();
    await recordCommissioningAttached(id, '2026-11-20T04:00:00.000Z', 'q1');
    await linkCommissioningJob(id, { externalId: '12345', localId: 'job-1', title: 'Renamed' });
    expect(await getCommissioning(id)).toMatchObject({ jobTitle: 'Renamed', attachedAt: '2026-11-20T04:00:00.000Z', attachmentQueueId: 'q1' });

    await linkCommissioningJob(id, { externalId: '23456', title: 'Another job' });
    const moved = await getCommissioning(id);
    expect(moved).toMatchObject({ jobExternalId: '23456', jobTitle: 'Another job' });
    expect(moved?.attachedAt).toBeUndefined();
    expect(moved?.attachmentQueueId).toBeUndefined();
    expect(moved?.jobLocalId).toBeUndefined();

    await linkCommissioningJob(id, null);
    expect((await getCommissioning(id))?.jobExternalId).toBeUndefined();
  });

  it('takes back the PDF still waiting for the old job, so it never lands on somebody else\'s job', async () => {
    const id = await issued();
    const row = await enqueueSync('attachment', { jobId: '12345', filename: 'Commissioning Report - 12345 - Example Tower.pdf' });
    await recordCommissioningAttached(id, '2026-11-20T04:00:00.000Z', row.id);
    await recordCommissioningEmailed(id, '2026-11-20T04:01:00.000Z');

    const out = await linkCommissioningJob(id, { externalId: '23456' });
    expect(out).toEqual({ previousJob: '12345', withdrawn: true, previousJobMayHaveIt: false, emailCleared: true });
    expect(await syncEntry(row.id)).toBeNull();
    // Lochie's copy named the old job, so it no longer counts as sent.
    expect((await getCommissioning(id))?.emailedAt).toBeUndefined();
  });

  it('says so when the old job\'s copy has already gone, and leaves the queue\'s record of it alone', async () => {
    const id = await issued();
    const row = await enqueueSync('attachment', { jobId: '12345', filename: 'Commissioning Report - 12345 - Example Tower.pdf' });
    await recordCommissioningAttached(id, '2026-11-20T04:00:00.000Z', row.id);
    await markSynced(row.id);

    const out = await linkCommissioningJob(id, { externalId: '23456' });
    expect(out).toMatchObject({ previousJob: '12345', withdrawn: false, previousJobMayHaveIt: true, emailCleared: false });
    expect((await syncEntry(row.id))?.status).toBe('sent');
  });

  it('touches nothing when a job is named for the first time', async () => {
    const r = await start({ jobExternalId: undefined });
    expect(await linkCommissioningJob(r.id, { externalId: '12345' }))
      .toEqual({ withdrawn: false, previousJobMayHaveIt: false, emailCleared: false });
  });
});

describe('deleting', () => {
  it('deletes a draft that never went anywhere', async () => {
    const r = await start();
    await deleteCommissioning(r.id);
    expect(await getCommissioning(r.id)).toBeNull();
  });

  it('refuses a completed report, and a reopened one', async () => {
    const id = await issued();
    await expect(deleteCommissioning(id)).rejects.toThrow(/cannot be deleted/);
    await reviseCommissioning(id, 'Correction');
    await expect(deleteCommissioning(id)).rejects.toThrow(/cannot be deleted/);
    expect(await getCommissioning(id)).not.toBeNull();
  });
});

describe('the lists', () => {
  it('orders drafts, then completed but not yet sent, then settled, with the site as it is now', async () => {
    const sent = await issued();
    await recordCommissioningAttached(sent, '2026-11-20T04:00:00.000Z', 'q1');
    await recordCommissioningEmailed(sent, '2026-11-20T04:01:00.000Z');
    const waiting = await issued();
    const draft = await start({ siteId: undefined });

    const list = await listCommissioning();
    expect(list.map((r) => r.id)).toEqual([draft, waiting, sent].map((x) => (typeof x === 'string' ? x : x.id)));
    expect(list[1]?.siteNow).toMatchObject({ name: 'Example Tower', postcode: '4000', clientName: 'Example Body Corporate' });
    expect(list[0]?.siteNow).toBeUndefined();
  });

  it('reads no photo bytes or signature images, and the card\'s rules still read the same', async () => {
    const r = await start();
    const bytes = `data:image/jpeg;base64,${'A'.repeat(4000)}`;
    await updateCommissioning(r.id, {
      ...completable,
      photos: [{ id: 'p1', slot: 'new-detectors', path: bytes, caption: 'Level 2', takenAt: '2026-11-20T01:00:00.000Z' }],
      clientSignature: 'data:image/svg+xml;base64,BBB',
    });
    const [listed] = await listCommissioning();
    expect(listed!.photos).toEqual([{ id: 'p1', slot: 'new-detectors', path: '', caption: '', takenAt: '' }]);
    expect(listed!.technicianSignature).toBe('signed');
    expect(listed!.clientSignature).toBe('signed');
    expect(JSON.stringify(listed)).not.toContain('AAAA');
    const full = (await getCommissioning(r.id))!;
    expect(validateCommissioning(listed!)).toEqual(validateCommissioning(full));
    expect(blockingIssues(listed!)).toEqual([]);
  });

  it('lists a site\'s reports and counts the drafts', async () => {
    await issued();
    await start();
    await start({ siteId: undefined });
    expect(await listCommissioningForSite('site-1')).toHaveLength(2);
    expect(await commissioningDraftCount()).toBe(2);
  });

  it('remembers the makes technicians have typed, newest first, once each', async () => {
    const a = await start({ workTypes: ['fip-replacement'], panel: { oldMake: 'Ampac', newMake: 'Pertronic' } });
    await start({ workTypes: ['ewis'] }).then((b) => updateCommissioning(b.id, { ewis: { ...a.ewis, ecpMake: 'Example ECP' } }));
    expect(await recentPanelMakes()).toEqual(['Example ECP', 'Pertronic', 'Ampac']);
  });
});
