import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { newId } from '@/db';
import {
  detectionTotals, detectionTypeChoices, markUnansweredTested, newDetectionRow, reasonLabel, REPLACEMENT_REASONS,
  unansweredTestRows, wholeQty, type DetectionRow, type ReplacementReason,
} from '@/domain/commissioning';
import {
  detectionRowFromOffer, offerRowUntouched, rowForOffer, type DetectionOffer,
} from '@/services/commissioningAutofill';
import { useTheme } from '@/theme';
import { showAlert } from '@/components/alert';
import { Banner, Button, Card, Chip, Field, Label, Rowed, Txt } from '@/components/ui';
import { ChoiceChips, FieldRow, FigureField, YesNoRow } from './fields';
import { SubHead } from './PanelSection';
import type { SectionProps } from './types';

/**
 * Detection replacements: what came out, what went in, and why.
 *
 * Built around the quick-add line, because a replacement is usually "twelve
 * photo smokes in zone 3, end of life" and that is one line, not twelve
 * forms. Each row then needs only its Tested answer, which sits on the row
 * itself; the rest of the row opens when there is more to say.
 */
export function DetectionSection({
  record, patch, offers,
}: SectionProps & {
  /** The site's detectors by zone and type, where it has an imported config. */
  offers: readonly DetectionOffer[];
}) {
  const t = useTheme();
  const rows = record.detection;
  const totals = detectionTotals(rows);
  const types = detectionTypeChoices();
  const [qty, setQty] = useState('');
  const [type, setType] = useState('');
  const [zone, setZone] = useState('');
  const [reason, setReason] = useState<ReplacementReason | ''>('');
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const setRows = (next: DetectionRow[]) => patch({ detection: next });
  const change = (id: string, fields: Partial<DetectionRow>) =>
    setRows(rows.map((r) => (r.id === id ? { ...r, ...fields } : r)));

  const canQuickAdd = wholeQty(qty) > 0 && !!type.trim();
  const quickAdd = () => {
    if (!canQuickAdd) return;
    // Like for like is the usual replacement, so the type removed is the type
    // fitted until the technician says otherwise on the row.
    setRows([...rows, newDetectionRow(newId(), { qty: String(wholeQty(qty)), oldType: type, newType: type, zone: zone.trim(), reason })]);
    setQty('');
    setZone('');
  };

  // Unanswered rows only: a No stays a No, with its reason.
  const untested = unansweredTestRows(rows);

  const takeOff = (row: DetectionRow, offer: DetectionOffer) => {
    const remove = () => setRows(rows.filter((r) => r.id !== row.id));
    if (offerRowUntouched(row, offer)) {
      remove();
      return;
    }
    showAlert(
      `Take off the zone ${offer.zone} ${offer.label.toLowerCase()} row?`,
      'It has been answered or changed since it went on, and what it says goes with it.',
      [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Take it off', style: 'destructive', onPress: remove },
      ],
    );
  };

  return (
    <>
      <Banner
        tone={totals.devices && totals.tested === totals.devices ? 'pass' : 'info'}
        title={totals.devices
          ? `${totals.devices} device${totals.devices === 1 ? '' : 's'} replaced · ${totals.tested} tested`
          : 'No replacements yet'}
        body={totals.byType.length ? totals.byType.map((b) => `${b.qty} × ${b.type}`).join(', ') : 'Add a line below: how many, what type, which zone.'}
      />

      <Card style={{ gap: t.space(2.5), backgroundColor: t.color.surfaceAlt }}>
        <SubHead title="Quick add" note="How many, what type, which zone." />
        <FieldRow>
          <FigureField label="How many" value={qty} onChange={setQty} placeholder="12" />
          <Field label="Zone / loop" value={zone} onChangeText={setZone} placeholder="3 or L1 Z3" autoCapitalize="characters" />
        </FieldRow>
        <ChoiceChips label="Type" choices={types} value={type} onChange={setType} freeText={false} />
        <Label>Reason</Label>
        <Rowed gap={2} wrap>
          {REPLACEMENT_REASONS.map((r) => (
            <Chip key={r.key} label={r.label} selected={reason === r.key} onPress={() => setReason(reason === r.key ? '' : r.key)} />
          ))}
        </Rowed>
        <Button
          title={canQuickAdd ? `Add ${wholeQty(qty)} × ${type}${zone.trim() ? ` in zone ${zone.trim()}` : ''}` : 'Add'}
          onPress={quickAdd}
          disabled={!canQuickAdd}
          icon={<MaterialCommunityIcons name="plus" size={18} color={t.color.onAccent} />}
        />
      </Card>

      {offers.length ? (
        picking ? (
          <Card style={{ gap: t.space(2) }}>
            <Rowed style={{ justifyContent: 'space-between' }}>
              <Txt weight="700">From the panel config</Txt>
              <Button title="Done" variant="ghost" compact onPress={() => setPicking(false)} />
            </Rowed>
            <Txt size="xs" tone="faint" style={{ lineHeight: 17 }}>
              {`Tap the lines that were replaced: each adds a row with its zone and count, fitted like for like${
                reason ? `, reason ${reasonLabel(reason).toLowerCase()}` : ''}. Tap again to take it off.${
                reason ? '' : ' Pick a reason on the quick-add line first to give every row it.'}`}
            </Txt>
            <Rowed gap={2} wrap>
              {offers.map((o) => {
                // A toggle, so a second tap on a slow phone takes the row off rather than doubling the count.
                const added = rowForOffer(rows, o);
                return (
                  <Chip
                    key={`${o.zone}-${o.deviceType}`}
                    label={`${added ? '✓ ' : ''}Z${o.zone}${o.zoneText ? ` ${o.zoneText}` : ''} · ${o.qty} × ${o.label}`}
                    selected={!!added}
                    onPress={() => (added
                      ? takeOff(added, o)
                      : setRows([...rows, detectionRowFromOffer(o, newId(), { reason })]))}
                  />
                );
              })}
            </Rowed>
            {offers.some((o) => rowForOffer(rows, o)) ? (
              <Txt size="xs" tone="muted">
                {`${offers.filter((o) => rowForOffer(rows, o)).length} of ${offers.length} added below.`}
              </Txt>
            ) : null}
          </Card>
        ) : (
          <Button
            title="Pick from the panel config"
            variant="secondary"
            onPress={() => setPicking(true)}
            icon={<MaterialCommunityIcons name="database-import-outline" size={18} color={t.color.accentText} />}
          />
        )
      ) : null}

      {rows.map((r, i) => (
        <DetectionRowCard
          key={r.id}
          row={r}
          index={i}
          open={openRow === r.id}
          onToggle={() => setOpenRow(openRow === r.id ? null : r.id)}
          onChange={(fields) => change(r.id, fields)}
          onRemove={() => setRows(rows.filter((x) => x.id !== r.id))}
          types={types}
        />
      ))}

      {untested.length ? (
        <Button
          title={`Mark ${untested.length === rows.length ? 'all' : `the other ${untested.length}`} tested`}
          variant="secondary"
          onPress={() => setRows(markUnansweredTested(rows))}
          icon={<MaterialCommunityIcons name="check-all" size={18} color={t.color.accentText} />}
        />
      ) : null}
    </>
  );
}

