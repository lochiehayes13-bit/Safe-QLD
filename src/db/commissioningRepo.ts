import { getDb, newId, nowIso } from '@/db';
import {
  canDeleteCommissioning, emptyBattery, emptyCommissioning, emptyEwis, emptyFipLoad, emptyPanel, issuedRefusal,
  WORK_TYPES,
  type CommissioningPhoto, type CommissioningRecord, type CommissioningStatus, type Confirmation, type ConfirmationKey,
  type DetectionRow, type EquipmentKey, type EwisDetails, type FipLoad, type IssueEvent, type NewCommissioning,
  type CommissioningZoneRow, type PanelDetails, type WorkType, type YesNo,
} from '@/domain/commissioning';
import { blockingText, canComplete } from '@/domain/commissioningCheck';
import { SITE_SEARCH_COLUMNS, type SiteSearchColumn } from '@/domain/siteSearch';

/**
 * Storing commissioning reports.
 *
 * The rules about what may be completed live in domain/commissioningCheck.ts,
 * and this layer refuses to write anything those rules refuse, in the same
 * words the screen uses — a repository that quietly marked a report complete
 * with its battery sizing unacknowledged would make the check decorative.
 *
 * A completed report is not edited in place. It has gone onto the job and to
 * Lochie, so the copy the office holds and the copy on the phone have to say
 * the same thing; a change goes out as a new revision (reviseCommissioning),
 * and the revision before it is kept in the history with when it was sent.
 * That is enforced here rather than in the screen, because the screen is not
 * the only caller.
 *
 * The sections are JSON and read back through guards, as Form 72's are: a
 * part that cannot be parsed comes back as its empty shape with the failure
 * logged, so one corrupt column costs that part rather than the whole report.
 */

interface CommissioningRow {
  id: string;
  siteId: string | null;
  jobExternalId: string | null;
  jobLocalId: string | null;
  jobTitle: string | null;
  premisesName: string;
  premisesAddress: string;
  clientName: string;
  clientContact: string;
  workTypes: string;
  workTypesFrom: string | null;
  worksNote: string;
  panel: string;
  detection: string;
  zoneResults: string;
  fipLoad: string;
  ewis: string;
  equipment: string;
  confirmations: string;
  photos: string;
  testerNames: string;
  testDate: string | null;
  technicianSignature: string;
  clientRepName: string;
  clientSignature: string;
  status: string;
  revision: number;
  revisionReason: string | null;
  issuedAt: string | null;
  issueHistory: string;
  attachedAt: string | null;
  attachmentQueueId: string | null;
  emailedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const MISSING = 'That commissioning report no longer exists.';

function readStatus(v: string): CommissioningStatus {
  if (v === 'draft' || v === 'issued') return v;
  throw new Error(`A commissioning report has an unrecognised status "${v}".`);
}

function parse(raw: string | null, what: string): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    console.warn(`Commissioning ${what} could not be read and has been treated as not recorded.`);
    return undefined;
  }
}

/** An object part over its empty shape, so a field added since it was written reads as blank. */
function readObject<T extends object>(raw: string | null, empty: T, what: string): T {
  const parsed = parse(raw, what);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
  return { ...empty, ...(parsed as Partial<T>) };
}

