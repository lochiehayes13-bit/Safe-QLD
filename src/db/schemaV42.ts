/**
 * Schema v42 — commissioning reports for service works: a fire indicator
 * panel replaced or newly installed, detectors replaced, an EWIS or OWS
 * replaced or added.
 *
 * The sections — the panel, the detection rows, the zone table, the two load
 * sizings, the checklists, the photos — are stored as JSON, one column each.
 * They are only ever read and written whole, as a part of the report, and
 * never queried across: the same judgement as Form 72 (schemaForm72.ts). What
 * the office asks of a record — which job, which site, whether it has been
 * completed, whether its PDF reached the job and Lochie — is a column, and the
 * ones the lists search are indexed.
 *
 * siteId is nullable, and SET NULL rather than CASCADE on delete. A job card
 * can start a report for a job whose site is not on the phone, and a report
 * that has gone to the office is a record of work done: removing a site from
 * the phone must not take it with it.
 *
 * Both job ids are kept. A job made on the phone has no Simpro number until
 * the office raises it, and the job card still has to find its report.
 *
 * revision and issueHistory exist because a completed report that is changed
 * goes out again as a revision rather than silently replacing the one the
 * office already filed. attachmentQueueId is here from the start — the lesson
 * of v39, where a Form 72 could say "On the job" about an upload that never
 * went because it had no way to look at the queue row.
 *
 * No price, cost or margin columns: none of those belong on a technician's
 * commissioning record.
 */
export const MIGRATION_V42 = `
CREATE TABLE IF NOT EXISTS commissioning (
  id                  TEXT PRIMARY KEY NOT NULL,
  siteId              TEXT REFERENCES site(id) ON DELETE SET NULL,
  jobExternalId       TEXT,
  jobLocalId          TEXT,
  jobTitle            TEXT,
  premisesName        TEXT NOT NULL DEFAULT '',
  premisesAddress     TEXT NOT NULL DEFAULT '',
  clientName          TEXT NOT NULL DEFAULT '',
  clientContact       TEXT NOT NULL DEFAULT '',
  workTypes           TEXT NOT NULL DEFAULT '[]',
  workTypesFrom       TEXT,
  worksNote           TEXT NOT NULL DEFAULT '',
  panel               TEXT NOT NULL DEFAULT '{}',
  detection           TEXT NOT NULL DEFAULT '[]',
  zoneResults         TEXT NOT NULL DEFAULT '[]',
  fipLoad             TEXT NOT NULL DEFAULT '{}',
  ewis                TEXT NOT NULL DEFAULT '{}',
  equipment           TEXT NOT NULL DEFAULT '{}',
  confirmations       TEXT NOT NULL DEFAULT '{}',
  photos              TEXT NOT NULL DEFAULT '[]',
  testerNames         TEXT NOT NULL DEFAULT '',
  testDate            TEXT,
  technicianSignature TEXT NOT NULL DEFAULT '',
  clientRepName       TEXT NOT NULL DEFAULT '',
  clientSignature     TEXT NOT NULL DEFAULT '',
  /* draft | issued. Only an issued revision has gone to the office. */
  status              TEXT NOT NULL DEFAULT 'draft',
  /* 0 until first completed; the completed revision's number after. */
  revision            INTEGER NOT NULL DEFAULT 0,
  revisionReason      TEXT,
  issuedAt            TEXT,
  issueHistory        TEXT NOT NULL DEFAULT '[]',
  attachedAt          TEXT,
  attachmentQueueId   TEXT,
  emailedAt           TEXT,
  createdAt           TEXT NOT NULL,
  updatedAt           TEXT NOT NULL
);
/* The job card's question: does this job have a report? */
CREATE INDEX IF NOT EXISTS idx_commissioning_job ON commissioning(jobExternalId);
CREATE INDEX IF NOT EXISTS idx_commissioning_job_local ON commissioning(jobLocalId);
/* A site's reports, newest test first. */
CREATE INDEX IF NOT EXISTS idx_commissioning_site ON commissioning(siteId, testDate);
/* The drafts badge on the Work hub, and the list's grouping. */
CREATE INDEX IF NOT EXISTS idx_commissioning_status ON commissioning(status, updatedAt);
`;
