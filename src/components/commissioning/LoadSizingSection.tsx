import React, { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { draftFromFigures, figureText } from '@/calc/batteryLoads';
import { newId } from '@/db';
import type { CatalogueItem } from '@/db/catalogueRepo';
import {
  DEFAULT_BATTERY_TYPE, ewisRunsOffFip, hasFipWork, type BatteryAgeing, type BatteryReadings, type FipLoad,
} from '@/domain/commissioning';
import { milliampHint, sizingWord, type LoadSizing } from '@/domain/commissioningLoad';
import { useTheme } from '@/theme';
import { BatteryLoadRow } from '@/components/BatteryLoadRow';
import { DevicePicker } from '@/components/DevicePicker';
import { Banner, Button, Chip, Field, Label, Rowed, Segmented, Txt } from '@/components/ui';
import { ChoiceChips, DayField, FieldRow, FigureField, Verdict, WorkingLine } from './fields';
import { SubHead } from './PanelSection';
import type { SectionProps } from './types';

/**
 * The FIP's standby battery, sized while the technician is still at the panel.
 *
 * The answer is the app's battery calculator's, called with the readings
 * typed here (domain/commissioningLoad.ts), and it updates as each figure goes
 * in: a technician who reads NOT ENOUGH with the cabinet still open can fit
 * the bigger battery today rather than come back for it.
 */
export function LoadSizingSection({
  record, patch, sizing, from,
}: SectionProps & {
  sizing: LoadSizing;
  /** The premises, for the battery calculator's "from" line. */
  from: string;
}) {
  const t = useTheme();
  const fip = record.fipLoad;
  const set = (change: Partial<FipLoad>) => patch({ fipLoad: { ...fip, ...change } });
  const [pickingFor, setPickingFor] = useState<string | null>(null);

  const changeLoad = (id: string, fields: Partial<FipLoad['loads'][number]>) =>
    set({ loads: fip.loads.map((l) => (l.id === id ? { ...l, ...fields } : l)) });
  const addLoad = (row: FipLoad['loads'][number]) => set({ loads: [...fip.loads, row] });

  /** The calculator's catalogue fill: label and currents, the quantity left as the technician set it. */
  const applyDevice = (item: CatalogueItem) => {
    if (!pickingFor) return;
    const noAlarm = item.alarmMa === null || item.alarmMa === undefined;
    changeLoad(pickingFor, {
      label: `${item.brand} ${item.partNumber}`,
      standbyMa: figureText(item.quiescentMa ?? 0),
      alarmMa: figureText(item.alarmMa ?? item.quiescentMa ?? 0),
      note: noAlarm ? 'Alarm not published; standby used. Check the datasheet.' : `From ${item.brand} datasheet.`,
    });
    setPickingFor(null);
  };

  return (
    <>
      {ewisRunsOffFip(record.workTypes, record.ewis.power) ? (
        <Banner
          tone="info"
          title="The EWIS runs off this battery"
          body={hasFipWork(record.workTypes)
            ? 'Take the full alarm current with the EWS in alarm too, or add its amplifiers to the load list.'
            : 'No panel work on this job, but the EWIS is on the FIP\'s supply, so its battery has to carry the EWS. '
              + 'Take the currents at the FIP with the EWS in alarm.'}
        />
      ) : null}
      <Label>The load</Label>
      <Segmented
        value={fip.mode}
        onChange={(v) => set({ mode: v })}
        options={[
          { value: 'measured' as const, label: 'Measured at panel' },
          { value: 'itemised' as const, label: 'Itemised loads' },
        ]}
      />

      {fip.mode === 'itemised' ? (
        <View style={{ gap: t.space(2) }}>
          <Txt size="xs" tone="faint">Standby and alarm current per line, in mA. Door holders draw in standby only.</Txt>
          {fip.loads.map((l) => (
            <BatteryLoadRow
              key={l.id}
              load={l}
              onChange={(fields) => changeLoad(l.id, fields)}
              onRemove={() => set({ loads: fip.loads.filter((x) => x.id !== l.id) })}
              onPickDevice={() => setPickingFor(l.id)}
            />
          ))}
          <Rowed gap={2} wrap>
            <Chip label="+ Load" onPress={() => addLoad(draftFromFigures(newId(), { label: '' }))} />
            <Chip label="+ Panel" onPress={() => addLoad(draftFromFigures(newId(), { label: 'Panel (FIP) quiescent' }))} />
            <Chip
              label="+ Door holders"
              onPress={() => addLoad(draftFromFigures(newId(), { label: 'Door holders', alarmMa: 0, note: 'Draw in standby, release in alarm.' }))}
            />
            <Chip label="+ ASE" onPress={() => addLoad(draftFromFigures(newId(), { label: 'ASE', isAse: true, note: 'Qty 0 if the site has none.' }))} />
          </Rowed>
          <DevicePicker visible={pickingFor !== null} onClose={() => setPickingFor(null)} onPick={applyDevice} />
        </View>
      ) : null}

      <BatteryBlock readings={fip} onChange={(c) => set(c)} sizing={sizing} measured={fip.mode === 'measured'} where="the panel" />

      <Field
        label="Primary power and source"
        value={fip.primarySupply}
        onChangeText={(v) => set({ primarySupply: v })}
        placeholder="230 V a.c. from DB-G, circuit 14"
      />

      <LoadResult sizing={sizing} title="FIP battery" />

      {sizing.state === 'fail' ? (
        <Field
          label="Does not pass — what was done or agreed"
          value={fip.failNote}
          onChangeText={(v) => set({ failNote: v })}
          multiline
          placeholder="e.g. 2 × 17 Ah fitted today; quoted 2 × 26 Ah to the client"
        />
      ) : null}

      {fip.mode === 'measured' && fip.quiescentA.trim() && fip.alarmA.trim() ? (
        <Button
          title="Open in the battery calculator"
          variant="ghost"
          onPress={() => router.push({
            pathname: '/tools/battery',
            /*
             * The report's whole basis, not just its currents: the calculator
             * starts at 24 h and L = 1.25, and opened with only the currents it
             * answered PASS for a battery this report calls NOT ENOUGH at 72 h.
             */
            params: {
              quiescentA: fip.quiescentA.trim(),
              alarmA: fip.alarmA.trim(),
              installedAh: fip.ah.trim(),
              monitored: fip.monitored ? '1' : '0',
              alarmMinutes: fip.alarmMinutes.trim(),
              L: String(sizing.L),
              source: 'commissioning',
              from,
            },
          })}
          icon={<MaterialCommunityIcons name="calculator-variant-outline" size={18} color={t.color.accentText} />}
        />
      ) : null}
    </>
  );
}

const AGEING_CHOICES: { value: 'dates' | Exclude<BatteryAgeing, ''>; label: string }[] = [
  { value: 'dates', label: 'From the dates' },
  { value: 'new', label: 'New' },
  { value: 'in-service', label: 'Over 12 months' },
];

/**
 * A battery as it is read on site: currents, what is fitted, its dates, the
 * standby period and the supply. The FIP's and an EWIS's own battery are the
 * same readings, so they are the same block.
 */
export function BatteryBlock({
  readings: r, onChange, sizing, measured, where, alarmNote,
}: {
  readings: BatteryReadings;
  onChange: (change: Partial<BatteryReadings>) => void;
  sizing: LoadSizing;
  /** Show the two measured currents (the FIP's itemised mode has its load list instead). */
  measured: boolean;
  /** "the panel", "the ECP": where the currents are read. */
  where: string;
  /** Said under the alarm period where its default is only the calculator's. */
  alarmNote?: string;
}) {
  const t = useTheme();
  const [more, setMore] = useState(!!(r.panelMaxAh.trim() || r.tempC.trim()));
  const qHint = milliampHint(r.quiescentA);
  const aHint = milliampHint(r.alarmA);

  return (
    <>
      {measured ? (
        <View style={{ gap: t.space(2) }}>
          <SubHead title="Currents" note={`Measured at ${where}, in amps.`} />
          <FieldRow>
            <FigureField label="Quiescent" value={r.quiescentA} onChange={(v) => onChange({ quiescentA: v })} unit="A" placeholder="0.215" hint={qHint?.message} />
            <FigureField label="Full alarm" value={r.alarmA} onChange={(v) => onChange({ alarmA: v })} unit="A" placeholder="1.40" hint={aHint?.message} />
          </FieldRow>
          {qHint || aHint ? (
            <Rowed gap={2} wrap>
              {qHint ? <Chip label={`Quiescent is ${qHint.amps} A`} tone="warn" onPress={() => onChange({ quiescentA: qHint.amps })} /> : null}
              {aHint ? <Chip label={`Full alarm is ${aHint.amps} A`} tone="warn" onPress={() => onChange({ alarmA: aHint.amps })} /> : null}
            </Rowed>
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: t.space(2.5) }}>
        <SubHead title="Battery fitted" />
        <FieldRow>
          <FigureField label="Capacity" value={r.ah} onChange={(v) => onChange({ ah: v })} unit="Ah" placeholder="17" />
          <FigureField label="Voltage" value={r.voltage} onChange={(v) => onChange({ voltage: v })} unit="V" />
        </FieldRow>
        <Rowed gap={2} wrap>
          {['7', '12', '17', '26', '38', '40'].map((ah) => (
            <Chip key={ah} label={`${ah} Ah`} selected={r.ah.trim() === ah} onPress={() => onChange({ ah })} />
          ))}
          {['12', '24'].map((v) => (
            <Chip key={`v${v}`} label={`${v} V`} selected={r.voltage.trim() === v} onPress={() => onChange({ voltage: v })} />
          ))}
        </Rowed>
        <ChoiceChips label="Type" choices={[DEFAULT_BATTERY_TYPE]} value={r.type} onChange={(v) => onChange({ type: v })} />
        <FieldRow>
          <DayField label="Manufactured" value={r.made} onChange={(d) => onChange({ made: d })} today={false} />
          <DayField label="Installed" value={r.installed} onChange={(d) => onChange({ installed: d })} />
        </FieldRow>
        <Label>Battery age (sets L)</Label>
        <Segmented
          value={r.ageing || 'dates'}
          onChange={(v) => onChange({ ageing: v === 'dates' ? '' : v })}
          options={AGEING_CHOICES}
        />
        <Txt size="xs" tone="faint">{`L = ${sizing.L} · ${sizing.ageing.why}`}</Txt>
      </View>

      <View style={{ gap: t.space(2.5) }}>
        <SubHead title="Standby" note="24 h only where the power-supply-failure signal is monitored. Otherwise 72 h." />
        <Segmented
          value={r.monitored ? 'yes' : 'no'}
          onChange={(v) => onChange({ monitored: v === 'yes' })}
          options={[
            { value: 'no' as const, label: 'Not monitored · 72 h' },
            { value: 'yes' as const, label: 'Monitored · 24 h' },
          ]}
        />
        <FigureField label="Alarm period" value={r.alarmMinutes} onChange={(v) => onChange({ alarmMinutes: v })} unit="min" hint={alarmNote} />
      </View>

      <View style={{ gap: t.space(2.5) }}>
        <SubHead title="Supply and charger" note="Optional, but the charger check needs them." />
        <FieldRow>
          <FigureField label="PSU rating" value={r.psuRatingA} onChange={(v) => onChange({ psuRatingA: v })} unit="A" />
          <FigureField label="Charge current" value={r.chargeCurrentA} onChange={(v) => onChange({ chargeCurrentA: v })} unit="A" />
        </FieldRow>
        <FieldRow>
          <FigureField label="Float measured" value={r.floatV} onChange={(v) => onChange({ floatV: v })} unit="V" />
          <FigureField label="Maker's float" value={r.floatSpecV} onChange={(v) => onChange({ floatSpecV: v })} unit="V" />
        </FieldRow>
        {sizing.float ? <Txt size="xs" tone="faint">{sizing.float.note}</Txt> : null}
        {more ? (
          <FieldRow>
            <FigureField label="Cabinet max" value={r.panelMaxAh} onChange={(v) => onChange({ panelMaxAh: v })} unit="Ah" />
            <FigureField label="Battery temp" value={r.tempC} onChange={(v) => onChange({ tempC: v })} unit="°C" signed />
          </FieldRow>
        ) : (
          <Button title="Cabinet size and temperature" variant="ghost" compact onPress={() => setMore(true)} />
        )}
      </View>
    </>
  );
}

const plain = (n: number): string => String(Number(n.toFixed(2)));

/** The answer: PASS or NOT ENOUGH, the calculator's own warnings, and the working on request. */
export function LoadResult({ sizing, title }: { sizing: LoadSizing; title: string }) {
  const t = useTheme();
  const [working, setWorking] = useState(false);

  if (sizing.state === 'incomplete' || !sizing.result || sizing.fittedAh === undefined) {
    return (
      <Banner
        tone="info"
        title={`${title}: enter the readings to size it`}
        body={sizing.missing.length ? `Still needed: ${sizing.missing.join('; ')}.` : undefined}
      />
    );
  }

  const res = sizing.result;
  const required = plain(res.requiredAh);
  const capacity = sizing.capacityPasses
    ? `${plain(sizing.fittedAh)} Ah fitted · ${required} Ah needed · ${plain(sizing.spareAh ?? 0)} Ah spare${sizing.sparePct !== undefined ? ` (${sizing.sparePct}%)` : ''}`
    : `${plain(sizing.fittedAh)} Ah fitted · ${required} Ah needed · ${plain(-(sizing.spareAh ?? 0))} Ah short.`
      + `${res.recommendedAh !== null ? ` Next standard size ${res.recommendedAh} Ah.` : ''}`;
  const verdictTitle = `${title} ${sizingWord(sizing) ?? ''}`.trim();

  return (
    <View style={{ gap: t.space(2) }}>
      <Verdict pass={sizing.state === 'pass'} title={verdictTitle} detail={`${capacity} ${res.standbyHours} h standby, ${plain(res.alarmHours * 60)} min alarm.`} />
      {sizing.failures.map((f) => <Banner key={f} tone="fail" title="Does not pass" body={f} />)}
      {sizing.warnings.map((w) => <Banner key={w} tone="warn" title="Worth a look" body={w} />)}
      <Button
        title={working ? 'Hide the working' : 'Show the working'}
        variant="ghost"
        compact
        onPress={() => setWorking(!working)}
        icon={<MaterialCommunityIcons name={working ? 'chevron-up' : 'function-variant'} size={16} color={t.color.accentText} />}
      />
      {working ? (
        <View style={{ backgroundColor: t.color.surfaceAlt, borderRadius: t.radius.md, padding: t.space(3) }}>
          {sizing.working.map((w) => (
            <WorkingLine
              key={w.label}
              label={w.label}
              value={w.value}
              tone={w.label === 'Fitted' ? (sizing.capacityPasses ? 'pass' : 'fail') : undefined}
            />
          ))}
          {sizing.infos.map((i) => <Txt key={i} size="xs" tone="muted" style={{ marginTop: 4 }}>{i}</Txt>)}
        </View>
      ) : null}
      <Txt size="xs" tone="faint" style={{ lineHeight: 16 }}>{sizing.source}</Txt>
    </View>
  );
}
