import {
  createCommissioning, getCommissioning, issueCommissioning, reviseCommissioning, updateCommissioning,
  type CommissioningPatch,
} from '@/db/commissioningRepo';
import { claimSync, markSynced, pendingSync } from '@/db/opsRepo';
import { createSite } from '@/db/repo';
import { CONFIRMATION_ITEMS, itemsFor, newDetectionRow, type Confirmation, type ConfirmationKey } from '@/domain/commissioning';
import { COMMISSIONING_INBOX } from '@/domain/commissioningLink';
import type { WrittenFile } from '@/export/files';
import { sendMail } from '@/export/mail';
import {
  emailCommissioning, emailOutcomeWords, outcomeLine, queueCommissioningPdf, queueOutcomeWords,
} from '@/services/commissioningSend';
import { openMigrated, type NodeSqliteDb } from './support/nodeSqlite';

jest.mock('@/db/index', () => jest.requireActual('./support/nodeSqlite'));
jest.mock('@/simpro/flushSoon', () => ({ flushSoon: () => undefined }));
jest.mock('@/simpro/attachmentFiles', () => ({ AttachmentFileMissing: class extends Error {}, readAttachmentForUpload: jest.fn() }));
jest.mock('@/simpro/attachments', () => ({ uploadJobAttachment: jest.fn() }));
jest.mock('@/export/mail', () => ({ sendMail: jest.fn() }));

/**
 * A completed commissioning report going where it goes: onto the Simpro job
 * through the outbound queue (the real queue, with the upload faked), and to
 * Lochie by email (the composer faked). Made-up sites and job numbers.
 */

const mail = sendMail as jest.MockedFunction<typeof sendMail>;
let db: NodeSqliteDb;

beforeEach(async () => {
  db = openMigrated();
  mail.mockReset();
  await createSite({ id: 'site-1', name: 'Example Tower', address: '1 Sample Street', postcode: '4000' });
});

afterEach(async () => {
  await db.closeAsync();
});

const file = (over: Partial<WrittenFile> = {}): WrittenFile => ({
  uri: 'data:application/pdf;base64,JVBERi0xLjQK', name: 'Commissioning Report - 12345 - Example Tower.pdf', size: 9, ...over,
});

const completable: CommissioningPatch = {
  detection: [newDetectionRow('d1', { zone: '1', newType: 'Smoke (Photo)', qty: '6', reason: 'end-of-life', tested: 'YES' })],
  confirmations: Object.fromEntries(itemsFor(CONFIRMATION_ITEMS, ['detection'])
    .map((i) => [i.key, { answer: 'YES', note: '' }])) as Partial<Record<ConfirmationKey, Confirmation>>,
  technicianSignature: 'data:image/svg+xml;base64,AAA',
};

async function draft(over: Partial<Parameters<typeof createCommissioning>[0]> = {}) {
  const r = await createCommissioning({
    siteId: 'site-1', jobExternalId: '12345', premisesName: 'Example Tower', premisesAddress: '1 Sample Street',
    workTypes: ['detection'], testerNames: 'A. Technician', testDate: '2026-11-20', ...over,
  });
  await updateCommissioning(r.id, completable);
  return r.id;
}

async function issued(over: Partial<Parameters<typeof createCommissioning>[0]> = {}) {
  return issueCommissioning(await draft(over), { by: 'A. Technician' });
}

