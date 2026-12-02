import React, { useState } from 'react';
import { Image, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { svgFromDataUri, withInk } from '@/domain/signature';
import { useTheme } from '@/theme';
import { SignaturePad } from '@/components/SignaturePad';
import { Button, Chip, Field, Label, Rowed, Txt } from '@/components/ui';
import { DayField } from './fields';
import { SubHead } from './PanelSection';
import type { SectionProps } from './types';

/**
 * Who tested it, when, and their signature; the client's representative if
 * one was there to sign.
 *
 * The tester names offer the people the phone already knows — the name in
 * Settings, whoever is signed in to Simpro, the technicians booked on the job
 * — so the box is one tap rather than a name typed with gloves on.
 */
export function SignOffSection({
  record, patch, locked, people,
}: SectionProps & {
  /** Names to offer as chips, in order, once each. */
  people: readonly string[];
}) {
  const t = useTheme();
  const names = record.testerNames.split(/\s*[,&]\s*|\s+and\s+/).map((n) => n.trim()).filter(Boolean);
  const has = (n: string) => names.some((x) => x.toLowerCase() === n.toLowerCase());
  const toggle = (n: string) => {
    const next = has(n) ? names.filter((x) => x.toLowerCase() !== n.toLowerCase()) : [...names, n];
    patch({ testerNames: next.join(', ') });
  };

  return (
    <>
      <View style={{ gap: t.space(2) }}>
        <Field label="Tester name(s)" value={record.testerNames} onChangeText={(v) => patch({ testerNames: v })} autoCapitalize="words" />
        {people.length && !locked ? (
          <Rowed gap={2} wrap>
            {people.map((n) => <Chip key={n} label={n} selected={has(n)} onPress={() => toggle(n)} />)}
          </Rowed>
        ) : null}
      </View>
      <DayField label="Test date" value={record.testDate} onChange={(d) => patch({ testDate: d || undefined })} />

      <SignatureBlock
        label="Technician signature"
        value={record.technicianSignature}
        locked={locked}
        onChange={(v) => patch({ technicianSignature: v ?? '' })}
      />

      <View style={{ gap: t.space(2) }}>
        <SubHead title="Client representative" note="Optional. Their name and signature if someone was on site to sign." />
        <Field label="Name" value={record.clientRepName} onChangeText={(v) => patch({ clientRepName: v })} autoCapitalize="words" />
        <SignatureBlock
          label="Client signature"
          value={record.clientSignature}
          locked={locked}
          onChange={(v) => patch({ clientSignature: v ?? '' })}
        />
      </View>
    </>
  );
}

/** The pad while it can be signed; the signature itself once the report is complete. */
function SignatureBlock({
  label, value, locked, onChange,
}: {
  label: string;
  value: string;
  locked: boolean;
  onChange: (v: string | undefined) => void;
}) {
  const t = useTheme();
  /*
   * A signature already on a draft is shown as it was signed, not as an
   * empty pad: the pad holds strokes, not the stored image, so reopening a
   * signed draft drew a blank box that read as unsigned.
   *
   * Only one already there when the block mounts, though. The pad saves at
   * the end of every stroke, and swapping it for the image on that first save
   * kept a name signed in five strokes as its first squiggle. A signature
   * being drawn keeps its pad until the section is closed.
   */
  const signed = value.startsWith('data:image/');
  const [showStored, setShowStored] = useState(signed);
  // Drawn from the SVG itself: Image cannot draw SVG on a phone, and showed an empty box.
  const svg = svgFromDataUri(value);
  if (locked || (signed && showStored)) {
    return (
      <View style={{ gap: 6 }}>
        <Rowed style={{ justifyContent: 'space-between' }}>
          <Label>{label}</Label>
          {!locked ? <Button title="Sign again" variant="ghost" compact onPress={() => setShowStored(false)} /> : null}
        </Rowed>
        {signed ? (
          <View style={{ backgroundColor: t.color.surfaceAlt, borderRadius: t.radius.md, padding: t.space(2) }}>
            {svg ? (
              <View accessible accessibilityLabel={label}>
                <SvgXml xml={withInk(svg, t.color.text)} width="100%" height={90} />
              </View>
            ) : (
              <Image source={{ uri: value }} accessibilityLabel={label} resizeMode="contain" style={{ width: '100%', height: 90 }} />
            )}
          </View>
        ) : (
          <Txt size="sm" tone="muted">Not signed.</Txt>
        )}
      </View>
    );
  }
  return (
    <SignaturePad label={label} value={value} onChange={onChange} />
  );
}
