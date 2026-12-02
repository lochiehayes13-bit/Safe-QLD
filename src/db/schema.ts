/**
 * SQLite schema for Safe QLD.
 *
 * Migrations are append-only: add a new entry, never edit an existing one, so
 * an app already installed on a tech's phone upgrades cleanly.
 */

import {
  MIGRATION_V3, MIGRATION_V4, MIGRATION_V5, MIGRATION_V6, MIGRATION_V7, MIGRATION_V8, MIGRATION_V9,
} from './schemaV3';
import { MIGRATION_V10 } from './schemaQuote';
import { MIGRATION_V11 } from './schemaLibrary';
import { MIGRATION_V12 } from './schemaForm72';
import { MIGRATION_V13 } from './schemaOutbound';
import { MIGRATION_V14 } from './schemaSimpro';
import { MIGRATION_V15 } from './schemaGeocode';
import { MIGRATION_V16 } from './schemaEmployees';
import { MIGRATION_V17 } from './schemaV17';
import { MIGRATION_V18 } from './schemaMirror';
import { MIGRATION_V19 } from './schemaForms';
import { MIGRATION_V20 } from './schemaSite';
import { MIGRATION_V21 } from './schemaScale';
import { MIGRATION_V22 } from './schemaNeeds';
import { MIGRATION_V23 } from './schemaV23';
import { MIGRATION_V24 } from './schemaV24';
import { MIGRATION_V25 } from './schemaV25';
import { MIGRATION_V26 } from './schemaV26';
import { MIGRATION_V27 } from './schemaV27';
import { MIGRATION_V28 } from './schemaV28';
import { MIGRATION_V29 } from './schemaV29';
import { MIGRATION_V30 } from './schemaV30';
import { MIGRATION_V31 } from './schemaV31';
import { MIGRATION_V32 } from './schemaV32';
import { MIGRATION_V33 } from './schemaV33';
import { MIGRATION_V34 } from './schemaV34';
import { MIGRATION_V35 } from './schemaV35';
import { MIGRATION_V36 } from './schemaV36';
import { MIGRATION_V37 } from './schemaV37';
import { MIGRATION_V38 } from './schemaV38';
import { MIGRATION_V39 } from './schemaV39';
import { MIGRATION_V40 } from './schemaV40';
import { MIGRATION_V41 } from './schemaV41';
import { MIGRATION_V42 } from './schemaV42';

