import { Platform } from 'react-native';
import { nowIso } from '@/db';
import { recordCommissioningAttached, recordCommissioningEmailed } from '@/db/commissioningRepo';
import { syncEntry, type SyncEntry } from '@/db/opsRepo';
import type { CommissioningRecord } from '@/domain/commissioning';
import {
  COMMISSIONING_INBOX, commissioningAttachmentName, commissioningEmailBody, commissioningSubject,
} from '@/domain/commissioningLink';
import { attachmentContentKey } from '@/domain/outboundWork';
import type { WrittenFile } from '@/export/files';
import { sendMail, type MailOutcome } from '@/export/mail';
import { queueJobAttachment } from '@/simpro/sync';

/**
 * A completed commissioning report, sent where it goes: the PDF onto the
 * Simpro job through the outbound queue, and an email to Lochie with it
 * attached.
 *
 * This is Form 72's "Attach PDF to job" and "Email to the office" taken out of
 * the screen, so the rules can be tested against the real queue rather than
 * read off a component. The screen builds the PDF once and hands the file to
 * both, so the copy on the job and the copy in Lochie's inbox are one file.
 *
 * Queued, never sent from here: the phone may be in a plant room with no
 * signal, and the queue carries the file when there is some. The record notes
 * when it was queued and which queue row carries it, because "the office has
 * it" and "I think I sent it" are different states and only the queue row can
 * tell them apart afterwards.
 */

export type QueueOutcome =
  | {
    ok: true;
    queueId: string;
    at: string;
    /** The same file was already on the queue for this job (a double tap). */
    duplicate: boolean;
    /** What became of the earlier copy, where it was a duplicate. */
    prior?: SyncEntry | null;
    /** False where the file queued but the record could not write that down. */
    stamped: boolean;
  }
  | { ok: false; why: string };

/** Puts the issued PDF on the job's attachments, by way of the queue. */
export async function queueCommissioningPdf(
  record: CommissioningRecord,
  file: WrittenFile,
  opts: { resend?: boolean } = {},
): Promise<QueueOutcome> {
  const jobId = record.jobExternalId?.trim();
  if (!jobId) {
    return { ok: false, why: 'The report is not linked to a Simpro job. Link the job and the PDF goes onto it.' };
  }
  /*
   * Only a completed revision goes onto the job. A draft carries the
   * outstanding list on its first page and would sit on the job beside the
   * record that follows it, with nothing to tell the office which is which.
   */
  if (record.status !== 'issued') {
    return { ok: false, why: 'The PDF goes onto the job once the report is completed.' };
  }
  if (file.printed) {
    return {
      ok: false,
      why: `This browser could not build the PDF file${file.why ? ` (${file.why})` : ''}, so nothing was queued `
        + 'onto the job. Try again from Safari rather than the home-screen app, or from a computer.',
    };
  }

  const filename = commissioningAttachmentName(record);
  const row = await queueJobAttachment({
    jobId,
    localUri: file.uri,
    filename,
    mimeType: 'application/pdf',
    subject: commissioningSubject(record),
    sizeBytes: file.size,
    key: attachmentContentKey({ jobId, filename, sizeBytes: file.size }),
  }, { resend: !!opts.resend });

  /*
   * The stamp is its own step: the file is on the queue whatever happens next,
   * so a stamp that fails is reported as that, not as "not attached" — which
   * would send the technician to tap again and be told "already queued".
   */
  const at = nowIso();
  let stamped = true;
  try {
    await recordCommissioningAttached(record.id, at, row.id);
  } catch {
    stamped = false;
  }
  let prior: SyncEntry | null | undefined;
  if (row.duplicate) {
    try { prior = await syncEntry(row.id); } catch { prior = null; }
  }
  return { ok: true, queueId: row.id, at, duplicate: row.duplicate, prior, stamped };
}

/** The alert after a queue, worded by what became of the copy (Form 72's words, for a report). */
export function queueOutcomeWords(outcome: QueueOutcome, jobId: string | undefined): { title: string; body: string } {
  if (!outcome.ok) return { title: 'Not on the job', body: outcome.why };
  if (outcome.duplicate) {
    if (outcome.prior?.status === 'sent') {
      return {
        title: 'Already on the job',
        body: `The same PDF already went up to job ${jobId}. Tap "Queue the PDF again" to send it once more.`,
      };
    }
    if (outcome.prior?.status === 'unknown') {
      return { title: 'Sent, not confirmed', body: `The same PDF was sent to job ${jobId} and no reply came back. Check Waiting to send.` };
    }
    return { title: 'Already queued', body: `The same PDF is already waiting to go to job ${jobId}.` };
  }
  return {
    title: outcome.stamped ? 'Queued for the job' : 'Queued, but the report could not record it',
    body: `The PDF is on Waiting to send for job ${jobId}. It goes up with the next sync and shows on the job's `
      + `attachments in Simpro.${outcome.stamped ? '' : ' The report could not write that down, so it may say otherwise after a reload.'}`,
  };
}

