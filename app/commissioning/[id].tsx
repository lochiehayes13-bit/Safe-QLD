import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { loadPrefs } from '@/app-prefs';
import { nowIso } from '@/db';
import {
  findCommissioningForJob, getCommissioning, issueCommissioning, linkCommissioningJob, recentPanelMakes,
  recordCommissioningEmailed, reviseCommissioning, updateCommissioning, type CommissioningPatch, type JobRelink,
} from '@/db/commissioningRepo';
import { readJobJson } from '@/db/mirrorRepo';
import { getJob, jobsByExternalIds, listJobPage, syncEntry, type JobPick, type SyncEntry } from '@/db/opsRepo';
import { listPanels, listZones, queryPoints } from '@/db/repo';
import { zoneQtyTotal } from '@/domain/baseline';
import {
  CONFIRMATION_ITEMS, detectionTotals, EQUIPMENT_ITEMS, itemsFor, revisionLabel, sectionsFor, sectionTitle, WORK_TYPES,
  type CommissioningRecord, type SectionKey, type WorkType,
} from '@/domain/commissioning';
import {
  blockingText, commissioningLoads, headline, validateCommissioning, type CommissioningIssue, type CommissioningLoads,
} from '@/domain/commissioningCheck';
import { sizingWord } from '@/domain/commissioningLoad';
import {
  COMMISSIONING_INBOX, commissioningJobCopy, panelMakeChoices, panelModelChoices,
} from '@/domain/commissioningLink';
import { describeActionFailure, describeLoadFailure } from '@/domain/loadFailure';
import { qldIsoDay, qldMoment } from '@/domain/qldTime';
import type { Point, Zone } from '@/domain/types';
import { shareFile } from '@/export/files';
import type { WrittenFile } from '@/export/files';
import { notSharedNotice } from '@/export/shareOutcome';
import { formatAuDate } from '@/export/sheets';
import { PANEL_CATALOGUE } from '@/parsers';
import { detectionOffers, sitePanelWords, zoneResultsFromConfig } from '@/services/commissioningAutofill';
import { commissioningPdfFile } from '@/services/commissioningPdf';
import {
  emailCommissioning, emailOutcomeWords, outcomeLine, queueCommissioningPdf, queueOutcomeWords, type EmailOutcome,
} from '@/services/commissioningSend';
import { readUserSession } from '@/simpro/userSession';
import { useRecordPatch } from '@/hooks/useRecordPatch';
import { useTheme } from '@/theme';
import { showAlert } from '@/components/alert';
import { JobPicker } from '@/components/JobPicker';
import { RecordGate } from '@/components/RecordGate';
import { Banner, Button, Card, Chip, Field, Label, Rowed, Screen, Txt } from '@/components/ui';
import { ConfirmationsSection, EquipmentSection } from '@/components/commissioning/ChecklistSection';
import { DetectionSection } from '@/components/commissioning/DetectionSection';
import { EwisSection } from '@/components/commissioning/EwisSection';
import { SectionCard } from '@/components/commissioning/fields';
import { JobSiteSection } from '@/components/commissioning/JobSiteSection';
import { LoadSizingSection } from '@/components/commissioning/LoadSizingSection';
import { PanelSection } from '@/components/commissioning/PanelSection';
import { PhotosSection } from '@/components/commissioning/PhotosSection';
import { SignOffSection } from '@/components/commissioning/SignOffSection';
import { ZoneResultsSection } from '@/components/commissioning/ZoneResultsSection';

/**
 * A commissioning report for service works: a fire indicator panel replaced
 * or newly installed, detectors replaced, an EWIS or OWS replaced or added.
 *
 * The company's baseline sheet cut to what the works were. The work types
 * picked at the top decide which sections exist, so a technician swapping a
 * dozen detectors sees five sections rather than ten, and each section says
 * whether it is done before it is opened.
 *
 * Everything saves as it is typed (useRecordPatch), nothing is required until
 * Complete, and the load sizing is worked live by the app's battery calculator
 * so NOT ENOUGH is read with the cabinet still open. Complete is Form 72's
 * issue: one gate (validateCommissioning) for the list, the button and the
 * repository; the report locks; the PDF goes onto the Simpro job through the
 * outbound queue and opens in an email to Lochie. A change afterwards is a
 * revision with a reason, never a silent edit of what the office holds.
 */

const ICONS: Record<SectionKey, React.ComponentProps<typeof MaterialCommunityIcons>['name']> = {
  job: 'office-building-marker-outline',
  panel: 'view-dashboard-outline',
  detection: 'smoke-detector-variant',
  zones: 'format-list-numbered',
  fipLoad: 'car-battery',
  ewis: 'bullhorn-outline',
  equipment: 'cog-outline',
  confirmations: 'clipboard-check-outline',
  photos: 'camera-outline',
  signoff: 'draw-pen',
};

const WORK_ICONS: Record<WorkType, React.ComponentProps<typeof MaterialCommunityIcons>['name']> = {
  'fip-replacement': 'swap-horizontal-bold',
  'new-fip': 'view-dashboard-edit-outline',
  detection: 'smoke-detector-variant',
  ewis: 'bullhorn-outline',
};

/** The site's imported config, read once for the zone fill and the detection offers. */
interface SiteConfig {
  points: Point[];
  zones: Zone[];
  panelMake?: string;
}