export const MIGRATIONS: string[] = [
  // v1 — initial schema
  `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS site (
    id          TEXT PRIMARY KEY NOT NULL,
    name        TEXT NOT NULL,
    address     TEXT,
    suburb      TEXT,
    state       TEXT,
    postcode    TEXT,
    clientName  TEXT,
    siteRef     TEXT,
    notes       TEXT,
    createdAt   TEXT NOT NULL,
    updatedAt   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS panel (
    id          TEXT PRIMARY KEY NOT NULL,
    siteId      TEXT NOT NULL REFERENCES site(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    brand       TEXT NOT NULL,
    model       TEXT,
    nodeNumber  INTEGER,
    location    TEXT,
    firmware    TEXT,
    source      TEXT NOT NULL,
    createdAt   TEXT NOT NULL,
    updatedAt   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_panel_site ON panel(siteId);

  CREATE TABLE IF NOT EXISTS loop (
    id               TEXT PRIMARY KEY NOT NULL,
    panelId          TEXT NOT NULL REFERENCES panel(id) ON DELETE CASCADE,
    number           INTEGER NOT NULL,
    label            TEXT,
    protocol         TEXT,
    measuredCurrentMa REAL
  );
  CREATE INDEX IF NOT EXISTS idx_loop_panel ON loop(panelId);

  CREATE TABLE IF NOT EXISTS zone (
    id       TEXT PRIMARY KEY NOT NULL,
    panelId  TEXT NOT NULL REFERENCES panel(id) ON DELETE CASCADE,
    number   INTEGER NOT NULL,
    text     TEXT NOT NULL DEFAULT '',
    text2    TEXT,
    type     TEXT,
    unused   INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_zone_panel ON zone(panelId);
  CREATE INDEX IF NOT EXISTS idx_zone_number ON zone(panelId, number);

  CREATE TABLE IF NOT EXISTS point (
    id             TEXT PRIMARY KEY NOT NULL,
    panelId        TEXT NOT NULL REFERENCES panel(id) ON DELETE CASCADE,
    loopNumber     INTEGER,
    address        INTEGER,
    subAddress     INTEGER,
    pointRef       TEXT,
    text           TEXT NOT NULL DEFAULT '',
    text2          TEXT,
    deviceTypeRaw  TEXT,
    deviceType     TEXT NOT NULL DEFAULT 'unknown',
    zoneNumber     INTEGER,
    zoneText       TEXT,
    unused         INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_point_panel ON point(panelId);
  CREATE INDEX IF NOT EXISTS idx_point_loop ON point(panelId, loopNumber, address);
  CREATE INDEX IF NOT EXISTS idx_point_zone ON point(panelId, zoneNumber);

  CREATE TABLE IF NOT EXISTS ce_rule (
    id               TEXT PRIMARY KEY NOT NULL,
    panelId          TEXT NOT NULL REFERENCES panel(id) ON DELETE CASCADE,
    causeLabel       TEXT NOT NULL,
    causeKind        TEXT NOT NULL,
    causeZoneNumber  INTEGER,
    causePointRef    TEXT,
    sourceLogic      TEXT,
    notes            TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ce_panel ON ce_rule(panelId);

  CREATE TABLE IF NOT EXISTS ce_effect (
    id            TEXT PRIMARY KEY NOT NULL,
    ruleId        TEXT NOT NULL REFERENCES ce_rule(id) ON DELETE CASCADE,
    effectLabel   TEXT NOT NULL,
    effectKind    TEXT NOT NULL,
    delaySeconds  INTEGER,
    state         TEXT NOT NULL DEFAULT 'operates'
  );
  CREATE INDEX IF NOT EXISTS idx_ceeffect_rule ON ce_effect(ruleId);

  CREATE TABLE IF NOT EXISTS report (
    id                   TEXT PRIMARY KEY NOT NULL,
    siteId               TEXT NOT NULL REFERENCES site(id) ON DELETE CASCADE,
    panelId              TEXT REFERENCES panel(id) ON DELETE SET NULL,
    title                TEXT NOT NULL,
    frequency            TEXT NOT NULL,
    serviceDate          TEXT NOT NULL,
    technicianName       TEXT,
    technicianLicence    TEXT,
    companyName          TEXT,
    witnessName          TEXT,
    signatureTechnician  TEXT,
    signatureWitness     TEXT,
    status               TEXT NOT NULL DEFAULT 'draft',
    notes                TEXT,
    createdAt            TEXT NOT NULL,
    updatedAt            TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_report_site ON report(siteId);

  CREATE TABLE IF NOT EXISTS test_row (
    id          TEXT PRIMARY KEY NOT NULL,
    reportId    TEXT NOT NULL REFERENCES report(id) ON DELETE CASCADE,
    pointId     TEXT,
    pointRef    TEXT,
    loopNumber  INTEGER,
    address     INTEGER,
    zoneNumber  INTEGER,
    zoneText    TEXT,
    deviceText  TEXT NOT NULL DEFAULT '',
    deviceType  TEXT NOT NULL DEFAULT 'unknown',
    result      TEXT NOT NULL DEFAULT 'untested',
    method      TEXT,
    comment     TEXT,
    testedAt    TEXT,
    sortIndex   INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_testrow_report ON test_row(reportId, sortIndex);

  CREATE TABLE IF NOT EXISTS check_row (
    id         TEXT PRIMARY KEY NOT NULL,
    reportId   TEXT NOT NULL REFERENCES report(id) ON DELETE CASCADE,
    section    TEXT NOT NULL,
    label      TEXT NOT NULL,
    result     TEXT NOT NULL DEFAULT 'untested',
    value      TEXT,
    unit       TEXT,
    comment    TEXT,
    sortIndex  INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_checkrow_report ON check_row(reportId, sortIndex);

  CREATE TABLE IF NOT EXISTS defect (
    id           TEXT PRIMARY KEY NOT NULL,
    siteId       TEXT NOT NULL REFERENCES site(id) ON DELETE CASCADE,
    reportId     TEXT REFERENCES report(id) ON DELETE SET NULL,
    pointId      TEXT,
    location     TEXT NOT NULL DEFAULT '',
    description  TEXT NOT NULL DEFAULT '',
    severity     TEXT NOT NULL DEFAULT 'non-critical',
    status       TEXT NOT NULL DEFAULT 'open',
    raisedAt     TEXT NOT NULL,
    rectifiedAt  TEXT,
    photos       TEXT NOT NULL DEFAULT '[]',
    notes        TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_defect_site ON defect(siteId, status);
  `,

  // v2 — Safe QLD baseline data, timesheets and the device catalogue
  `
  CREATE TABLE IF NOT EXISTS baseline (
    id                      TEXT PRIMARY KEY NOT NULL,
    siteId                  TEXT NOT NULL REFERENCES site(id) ON DELETE CASCADE,
    premisesName            TEXT NOT NULL DEFAULT '',
    premisesAddress         TEXT NOT NULL DEFAULT '',
    installType             TEXT NOT NULL DEFAULT '',
    alterationDetails       TEXT NOT NULL DEFAULT '',
    systemType              TEXT NOT NULL DEFAULT '',
    owsAmplifier            TEXT NOT NULL DEFAULT '',
    monitoringProvider      TEXT NOT NULL DEFAULT '',
    speakerCircuits         TEXT NOT NULL DEFAULT '[]',
    equipment               TEXT NOT NULL DEFAULT '{}',
    fullAlarmCurrentA       TEXT NOT NULL DEFAULT '',
    quiescentCurrentA       TEXT NOT NULL DEFAULT '',
    primaryPowerV           TEXT NOT NULL DEFAULT '',
    batteryVoltage          TEXT NOT NULL DEFAULT '',
    batteryAh               TEXT NOT NULL DEFAULT '',
    batteryStandbyHours     TEXT NOT NULL DEFAULT '',
    batteryManufactureDate  TEXT NOT NULL DEFAULT '',
    batteryInstallDate      TEXT NOT NULL DEFAULT '',
    confirmations           TEXT NOT NULL DEFAULT '{}',
    zoneResults             TEXT NOT NULL DEFAULT '[]',
    testerNames             TEXT NOT NULL DEFAULT '',
    testDate                TEXT NOT NULL DEFAULT '',
    createdAt               TEXT NOT NULL,
    updatedAt               TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_baseline_site ON baseline(siteId);

  CREATE TABLE IF NOT EXISTS timesheet (
    id                 TEXT PRIMARY KEY NOT NULL,
    employeeName       TEXT NOT NULL DEFAULT '',
    vehicleRego        TEXT NOT NULL DEFAULT '',
    kilometerReading   TEXT NOT NULL DEFAULT '',
    weekStarting       TEXT NOT NULL,
    entries            TEXT NOT NULL DEFAULT '[]',
    employeeSignature  TEXT,
    managerName        TEXT NOT NULL DEFAULT '',
    checkedBy          TEXT NOT NULL DEFAULT '',
    status             TEXT NOT NULL DEFAULT 'draft',
    createdAt          TEXT NOT NULL,
    updatedAt          TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_timesheet_week ON timesheet(weekStarting DESC);

  CREATE TABLE IF NOT EXISTS catalogue_item (
    id            TEXT PRIMARY KEY NOT NULL,
    partNumber    TEXT NOT NULL,
    name          TEXT NOT NULL,
    brand         TEXT NOT NULL,
    supplier      TEXT,
    category      TEXT NOT NULL DEFAULT 'other',
    subcategory   TEXT,
    description   TEXT,
    voltage       TEXT,
    quiescentMa   REAL,
    alarmMa       REAL,
    protocol      TEXT,
    dbAt1m        REAL,
    ipRating      TEXT,
    standards     TEXT,
    notes         TEXT,
    sourceUrl     TEXT,
    confidence    TEXT NOT NULL DEFAULT 'medium',
    /* Lowercased haystack of part number, name, brand and description, so
       search is a single indexed LIKE rather than four ORed columns. */
    searchText    TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_cat_search ON catalogue_item(searchText);
  CREATE INDEX IF NOT EXISTS idx_cat_brand ON catalogue_item(brand, category);
  CREATE INDEX IF NOT EXISTS idx_cat_category ON catalogue_item(category);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_cat_unique ON catalogue_item(brand, partNumber);
  `,

  // v3 — universal asset, test and defect engines
  MIGRATION_V3,

  // v4 — Queensland statutory fields on a defect
  MIGRATION_V4,

  // v5 — the annual occupier statement
  MIGRATION_V5,

  // v6 — routine completions, so the app can say what is due
  MIGRATION_V6,
  MIGRATION_V7,

  // v8 — the rate card, pulled from the office system rather than typed
  MIGRATION_V8,

  // v9 — fire system effectiveness assessments and their findings
  MIGRATION_V9,

  // v10 — client quotes built from a site's coded defects
  MIGRATION_V10,

  // v11 — documents the technician imported and had read on the device
  MIGRATION_V11,

  // v12 — Form 72, the Queensland statutory hydrant and sprinkler form
  MIGRATION_V12,

  // v13 — what the office has already accepted, so a retry cannot post twice
  MIGRATION_V13,

  // v14 — the site contact the office already holds, so reports stop printing
  // Contact, Mobile and Email as three permanently blank rows
  MIGRATION_V14,

  // v15 — where each address is, so the service map does not ask the phone's
  // geocoder the same three thousand questions every time it opens
  MIGRATION_V15,

  // v16 — who works here and where the office has put them, so a phone can
  // know whose it is and show that person their own day
  MIGRATION_V16,

  // v17 — a content key on queued sends so nothing posts twice, and the three
  // record-of-maintenance answers the report screen asked and never kept
  MIGRATION_V17,

  // v18 — the Simpro mirror: what a job holds, and the quotes, invoices,
  // customers and tasks around it, so a job opened on site is not a heading
  // and a blank
  MIGRATION_V18,

  // v19 — test rows that know which asset they tested, and the job number,
  // customer and site contact on a report, so the forms work from the asset
  // register the office's sites actually have
  MIGRATION_V19,

  // v20 — the office's public notes and customer number on the site itself,
  // so a technician on the doorstep reads what the office wrote for them
  MIGRATION_V20,

  // v21 — the indexes the lists actually search, now that the filters and the
  // searches are queries rather than a read of the whole table
  MIGRATION_V21,

  // v22 — the running list of things a technician needs to get, for now and
  // for work that has not come around yet
  MIGRATION_V22,

  // v23 — the rest of Simpro: purchase orders and their suppliers, the
  // office catalogue, contacts, leads, the hours the office already holds,
  // activities, payments and credit notes, and the hours clocked on this
  // phone before the office has them
  MIGRATION_V23,

  // v24 — the register changed from the phone: the office's asset types with
  // their custom fields, and the record of each create, edit, archive or
  // delete asked for on site, with the moment before which it can be taken back
  MIGRATION_V24,

  // v25 — the office's status id on the job row, so the job card sends the
  // status the office actually holds rather than one matched by name
  // against a list pinned in code
  MIGRATION_V25,

  // v26 — the office's own cable tables, so the AS/NZS 3008 sizing has
  // figures to work on without this repository carrying anybody's licensed
  // ones
  MIGRATION_V26,

  // v27 — the Simpro job a Form 72 belongs to, and when its PDF reached the
  // job's attachments
  MIGRATION_V27,
  MIGRATION_V28,
  MIGRATION_V29,
  MIGRATION_V30,
  MIGRATION_V31,
  MIGRATION_V32,

  // v33 — the Simpro job a defect belongs to, and when the office accepted its
  // note, so a fault can be booked as work rather than phoned through
  MIGRATION_V33,

  // v34 — who owns the building, who did the work, what class it is, and the
  // defects found: the six facts a Form 72 needs and the department's form has
  // no box for
  MIGRATION_V34,

  // v35 — Part C's two "Calibrated:" dates, which the screen collected and the
  // renderer printed and nothing ever stored
  MIGRATION_V35,

  // v36 — which of Part C's three boxes a given meter belongs under, answered
  // once per instrument rather than once per form
  MIGRATION_V36,

  // v37 — which parts somebody actually answered, so "marked N/A" and "never
  // opened" stop being the same stored value
  MIGRATION_V37,

  // v38 — whether the office has archived the building, because an archived
  // site never comes down with Simpro's site list and nothing said so
  MIGRATION_V38,

  // v39 — which queue row carries a Form 72's PDF to the job, so the form
  // reports what became of the upload rather than the moment it was queued
  MIGRATION_V39,

  // v40 — the scope of works on a quote, so a reprint prints what the client
  // was first sent
  MIGRATION_V40,

  // v41 — the unpaid break a timesheet was submitted with, so changing the
  // setting later leaves weeks payroll already has as they were
  MIGRATION_V41,

  // v42 — commissioning reports for service works (FIP, detection, EWIS),
  // kept with the job they were done under and the revisions they went out as
  MIGRATION_V42,
];

/**
 * How many migrations exist, which is what the runner writes to user_version.
 *
 * Derived rather than declared: this was a hand-maintained 4 while five
 * migrations existed, and a constant that can disagree with the thing it counts
 * is worse than no constant.
 */
export const SCHEMA_VERSION = MIGRATIONS.length;