export interface EmailOutcome {
  outcome: MailOutcome;
  /** Set where the mail app said it went and the record now says so. */
  emailedAt?: string;
  /** False where it went and the record could not write that down. */
  stamped: boolean;
  /**
   * The composer answered "sent" on a phone whose composer always does
   * (Android: see export/mail.ts). Nothing is recorded; the technician is
   * asked whether it went.
   */
  unconfirmed?: boolean;
}

/**
 * Opens the email to Lochie with the PDF on it.
 *
 * Only a send the mail app confirms is recorded. A draft handed to a browser's
 * mail app, or a share sheet, cannot report back, so the screen offers "Mark as
 * emailed" for those instead of claiming it went. Nor can Android's composer:
 * it answers "sent" whether the technician sent the email or backed out of
 * Gmail, and the timesheet can live with that (Mark submitted is in front of
 * the person either way) where this cannot — a report stamped "Emailed" drops
 * out of Still to send, and Lochie never hears of it. So on Android "sent" is
 * an email opened, and the technician says whether it went.
 *
 * `composerConfirms` is whether this phone's composer reports a send it saw:
 * iOS only. Passed by tests; the screen leaves it to the platform.
 */
export async function emailCommissioning(
  record: CommissioningRecord,
  file: WrittenFile,
  opts: { composerConfirms?: boolean } = {},
): Promise<EmailOutcome> {
  const outcome = await sendMail({
    to: COMMISSIONING_INBOX,
    subject: commissioningSubject(record),
    body: commissioningEmailBody(record),
  }, [file]);
  if (outcome !== 'sent' || record.status !== 'issued') return { outcome, stamped: true };
  if (!(opts.composerConfirms ?? Platform.OS === 'ios')) return { outcome, stamped: true, unconfirmed: true };
  const at = nowIso();
  try {
    await recordCommissioningEmailed(record.id, at);
    return { outcome, emailedAt: at, stamped: true };
  } catch {
    return { outcome, emailedAt: at, stamped: false };
  }
}

/** The alert after the email, or undefined where the share sheet is already on screen and says it. */
/**
 * A title and its body as one paragraph of the summary after Complete. A
 * title that is already a sentence ("Did the email go?") gets no full stop
 * after it.
 */
export function outcomeLine(words: { title: string; body: string }): string {
  return `${words.title}${/[.?!]$/.test(words.title) ? '' : '.'} ${words.body}`;
}

export function emailOutcomeWords(result: EmailOutcome, file: WrittenFile): { title: string; body: string } | undefined {
  switch (result.outcome) {
    case 'sent':
      if (result.unconfirmed) {
        return {
          title: 'Did the email go?',
          body: `The mail app cannot tell this app whether you sent it. Once the email to ${COMMISSIONING_INBOX} `
            + 'has gone with the PDF on it, tap It has gone.',
        };
      }
      return {
        title: 'Emailed',
        body: `On its way to ${COMMISSIONING_INBOX}.${result.stamped ? '' : ' The report could not record it; tap Mark as emailed.'}`,
      };
    case 'offered':
      return undefined;
    case 'handed-over':
      return {
        title: 'Draft opened — attach the PDF',
        body: file.printed
          ? `An email to ${COMMISSIONING_INBOX} is open. Save the PDF from the print dialogue and attach it before sending, then tap Mark as emailed.`
          : `An email to ${COMMISSIONING_INBOX} is open and ${file.name} has downloaded. Attach it, send it, then tap Mark as emailed.`,
      };
    case 'no-mail-app':
      return {
        title: 'No mail app set up',
        body: `This phone has no email account configured. The report goes to ${COMMISSIONING_INBOX}; share the PDF from wherever you can, then tap Mark as emailed.`,
      };
    default:
      return { title: 'Not emailed', body: 'The email was not sent. Tap Email Lochie to try again.' };
  }
}
