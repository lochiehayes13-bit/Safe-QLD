import React from 'react';
import { Pressable, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { parseFigure } from '@/calc/batteryLoads';
import { GUIDE_NOTE } from '@/calc/speakerLine';
import { newId } from '@/db';
import {
  newAmplifier, newCircuit, type Amplifier, type BatteryReadings, type EwisCircuit, type EwisDetails, type LineVoltage,
} from '@/domain/commissioning';
import { amplifierLabel, EWIS_ALARM_NOTE, ohmsText, type CircuitCheck, type EwisCheck } from '@/domain/commissioningLoad';
import { useTheme } from '@/theme';
import { Banner, Button, Card, Chip, Field, Label, Rowed, Segmented, Txt } from '@/components/ui';
import { BatteryBlock, LoadResult } from './LoadSizingSection';
import { ChoiceChips, FieldRow, FigureField, Verdict } from './fields';
import { SubHead } from './PanelSection';
import type { SectionProps } from './types';

/** Said under a guide box whose figure the check cannot use, rather than swapping in the default unseen. */
function unused(typed: string, used: number, wants: string): string | undefined {
  const n = parseFigure(typed);
  if (!typed.trim() || (n !== undefined && Math.abs(n / 100 - used) < 1e-9)) return undefined;
  return `Using ${Math.round(used * 100)}%: this wants ${wants}.`;
}

/**
 * The EWIS or OWS: amplifiers, speaker circuits, and the ECP's battery.
 *
 * Each circuit's expected impedance is worked from its taps (Z = V² / P) as
 * the load goes in, so the meter reading is checked against it the moment it
 * is typed: a reading well under means more load than the taps say or a
 * partial short, well over means an open or a missing speaker. How far is
 * "well", and how hard an amplifier may be driven, are Safe QLD's guides,
 * editable and labelled as guides.
 */
export function EwisSection({
  record, patch, check, makes,
}: SectionProps & {
  check: EwisCheck;
  makes: readonly string[];
}) {
  const t = useTheme();
  const e = record.ewis;
  const set = (change: Partial<EwisDetails>) => patch({ ewis: { ...e, ...change } });
  const setAmp = (id: string, fields: Partial<Amplifier>) =>
    set({ amplifiers: e.amplifiers.map((a) => (a.id === id ? { ...a, ...fields } : a)) });
  const setCircuit = (id: string, fields: Partial<EwisCircuit>) =>
    set({ circuits: e.circuits.map((c) => (c.id === id ? { ...c, ...fields } : c)) });
  const addCircuits = (n: number) => {
    const start = e.circuits.length;
    const added = Array.from({ length: n }, (_, k) => newCircuit(newId(), {
      name: `Zone ${start + k + 1}`,
      ampId: e.amplifiers.length === 1 ? e.amplifiers[0]!.id : '',
    }));
    set({ circuits: [...e.circuits, ...added] });
  };
  const byId = new Map(check.circuits.map((c) => [c.id, c]));

  return (
    <>
      <View style={{ gap: t.space(2.5) }}>
        <SubHead title="ECP" note="The emergency control panel." />
        <ChoiceChips label="Make" choices={makes} value={e.ecpMake} onChange={(v) => set({ ecpMake: v })} placeholder="Or type the make" />
        <FieldRow>
          <Field label="Model" value={e.ecpModel} onChangeText={(v) => set({ ecpModel: v })} />
          <Field label="Location" value={e.ecpLocation} onChangeText={(v) => set({ ecpLocation: v })} />
        </FieldRow>
        <Label>Line voltage</Label>
        <Segmented
          value={e.lineVoltage}
          onChange={(v: LineVoltage) => set({ lineVoltage: v })}
          options={[
            { value: '100' as const, label: '100 V' },
            { value: '70' as const, label: '70 V' },
            { value: '50' as const, label: '50 V' },
          ]}
        />
      </View>

      <View style={{ gap: t.space(2.5) }}>
        <SubHead title="Amplifiers" note="Rating as on the plate. Qty is how many of this one share its circuits." />
        {e.amplifiers.map((a, i) => (
          <Card key={a.id} style={{ gap: t.space(2) }}>
            <Rowed>
              <Txt weight="700" style={{ flex: 1 }}>{amplifierLabel(a, i)}</Txt>
              <Pressable
                onPress={() => set({
                  amplifiers: e.amplifiers.filter((x) => x.id !== a.id),
                  circuits: e.circuits.map((c) => (c.ampId === a.id ? { ...c, ampId: '' } : c)),
                })}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${amplifierLabel(a, i)}`}
                style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <MaterialCommunityIcons name="close-circle-outline" size={22} color={t.color.textFaint} />
              </Pressable>
            </Rowed>
            <FieldRow>
              <Field label="Make" value={a.make} onChangeText={(v) => setAmp(a.id, { make: v })} />
              <Field label="Model" value={a.model} onChangeText={(v) => setAmp(a.id, { model: v })} />
            </FieldRow>
            <FieldRow>
              <FigureField label="Rating" value={a.ratingW} onChange={(v) => setAmp(a.id, { ratingW: v })} unit="W" placeholder="120" />
              <FigureField label="Qty" value={a.qty} onChange={(v) => setAmp(a.id, { qty: v })} placeholder="1" />
            </FieldRow>
          </Card>
        ))}
        <Button
          title="Add an amplifier"
          variant="secondary"
          onPress={() => set({ amplifiers: [...e.amplifiers, newAmplifier(newId())] })}
          icon={<MaterialCommunityIcons name="plus" size={18} color={t.color.accentText} />}
        />
      </View>

      <View style={{ gap: t.space(2.5) }}>
        <SubHead
          title="Speaker circuits"
          note={`Speakers × tap, or the total. The meter should read about V² ÷ W on a ${e.lineVoltage} V line.`}
        />
        {e.circuits.map((c) => (
          <CircuitCard
            key={c.id}
            circuit={c}
            result={byId.get(c.id)}
            amplifiers={e.amplifiers}
            onChange={(fields) => setCircuit(c.id, fields)}
            onRemove={() => set({ circuits: e.circuits.filter((x) => x.id !== c.id) })}
          />
        ))}
        <Rowed gap={2} wrap>
          <Button title="Add a circuit" variant="secondary" compact onPress={() => addCircuits(1)} />
          <Button title="Add 8" variant="ghost" compact onPress={() => addCircuits(8)} />
        </Rowed>
      </View>

      <AmplifierResult check={check} />

      <View style={{ gap: t.space(2.5) }}>
        <SubHead title="Guides" note={GUIDE_NOTE} />
        <FieldRow>
          <FigureField
            label="Impedance band ±"
            value={e.tolerancePct}
            onChange={(v) => set({ tolerancePct: v })}
            unit="%"
            hint={unused(e.tolerancePct, check.tolerance, 'a band between 0 and 100%')}
          />
          <FigureField
            label="Amplifier load guide"
            value={e.loadGuidePct}
            onChange={(v) => set({ loadGuidePct: v })}
            unit="%"
            hint={unused(e.loadGuidePct, check.guide, 'a share of the rating, up to 100%')}
          />
        </FieldRow>
      </View>

      <View style={{ gap: t.space(2.5) }}>
        <SubHead title="Strobes and warden phones" />
        <FieldRow>
          <FigureField label="Internal strobes" value={e.strobesInternal} onChange={(v) => set({ strobesInternal: v })} />
          <FigureField label="External strobes" value={e.strobesExternal} onChange={(v) => set({ strobesExternal: v })} />
          <FigureField label="Warden phones" value={e.wardenPhones} onChange={(v) => set({ wardenPhones: v })} />
        </FieldRow>
      </View>

      <View style={{ gap: t.space(2.5) }}>
        <SubHead title="EWIS power" note="Its own battery is sized here. Off the FIP's supply, the FIP battery is sized under FIP load and battery." />
        <Rowed gap={2} wrap>
          <Chip label="Own battery" selected={e.power === 'own'} onPress={() => set({ power: e.power === 'own' ? '' : 'own' })} />
          <Chip label="Off the FIP's supply" selected={e.power === 'fip'} onPress={() => set({ power: e.power === 'fip' ? '' : 'fip' })} />
        </Rowed>
        {e.power === 'fip' ? (
          <Txt size="xs" tone="faint" style={{ lineHeight: 17 }}>
            Runs off the FIP&rsquo;s supply, so the FIP battery carries it. Size it under FIP load and battery, with the
            currents taken with the EWS in alarm.
          </Txt>
        ) : null}
      </View>

      {e.power === 'own' && check.battery ? (
        <>
          <BatteryBlock
            readings={e.battery}
            onChange={(c: Partial<BatteryReadings>) => set({ battery: { ...e.battery, ...c } })}
            sizing={check.battery}
            measured
            where="the ECP"
            alarmNote={EWIS_ALARM_NOTE}
          />
          <LoadResult sizing={check.battery} title="EWIS battery" />
        </>
      ) : null}

      {check.state === 'fail' ? (
        <Field
          label="Does not pass — what was done or agreed"
          value={e.failNote}
          onChangeText={(v) => set({ failNote: v })}
          multiline
        />
      ) : null}
    </>
  );
}

function CircuitCard({
  circuit: c, result, amplifiers, onChange, onRemove,
}: {
  circuit: EwisCircuit;
  result: CircuitCheck | undefined;
  amplifiers: readonly Amplifier[];
  onChange: (fields: Partial<EwisCircuit>) => void;
  onRemove: () => void;
}) {
  const t = useTheme();
  const flag = result?.check.flag;
  const tone = flag === 'ok' ? 'pass' : flag === 'low' || flag === 'high' ? 'fail' : 'muted';
  const flagWord = flag === 'ok' ? 'OK' : flag === 'low' ? 'LOW' : flag === 'high' ? 'HIGH' : '';
  return (
    <Card style={{ gap: t.space(2) }}>
      <Rowed gap={2}>
        <View style={{ flex: 1 }}>
          <Field value={c.name} onChangeText={(v) => onChange({ name: v })} placeholder="Zone 1" />
        </View>
        <Pressable
          onPress={onRemove}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${c.name || 'this circuit'}`}
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <MaterialCommunityIcons name="close-circle-outline" size={22} color={t.color.textFaint} />
        </Pressable>
      </Rowed>
      {amplifiers.length > 1 ? (
        <Rowed gap={2} wrap>
          {amplifiers.map((a, i) => (
            <Chip
              key={a.id}
              label={amplifierLabel(a, i)}
              selected={c.ampId === a.id}
              onPress={() => onChange({ ampId: c.ampId === a.id ? '' : a.id })}
            />
          ))}
        </Rowed>
      ) : null}
      <Rowed gap={2} align="flex-start">
        <View style={{ flex: 1 }}>
          <FigureField label="Speakers" value={c.speakers} onChange={(v) => onChange({ speakers: v })} />
        </View>
        <View style={{ flex: 1 }}>
          <FigureField label="Tap" value={c.tapW} onChange={(v) => onChange({ tapW: v })} unit="W" />
        </View>
        <View style={{ flex: 1 }}>
          <FigureField label="Or total" value={c.totalW} onChange={(v) => onChange({ totalW: v })} unit="W" />
        </View>
      </Rowed>
      <Rowed gap={1.5} wrap>
        {['0.5', '1', '2', '3', '5', '6'].map((w) => (
          <Chip key={w} label={`${w} W`} selected={c.tapW.trim() === w} onPress={() => onChange({ tapW: w })} />
        ))}
      </Rowed>
      <FigureField
        label="Measured impedance"
        value={c.measuredOhms}
        onChange={(v) => onChange({ measuredOhms: v })}
        unit="Ω"
      />
      {result?.loadW !== undefined ? (
        <View style={{ gap: 2 }}>
          <Rowed gap={2} wrap>
            <Txt size="sm" weight="700">{`${ohmsText(result.loadW)} W`}</Txt>
            <Txt size="sm" tone="muted">{`· expect ${ohmsText(result.expectedOhms ?? 0)} Ω`}</Txt>
            {result.measuredOhms !== undefined ? <Txt size="sm" tone="muted">{`· reads ${ohmsText(result.measuredOhms)} Ω`}</Txt> : null}
            {flagWord ? <Chip label={flagWord} tone={tone === 'muted' ? 'default' : tone} /> : null}
          </Rowed>
          {flag === 'low' || flag === 'high' ? <Txt size="xs" tone="fail">{result.check.meaning}</Txt> : null}
          {result.check.lowOhms !== undefined && result.check.highOhms !== undefined ? (
            <Txt size="xs" tone="faint">{`Band ${ohmsText(result.check.lowOhms)}–${ohmsText(result.check.highOhms)} Ω (Safe QLD guide)`}</Txt>
          ) : null}
        </View>
      ) : null}
      {flag === 'low' || flag === 'high' ? (
        <Field label="Note" value={c.note} onChangeText={(v) => onChange({ note: v })} placeholder="What was found" />
      ) : null}
    </Card>
  );
}

/** Each amplifier's loading, or the pool's, with PASS / OVER GUIDE / OVERLOADED. */
function AmplifierResult({ check }: { check: EwisCheck }) {
  const t = useTheme();
  if (check.amplifierState === 'incomplete') {
    return (
      <Banner
        tone="info"
        title="Amplifier loading: enter the amplifiers and circuits"
        body={check.missing.length ? `Still needed: ${check.missing.join('; ')}.` : undefined}
      />
    );
  }
  return (
    <View style={{ gap: t.space(2) }}>
      {check.amps.map((a) => {
        const load = a.load;
        if (!load) return null;
        const pct = Math.round(load.fraction * 100);
        const word = load.verdict === 'overloaded' ? 'OVERLOADED' : load.verdict === 'over-guide' ? 'PASS, over the guide' : 'PASS';
        return (
          <Verdict
            key={a.id}
            pass={load.verdict === 'overloaded' ? false : load.verdict === 'over-guide' ? 'warn' : true}
            title={`${a.label}: ${word}`}
            detail={`${ohmsText(load.loadW)} W on ${ohmsText(load.capacityW)} W — ${pct}%. `
              + (load.headroomW >= 0 ? `${ohmsText(load.headroomW)} W headroom.` : `${ohmsText(-load.headroomW)} W over.`)}
          />
        );
      })}
      {check.pooled ? (
        <Txt size="xs" tone="warn" style={{ lineHeight: 17 }}>
          Some circuits are not assigned to an amplifier, so the amplifiers are checked together. Tap an amplifier on each
          circuit to check each one.
        </Txt>
      ) : null}
      <Txt size="xs" tone="faint">{`The ${Math.round(check.guide * 100)}% loading guide is a Safe QLD guide, not a figure from a standard.`}</Txt>
    </View>
  );
}