function readArray<T>(raw: string | null, what: string): T[] {
  const parsed = parse(raw, what);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

const arrayOr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

const KNOWN_WORK = new Set<string>(WORK_TYPES.map((w) => w.key));

/** Known work types, once each, in the order given. */
function cleanWorkTypes(v: readonly unknown[]): WorkType[] {
  const out: WorkType[] = [];
  for (const w of v) if (typeof w === 'string' && KNOWN_WORK.has(w) && !out.includes(w as WorkType)) out.push(w as WorkType);
  return out;
}

function toRecord(r: CommissioningRow): CommissioningRecord {
  const fipLoad = readObject<FipLoad>(r.fipLoad, emptyFipLoad(), 'FIP load');
  const ewis = readObject<EwisDetails>(r.ewis, emptyEwis(), 'EWIS');
  return {
    id: r.id,
    siteId: r.siteId ?? undefined,
    jobExternalId: r.jobExternalId || undefined,
    jobLocalId: r.jobLocalId || undefined,
    jobTitle: r.jobTitle || undefined,
    premisesName: r.premisesName,
    premisesAddress: r.premisesAddress,
    clientName: r.clientName,
    clientContact: r.clientContact,
    workTypes: cleanWorkTypes(readArray<unknown>(r.workTypes, 'work types')),
    workTypesFrom: r.workTypesFrom || undefined,
    worksNote: r.worksNote,
    panel: readObject<PanelDetails>(r.panel, emptyPanel(), 'panel'),
    detection: readArray<DetectionRow>(r.detection, 'detection rows'),
    zoneResults: readArray<CommissioningZoneRow>(r.zoneResults, 'zone test results'),
    // The arrays inside a part are taken whole rather than merged with the
    // empty shape's, which would leave a deleted row behind.
    fipLoad: { ...fipLoad, loads: arrayOr(fipLoad.loads) },
    ewis: {
      ...ewis,
      amplifiers: arrayOr(ewis.amplifiers),
      circuits: arrayOr(ewis.circuits),
      battery: { ...emptyBattery(), ...(ewis.battery && typeof ewis.battery === 'object' ? ewis.battery : {}) },
    },
    equipment: readObject<Partial<Record<EquipmentKey, YesNo>>>(r.equipment, {}, 'equipment'),
    confirmations: readObject<Partial<Record<ConfirmationKey, Confirmation>>>(r.confirmations, {}, 'confirmations'),
    photos: readArray<CommissioningPhoto>(r.photos, 'photos'),
    testerNames: r.testerNames,
    testDate: r.testDate ?? undefined,
    technicianSignature: r.technicianSignature,
    clientRepName: r.clientRepName,
    clientSignature: r.clientSignature,
    status: readStatus(r.status),
    revision: Number.isFinite(Number(r.revision)) ? Number(r.revision) : 0,
    revisionReason: r.revisionReason || undefined,
    issuedAt: r.issuedAt ?? undefined,
    issueHistory: readArray<IssueEvent>(r.issueHistory, 'issue history'),
    attachedAt: r.attachedAt ?? undefined,
    attachmentQueueId: r.attachmentQueueId ?? undefined,
    emailedAt: r.emailedAt ?? undefined,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** Starts a draft. Whatever the caller knows (commissioningFromJob) is laid over the blank record. */
export async function createCommissioning(input: NewCommissioning): Promise<CommissioningRecord> {
  const at = nowIso();
  const record = emptyCommissioning({ ...input, workTypes: cleanWorkTypes(input.workTypes ?? []), id: newId(), now: at });
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO commissioning
       (id, siteId, jobExternalId, jobLocalId, jobTitle, premisesName, premisesAddress, clientName, clientContact,
        workTypes, workTypesFrom, worksNote, panel, detection, zoneResults, fipLoad, ewis, equipment, confirmations,
        photos, testerNames, testDate, technicianSignature, clientRepName, clientSignature, status, revision,
        revisionReason, issuedAt, issueHistory, attachedAt, attachmentQueueId, emailedAt, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      record.id, record.siteId ?? null, record.jobExternalId?.trim() || null, record.jobLocalId ?? null,
      record.jobTitle ?? null, record.premisesName, record.premisesAddress, record.clientName, record.clientContact,
      JSON.stringify(record.workTypes), record.workTypesFrom ?? null, record.worksNote,
      JSON.stringify(record.panel), JSON.stringify(record.detection), JSON.stringify(record.zoneResults),
      JSON.stringify(record.fipLoad), JSON.stringify(record.ewis), JSON.stringify(record.equipment),
      JSON.stringify(record.confirmations), JSON.stringify(record.photos),
      record.testerNames, record.testDate ?? null, record.technicianSignature, record.clientRepName,
      record.clientSignature, record.status, record.revision, null, null, JSON.stringify(record.issueHistory),
      null, null, null, record.createdAt, record.updatedAt,
    ],
  );
  return record;
}

export async function getCommissioning(id: string): Promise<CommissioningRecord | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<CommissioningRow>('SELECT * FROM commissioning WHERE id = ?', [id]);
  return row ? toRecord(row) : null;
}

/**
 * The report a job card opens: the newest for the job's Simpro number, else
 * the newest for its local id (a job raised on the phone has no number yet).
 */
export async function findCommissioningForJob(job: { externalId?: string; localId?: string }): Promise<CommissioningRecord | null> {
  const db = await getDb();
  const external = job.externalId?.trim();
  if (external) {
    const row = await db.getFirstAsync<CommissioningRow>(
      'SELECT * FROM commissioning WHERE jobExternalId = ? ORDER BY createdAt DESC LIMIT 1', [external],
    );
    if (row) return toRecord(row);
  }
  const local = job.localId?.trim();
  if (local) {
    const row = await db.getFirstAsync<CommissioningRow>(
      'SELECT * FROM commissioning WHERE jobLocalId = ? ORDER BY createdAt DESC LIMIT 1', [local],
    );
    if (row) return toRecord(row);
  }
  return null;
}

/** A site's reports, newest test first. */
export async function listCommissioningForSite(siteId: string): Promise<CommissioningRecord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<CommissioningRow>(
    'SELECT * FROM commissioning WHERE siteId = ? ORDER BY testDate DESC, createdAt DESC', [siteId],
  );
  return rows.map(toRecord);
}

