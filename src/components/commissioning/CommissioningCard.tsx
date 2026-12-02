import React, { useCallback } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { deleteCommissioning } from '@/db/commissioningRepo';
import { canDeleteCommissioning, type CommissioningRecord } from '@/domain/commissioning';
import { blockingIssues, commissioningChips, workTypesText } from '@/domain/commissioningCheck';
import { describeActionFailure } from '@/domain/loadFailure';
import { formatAuDate } from '@/export/sheets';
import { showAlert } from '@/components/alert';
import { Button, Card, Chip, Rowed, Txt } from '@/components/ui';

/**
 * One commissioning report in the list: where, which job, what was done, and
 * where its PDF has got to.
 *
 * The chips are the same function the job card reads (commissioningChips), so
 * the list and the job cannot say two different things about the same report.
 */
export function CommissioningCard({
  record, onDeleted,
}: {
  record: CommissioningRecord;
  /** Called after a draft is deleted, so the list can read itself again. */
  onDeleted: () => void | Promise<void>;
}) {
  const blockers = record.status === 'draft' ? blockingIssues(record).length : 0;
  const detail = [
    record.jobExternalId ? `Job ${record.jobExternalId}` : 'No job',
    record.testDate ? formatAuDate(record.testDate) : '',
    workTypesText(record) || 'Works not picked',
  ].filter(Boolean).join(' · ');

  const onDelete = useCallback(() => {
    showAlert('Delete this draft?', 'Nothing on it is kept. Photos stay on the phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteCommissioning(record.id);
            await onDeleted();
          } catch (e) {
            showAlert('Not deleted', describeActionFailure(e, 'deleting the draft'));
          }
        },
      },
    ]);
  }, [record.id, onDeleted]);

  return (
    <Card onPress={() => router.push({ pathname: '/commissioning/[id]', params: { id: record.id } })}>
      <Txt weight="700">{record.premisesName || 'Premises not named'}</Txt>
      {record.premisesAddress ? <Txt size="sm" tone="muted" numberOfLines={1}>{record.premisesAddress}</Txt> : null}
      <Txt size="sm" tone="muted">{detail}</Txt>
      <Rowed gap={2} wrap style={{ marginTop: 6 }}>
        {commissioningChips(record).map((c) => (
          <Chip key={c.label} label={c.label} tone={c.tone === 'default' ? 'default' : c.tone} />
        ))}
        {blockers ? <Chip label={`${blockers} to do`} tone="warn" /> : null}
        {record.status === 'draft' && !blockers ? <Chip label="Ready to complete" tone="pass" /> : null}
      </Rowed>
      {canDeleteCommissioning(record) ? (
        <Rowed>
          <View style={{ flex: 1 }} />
          <Button title="Delete draft" variant="ghost" compact onPress={onDelete} />
        </Rowed>
      ) : null}
    </Card>
  );
}
