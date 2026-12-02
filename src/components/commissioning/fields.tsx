import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { parseFigure } from '@/calc/batteryLoads';
import { nowIso } from '@/db';
import type { YesNo } from '@/domain/commissioning';
import { dayBox, readDayBox } from '@/domain/dayEntry';
import { qldClock, qldIsoDay, typedClock } from '@/domain/qldTime';
import { useTheme } from '@/theme';
import { Chip, Field, Label, Rowed, Txt } from '@/components/ui';

/**
 * The commissioning report's inputs, sized for a technician in gloves.
 *
 * Every box holds exactly what was typed (the battery calculator's lesson: a
 * box that turns "0." into 0 loses the point before the 5 arrives), figures
 * open the number pad and carry their unit, and every choice is a big button
 * rather than a list. The date and yes/no rows are the baseline screen's,
 * with a "Today" and a note added, so the two forms behave the same in the
 * hand.
 */

/**
 * One section of the report: a header that opens and closes it, saying
 * whether it is done.
 *
 * Closed, the header carries a one-line summary of what is in it, so a
 * technician scrolling back up sees "Ampac FireFinder → Pertronic F220"
 * rather than having to open the section to check.
 */
export function SectionCard({
  title, summary, open, onToggle, blockers, children, icon,
}: {
  title: string;
  summary?: string;
  open: boolean;
  onToggle: () => void;
  /** Blocking issues left in the section; 0 shows a tick. Undefined shows neither. */
  blockers?: number;
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  children: React.ReactNode;
}) {
  const t = useTheme();
  const done = blockers === 0;
  return (
    <View
      style={{
        backgroundColor: t.color.surface,
        borderRadius: t.radius.lg,
        borderWidth: 1,
        borderColor: open ? t.color.borderStrong : t.color.border,
        overflow: 'hidden',
      }}
    >
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          onToggle();
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}${done ? ', done' : blockers ? `, ${blockers} to do` : ''}`}
        style={{ minHeight: t.touch, paddingHorizontal: t.space(4), paddingVertical: t.space(3), justifyContent: 'center' }}
      >
        <Rowed gap={3}>
          <View
            style={{
              width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
              backgroundColor: done ? t.color.passBg : blockers ? t.color.warnBg : t.color.accentBg,
            }}
          >
            <MaterialCommunityIcons
              name={done ? 'check' : icon}
              size={20}
              color={done ? t.color.pass : blockers ? t.color.warn : t.color.accentText}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Txt weight="700">{title}</Txt>
            {!open && summary ? <Txt size="sm" tone="muted" numberOfLines={1}>{summary}</Txt> : null}
          </View>
          {blockers ? <Chip label={`${blockers} to do`} tone="warn" /> : null}
          <MaterialCommunityIcons name={open ? 'chevron-up' : 'chevron-down'} size={24} color={t.color.textFaint} />
        </Rowed>
      </Pressable>
      {open ? (
        <View style={{ paddingHorizontal: t.space(4), paddingBottom: t.space(4), gap: t.space(3) }}>{children}</View>
      ) : null}
    </View>
  );
}

/** A figure off a box: the number pad, the unit, and a word when it is not a number. */
export function FigureField({
  label, value, onChange, unit, placeholder, hint, editable = true, signed = false,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  unit?: string;
  placeholder?: string;
  /** A sanity hint the caller worked out ("That reads as 215 A…"). Shown before the not-a-number one. */
  hint?: string;
  editable?: boolean;
  /** A figure that can be below zero, which the decimal pad has no key for. */
  signed?: boolean;
}) {
  const typed = value.trim();
  const unreadable = typed !== '' && parseFigure(typed) === undefined;
  return (
    <Field
      label={label}
      value={value}
      onChangeText={onChange}
      keyboardType={signed ? 'default' : 'decimal-pad'}
      suffix={unit}
      placeholder={placeholder}
      editable={editable}
      hint={hint ?? (unreadable ? 'Not a number yet.' : undefined)}
    />
  );
}

/** Two or three figures side by side, each taking its share of the row. */
export function FieldRow({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return (
    <Rowed gap={2} align="flex-start">
      {React.Children.toArray(children).filter(Boolean).map((c, i) => (
        <View key={i} style={{ flex: 1, minWidth: 0, gap: t.space(1) }}>{c}</View>
      ))}
    </Rowed>
  );
}

/**
 * A date box: dd/mm/yyyy on screen, the ISO day stored, and a Today chip.
 *
 * What is typed stays in the box as typed and is stored only once it reads as
 * a day; an emptied box stores ''. The baseline screen's rule.
 */
export function DayField({
  label, value, onChange, editable = true, today = true,
}: {
  label: string;
  value: string | undefined;
  onChange: (day: string) => void;
  editable?: boolean;
  /** Offer a one-tap Today. */
  today?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const read = draft === null ? null : readDayBox(draft);
  const t = useTheme();
  return (
    <View style={{ gap: t.space(1.5) }}>
      <Field
        label={label}
        value={draft ?? dayBox(value)}
        onChangeText={(v) => {
          setDraft(v);
          const next = readDayBox(v);
          if ('day' in next) onChange(next.day ?? '');
        }}
        onBlur={() => { if (read && !('why' in read)) setDraft(null); }}
        placeholder="dd/mm/yyyy"
        keyboardType="numeric"
        editable={editable}
        hint={read && 'why' in read ? read.why : undefined}
      />
      {editable && today ? (
        <Rowed gap={2}>
          <Chip
            label="Today"
            onPress={() => {
              const day = qldIsoDay(nowIso()) ?? '';
              setDraft(null);
              onChange(day);
            }}
          />
        </Rowed>
      ) : null}
    </View>
  );
}

/** A time box, HH:MM on the 24-hour clock, with a Now chip. Stored only once it reads as a time. */
export function ClockField({
  label, value, onChange, editable = true,
}: {
  label: string;
  value: string;
  onChange: (hhmm: string) => void;
  editable?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const t = useTheme();
  const typed = draft ?? value;
  const unread = draft !== null && draft.trim() !== '' && typedClock(draft) === undefined;
  return (
    <View style={{ gap: t.space(1.5) }}>
      <Field
        label={label}
        value={typed}
        onChangeText={(v) => {
          setDraft(v);
          if (!v.trim()) onChange('');
          const clock = typedClock(v);
          if (clock) onChange(clock);
        }}
        onBlur={() => { if (!unread) setDraft(null); }}
        placeholder="hh:mm"
        keyboardType="numeric"
        editable={editable}
        hint={unread ? 'Write it as hh:mm, 24-hour.' : undefined}
      />
      {editable ? (
        <Rowed gap={2}>
          <Chip
            label="Now"
            onPress={() => {
              setDraft(null);
              onChange(qldClock(nowIso()) ?? '');
            }}
          />
        </Rowed>
      ) : null}
    </View>
  );
}

const YES_NO: Exclude<YesNo, ''>[] = ['YES', 'NO', 'N/A'];

/**
 * Yes, No, N/A as three big buttons. Tapping the chosen one clears it.
 *
 * A No that needs a reason opens its note box under the buttons, so the
 * question and the reason sit together and the Outstanding list never has to
 * send the technician looking for where the note goes.
 */
export function YesNoRow({
  label, value, onChange, note, onNote, noteLabel = 'Why? A short note', editable = true, answers = YES_NO,
}: {
  label: string;
  value: YesNo;
  onChange: (v: YesNo) => void;
  /** Given with onNote, a note box shows under a No. */
  note?: string;
  onNote?: (v: string) => void;
  noteLabel?: string;
  editable?: boolean;
  answers?: readonly Exclude<YesNo, ''>[];
}) {
  const t = useTheme();
  const colours = {
    YES: { bg: t.color.passBg, fg: t.color.pass, tone: 'pass' as const },
    NO: { bg: t.color.failBg, fg: t.color.fail, tone: 'fail' as const },
    'N/A': { bg: t.color.warnBg, fg: t.color.warn, tone: 'warn' as const },
  };
  return (
    <View style={{ gap: t.space(1.5) }}>
      <Txt size="sm" style={{ lineHeight: 19 }}>{label}</Txt>
      <Rowed gap={2}>
        {answers.map((o) => {
          const on = value === o;
          const c = colours[o];
          return (
            <Pressable
              key={o}
              disabled={!editable}
              onPress={() => {
                void Haptics.selectionAsync();
                onChange(on ? '' : o);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${label}: ${o}`}
              style={{
                flex: 1,
                minHeight: 48,
                borderRadius: t.radius.md,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: on ? c.bg : t.color.surfaceAlt,
                borderWidth: on ? 1.5 : 1,
                borderColor: on ? c.fg : t.color.border,
                opacity: editable ? 1 : 0.7,
              }}
            >
              <Txt size="sm" weight="800" tone={on ? c.tone : 'muted'}>{o}</Txt>
            </Pressable>
          );
        })}
      </Rowed>
      {value === 'NO' && onNote ? (
        <Field label={noteLabel} value={note ?? ''} onChangeText={onNote} editable={editable} />
      ) : null}
    </View>
  );
}

