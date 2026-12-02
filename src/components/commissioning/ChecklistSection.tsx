import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  CONFIRMATION_ITEMS, EQUIPMENT_ITEMS, itemsFor, type Confirmation, type ConfirmationKey, type EquipmentKey,
} from '@/domain/commissioning';
import { useTheme } from '@/theme';
import { Button, Divider } from '@/components/ui';
import { YesNoRow } from './fields';
import type { SectionProps } from './types';

/**
 * What is fitted, and what was checked before leaving.
 *
 * Only the lines these works touch: a detector swap is not asked about lift
 * homing. Equipment lines take one tap each, with "Rest are N/A" for the long
 * tail; a confirmation answered No opens its note box on the spot.
 */
export function EquipmentSection({ record, patch }: SectionProps) {
  const t = useTheme();
  const items = itemsFor(EQUIPMENT_ITEMS, record.workTypes);
  const unanswered = items.filter((i) => !record.equipment[i.key]);
  const set = (key: EquipmentKey, v: (typeof record.equipment)[EquipmentKey]) =>
    patch({ equipment: { ...record.equipment, [key]: v } });

  return (
    <>
      {items.map((item, i) => (
        <React.Fragment key={item.key}>
          {i ? <Divider /> : null}
          <YesNoRow label={item.label} value={record.equipment[item.key] ?? ''} onChange={(v) => set(item.key, v)} />
        </React.Fragment>
      ))}
      {unanswered.length && unanswered.length < items.length ? (
        <Button
          title={`The other ${unanswered.length} are N/A`}
          variant="secondary"
          onPress={() => patch({
            equipment: { ...record.equipment, ...Object.fromEntries(unanswered.map((u) => [u.key, 'N/A'])) },
          })}
          icon={<MaterialCommunityIcons name="minus-circle-outline" size={18} color={t.color.accentText} />}
        />
      ) : null}
    </>
  );
}

export function ConfirmationsSection({ record, patch }: SectionProps) {
  const items = itemsFor(CONFIRMATION_ITEMS, record.workTypes);
  const set = (key: ConfirmationKey, change: Partial<Confirmation>) => {
    const was: Confirmation = record.confirmations[key] ?? { answer: '', note: '' };
    patch({ confirmations: { ...record.confirmations, [key]: { ...was, ...change } } });
  };

  return (
    <>
      {items.map((item, i) => {
        const c = record.confirmations[item.key];
        return (
          <React.Fragment key={item.key}>
            {i ? <Divider /> : null}
            <YesNoRow
              label={item.label}
              value={c?.answer ?? ''}
              onChange={(v) => set(item.key, { answer: v })}
              note={c?.note}
              onNote={(v) => set(item.key, { note: v })}
            />
          </React.Fragment>
        );
      })}
    </>
  );
}
