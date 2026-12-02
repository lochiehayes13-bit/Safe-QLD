import React from 'react';
import { Pressable, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { loadFromDraft, type LoadDraft } from '@/calc/batteryLoads';
import { useTheme } from '@/theme';
import { Button, Card, Field, Rowed, Txt } from '@/components/ui';

/**
 * One line of a battery load schedule: what it is, how many, and its standby
 * and alarm current.
 *
 * Moved out of the battery calculator so the commissioning report's itemised
 * load list is the same row, typed the same way, as the calculator it hands
 * its figures to. Without a catalogue picker (`onPickDevice` absent) the
 * "From catalogue" button is simply not drawn.
 */
export function BatteryLoadRow({
  load,
  onChange,
  onRemove,
  onPickDevice,
}: {
  load: LoadDraft;
  onChange: (patch: Partial<LoadDraft>) => void;
  onRemove: () => void;
  onPickDevice?: () => void;
}) {
  const t = useTheme();
  const figures = loadFromDraft(load);
  return (
    <Card>
      <Rowed gap={2} align="flex-start">
        <View style={{ flex: 1 }}>
          <Field label="Load" value={load.label} onChangeText={(v) => onChange({ label: v })} placeholder="Description" />
        </View>
        <Pressable onPress={onRemove} hitSlop={10} style={{ paddingTop: 22 }}>
          <MaterialCommunityIcons name="close-circle-outline" size={22} color={t.color.textFaint} />
        </Pressable>
      </Rowed>
      <Rowed gap={2} align="flex-start" style={{ marginTop: t.space(2) }}>
        <View style={{ flex: 0.8 }}>
          <Field label="Qty" value={load.quantity} onChangeText={(v) => onChange({ quantity: v })} keyboardType="decimal-pad" />
        </View>
        <View style={{ flex: 1.1 }}>
          <Field
            label="Standby"
            value={load.standbyMa}
            onChangeText={(v) => onChange({ standbyMa: v })}
            keyboardType="decimal-pad"
            suffix="mA"
          />
        </View>
        <View style={{ flex: 1.1 }}>
          <Field
            label="Alarm"
            value={load.alarmMa}
            onChangeText={(v) => onChange({ alarmMa: v })}
            keyboardType="decimal-pad"
            suffix="mA"
          />
        </View>
      </Rowed>
      {load.note ? <Txt size="xs" tone="faint" style={{ marginTop: 6 }}>{load.note}</Txt> : null}
      <Rowed style={{ justifyContent: 'space-between', marginTop: 6 }}>
        <Txt size="xs" tone="faint" style={{ flex: 1 }}>
          Subtotal {(figures.quantity * figures.standbyMa).toFixed(1)} mA standby · {(figures.quantity * figures.alarmMa).toFixed(1)} mA alarm
        </Txt>
        {onPickDevice ? <Button title="From catalogue" variant="ghost" compact onPress={onPickDevice} /> : null}
      </Rowed>
    </Card>
  );
}