/** The building as the site record holds it now: the site search's own columns, for the list's search box. */
export type CommissioningSiteNow = Partial<Record<SiteSearchColumn, string>>;

/**
 * A report as the list holds it: everything but the bytes.
 *
 * Its photos are the slots and ids only (no path, no caption) and its
 * signatures say only whether there is one. That is all a list card reads —
 * which suggested photos are taken, whether it is signed — and on the browser
 * build a photo is a data URI inside the row, so a list that read them all
 * would parse every photograph on the phone each time it opened. Open the
 * report by id (getCommissioning) for the rest.
 */
export interface CommissioningToFollowUp extends CommissioningRecord {
  /** Absent where the report has no site, or the site is no longer on the phone. */
  siteNow?: CommissioningSiteNow;
}

/** Stands in for a signature on a list row: there is one, and the list does not need to see it. */
export const LIST_SIGNED = 'signed';

/** Every column of the report except the photo bytes and the signature images, which come back light. */
const LIST_COLUMNS = [
  'id', 'siteId', 'jobExternalId', 'jobLocalId', 'jobTitle', 'premisesName', 'premisesAddress', 'clientName',
  'clientContact', 'workTypes', 'workTypesFrom', 'worksNote', 'panel', 'detection', 'zoneResults', 'fipLoad', 'ewis',
  'equipment', 'confirmations', 'testerNames', 'testDate', 'clientRepName', 'status', 'revision', 'revisionReason',
  'issuedAt', 'issueHistory', 'attachedAt', 'attachmentQueueId', 'emailedAt', 'createdAt', 'updatedAt',
].map((col) => `c.${col}`).join(', ')
  + ", CASE WHEN json_valid(c.photos) THEN (SELECT json_group_array(json_object('id', json_extract(p.value, '$.id'), "
  + "'slot', json_extract(p.value, '$.slot'), 'path', '', 'caption', '', 'takenAt', '')) FROM json_each(c.photos) p) "
  + "ELSE '[]' END AS photos"
  + `, CASE WHEN c.technicianSignature <> '' THEN '${LIST_SIGNED}' ELSE '' END AS technicianSignature`
  + `, CASE WHEN c.clientSignature <> '' THEN '${LIST_SIGNED}' ELSE '' END AS clientSignature`;

type FollowUpRow = CommissioningRow & { nowSiteId: string | null } & { [K in SiteSearchColumn as `now_${K}`]: string | null };

/**
 * Every report on the phone, in the order the list works through them.
 *
 * Drafts first, the one touched last at the top. Then completed reports not
 * yet both on the job and emailed, oldest test first, because those are the
 * ones the office is waiting on. Then everything settled, newest first. The
 * grouping is in the query so the screen draws rows in the order they arrive.
 */
