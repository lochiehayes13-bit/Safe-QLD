import React, { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  findCommissioningForJob, linkCommissioningJob, listCommissioning, type CommissioningToFollowUp,
} from '@/db/commissioningRepo';
import { jobsByExternalIds, openJobPicks, type JobPick } from '@/db/opsRepo';
import { listSitePicks, type SitePick } from '@/db/repo';
import { commissioningSearchFields } from '@/domain/commissioningLink';
import { followUpMatches } from '@/domain/formFollowUp';
import { describeActionFailure, describeLoadFailure } from '@/domain/loadFailure';
import { findOrStartForJob, startWithoutJob, type StartedCommissioning } from '@/services/commissioningStart';
import { useTheme } from '@/theme';
import { showAlert } from '@/components/alert';
import { CommissioningCard } from '@/components/commissioning/CommissioningCard';
import { JobPicker } from '@/components/JobPicker';
import { SitePicker } from '@/components/SitePicker';
import {
  Banner, Button, Card, EmptyState, Field, Rowed, Screen, SearchBox, SectionHeader, Txt,
} from '@/components/ui';

/**
 * Every commissioning report on the phone: FIP replacements, new panels,
 * detector replacements and EWIS works.
 *
 * Drafts first, then completed reports whose PDF has not yet both reached the
 * job and gone to Lochie, then everything settled (the order is the query's,
 * listCommissioning). A new report starts from the job it was done under, so
 * it arrives filled from the job; a site or nothing at all still works, for
 * works done before the office booked them.
 */
