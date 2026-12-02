import { loadPrefs } from '@/app-prefs';
import { nowIso } from '@/db';
import { createCommissioning, findCommissioningForJob } from '@/db/commissioningRepo';
import { readJobJson } from '@/db/mirrorRepo';
import type { JobRecord } from '@/db/opsRepo';
import { getSite, listPanels, queryPoints } from '@/db/repo';
import { getSiteByExternalId } from '@/db/searchRepo';
import type { CommissioningRecord, CommissioningZoneRow } from '@/domain/commissioning';
import {
  commissioningFromJob, type CommissioningContext, type JobForCommissioning,
} from '@/domain/commissioningLink';
import { qldIsoDay } from '@/domain/qldTime';
import type { Site } from '@/domain/types';
import { PANEL_CATALOGUE } from '@/parsers';
import { sitePanelWords, zoneResultsFromConfig } from '@/services/commissioningAutofill';
import { readUserSession } from '@/simpro/userSession';

/**
 * Starting a commissioning report: from the job card, from the list's job
 * picker, or from a site with no job yet.
 *
 * Everything the phone already holds goes in at the start — the job's site,
 * address and customer, the technician's name, the work types the job name
 * makes obvious, the old panel off the site's imported config and the zone
 * table off its devices — so a technician arrives on a report that is half
 * written rather than a blank one. The mapping itself is pure and tested
 * (commissioningFromJob); this file only does the reading around it.
 *
 * A read that fails costs its prefill and nothing else. A report that will not
 * start because the zone config could not be read is a report written on paper.
 */

export interface StartedCommissioning {
  record: CommissioningRecord;
  /** False where the job already had a report and that one was returned. */
  created: boolean;
  /** What was filled and where from, for the screen to say once. */
  filled: string[];
  notFilled: string[];
}

/** The job row as the mapping reads it. */
export function jobForCommissioning(job: JobRecord, siteId?: string): JobForCommissioning {
  return {
    id: job.id,
    externalId: job.externalId,
    siteId,
    siteName: job.siteName,
    title: job.title,
    address: job.address,
    customerName: job.customerName,
    jobType: job.jobType,
    jobTypeRaw: job.jobTypeRaw,
    technician: job.technician,
    status: job.status,
    issuedOn: job.scheduledFor,
    completedDate: job.completedDate,
    completedAt: job.completedAt,
    descriptionText: job.descriptionText,
  };
}

type SiteConfig = Pick<CommissioningContext, 'sitePanel' | 'zoneResults'>;

const noConfig = (): Promise<SiteConfig> => Promise.resolve({});

/** The site's first panel as make and model, and its zone table, where the site has a config. */
async function siteConfig(site: Site): Promise<SiteConfig> {
  try {
    const panels = await listPanels(site.id);
    const panel = panels[0];
    if (!panel) return {};
    const brandLabel = PANEL_CATALOGUE.find((p) => p.brand === panel.brand)?.brandLabel;
    const words = sitePanelWords(panel, brandLabel);
    const points = await queryPoints({ siteId: site.id, includeUnused: true, limit: 100000 });
    const zones: CommissioningZoneRow[] | undefined = points.length ? zoneResultsFromConfig([], points).rows : undefined;
    return { sitePanel: words ? { make: words.make, model: words.model } : undefined, zoneResults: zones };
  } catch {
    return {};
  }
}

/** Who is testing: the name in Settings, else whoever is signed in to Simpro. */
async function whoIsTesting(): Promise<Pick<CommissioningContext, 'technicianName' | 'sessionLabel'>> {
  const [prefs, session] = await Promise.all([
    loadPrefs().catch(() => null),
    readUserSession().catch(() => null),
  ]);
  return { technicianName: prefs?.technicianName, sessionLabel: session?.label };
}

/**
 * The site a job is for: its own link, else the office's site id matched to
 * a site on this phone (the job card's rule). Null where neither resolves.
 */
async function siteForJob(job: JobRecord): Promise<Site | null> {
  try {
    if (job.siteId) {
      const own = await getSite(job.siteId);
      if (own) return own;
    }
    return job.siteExternalId ? await getSiteByExternalId(job.siteExternalId) : null;
  } catch {
    return null;
  }
}

/**
 * The job's report, or a new one started from the job.
 *
 * One report per job: the job card's button opens the one that exists, so a
 * second tap on a slow phone does not start a second report.
 */
export async function findOrStartForJob(job: JobRecord): Promise<StartedCommissioning> {
  const existing = await findCommissioningForJob({ externalId: job.externalId, localId: job.id });
  if (existing) return { record: existing, created: false, filled: [], notFilled: [] };

  const site = await siteForJob(job);
  const [config, who] = await Promise.all([site ? siteConfig(site) : noConfig(), whoIsTesting()]);
  const mapped = commissioningFromJob(jobForCommissioning(job, site?.id), {
    today: qldIsoDay(nowIso()) ?? '',
    site,
    siteContact: readJobJson(job).siteContact ?? null,
    ...who,
    ...config,
  });
  const record = await createCommissioning(mapped.input);
  return { record, created: true, filled: mapped.filled, notFilled: mapped.notFilled };
}

/**
 * A report with no job yet: from a site where one is chosen, else blank.
 *
 * Plenty of works are done before the office books the job, and a technician
 * who cannot start the record until it is booked writes it on paper. The job
 * is linked on the report afterwards.
 */
export async function startWithoutJob(siteId?: string): Promise<StartedCommissioning> {
  const site = siteId ? await getSite(siteId).catch(() => null) : null;
  const [config, who] = await Promise.all([site ? siteConfig(site) : noConfig(), whoIsTesting()]);
  const testerNames = who.technicianName?.trim() || who.sessionLabel?.trim() || '';
  const filled: string[] = [];
  const notFilled: string[] = [];
  const address = site
    ? [site.address, site.suburb, site.state, site.postcode].filter((s) => s && s.trim()).join(' ')
    : '';
  if (site) filled.push(`Premises and address from the site record — ${site.name}`);
  else notFilled.push('The premises name and address.');
  if (testerNames) filled.push(`Tester — ${testerNames}`);
  notFilled.push('The work types: pick them at the top.', 'The Simpro job: link it on the report.');
  // Not filled: with no work types yet there is no telling whether the zones
  // were tested today (commissioningFromJob's rule). The section offers it.
  if (config.zoneResults?.some((z) => z.qty.trim())) {
    notFilled.push('The zone test table: Zone test results fills it from the site\'s panel config once you have tested.');
  }

  const record = await createCommissioning({
    siteId: site?.id,
    premisesName: site?.name ?? '',
    premisesAddress: address,
    clientName: site?.clientName ?? '',
    testerNames,
  });
  return { record, created: true, filled, notFilled };
}
