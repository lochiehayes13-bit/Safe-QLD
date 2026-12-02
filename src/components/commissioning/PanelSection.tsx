import React from 'react';
import { View } from 'react-native';
import type { PanelDetails, YesNo } from '@/domain/commissioning';
import { useTheme } from '@/theme';
import { Field, Label, Rowed, Segmented, Txt } from '@/components/ui';
import { ChoiceChips, ClockField, FieldRow, FigureField, YesNoRow } from './fields';
import type { SectionProps } from './types';

/**
 * The panel: the old one out (on a replacement), the new one in, and the
 * monitoring signal proved.
 *
 * Makes are chips because a technician fits the same half-dozen brands, and a
 * model list follows the make where the import catalogue knows its models.
 * Both still take free text: the list will never hold every panel there is.
 */
export function PanelSection({
  record, patch, makes, modelsFor,
}: SectionProps & {
  /** The make chips: the common makes, the catalogue's, the site's and earlier reports'. */
  makes: readonly string[];
  /** The catalogue's models for a make, where it knows any. */
  modelsFor: (make: string) => string[];
}) {
  const t = useTheme();
  const p = record.panel;
  const set = (change: Partial<PanelDetails>) => patch({ panel: { ...p, ...change } });
  const replacing = record.workTypes.includes('fip-replacement');

  return (
    <>
      {replacing ? (
        <View style={{ gap: t.space(2.5) }}>
          <SubHead title="Old panel" note="The panel that came out." />
          <ChoiceChips label="Make" choices={makes} value={p.oldMake} onChange={(v) => set({ oldMake: v })} placeholder="Or type the make" />
          <ChoiceChips
            label="Model"
            choices={modelsFor(p.oldMake)}
            value={p.oldModel}
            onChange={(v) => set({ oldModel: v })}
            placeholder="Model"
          />
          <Label>What happened to it</Label>
          <Segmented
            value={p.oldFate || 'none'}
            onChange={(v) => set({ oldFate: v === 'none' ? '' : v })}
            options={[
              { value: 'none' as const, label: 'Not said' },
              { value: 'removed' as const, label: 'Removed' },
              { value: 'left-on-site' as const, label: 'Left on site' },
            ]}
          />
        </View>
      ) : null}

      <View style={{ gap: t.space(2.5) }}>
        <SubHead title={replacing ? 'New panel' : 'Panel'} note={replacing ? 'The panel fitted today.' : undefined} />
        <ChoiceChips label="Make" choices={makes} value={p.newMake} onChange={(v) => set({ newMake: v })} placeholder="Or type the make" />
        <ChoiceChips
          label="Model"
          choices={modelsFor(p.newMake)}
          value={p.newModel}
          onChange={(v) => set({ newModel: v })}
          placeholder="Model"
        />
        <FieldRow>
          <Field label="Firmware" value={p.firmware} onChangeText={(v) => set({ firmware: v })} autoCapitalize="none" />
          <Field label="Serial" value={p.serial} onChangeText={(v) => set({ serial: v })} autoCapitalize="characters" />
        </FieldRow>
        <Field label="Location" value={p.location} onChangeText={(v) => set({ location: v })} placeholder="Ground floor main entry" />
        <FieldRow>
          <FigureField label="Loops" value={p.loops} onChange={(v) => set({ loops: v })} />
          <FigureField label="Zones" value={p.zones} onChange={(v) => set({ zones: v })} />
        </FieldRow>
      </View>

      <View style={{ gap: t.space(2.5) }}>
        <SubHead title="Monitoring" note="The alarm signal, proved to the monitoring provider." />
        <YesNoRow
          label="Is the panel monitored?"
          value={p.monitored}
          answers={['YES', 'NO']}
          onChange={(v: YesNo) => set({ monitored: v })}
        />
        {p.monitored === 'YES' ? (
          <>
            <FieldRow>
              <Field label="Monitoring provider" value={p.monitoringProvider} onChangeText={(v) => set({ monitoringProvider: v })} autoCapitalize="words" />
              <Field label="Brigade / ASE id" value={p.brigadeId} onChangeText={(v) => set({ brigadeId: v })} autoCapitalize="characters" />
            </FieldRow>
            <YesNoRow
              label="Did the provider receive the alarm signal?"
              value={p.signalReceived}
              answers={['YES', 'NO']}
              onChange={(v) => set({ signalReceived: v })}
              note={p.signalNote}
              onNote={(v) => set({ signalNote: v })}
              noteLabel="What happened, and what was arranged"
            />
            {p.signalReceived === 'YES' ? (
              <FieldRow>
                <ClockField label="Time received" value={p.signalTime} onChange={(v) => set({ signalTime: v })} />
                <Field label="Operator" value={p.signalOperator} onChangeText={(v) => set({ signalOperator: v })} autoCapitalize="words" />
              </FieldRow>
            ) : null}
          </>
        ) : null}
      </View>
    </>
  );
}

/** A heading inside a section. */
export function SubHead({ title, note }: { title: string; note?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 2, marginTop: t.space(1) }}>
      <Rowed gap={2}>
        <View style={{ width: 3, height: 14, borderRadius: 2, backgroundColor: t.color.accent }} />
        <Txt weight="800">{title}</Txt>
      </Rowed>
      {note ? <Txt size="xs" tone="faint">{note}</Txt> : null}
    </View>
  );
}