describe('putting the PDF on the job', () => {
  it('queues the completed report once, under its own name, and the record says which row', async () => {
    const r = await issued();
    const out = await queueCommissioningPdf(r, file());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.duplicate).toBe(false);
    expect(out.stamped).toBe(true);

    const rows = await pendingSync();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(out.queueId);
    expect(JSON.parse(rows[0]!.payload)).toMatchObject({
      jobId: '12345', filename: 'Commissioning Report - 12345 - Example Tower.pdf', mimeType: 'application/pdf',
    });
    expect(await getCommissioning(r.id)).toMatchObject({ attachedAt: out.at, attachmentQueueId: out.queueId });
  });

  it('treats a second tap as the same file, not a second copy', async () => {
    const r = await issued();
    const first = await queueCommissioningPdf(r, file());
    const second = await queueCommissioningPdf(r, file());
    expect(second).toMatchObject({ ok: true, duplicate: true });
    expect(first.ok && second.ok && second.queueId === first.queueId).toBe(true);
    expect(await pendingSync()).toHaveLength(1);
    expect(queueOutcomeWords(second, '12345').title).toBe('Already queued');
  });

  it('sends it again when asked to, after the first copy went', async () => {
    const r = await issued();
    const first = await queueCommissioningPdf(r, file());
    if (!first.ok) throw new Error('not queued');
    expect(await claimSync(first.queueId)).toBe(true);
    await markSynced(first.queueId);

    const tapped = await queueCommissioningPdf(r, file());
    expect(tapped).toMatchObject({ ok: true, duplicate: true });
    expect(queueOutcomeWords(tapped, '12345').title).toBe('Already on the job');

    const again = await queueCommissioningPdf(r, file(), { resend: true });
    expect(again).toMatchObject({ ok: true, duplicate: false });
    expect((await pendingSync()).map((row) => row.id)).toEqual([again.ok ? again.queueId : '']);
  });

  it('gives a revision a file of its own, so it never lands on top of the one the office holds', async () => {
    const r = await issued();
    await queueCommissioningPdf(r, file());
    await reviseCommissioning(r.id, 'Battery replaced after the test');
    const rev2 = await issueCommissioning(r.id);
    expect(rev2.revision).toBe(2);
    const out = await queueCommissioningPdf(rev2, file({ size: 10 }));
    expect(out).toMatchObject({ ok: true, duplicate: false });
    const names = (await pendingSync()).map((row) => (JSON.parse(row.payload) as { filename: string }).filename).sort();
    expect(names).toEqual([
      'Commissioning Report - 12345 - Example Tower - Rev 2.pdf',
      'Commissioning Report - 12345 - Example Tower.pdf',
    ]);
  });

  it('refuses a draft, a report with no job, and a file the browser could not write, with the reason', async () => {
    const id = await draft();
    const asDraft = (await getCommissioning(id))!;
    expect(await queueCommissioningPdf(asDraft, file())).toEqual({
      ok: false, why: 'The PDF goes onto the job once the report is completed.',
    });

    const noJob = await issued({ jobExternalId: undefined });
    const unlinked = await queueCommissioningPdf(noJob, file());
    expect(unlinked.ok).toBe(false);
    expect(!unlinked.ok && unlinked.why).toMatch(/not linked to a Simpro job/);

    const r = await issued();
    const printed = await queueCommissioningPdf(r, file({ printed: true, why: 'blocked by the browser' }));
    expect(printed.ok).toBe(false);
    expect(!printed.ok && printed.why).toContain('blocked by the browser');

    expect(await pendingSync()).toHaveLength(0);
    expect(queueOutcomeWords(printed, '12345').title).toBe('Not on the job');
  });
});

describe('emailing Lochie', () => {
  it('goes to the Form 72 inbox, with the PDF, and only a confirmed send is recorded', async () => {
    const r = await issued();
    mail.mockResolvedValueOnce('sent');
    // A composer that reports what it saw (iOS).
    const sent = await emailCommissioning(r, file(), { composerConfirms: true });
    expect(mail).toHaveBeenCalledTimes(1);
    const [draftMail, attachments] = mail.mock.calls[0]!;
    expect(draftMail.to).toBe(COMMISSIONING_INBOX);
    expect(COMMISSIONING_INBOX).toBe('lachlan@safeqld.com.au');
    expect(draftMail.subject).toContain('Example Tower');
    expect(draftMail.body).toContain('Simpro job 12345');
    expect(attachments).toEqual([file()]);
    expect(sent).toMatchObject({ outcome: 'sent', stamped: true });
    expect(sent.emailedAt).toBeDefined();
    expect((await getCommissioning(r.id))!.emailedAt).toBe(sent.emailedAt);
  });

  it('records nothing when Android\'s composer says "sent", which it says whether or not it went, and asks instead', async () => {
    const r = await issued();
    mail.mockResolvedValueOnce('sent');
    // The suite's react-native is Android, as the only native build is.
    const out = await emailCommissioning(r, file());
    expect(out).toMatchObject({ outcome: 'sent', unconfirmed: true });
    expect(out.emailedAt).toBeUndefined();
    expect((await getCommissioning(r.id))!.emailedAt).toBeUndefined();
    expect(emailOutcomeWords(out, file())).toMatchObject({ title: 'Did the email go?' });
    expect(emailOutcomeWords(out, file())?.body).toContain('It has gone');
    // A title that is a question is not followed by a full stop in the summary.
    expect(outcomeLine(emailOutcomeWords(out, file())!)).toMatch(/^Did the email go\? The mail app/);
    expect(outcomeLine({ title: 'Queued for the job', body: 'It goes up.' })).toBe('Queued for the job. It goes up.');
  });

  it('does not claim a draft handed to a browser mail app went', async () => {
    const r = await issued();
    mail.mockResolvedValueOnce('handed-over');
    const handed = await emailCommissioning(r, file());
    expect(handed.emailedAt).toBeUndefined();
    expect((await getCommissioning(r.id))!.emailedAt).toBeUndefined();
    expect(emailOutcomeWords(handed, file())?.body).toContain('Mark as emailed');
  });

  it('says nothing over a share sheet that is already on screen', async () => {
    const r = await issued();
    mail.mockResolvedValueOnce('offered');
    expect(emailOutcomeWords(await emailCommissioning(r, file()), file())).toBeUndefined();
  });

  it('never records a draft as emailed', async () => {
    const id = await draft();
    mail.mockResolvedValueOnce('sent');
    const out = await emailCommissioning((await getCommissioning(id))!, file());
    expect(out.emailedAt).toBeUndefined();
    expect((await getCommissioning(id))!.emailedAt).toBeUndefined();
  });
});