/**
 * Pick one of a few words, or type your own.
 *
 * The chips are the common answers; the box under them takes anything else,
 * because the make list will never hold every panel the company meets.
 */
export function ChoiceChips({
  label, choices, value, onChange, freeText = true, placeholder, editable = true,
}: {
  label?: string;
  choices: readonly string[];
  value: string;
  onChange: (v: string) => void;
  freeText?: boolean;
  placeholder?: string;
  editable?: boolean;
}) {
  const t = useTheme();
  const current = value.trim().toLowerCase();
  return (
    <View style={{ gap: t.space(1.5) }}>
      {label ? <Label>{label}</Label> : null}
      {choices.length ? (
        <Rowed gap={2} wrap>
          {choices.map((c) => (
            <Chip
              key={c}
              label={c}
              selected={current === c.toLowerCase()}
              onPress={editable ? () => onChange(current === c.toLowerCase() ? '' : c) : undefined}
            />
          ))}
        </Rowed>
      ) : null}
      {freeText ? (
        <Field value={value} onChangeText={onChange} placeholder={placeholder ?? 'Or type it'} editable={editable} />
      ) : null}
    </View>
  );
}

/** A line of working: label on the left, value on the right, as the battery tool lays them out. */
export function WorkingLine({ label, value, tone }: { label: string; value: string; tone?: 'pass' | 'fail' | 'muted' }) {
  return (
    <Rowed gap={2} align="flex-start" style={{ paddingVertical: 3 }}>
      <Txt size="sm" tone="muted" style={{ flex: 1, lineHeight: 19 }}>{label}</Txt>
      <Txt size="sm" weight="700" tone={tone ?? 'default'} style={{ flex: 1.3, textAlign: 'right', lineHeight: 19 }}>
        {value}
      </Txt>
    </Rowed>
  );
}

/** The verdict: a big PASS or FAIL panel with one line under it. */
export function Verdict({ pass, title, detail }: { pass: boolean | 'warn'; title: string; detail?: string }) {
  const t = useTheme();
  const tone = pass === 'warn' ? 'warn' : pass ? 'pass' : 'fail';
  const bg = { pass: t.color.passBg, fail: t.color.failBg, warn: t.color.warnBg }[tone];
  const fg = { pass: t.color.pass, fail: t.color.fail, warn: t.color.warn }[tone];
  return (
    <View style={{ backgroundColor: bg, borderRadius: t.radius.md, borderLeftWidth: 4, borderLeftColor: fg, padding: t.space(3), gap: 2 }}>
      <Rowed gap={2}>
        <MaterialCommunityIcons
          name={tone === 'pass' ? 'check-circle' : tone === 'warn' ? 'alert' : 'close-circle'}
          size={22}
          color={fg}
        />
        <Txt size="lg" weight="800" tone={tone}>{title}</Txt>
      </Rowed>
      {detail ? <Txt size="sm" style={{ lineHeight: 19 }}>{detail}</Txt> : null}
    </View>
  );
}