export default function CommissioningScreen() {
  const t = useTheme();
  const { id, filled } = useLocalSearchParams<{ id: string; filled?: string }>();
  const [record, setRecord] = useState<CommissioningRecord | null>(null);
  // Loaded-and-absent is not the same as still loading. See RecordGate.
  const [missing, setMissing] = useState(false);
  // And a read that threw is neither. See RecordGate.
  const [failed, setFailed] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState('');
  const [open, setOpen] = useState<SectionKey | null>(null);
  const [config, setConfig] = useState<SiteConfig>({ points: [], zones: [] });
  const [recentMakes, setRecentMakes] = useState<string[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const [startedNote, setStartedNote] = useState<string[]>(() => (filled ? filled.split('\n').filter(Boolean) : []));
  const [queueRow, setQueueRow] = useState<SyncEntry | null | undefined>(undefined);
  const [pickingJob, setPickingJob] = useState(false);
  const [siteJobs, setSiteJobs] = useState<JobPick[]>([]);
  const [typedJob, setTypedJob] = useState('');
  const [working, setWorking] = useState<'complete' | 'queue' | 'email' | 'preview' | null>(null);
  const [revising, setRevising] = useState<string | null>(null);
  const busyRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);
  const sectionY = useRef<Partial<Record<SectionKey, number>>>({});
  const scrollTo = useRef<SectionKey | null>(null);

  /** What the phone knows around the report: makes, the site's config, the people who could have tested. */
  const loadContext = useCallback(async (r: CommissioningRecord, technicianName: string) => {
    const makes = await recentPanelMakes().catch(() => [] as string[]);
    let site: SiteConfig = { points: [], zones: [] };
    if (r.siteId) {
      try {
        const panels = await listPanels(r.siteId);
        const panel = panels[0];
        const [points, zones] = await Promise.all([
          queryPoints({ siteId: r.siteId, includeUnused: true, limit: 100000 }),
          panel ? listZones(panel.id, false) : Promise.resolve([] as Zone[]),
        ]);
        const words = sitePanelWords(panel, PANEL_CATALOGUE.find((p) => p.brand === panel?.brand)?.brandLabel);
        site = { points, zones, panelMake: words?.make };
      } catch {
        // No fill offered, which is what a site without a config gets too.
      }
    }
    const session = await readUserSession().catch(() => null);
    let booked: string[] = [];
    try {
      const job = r.jobLocalId ? await getJob(r.jobLocalId)
        : r.jobExternalId ? (await jobsByExternalIds([r.jobExternalId]))[0] ?? null : null;
      booked = job ? readJobJson(job).technicians.map((p) => p.name) : [];
    } catch {
      booked = [];
    }
    const seen = new Set<string>();
    const names = [technicianName, session?.label ?? '', ...booked]
      .map((n) => n.trim())
      .filter((n) => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
    setRecentMakes(makes);
    setConfig(site);
    setPeople(names);
  }, []);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [r, prefs] = await Promise.all([getCommissioning(id), loadPrefs()]);
      setFailed(null);
      setRecord(r);
      setMissing(!r);
      setCompanyName(prefs.companyName);
      if (r) {
        // The first section with something left to do, or the first section.
        setOpen((was) => was ?? firstOpen(r));
        void loadContext(r, prefs.technicianName);
      }
    } catch (e) {
      setFailed(describeLoadFailure(e, 'this commissioning report'));
    }
  }, [id, loadContext]);

  useEffect(() => { void load(); }, [load]);

  /*
   * What became of the PDF queued for the job, from the queue row the report
   * remembers. Re-read whenever the screen comes back, because the sync runs
   * while it is away (Form 72's rule: the row is the truth, not the stamp).
   */
  const readQueueRow = useCallback(async (queueId: string) => {
    try {
      setQueueRow(await syncEntry(queueId));
    } catch {
      setQueueRow(undefined);
    }
  }, []);
  // Without a row there is nothing to read: the job copy line goes by the
  // record alone (commissioningJobCopy's hasRow), and revise and relink clear it.
  const queueId = record?.attachmentQueueId;
  useFocusEffect(useCallback(() => { if (queueId) void readQueueRow(queueId); }, [queueId, readQueueRow]));

  const locked = record?.status === 'issued';

  const update = useRecordPatch<CommissioningRecord>({
    record,
    setRecord,
    write: (next, p) => updateCommissioning(next.id, p as CommissioningPatch),
    what: 'commissioning report',
    reload: load,
  });
  const patch = (p: CommissioningPatch) => {
    if (locked) return;
    void update(p);
  };

  const loads = useMemo<CommissioningLoads>(() => (record ? commissioningLoads(record) : {}), [record]);
  const issues = useMemo(() => (record ? validateCommissioning(record) : []), [record]);
  const blockers = issues.filter((i) => i.blocking);
  const cautions = issues.filter((i) => !i.blocking);
  const sections = useMemo(() => (record ? sectionsFor(record.workTypes, record.ewis.power) : []), [record]);
  const offers = useMemo(() => detectionOffers(config.points, config.zones), [config]);
  const makes = useMemo(
    () => panelMakeChoices(PANEL_CATALOGUE.map((p) => p.brandLabel), [config.panelMake ?? '', ...recentMakes]),
    [config.panelMake, recentMakes],
  );

  /**
   * Opens a section and brings it to the top once it has laid out.
   *
   * The scroll waits for the section's own layout, because opening one closes
   * another above it and every position below moves. Where nothing moves (the
   * section was already open) no layout comes, so the position already known
   * is used instead.
   */
  const go = useCallback((key: SectionKey) => {
    setOpen(key);
    scrollTo.current = key;
    setTimeout(() => {
      const y = sectionY.current[key];
      if (scrollTo.current !== key || y === undefined) return;
      scrollTo.current = null;
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
    }, 300);
  }, []);

  if (!record) return <RecordGate missing={missing} what="commissioning report" failed={failed} onRetry={() => { void load(); }} />;

  const jobCopy = commissioningJobCopy({
    jobExternalId: record.jobExternalId,
    issued: record.status === 'issued',
    attachedAt: record.attachedAt,
    queuedAt: record.attachedAt ? qldMoment(record.attachedAt) : undefined,
    hasRow: !!record.attachmentQueueId,
    row: queueRow,
  });
  const tiles = headline(record, loads);
  const countFor = (key: SectionKey) => blockers.filter((b) => b.section === key).length;

  // ---- PDF, queue and email ---------------------------------------------

  // The record decides draft or completed, for the stamp and the file name alike.
  const buildPdf = (r: CommissioningRecord): Promise<WrittenFile> => commissioningPdfFile(r, { companyName });

  /** One send at a time: building a PDF takes seconds, and a second tap queued a second copy (Form 72). */
  const claim = (what: 'complete' | 'queue' | 'email' | 'preview'): boolean => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setWorking(what);
    return true;
  };
  const release = () => {
    busyRef.current = false;
    setWorking(null);
  };

  /** `before` is said ahead of the outcome: what a job change did to the copy queued for the old job. */
  const putOnJob = async (r: CommissioningRecord, resend: boolean, before?: string) => {
    if (!claim('queue')) return;
    const lead = before ? `${before}\n\n` : '';
    try {
      const file = await buildPdf(r);
      const out = await queueCommissioningPdf(r, file, { resend });
      if (out.ok) {
        setRecord((prev) => (prev && prev.id === r.id ? { ...prev, attachedAt: out.at, attachmentQueueId: out.queueId } : prev));
        void readQueueRow(out.queueId);
      }
      const words = queueOutcomeWords(out, r.jobExternalId);
      showAlert(words.title, `${lead}${words.body}`);
    } catch (e) {
      showAlert('Not on the job', `${lead}${describeActionFailure(e, 'putting the PDF on the job')}`);
    } finally {
      release();
    }
  };

  /** Records the email as gone, once the technician says it has. */
  const recordEmailed = async (id: string) => {
    const at = nowIso();
    try {
      await recordCommissioningEmailed(id, at);
      setRecord((prev) => (prev && prev.id === id ? { ...prev, emailedAt: at } : prev));
    } catch (e) {
      showAlert('Not recorded', describeActionFailure(e, 'recording the email'));
    }
  };

  /**
   * The alert after the email. Where the composer could not say whether it
   * went (Android), the alert asks, and "It has gone" records it.
   */
  const sayEmailed = (id: string, sent: EmailOutcome, title: string, body: string) => {
    if (!sent.unconfirmed) {
      showAlert(title, body);
      return;
    }
    showAlert(title, body, [
      { text: 'Not yet', style: 'cancel' },
      { text: 'It has gone', onPress: () => { void recordEmailed(id); } },
    ]);
  };

  const emailLochie = async (r: CommissioningRecord) => {
    if (!claim('email')) return;
    try {
      const file = await buildPdf(r);
      const sent = await emailCommissioning(r, file);
      if (sent.emailedAt) {
        const at = sent.emailedAt;
        setRecord((prev) => (prev && prev.id === r.id ? { ...prev, emailedAt: at } : prev));
      }
      const words = emailOutcomeWords(sent, file);
      if (words) sayEmailed(r.id, sent, words.title, words.body);
    } catch (e) {
      showAlert('Not emailed', describeActionFailure(e, 'emailing the report'));
    } finally {
      release();
    }
  };

  const markEmailed = () => {
    showAlert('Mark as emailed?', `Only once the email to ${COMMISSIONING_INBOX} has actually gone with the PDF on it.`, [
      { text: 'Not yet', style: 'cancel' },
      { text: 'It has gone', onPress: () => { void recordEmailed(record.id); } },
    ]);
  };

  const preview = async () => {
    if (!claim('preview')) return;
    try {
      const file = await buildPdf(record);
      const shared = await shareFile(file, 'Commissioning report');
      if (!shared) {
        const notice = notSharedNotice(file.name, 'report');
        showAlert(notice.title, notice.body);
      }
    } catch (e) {
      showAlert('No PDF', describeActionFailure(e, 'making the PDF'));
    } finally {
      release();
    }
  };

  /**
   * Complete: lock it as the next revision, then send it where it goes.
   *
   * The PDF is built once and that one file goes onto the job and into the
   * email, so the office and Lochie hold the same document. A step that fails
   * after the report is completed is said as that — the report stays
   * complete, and the chips on the job card show what is still to go.
   */
  const completeAndSend = async () => {
    if (!claim('complete')) return;
    try {
      const [prefs, session] = await Promise.all([loadPrefs(), readUserSession().catch(() => null)]);
      const by = prefs.technicianName.trim() || session?.label?.trim() || record.testerNames.trim() || undefined;
      const issued = await issueCommissioning(record.id, { by });
      setRecord(issued);
      setOpen(null);

      let file: WrittenFile;
      try {
        file = await buildPdf(issued);
      } catch (e) {
        showAlert(
          'Completed — the PDF was not made',
          `${describeActionFailure(e, 'making the PDF')} The report is complete and locked. Put the PDF on the job and `
            + 'email Lochie from the buttons at the top once it can be made.',
        );
        return;
      }

      /*
       * From here the report is complete and locked whatever happens, so a
       * step that throws is said as that step failing — never "Not
       * completed", which would send the technician to complete it again —
       * and what the steps before it did is still said.
       */
      const said: string[] = [];
      let current = issued;
      if (issued.jobExternalId) {
        try {
          const out = await queueCommissioningPdf(issued, file);
          if (out.ok) {
            current = { ...current, attachedAt: out.at, attachmentQueueId: out.queueId };
            setRecord(current);
            void readQueueRow(out.queueId);
          }
          const words = queueOutcomeWords(out, issued.jobExternalId);
          said.push(outcomeLine(words));
        } catch (e) {
          said.push(`Not on the job. ${describeActionFailure(e, 'putting the PDF on the job')} Tap Put the PDF on the job to try again.`);
        }
      } else {
        said.push('No Simpro job is linked, so the PDF is not on a job yet. Link the job at the top and it goes on.');
      }

      let mail: EmailOutcome | undefined;
      try {
        mail = await emailCommissioning(current, file);
        if (mail.emailedAt) {
          current = { ...current, emailedAt: mail.emailedAt };
          setRecord(current);
        }
        const mailWords = emailOutcomeWords(mail, file);
        if (mailWords) said.push(outcomeLine(mailWords));
      } catch (e) {
        said.push(`Not emailed. ${describeActionFailure(e, 'emailing the report')} Tap Email Lochie to try again.`);
      }
      // The browser's share sheet is on screen with the file on it; anything said here would sit over it.
      if (mail?.outcome === 'offered') return;
      const title = `Completed — ${revisionLabel(current).toLowerCase()}`;
      if (mail) sayEmailed(current.id, mail, title, said.join('\n\n'));
      else showAlert(title, said.join('\n\n'));
    } catch (e) {
      showAlert('Not completed', e instanceof Error ? e.message : describeActionFailure(e, 'completing the report'));
    } finally {
      release();
    }
  };

  const onComplete = () => {
    if (blockers.length) {
      const first = blockers[0]!.section;
      showAlert('Not ready to complete', blockingText(record), [{ text: 'Show me', onPress: () => go(first) }]);
      return;
    }
    const where = record.jobExternalId ? `onto job ${record.jobExternalId}` : 'nowhere yet (no job is linked)';
    showAlert(
      record.revision ? `Complete revision ${record.revision + 1}?` : 'Complete this report?',
      `It locks once complete — Revise to change it. The PDF goes ${where} and opens in an email to Lochie `
        + `(${COMMISSIONING_INBOX}).`,
      [
        { text: 'Not yet', style: 'cancel' },
        { text: 'Complete', onPress: () => { void completeAndSend(); } },
      ],
    );
  };

  const revise = async () => {
    const reason = (revising ?? '').trim();
    if (!reason) {
      showAlert('Say why', 'The reason goes out with the new revision, so the office knows why there are two.');
      return;
    }
    try {
      const reopened = await reviseCommissioning(record.id, reason);
      setRecord(reopened);
      setQueueRow(undefined);
      setRevising(null);
      setOpen(firstOpen(reopened) ?? sectionsFor(reopened.workTypes, reopened.ewis.power)[0]?.key ?? null);
    } catch (e) {
      showAlert('Not reopened', describeActionFailure(e, 'reopening the report'));
    }
  };

  // ---- The job -----------------------------------------------------------

  const openJobPicker = async () => {
    try {
      const page = await listJobPage({
        filter: record.siteId ? 'all' : 'open',
        today: qldIsoDay(nowIso()) ?? '',
        siteId: record.siteId,
        limit: 40,
      });
      setSiteJobs(page.rows.filter((j) => j.externalId).map((j) => ({
        externalId: j.externalId, siteName: j.siteName, siteId: j.siteId, status: j.status,
        customerName: j.customerName, title: j.title,
      })));
      setPickingJob(true);
    } catch (e) {
      setSiteJobs([]);
      showAlert('Could not list the jobs', describeActionFailure(e, 'reading the jobs'));
    }
  };

  const linkJob = async (job: { externalId: string; title?: string }, opts: { anyway?: boolean } = {}) => {
    try {
      /*
       * One report per job (services/commissioningStart). A number that
       * already has a report is that report's: linking a second one leaves
       * the job card opening whichever was started last, and the office with
       * two reports for one job. Said, with the way to the other one.
       */
      if (!opts.anyway && job.externalId !== record.jobExternalId) {
        const other = await findCommissioningForJob({ externalId: job.externalId }).catch(() => null);
        if (other && other.id !== record.id) {
          showAlert(
            `Job ${job.externalId} already has a report`,
            `${other.premisesName.trim() || 'Another report'} (${revisionLabel(other).toLowerCase()}) is filed against it. `
              + 'Open that one, or link this one to the job as well.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Link this one too', onPress: () => { void linkJob(job, { anyway: true }); } },
              { text: 'Open that one', onPress: () => router.replace({ pathname: '/commissioning/[id]', params: { id: other.id } }) },
            ],
          );
          return;
        }
      }
      const held = (await jobsByExternalIds([job.externalId]).catch(() => []))[0];
      const relink = await linkCommissioningJob(record.id, { externalId: job.externalId, localId: held?.id, title: job.title ?? held?.title });
      const sameJob = job.externalId === record.jobExternalId;
      const linked: CommissioningRecord = {
        ...record,
        jobExternalId: job.externalId,
        jobLocalId: held?.id,
        jobTitle: job.title ?? held?.title,
        ...(sameJob ? {} : { attachedAt: undefined, attachmentQueueId: undefined }),
        ...(relink.emailCleared ? { emailedAt: undefined } : {}),
      };
      setRecord(linked);
      if (!sameJob) setQueueRow(undefined);
      setPickingJob(false);
      setTypedJob('');
      const before = relinkWords(relink);
      // A completed report linked after the fact goes onto the job now.
      if (linked.status === 'issued' && !linked.attachedAt) await putOnJob(linked, false, before);
      else if (before) showAlert('Job changed', before);
    } catch (e) {
      showAlert('Not linked', describeActionFailure(e, 'linking the job'));
    }
  };

  // ---- Sections ----------------------------------------------------------

  const props = { record, locked: !!locked, patch };
  const summary = (key: SectionKey): string | undefined => sectionSummary(record, key, loads);

  const body = (key: SectionKey): React.ReactNode => {
    switch (key) {
      case 'job': return (
        <>
          {/* The Outstanding line "Pick the work done" opens this section, so the answer is here as well as at the top. */}
          {!record.workTypes.length ? (
            <View style={{ gap: t.space(2) }} pointerEvents={locked ? 'none' : 'auto'}>
              <Label>What was done?</Label>
              <Rowed gap={2} wrap>
                {WORK_TYPES.map((w) => <Chip key={w.key} label={w.label} onPress={() => toggleType(w.key)} />)}
              </Rowed>
            </View>
          ) : null}
          <JobSiteSection {...props} />
        </>
      );
      case 'panel': return (
        <PanelSection {...props} makes={makes} modelsFor={(make) => panelModelChoices(PANEL_CATALOGUE, make)} />
      );
      case 'detection': return <DetectionSection {...props} offers={offers} />;
      case 'zones': return (
        <ZoneResultsSection
          {...props}
          canFill={config.points.length > 0}
          onFill={() => {
            const fill = zoneResultsFromConfig(record.zoneResults, config.points);
            patch({ zoneResults: fill.rows });
            showAlert(
              fill.filled.length ? 'Filled from the panel config' : 'Nothing to fill',
              fill.filled.length
                ? `${fill.filled.join('\n')}\n\nCheck the rows against what you tested, then tap They were all tested.`
                : 'Every zone the config knows already has a row filled in.',
            );
          }}
        />
      );
      case 'fipLoad': return loads.fip ? (
        <LoadSizingSection {...props} sizing={loads.fip} from={record.premisesName} />
      ) : null;
      case 'ewis': return loads.ewis ? <EwisSection {...props} check={loads.ewis} makes={makes} /> : null;
      case 'equipment': return <EquipmentSection {...props} />;
      case 'confirmations': return <ConfirmationsSection {...props} />;
      case 'photos': return <PhotosSection {...props} />;
      case 'signoff': return <SignOffSection {...props} people={people} />;
      default: return null;
    }
  };

  const toggleType = (w: WorkType) => {
    const next = record.workTypes.includes(w) ? record.workTypes.filter((x) => x !== w) : [...record.workTypes, w];
    // In the canonical order, so the chips, the PDF and the list say them the same way.
    patch({ workTypes: WORK_TYPES.map((x) => x.key).filter((k) => next.includes(k)) });
  };

  const nextAfter = (key: SectionKey): SectionKey | undefined => {
    const at = sections.findIndex((s) => s.key === key);
    const later = sections.slice(at + 1);
    return (later.find((s) => countFor(s.key) > 0) ?? later[0])?.key;
  };

  return (
    <Screen scroll={false} padded={false}>
      <Stack.Screen options={{ title: record.premisesName ? `Commissioning — ${record.premisesName}` : 'Commissioning report' }} />
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: t.space(4), gap: t.space(3), paddingBottom: t.space(28) }}
        keyboardShouldPersistTaps="handled"
      >
        {/* -- Header ----------------------------------------------------- */}
        <Card variant="raised" style={{ gap: t.space(1.5) }}>
          <Rowed gap={2} align="flex-start">
            <View style={{ flex: 1 }}>
              <Txt size="xs" tone="faint" weight="800" style={{ letterSpacing: 1 }}>COMMISSIONING REPORT · SERVICE WORKS</Txt>
              <Txt size="xl" weight="800" style={{ letterSpacing: -0.4 }}>{record.premisesName || 'Premises not named yet'}</Txt>
              {record.premisesAddress ? <Txt size="sm" tone="muted">{record.premisesAddress}</Txt> : null}
            </View>
            <Chip label={revisionLabel(record)} tone={record.status === 'issued' ? 'pass' : 'warn'} />
          </Rowed>
          {tiles.length ? (
            <Rowed gap={2} wrap style={{ marginTop: t.space(1) }}>
              {tiles.map((tile) => (
                <Chip key={tile.key} label={`${tile.label}: ${tile.value}`} tone={tile.tone} />
              ))}
            </Rowed>
          ) : null}
        </Card>

        {startedNote.length ? (
          <Card style={{ gap: t.space(1) }}>
            <Rowed gap={2}>
              <MaterialCommunityIcons name="auto-fix" size={18} color={t.color.pass} />
              <Txt weight="700" style={{ flex: 1 }}>Filled from the job</Txt>
              <Button title="OK" variant="ghost" compact onPress={() => setStartedNote([])} />
            </Rowed>
            {startedNote.map((l) => <Txt key={l} size="sm" tone="muted" style={{ lineHeight: 19 }}>{`• ${l}`}</Txt>)}
          </Card>
        ) : null}

        {/* -- The job and where the PDF is ------------------------------ */}
        <Card style={{ gap: t.space(2) }}>
          <Rowed gap={2} align="flex-start">
            <View style={{ flex: 1 }}>
              <Label>Simpro job</Label>
              {record.jobExternalId ? (
                <Txt weight="700" style={{ marginTop: 4 }}>
                  Job {record.jobExternalId}{record.jobTitle ? ` — ${record.jobTitle}` : ''}
                </Txt>
              ) : (
                <Txt weight="700" tone="warn" style={{ marginTop: 4 }}>Not linked to a job yet</Txt>
              )}
              <Txt size="sm" tone="muted" style={{ marginTop: 2, lineHeight: 19 }}>{jobCopy.line}</Txt>
              {record.status === 'issued' ? (
                <Txt size="sm" tone="muted" style={{ marginTop: 2 }}>
                  {record.emailedAt
                    ? `Emailed to Lochie ${qldMoment(record.emailedAt) ?? ''}.`
                    : 'Not yet emailed to Lochie.'}
                </Txt>
              ) : null}
            </View>
            <View style={{ gap: 6, alignItems: 'flex-end' }}>
              <Chip label={jobCopy.chip.label} tone={jobCopy.chip.tone} />
              {record.status === 'issued' ? (
                <Chip label={record.emailedAt ? 'Emailed' : 'Not emailed'} tone={record.emailedAt ? 'pass' : 'warn'} />
              ) : null}
            </View>
          </Rowed>

          {pickingJob ? (
            <View style={{ gap: t.space(2) }}>
              <JobPicker
                heading="Which job were the works done under?"
                suggested={siteJobs}
                suggestedLabel={record.siteId ? 'This site’s jobs' : 'Open jobs on this phone'}
                emptyWhenNoneSuggested="No job on this phone is filed under this site. Search for it, or type the number below."
                emptyWhenNothingOnDevice="No jobs on this phone yet. Type the number below, or connect Simpro in Settings and sync."
                onPick={(job) => { if (job.externalId) void linkJob({ externalId: job.externalId, title: job.title }); }}
                onClose={() => setPickingJob(false)}
              />
              <Field
                label="Or a job number this phone does not hold yet"
                value={typedJob}
                onChangeText={setTypedJob}
                keyboardType="numeric"
                hint="It links by number and the title arrives with the next sync."
              />
              <Rowed gap={2}>
                <Chip
                  label="Link this number"
                  onPress={() => { if (/^\d+$/.test(typedJob.trim())) void linkJob({ externalId: typedJob.trim() }); }}
                />
              </Rowed>
            </View>
          ) : (
            <Rowed gap={2} wrap>
              <Chip label={record.jobExternalId ? 'Change job' : 'Link to a job'} onPress={() => { void openJobPicker(); }} />
              {locked && record.jobExternalId ? (
                <Chip
                  label={jobCopy.again ? 'Queue the PDF again' : 'Put the PDF on the job'}
                  onPress={() => { void putOnJob(record, !!record.attachedAt); }}
                />
              ) : null}
              {locked ? <Chip label={record.emailedAt ? 'Email Lochie again' : 'Email Lochie'} onPress={() => { void emailLochie(record); }} /> : null}
              {locked && !record.emailedAt ? <Chip label="Mark as emailed" onPress={markEmailed} /> : null}
            </Rowed>
          )}
          {working ? <Txt size="xs" tone="faint">Working…</Txt> : null}
        </Card>

        {locked ? (
          revising === null ? (
            <Card style={{ gap: t.space(2), borderLeftWidth: 3, borderLeftColor: t.color.pass }}>
              <Txt weight="700">{`Completed ${record.issuedAt ? formatAuDate(qldIsoDay(record.issuedAt) ?? record.issuedAt) : ''}`}</Txt>
              <Txt size="sm" tone="muted" style={{ lineHeight: 19 }}>
                {`Locked. A change goes out as revision ${record.revision + 1}, with the reason.`}
              </Txt>
              <Button title="Revise" variant="secondary" onPress={() => setRevising('')} />
            </Card>
          ) : (
            <Card style={{ gap: t.space(2) }}>
              <Txt weight="700">{`Revise as revision ${record.revision + 1}`}</Txt>
              <Field
                label="Why"
                value={revising}
                onChangeText={setRevising}
                multiline
                placeholder="e.g. Battery replaced after the test; new readings"
              />
              <Rowed gap={2}>
                <Button title="Reopen it" style={{ flex: 1 }} onPress={() => { void revise(); }} />
                <Button title="Cancel" variant="ghost" onPress={() => setRevising(null)} />
              </Rowed>
            </Card>
          )
        ) : null}

        {record.revision > 0 && !locked && record.revisionReason ? (
          <Banner tone="info" title={`Revision ${record.revision + 1} in progress`} body={`Reason: ${record.revisionReason}`} />
        ) : null}

        {/* -- What was done ---------------------------------------------- */}
        <View style={{ gap: t.space(2) }}>
          <Txt size="lg" weight="800" style={{ letterSpacing: -0.3, marginTop: t.space(1) }}>What was done?</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(2) }} pointerEvents={locked ? 'none' : 'auto'}>
            {WORK_TYPES.map((w) => (
              <WorkTile
                key={w.key}
                label={w.label}
                blurb={w.blurb}
                icon={WORK_ICONS[w.key]}
                on={record.workTypes.includes(w.key)}
                onPress={() => toggleType(w.key)}
              />
            ))}
          </View>
          {record.workTypesFrom ? <Txt size="xs" tone="faint" style={{ lineHeight: 17 }}>{record.workTypesFrom}</Txt> : null}
        </View>

        {/* -- What is left ----------------------------------------------- */}
        {!locked ? (
          blockers.length ? (
            <Outstanding issues={blockers} onGo={go} />
          ) : (
            <Banner tone="pass" title="Ready to complete" body="Nothing blocking is outstanding. Check the photos, then Complete." />
          )
        ) : null}

        {/* -- The sections ----------------------------------------------- */}
        {sections.map((s) => {
          const n = countFor(s.key);
          const next = nextAfter(s.key);
          return (
            <View
              key={s.key}
              onLayout={(e) => {
                sectionY.current[s.key] = e.nativeEvent.layout.y;
                if (scrollTo.current === s.key) {
                  scrollTo.current = null;
                  scrollRef.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - t.space(2)), animated: true });
                }
              }}
            >
              <SectionCard
                title={s.title}
                summary={summary(s.key) ?? s.blurb}
                open={open === s.key}
                onToggle={() => (open === s.key ? setOpen(null) : go(s.key))}
                blockers={locked ? undefined : n}
                icon={ICONS[s.key]}
              >
                <View style={{ gap: t.space(3) }} pointerEvents={locked ? 'none' : 'auto'}>
                  {body(s.key)}
                </View>
                {!locked && next ? (
                  <Button
                    title={`Next: ${sections.find((x) => x.key === next)?.title ?? ''}`}
                    variant="secondary"
                    onPress={() => go(next)}
                    icon={<MaterialCommunityIcons name="arrow-down" size={18} color={t.color.accentText} />}
                  />
                ) : null}
              </SectionCard>
            </View>
          );
        })}

        {cautions.length ? <Cautions issues={cautions} onGo={go} /> : null}

        {/* -- Complete --------------------------------------------------- */}
        <Rowed gap={2}>
          <Button
            title="Preview PDF"
            variant="secondary"
            style={{ flex: 1 }}
            loading={working === 'preview'}
            onPress={() => { void preview(); }}
            icon={<MaterialCommunityIcons name="file-pdf-box" size={18} color={t.color.accentText} />}
          />
          {!locked ? (
            <Button
              title="Complete and send"
              style={{ flex: 1.4 }}
              loading={working === 'complete'}
              onPress={onComplete}
              icon={<MaterialCommunityIcons name="send-check" size={18} color={t.color.onAccent} />}
            />
          ) : null}
        </Rowed>
        <Txt size="xs" tone="faint" style={{ lineHeight: 17 }}>
          {`Saves as you type. Complete locks the report, puts the PDF on the Simpro job and emails it to Lochie (${COMMISSIONING_INBOX}).`}
        </Txt>
      </ScrollView>
    </Screen>
  );
}

