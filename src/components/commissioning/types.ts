import type { CommissioningPatch } from '@/db/commissioningRepo';
import type { CommissioningRecord } from '@/domain/commissioning';

/**
 * What every section of the commissioning screen is handed: the record, and
 * the one way to change it. The patch is the changed parts only, so two
 * sections saving in quick succession cannot overwrite each other with a
 * stale copy (Form 72's PartProps).
 */
export interface SectionProps {
  record: CommissioningRecord;
  /** Completed and not reopened: shown, not editable. */
  locked: boolean;
  patch: (p: CommissioningPatch) => void;
}