export async function listCommissioning(): Promise<CommissioningToFollowUp[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<FollowUpRow>(
    `SELECT ${LIST_COLUMNS}, s.id AS nowSiteId, ${SITE_SEARCH_COLUMNS.map((col) => `s.${col} AS now_${col}`).join(', ')}
     FROM commissioning c LEFT JOIN site s ON s.id = c.siteId
     ORDER BY
       CASE WHEN c.status = 'draft' THEN 0 WHEN c.attachedAt IS NULL OR c.emailedAt IS NULL THEN 1 ELSE 2 END,
       CASE WHEN c.status = 'draft' THEN c.updatedAt END DESC,
       CASE WHEN c.status <> 'draft' AND (c.attachedAt IS NULL OR c.emailedAt IS NULL) THEN c.testDate END ASC,
       c.testDate DESC,
       c.createdAt DESC`,
  );
  return rows.map((r) => {
    const record: CommissioningToFollowUp = toRecord(r);
    if (r.nowSiteId) {
      const siteNow: CommissioningSiteNow = {};
      for (const col of SITE_SEARCH_COLUMNS) {
        const v = r[`now_${col}`];
        if (v) siteNow[col] = v;
      }
      record.siteNow = siteNow;
    }
    return record;
  });
}

/** Drafts on the phone, for the Work hub's badge. */
export async function commissioningDraftCount(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM commissioning WHERE status = 'draft'");
  return row?.n ?? 0;
}

/**
 * Panel and ECP makes typed on recent reports, newest first, for the make
 * chips: what this phone's technicians actually fit, beside the catalogue's.
 */
export async function recentPanelMakes(limit = 40): Promise<string[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ panel: string; ewis: string }>(
    // rowid last: two reports saved in the same millisecond still come back in a fixed order.
    'SELECT panel, ewis FROM commissioning ORDER BY updatedAt DESC, rowid DESC LIMIT ?', [limit],
  );
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const panel = readObject<PanelDetails>(row.panel, emptyPanel(), 'panel');
    const ewis = readObject<EwisDetails>(row.ewis, emptyEwis(), 'EWIS');
    for (const make of [panel.newMake, panel.oldMake, ewis.ecpMake]) {
      const m = typeof make === 'string' ? make.trim() : '';
      if (!m || seen.has(m.toLowerCase())) continue;
      seen.add(m.toLowerCase());
      out.push(m);
    }
  }
  return out;
}

/**
 * What a screen may change on a draft.
 *
 * The status, the revision and its history, and the sent state are not on it:
 * each is the record of an event and has one way in (issue, revise, attach,
 * email), and the job has its own (linkCommissioningJob), because changing it
 * says something about where the PDF went.
 */
export type CommissioningPatch = Partial<Omit<
  CommissioningRecord,
  'id' | 'createdAt' | 'updatedAt' | 'status' | 'revision' | 'revisionReason' | 'issuedAt' | 'issueHistory'
  | 'attachedAt' | 'attachmentQueueId' | 'emailedAt' | 'jobExternalId' | 'jobLocalId' | 'jobTitle'
>>;

const TEXT_FIELDS = [
  'premisesName', 'premisesAddress', 'clientName', 'clientContact', 'worksNote', 'testerNames',
  'technicianSignature', 'clientRepName', 'clientSignature',
] as const;

const JSON_FIELDS = [
  'panel', 'detection', 'zoneResults', 'fipLoad', 'ewis', 'equipment', 'confirmations', 'photos',
] as const;

/**
 * Edits a draft.
 *
 * Only the fields present in the patch are written, so two parts of the
 * screen saving at once cannot overwrite each other with a stale copy. The
 * test date, the site and the guess line can be cleared, so they are tested
 * with `in` — a cleared date patches undefined, and skipping undefined would
 * leave the old date in the row while the screen showed it gone (Form 72's
 * lesson).
 */
export async function updateCommissioning(id: string, patch: CommissioningPatch): Promise<void> {
  const existing = await getCommissioning(id);
  if (!existing) throw new Error(MISSING);
  if (existing.status === 'issued') throw new Error(issuedRefusal(existing.revision));

  const fields: string[] = [];
  const values: (string | number | null)[] = [];
  const put = (col: string, value: string | number | null): void => {
    fields.push(`${col} = ?`);
    values.push(value);
  };

  for (const key of TEXT_FIELDS) {
    const v = patch[key];
    if (v !== undefined) put(key, v ?? '');
  }
  for (const key of JSON_FIELDS) {
    const v = patch[key];
    if (v !== undefined) put(key, JSON.stringify(v));
  }
  if (patch.workTypes !== undefined) put('workTypes', JSON.stringify(cleanWorkTypes(patch.workTypes)));
  if ('workTypesFrom' in patch) put('workTypesFrom', patch.workTypesFrom?.trim() || null);
  if ('testDate' in patch) put('testDate', patch.testDate || null);
  if ('siteId' in patch) put('siteId', patch.siteId || null);

  if (!fields.length) return;
  put('updatedAt', nowIso());
  const db = await getDb();
  await db.runAsync(`UPDATE commissioning SET ${fields.join(', ')} WHERE id = ?`, [...values, id]);
}