/** What a job change did about the old job's copy and the email, in a sentence or two, or nothing. */
function relinkWords(r: JobRelink): string | undefined {
  if (!r.previousJob) return undefined;
  const out: string[] = [];
  if (r.withdrawn) out.push(`The PDF waiting to go to job ${r.previousJob} has been taken off the queue.`);
  if (r.previousJobMayHaveIt) {
    out.push(`The PDF had already gone to job ${r.previousJob} (or was going). Remove it from that job's attachments in Simpro.`);
  }
  if (r.emailCleared) out.push(`Lochie's copy names job ${r.previousJob}, so the report says Not emailed until it goes again.`);
  return out.length ? out.join(' ') : undefined;
}

/** The section a report opens on: the first with something left, else the first. */
function firstOpen(r: CommissioningRecord): SectionKey | null {
  if (r.status === 'issued') return null;
  if (!r.workTypes.length) return null;
  const issues = validateCommissioning(r).filter((i) => i.blocking);
  const shown = sectionsFor(r.workTypes, r.ewis.power);
  return shown.find((s) => issues.some((i) => i.section === s.key))?.key ?? shown[0]?.key ?? null;
}

const plain = (n: number): string => String(Number(n.toFixed(1)));

/** The line under a closed section's title: what is in it, so it need not be opened to check. */
function sectionSummary(
  r: CommissioningRecord,
  key: SectionKey,
  loads: CommissioningLoads,
): string | undefined {
  switch (key) {
    case 'job':
      return [r.premisesName, r.clientName].filter((s) => s.trim()).join(' · ') || undefined;
    case 'panel': {
      const oldP = [r.panel.oldMake, r.panel.oldModel].filter((s) => s.trim()).join(' ');
      const newP = [r.panel.newMake, r.panel.newModel].filter((s) => s.trim()).join(' ');
      if (oldP && newP) return `${oldP} → ${newP}`;
      return newP || oldP || undefined;
    }
    case 'detection': {
      const d = detectionTotals(r.detection);
      return d.devices ? `${d.devices} replaced · ${d.tested} tested` : undefined;
    }
    case 'zones': {
      const total = zoneQtyTotal(r.zoneResults);
      return total ? `${total} devices in ${r.zoneResults.filter((z) => z.qty.trim()).length} zones` : undefined;
    }
    case 'fipLoad': {
      const f = loads.fip;
      const word = f ? sizingWord(f) : undefined;
      if (!f || !word || !f.result || f.fittedAh === undefined) return 'Not sized yet';
      return `${word} · ${plain(f.fittedAh)} Ah fitted, ${plain(f.result.requiredAh)} Ah needed`;
    }
    case 'ewis': {
      const e = loads.ewis;
      if (!e || e.amplifierState === 'incomplete' || !e.capacityW) return 'Not checked yet';
      const battery = e.battery ? sizingWord(e.battery) : undefined;
      return `${e.amplifierState === 'fail' ? 'OVERLOADED' : 'PASS'} · ${plain(e.totalW)} W on ${plain(e.capacityW)} W `
        + `(${Math.round((e.totalW / e.capacityW) * 100)}%)${battery ? ` · battery ${battery}` : ''}`;
    }
    case 'equipment': {
      const items = itemsFor(EQUIPMENT_ITEMS, r.workTypes);
      return `${items.filter((i) => r.equipment[i.key]).length} of ${items.length} answered`;
    }
    case 'confirmations': {
      const items = itemsFor(CONFIRMATION_ITEMS, r.workTypes);
      return `${items.filter((i) => r.confirmations[i.key]?.answer).length} of ${items.length} answered`;
    }
    case 'photos':
      return r.photos.length ? `${r.photos.length} photo${r.photos.length === 1 ? '' : 's'}` : 'None yet';
    case 'signoff':
      return [r.testerNames.trim(), r.testDate ? formatAuDate(r.testDate) : '', r.technicianSignature ? 'Signed' : 'Not signed']
        .filter(Boolean).join(' · ');
    default:
      return undefined;
  }
}

