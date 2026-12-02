import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { findCommissioningForJob } from '@/db/commissioningRepo';
import { syncEntry, type JobRecord, type SyncEntry } from '@/db/opsRepo';
import type { CommissioningRecord } from '@/domain/commissioning';
import { commissioningChips } from '@/domain/commissioningCheck';
import { commissioningJobCopy } from '@/domain/commissioningLink';
import { describeActionFailure } from '@/domain/loadFailure';
import { qldMoment } from '@/domain/qldTime';
import { findOrStartForJob } from '@/services/commissioningStart';
import { useTheme } from '@/theme';
import { showAlert } from '@/components/alert';
import { Button, Chip, Rowed, Txt } from '@/components/ui';

/**
 * "Commissioning report" on the job card, with where the job's report is up to.
 *
 * Opens the job's report where it has one, and starts one filled from the job
 * where it does not — so the button is the same one tap whether the
 * technician is starting the paperwork or coming back to finish it. The chips
 * under it are the list's chips: draft or completed, on the job or waiting,
 * emailed to Lochie or not.
 *
 * The navigation itself is the job card's (`onOpen`), so the route is written
 * out where the app's link audit looks for it.
 */
export function JobCommissioningButton({
  job, onOpen,
}: {
  job: JobRecord;
  onOpen: (id: string, filled?: string[]) => void;
}) {
  const t = useTheme();
  const [record, setRecord] = useState<CommissioningRecord | null | undefined>(undefined);
  const [row, setRow] = useState<SyncEntry | null | undefined>(undefined);
  const [readFailed, setReadFailed] = useState(false);
  const [starting, setStarting] = useState(false);

  const read = useCallback(async () => {
    try {
      const found = await findCommissioningForJob({ externalId: job.externalId, localId: job.id });
      setRecord(found);
      setReadFailed(false);
      setRow(found?.attachmentQueueId ? await syncEntry(found.attachmentQueueId).catch(() => undefined) : undefined);
    } catch {
      // The button still works: pressing it reads again and opens or starts.
      setRecord(null);
      setReadFailed(true);
    }
  }, [job.externalId, job.id]);

  useFocusEffect(useCallback(() => { void read(); }, [read]));

  const open = async () => {
    setStarting(true);
    try {
      const started = await findOrStartForJob(job);
      setRecord(started.record);
      onOpen(started.record.id, started.created ? started.filled : undefined);
    } catch (e) {
      showAlert('Could not open the report', describeActionFailure(e, 'starting the commissioning report'));
    } finally {
      setStarting(false);
    }
  };

  const jobCopy = record && record.status === 'issued' ? commissioningJobCopy({
    jobExternalId: record.jobExternalId,
    issued: true,
    attachedAt: record.attachedAt,
    queuedAt: record.attachedAt ? qldMoment(record.attachedAt) : undefined,
    hasRow: !!record.attachmentQueueId,
    row,
  }) : undefined;

  return (
    <View style={{ gap: t.space(1.5) }}>
      <Button
        title={record ? 'Commissioning report' : 'Commissioning report for this job'}
        variant="secondary"
        loading={starting}
        onPress={() => { void open(); }}
        icon={<MaterialCommunityIcons name="clipboard-check-multiple-outline" size={18} color={t.color.accentText} />}
      />
      {record ? (
        <Rowed gap={2} wrap>
          {commissioningChips(record, jobCopy).map((c) => <Chip key={c.label} label={c.label} tone={c.tone} />)}
        </Rowed>
      ) : record === null ? (
        <Txt size="xs" tone="faint">
          {readFailed
            ? 'Could not check for a report on this job. The button still opens or starts one.'
            : 'FIP, detection or EWIS works: starts filled from this job.'}
        </Txt>
      ) : null}
    </View>
  );
}