/**
 * Completes a draft as its next revision, or refuses and says every reason.
 *
 * Every blocking reason rather than the first: a technician told about one
 * thing, who fixes it and is then told about the next, stops trusting the app.
 * Already completed is not an error — a double tap returns the record.
 */
export async function issueCommissioning(id: string, opts: { at?: string; by?: string } = {}): Promise<CommissioningRecord> {
  const r = await getCommissioning(id);
  if (!r) throw new Error(MISSING);
  if (r.status === 'issued') return r;
  if (!canComplete(r)) throw new Error(`This report cannot be completed yet:\n\n${blockingText(r)}`);

  const issuedAt = opts.at ?? nowIso();
  const revision = r.revision + 1;
  const event: IssueEvent = {
    revision,
    issuedAt,
    ...(opts.by?.trim() ? { issuedBy: opts.by.trim() } : {}),
    ...(r.revisionReason?.trim() ? { reason: r.revisionReason.trim() } : {}),
  };
  const issueHistory = [...r.issueHistory.filter((h) => h.revision !== revision), event];
  const db = await getDb();
  await db.runAsync(
    `UPDATE commissioning SET status = ?, revision = ?, issuedAt = ?, issueHistory = ?, revisionReason = NULL,
       updatedAt = ? WHERE id = ?`,
    ['issued', revision, issuedAt, JSON.stringify(issueHistory), issuedAt, id],
  );
  return { ...r, status: 'issued', revision, issuedAt, issueHistory, revisionReason: undefined, updatedAt: issuedAt };
}

/**
 * Reopens a completed report as the next revision's draft.
 *
 * The reason is required: it goes out with the new revision, and "why does
 * the office have two of these" is the first thing anybody asks. The
 * revision that went keeps its sent state in the history; the record's own
 * sent state is cleared, because it described that revision and not this one.
 */
export async function reviseCommissioning(id: string, reason: string, at?: string): Promise<CommissioningRecord> {
  const r = await getCommissioning(id);
  if (!r) throw new Error(MISSING);
  if (r.status !== 'issued') throw new Error('Only a completed report can be revised. This one is still a draft — edit it as it is.');
  const why = reason.trim();
  if (!why) throw new Error('Say why the report is being revised. The reason goes out with the new revision.');

  const revisedAt = at ?? nowIso();
  const issueHistory = r.issueHistory.map((h) => (h.revision === r.revision
    ? {
      ...h,
      ...(r.attachedAt ? { attachedAt: r.attachedAt } : {}),
      ...(r.emailedAt ? { emailedAt: r.emailedAt } : {}),
      revisedAt,
    }
    : h));
  const db = await getDb();
  await db.runAsync(
    `UPDATE commissioning SET status = ?, revisionReason = ?, issuedAt = NULL, attachedAt = NULL,
       attachmentQueueId = NULL, emailedAt = NULL, issueHistory = ?, updatedAt = ? WHERE id = ?`,
    ['draft', why, JSON.stringify(issueHistory), revisedAt, id],
  );
  return {
    ...r, status: 'draft', revisionReason: why, issuedAt: undefined, attachedAt: undefined,
    attachmentQueueId: undefined, emailedAt: undefined, issueHistory, updatedAt: revisedAt,
  };
}

async function issuedOrRefuse(id: string, what: string): Promise<CommissioningRecord> {
  const r = await getCommissioning(id);
  if (!r) throw new Error(MISSING);
  if (r.status !== 'issued') throw new Error(`Only a completed report ${what}. Complete this one first.`);
  return r;
}