export default function CommissioningListScreen() {
  const t = useTheme();
  const [records, setRecords] = useState<CommissioningToFollowUp[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [starting, setStarting] = useState<'job' | 'site' | null>(null);
  const [openJobs, setOpenJobs] = useState<JobPick[]>([]);
  const [sites, setSites] = useState<SitePick[]>([]);
  const [typedJob, setTypedJob] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setFailed(null);
    try {
      setRecords(await listCommissioning());
    } catch (e) {
      setRecords((was) => was ?? []);
      setFailed(describeLoadFailure(e, 'the commissioning reports on this phone'));
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const shown = useMemo(
    () => (records ?? []).filter((r) => followUpMatches(commissioningSearchFields(r), query)),
    [records, query],
  );
  const drafts = shown.filter((r) => r.status === 'draft');
  const toSend = shown.filter((r) => r.status === 'issued' && (!r.attachedAt || !r.emailedAt));
  const done = shown.filter((r) => r.status === 'issued' && r.attachedAt && r.emailedAt);

  const opened = (started: StartedCommissioning) => {
    setStarting(null);
    setTypedJob('');
    router.push({
      pathname: '/commissioning/[id]',
      params: started.created && started.filled.length
        ? { id: started.record.id, filled: started.filled.join('\n') }
        : { id: started.record.id },
    });
  };

  /** The picker opens once its list has come back, so a read that threw never shows an empty picker as an answer. */
  const pickJob = async () => {
    try {
      setOpenJobs(await openJobPicks(40));
      setStarting('job');
    } catch (e) {
      showAlert('Could not list the jobs', describeActionFailure(e, 'reading the open jobs'));
    }
  };

  const pickSite = async () => {
    try {
      setSites(await listSitePicks());
      setStarting('site');
    } catch (e) {
      showAlert('Could not list the sites', describeActionFailure(e, 'reading the site list'));
    }
  };

  const startFor = async (externalId: string, title?: string) => {
    setBusy(true);
    try {
      const job = (await jobsByExternalIds([externalId]))[0];
      if (job) {
        opened(await findOrStartForJob(job));
        return;
      }
      // A number the office read down the phone, not on this device yet. One
      // report per job, as the job card keeps it: a number that already has a
      // report opens that one, rather than a second draft the job card would
      // then open in its place.
      const existing = await findCommissioningForJob({ externalId });
      if (existing) {
        opened({ record: existing, created: false, filled: [], notFilled: [] });
        return;
      }
      // Otherwise start the report and link it by number; the title comes with the sync.
      const started = await startWithoutJob();
      await linkCommissioningJob(started.record.id, { externalId, title });
      opened(started);
    } catch (e) {
      showAlert('Not started', describeActionFailure(e, 'starting the commissioning report'));
    } finally {
      setBusy(false);
    }
  };

  const startAtSite = async (siteId?: string) => {
    setBusy(true);
    try {
      opened(await startWithoutJob(siteId));
    } catch (e) {
      showAlert('Not started', describeActionFailure(e, 'starting the commissioning report'));
    } finally {
      setBusy(false);
    }
  };

  const card = (r: CommissioningToFollowUp) => <CommissioningCard key={r.id} record={r} onDeleted={load} />;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Commissioning reports' }} />

      <Txt size="sm" tone="muted" style={{ lineHeight: 19 }}>
        FIP replacements, new panels, detector replacements and EWIS works. Completed reports go onto the job and to Lochie.
      </Txt>

      {starting === 'job' ? (
        <View style={{ gap: t.space(2) }}>
          <JobPicker
            heading="Which job were the works done under?"
            suggested={openJobs}
            suggestedLabel="Open jobs on this phone, newest first"
            emptyWhenNoneSuggested="No open jobs on this phone. Search for the job, or type its number below."
            emptyWhenNothingOnDevice="No jobs on this phone yet. Type the number below, or connect Simpro in Settings and sync."
            busy={busy}
            onPick={(job) => { if (job.externalId) void startFor(job.externalId, job.title); }}
            onClose={() => setStarting(null)}
          />
          <Card style={{ gap: t.space(2) }}>
            <Field
              label="Or a job number this phone does not hold yet"
              value={typedJob}
              onChangeText={setTypedJob}
              keyboardType="numeric"
              hint="It links by number and the job's details arrive with the next sync."
            />
            <Button
              title="Start with this number"
              variant="secondary"
              disabled={!/^\d+$/.test(typedJob.trim()) || busy}
              onPress={() => { void startFor(typedJob.trim()); }}
            />
          </Card>
        </View>
      ) : starting === 'site' ? (
        <Card style={{ gap: t.space(2) }}>
          <Rowed style={{ justifyContent: 'space-between' }}>
            <Txt weight="700">Which site?</Txt>
            <Button title="Close" variant="ghost" compact onPress={() => setStarting(null)} />
          </Rowed>
          <Txt size="sm" tone="muted">The site&rsquo;s panel config fills the zone table. Link the job on the report later.</Txt>
          <SitePicker sites={sites} onChange={(siteId: string) => { void startAtSite(siteId); }} />
          <Button title="Start with no site" variant="ghost" onPress={() => { void startAtSite(); }} />
        </Card>
      ) : (
        <View style={{ gap: t.space(2) }}>
          <Button
            title="New report from a job"
            onPress={() => { void pickJob(); }}
            icon={<MaterialCommunityIcons name="plus" size={18} color={t.color.onAccent} />}
          />
          <Button
            title="No job yet? Start from a site"
            variant="secondary"
            onPress={() => { void pickSite(); }}
            icon={<MaterialCommunityIcons name="office-building-outline" size={18} color={t.color.accentText} />}
          />
        </View>
      )}

      {failed ? <Banner tone="fail" title="Reports not loaded" body={failed} /> : null}

      {records === null ? (
        <Card><Txt size="sm" tone="muted">Reading the reports…</Txt></Card>
      ) : !records.length ? (
        failed ? null : (
          <EmptyState
            icon="clipboard-check-multiple-outline"
            title="No commissioning reports yet"
            body="Start one from the job — or from the job card's Commissioning report button."
          />
        )
      ) : (
        <>
          <SearchBox value={query} onChange={setQuery} placeholder="Site, suburb, client, works or job" />
          {!shown.length ? <Txt size="sm" tone="muted">No report matches that.</Txt> : null}

          {drafts.length ? (
            <>
              <SectionHeader title={`Drafts (${drafts.length})`} />
              {drafts.map(card)}
            </>
          ) : null}
          {toSend.length ? (
            <>
              <SectionHeader title={`Still to send (${toSend.length})`} />
              {toSend.map(card)}
            </>
          ) : null}
          {done.length ? (
            <>
              <SectionHeader title={`Completed and sent (${done.length})`} />
              {done.map(card)}
            </>
          ) : null}
          <Txt size="xs" tone="faint" style={{ lineHeight: 17 }}>
            Completed reports can&rsquo;t be deleted: they are the record of the works. Revise one to change it.
          </Txt>
        </>
      )}
    </Screen>
  );
}
