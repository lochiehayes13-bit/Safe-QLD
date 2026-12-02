import React from 'react';
import { View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { addZoneRow, zoneQtyTotal } from '@/domain/baseline';
import { confirmZoneRows, unconfirmedZoneRows, type CommissioningZoneRow } from '@/domain/commissioning';
import { useTheme } from '@/theme';
import { Banner, Button, Field, Rowed, Txt } from '@/components/ui';
import type { SectionProps } from './types';

/**
 * The template's zone test table: zone, how many devices, what they are.
 *
 * Filled from the site's panel config where the phone holds one, through the
 * baseline form's own fill — blanks only, so a row the technician typed is
 * never touched. A filled row is the config's word, not a test, so it stays
 * marked until it is confirmed or changed (CommissioningZoneRow).
 */
export function ZoneResultsSection({
  record, patch, canFill, onFill,
}: SectionProps & {
  /** The site has an imported config to fill from. */
  canFill: boolean;
  onFill: () => void;
}) {
  const t = useTheme();
  const rows = record.zoneResults;
  const setRows = (next: CommissioningZoneRow[]) => patch({ zoneResults: next });
  const change = (i: number, fields: Partial<CommissioningZoneRow>) => {
    const next = [...rows];
    // A row the technician has changed is theirs.
    const { fromConfig: _, ...row } = rows[i]!;
    next[i] = { ...row, ...fields };
    setRows(next);
  };
  const unconfirmed = unconfirmedZoneRows(rows).length;
  const addMany = (n: number) => {
    let next = rows;
    for (let k = 0; k < n; k++) next = addZoneRow(next);
    setRows(next);
  };
  const last = rows[rows.length - 1];

  return (
    <>
      <Banner
        tone="info"
        title={`Total ${zoneQtyTotal(rows)} device${zoneQtyTotal(rows) === 1 ? '' : 's'} in ${rows.filter((z) => z.qty.trim()).length} zone${rows.filter((z) => z.qty.trim()).length === 1 ? '' : 's'}`}
        body={canFill ? 'Fill from the panel config counts each zone\'s devices for you. It only fills blank rows.' : undefined}
      />
      {unconfirmed ? (
        <Banner
          tone="warn"
          title={`${unconfirmed} row${unconfirmed === 1 ? '' : 's'} from the panel config, not confirmed`}
          body="The config says what is on each zone, not what you tested today. Check the rows marked below against your tests, then confirm them. A row you change counts as yours."
        />
      ) : null}
      {unconfirmed ? (
        <Rowed gap={2} wrap>
          <Button
            title="They were all tested"
            onPress={() => setRows(confirmZoneRows(rows))}
            icon={<MaterialCommunityIcons name="check-all" size={18} color={t.color.onAccent} />}
          />
          <Button
            title="Clear them"
            variant="ghost"
            onPress={() => setRows(rows.map((z) => (z.fromConfig ? { zone: z.zone, qty: '', deviceTypes: '' } : z)))}
          />
        </Rowed>
      ) : null}
      {canFill ? (
        <Button
          title="Fill from the panel config"
          variant="secondary"
          onPress={onFill}
          icon={<MaterialCommunityIcons name="auto-fix" size={18} color={t.color.accentText} />}
        />
      ) : null}

      {rows.map((z, i) => (
        <Rowed key={z.zone} gap={2} align="flex-end">
          <View style={{ width: 46, paddingBottom: t.space(4) }}>
            <Txt size="sm" tone={z.fromConfig ? 'warn' : 'muted'} weight="800">Z{z.zone}</Txt>
            {z.fromConfig ? <Txt size="xs" tone="warn">config</Txt> : null}
          </View>
          <View style={{ width: 78 }}>
            <Field label={i === 0 ? 'Qty' : undefined} value={z.qty} onChangeText={(v) => change(i, { qty: v })} keyboardType="numeric" />
          </View>
          <View style={{ flex: 1 }}>
            <Field
              label={i === 0 ? 'Device types' : undefined}
              value={z.deviceTypes}
              onChangeText={(v) => change(i, { deviceTypes: v })}
              placeholder="24 smoke, 3 heat"
            />
          </View>
        </Rowed>
      ))}

      <Rowed gap={2} wrap>
        <Button
          title="Add a zone"
          variant="ghost"
          compact
          icon={<MaterialCommunityIcons name="plus" size={16} color={t.color.accentText} />}
          onPress={() => addMany(1)}
        />
        <Button title="Add 8" variant="ghost" compact onPress={() => addMany(8)} />
        {last ? (
          <Button
            title={`Remove Z${last.zone}`}
            variant="ghost"
            compact
            icon={<MaterialCommunityIcons name="minus" size={16} color={t.color.accentText} />}
            onPress={() => setRows(rows.slice(0, -1))}
          />
        ) : null}
      </Rowed>
    </>
  );
}