/** The current revision's PDF has been queued onto the job, on this queue row. Filing, not editing. */
export async function recordCommissioningAttached(id: string, at: string = nowIso(), queueId?: string): Promise<void> {
  await issuedOrRefuse(id, 'goes onto the job');
  const db = await getDb();
  await db.runAsync(
    'UPDATE commissioning SET attachedAt = ?, attachmentQueueId = ?, updatedAt = ? WHERE id = ?',
    [at, queueId ?? null, nowIso(), id],
  );
}

/** The current revision has been emailed to Lochie. */
export async function recordCommissioningEmailed(id: string, at: string = nowIso()): Promise<void> {
  await issuedOrRefuse(id, 'is emailed');
  const db = await getDb();
  await db.runAsync('UPDATE commissioning SET emailedAt = ?, updatedAt = ? WHERE id = ?', [at, nowIso(), id]);
}

/** What became of the PDF queued for the job the report was filed against before. */
export interface JobRelink {
  /** The job it was on before, where there was one and it changed. */
  previousJob?: string;
  /** Its queued PDF had not gone, and has been taken off the queue. */
  withdrawn: boolean;
  /** Its queued PDF is going or has gone (or may have), so the old job may hold it. */
  previousJobMayHaveIt: boolean;
  /** The email to Lochie named the old job, so it no longer counts as sent. */
  emailCleared: boolean;
}

/**
 * Names, changes or clears the job.
 *
 * Allowed on a completed report: which job it is filed against is filing,
 * and a report completed without a job is the one that most needs one. A new
 * job clears the attached state, because "on the job" was a statement about
 * the job it was queued for.
 *
 * And the copy queued for that job is taken back while it still can be. A
 * report linked to the wrong job by a typo, completed in a plant room with no
 * signal, has its PDF waiting on the queue for somebody else's job; left
 * there, the next sync files this client's premises, contact and signatures
 * on another customer's job. A row that has gone, or is going, cannot be
 * taken back, and the caller is told so it can say where the stray copy is.
 * The email to Lochie named the old job too, so a change away from a job
 * clears it; a job named for the first time does not, because the email said
 * "no job linked" and was true.
 */
export async function linkCommissioningJob(
  id: string,
  job: { externalId?: string; localId?: string; title?: string } | null,
): Promise<JobRelink> {
  const r = await getCommissioning(id);
  if (!r) throw new Error(MISSING);
  const externalId = job?.externalId?.trim() || null;
  const previous = r.jobExternalId?.trim() || null;
  const sameJob = externalId === previous;
  const out: JobRelink = { withdrawn: false, previousJobMayHaveIt: false, emailCleared: false };
  const db = await getDb();
  if (!sameJob && previous) {
    out.previousJob = previous;
    if (r.attachmentQueueId) {
      const gone = await db.runAsync(
        "DELETE FROM sync_queue WHERE id = ? AND status IN ('pending', 'failed')", [r.attachmentQueueId],
      );
      if (gone.changes > 0) {
        out.withdrawn = true;
      } else {
        const row = await db.getFirstAsync<{ status: string }>('SELECT status FROM sync_queue WHERE id = ?', [r.attachmentQueueId]);
        out.previousJobMayHaveIt = !!row;
      }
    }
    out.emailCleared = r.status === 'issued' && !!r.emailedAt;
  }
  await db.runAsync(
    `UPDATE commissioning SET jobExternalId = ?, jobLocalId = ?, jobTitle = ?, updatedAt = ?${
      sameJob ? '' : ', attachedAt = NULL, attachmentQueueId = NULL'}${out.emailCleared ? ', emailedAt = NULL' : ''} WHERE id = ?`,
    [externalId, job?.localId?.trim() || null, job?.title?.trim() || null, nowIso(), id],
  );
  return out;
}

/**
 * Deletes a draft that has never been completed.
 *
 * Anything completed has gone to the office as the record of the works, and a
 * delete button that removes it is tidying away the evidence.
 */
export async function deleteCommissioning(id: string): Promise<void> {
  const r = await getCommissioning(id);
  if (!r) return;
  if (!canDeleteCommissioning(r)) {
    throw new Error('A report that has been completed cannot be deleted: it has gone to the office as the record of '
      + 'the works. Revise it instead.');
  }
  const db = await getDb();
  await db.runAsync('DELETE FROM commissioning WHERE id = ?', [id]);
}