/** One of the four work types: a big tile, pressed with a thumb. */
function WorkTile({
  label, blurb, icon, on, onPress,
}: {
  label: string;
  blurb: string;
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  on: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      style={{
        flexBasis: '47%', flexGrow: 1, minHeight: 92, padding: t.space(3), gap: 4,
        borderRadius: t.radius.lg, borderWidth: on ? 2 : 1,
        borderColor: on ? t.color.accent : t.color.border,
        backgroundColor: on ? t.color.accentBg : t.color.surface,
      }}
    >
      <Rowed gap={2}>
        <MaterialCommunityIcons name={icon} size={22} color={on ? t.color.accentText : t.color.textMuted} />
        <View style={{ flex: 1 }} />
        <MaterialCommunityIcons
          name={on ? 'checkbox-marked-circle' : 'checkbox-blank-circle-outline'}
          size={22}
          color={on ? t.color.accentText : t.color.textFaint}
        />
      </Rowed>
      <Txt weight="800">{label}</Txt>
      <Txt size="xs" tone="muted">{blurb}</Txt>
    </Pressable>
  );
}

/** What stops Complete, one line per section, each opening its section. */
function Outstanding({ issues, onGo }: { issues: CommissioningIssue[]; onGo: (key: SectionKey) => void }) {
  const t = useTheme();
  const bySection = new Map<SectionKey, CommissioningIssue[]>();
  for (const i of issues) bySection.set(i.section, [...(bySection.get(i.section) ?? []), i]);
  return (
    <Card style={{ borderLeftWidth: 3, borderLeftColor: t.color.warn, gap: 2 }}>
      <Txt weight="700">{`${issues.length} thing${issues.length === 1 ? '' : 's'} to do before completing`}</Txt>
      {[...bySection.entries()].map(([section, list]) => (
        <Pressable
          key={section}
          onPress={() => onGo(section)}
          accessibilityRole="button"
          style={{ minHeight: 44, justifyContent: 'center', paddingVertical: 4 }}
        >
          <Rowed gap={2} align="flex-start">
            <Chip label={String(list.length)} tone="warn" />
            <View style={{ flex: 1 }}>
              <Txt size="sm" weight="700">{sectionTitle(section)}</Txt>
              <Txt size="sm" tone="muted" style={{ lineHeight: 19 }} numberOfLines={2}>
                {list[0]!.message}{list.length > 1 ? ` (+${list.length - 1} more)` : ''}
              </Txt>
            </View>
            <MaterialCommunityIcons name="chevron-right" size={20} color={t.color.textFaint} />
          </Rowed>
        </Pressable>
      ))}
    </Card>
  );
}

/** Worth a look before completing: never blocking. */
function Cautions({ issues, onGo }: { issues: CommissioningIssue[]; onGo: (key: SectionKey) => void }) {
  const t = useTheme();
  return (
    <Card style={{ borderLeftWidth: 3, borderLeftColor: t.color.info, gap: 2 }}>
      <Txt weight="700">Worth a look</Txt>
      {issues.map((i, n) => (
        <Pressable key={`${i.section}-${n}`} onPress={() => onGo(i.section)} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Txt size="sm" tone="muted" style={{ lineHeight: 19 }}>{`• ${i.message}`}</Txt>
        </Pressable>
      ))}
    </Card>
  );
}