function DetectionRowCard({
  row, index, open, onToggle, onChange, onRemove, types,
}: {
  row: DetectionRow;
  index: number;
  open: boolean;
  onToggle: () => void;
  onChange: (fields: Partial<DetectionRow>) => void;
  onRemove: () => void;
  types: string[];
}) {
  const t = useTheme();
  const q = wholeQty(row.qty);
  const what = row.newType.trim() || row.oldType.trim() || 'Type not given';
  const swapped = row.oldType.trim() && row.newType.trim() && row.oldType.trim() !== row.newType.trim()
    ? `${row.oldType.trim()} → ${row.newType.trim()}` : what;
  const headline = `${q ? `${q} × ` : ''}${swapped}`;
  const where = [row.zone.trim() ? `Zone ${row.zone.trim()}` : '', row.location.trim()].filter(Boolean).join(' · ');

  return (
    <Card style={{ gap: t.space(2) }}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityLabel={`Row ${index + 1}, ${headline}`}>
        <Rowed gap={2} align="flex-start">
          <View style={{ flex: 1 }}>
            <Txt weight="700">{headline}</Txt>
            <Txt size="sm" tone="muted">
              {[where || 'No zone', row.reason ? reasonLabel(row.reason) : 'No reason yet'].join(' · ')}
            </Txt>
          </View>
          <MaterialCommunityIcons name={open ? 'chevron-up' : 'pencil-outline'} size={20} color={t.color.textFaint} />
        </Rowed>
      </Pressable>

      <YesNoRow
        label="Tested?"
        value={row.tested}
        answers={['YES', 'NO']}
        onChange={(v) => onChange({ tested: v })}
        note={row.note}
        onNote={(v) => onChange({ note: v })}
        noteLabel="Why not tested"
      />

      {open ? (
        <View style={{ gap: t.space(2.5) }}>
          <FieldRow>
            <FigureField label="How many" value={row.qty} onChange={(v) => onChange({ qty: v })} />
            <Field label="Zone / loop" value={row.zone} onChangeText={(v) => onChange({ zone: v })} autoCapitalize="characters" />
          </FieldRow>
          <Field label="Location" value={row.location} onChangeText={(v) => onChange({ location: v })} placeholder="Level 2 corridor" />
          <ChoiceChips label="Removed" choices={types} value={row.oldType} onChange={(v) => onChange({ oldType: v })} />
          <ChoiceChips
            label="Fitted (type or model)"
            choices={types}
            value={row.newType}
            onChange={(v) => onChange({ newType: v })}
            placeholder="Type or model fitted"
          />
          <Label>Reason</Label>
          <Rowed gap={2} wrap>
            {REPLACEMENT_REASONS.map((r) => (
              <Chip
                key={r.key}
                label={r.label}
                selected={row.reason === r.key}
                onPress={() => onChange({ reason: row.reason === r.key ? '' : r.key })}
              />
            ))}
          </Rowed>
          {row.reason === 'other' ? (
            <Field label="The reason, in a few words" value={row.reasonNote ?? ''} onChangeText={(v) => onChange({ reasonNote: v })} />
          ) : null}
          <Field
            label="Date code of the ones removed"
            value={row.dateCode}
            onChangeText={(v) => onChange({ dateCode: v })}
            placeholder="e.g. 2014"
            autoCapitalize="characters"
          />
          <Rowed>
            <View style={{ flex: 1 }} />
            <Button title="Remove this row" variant="ghost" compact onPress={onRemove} />
          </Rowed>
        </View>
      ) : null}
    </Card>
  );
}
