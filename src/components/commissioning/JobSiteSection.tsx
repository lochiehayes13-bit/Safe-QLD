import React from 'react';
import { Field } from '@/components/ui';
import type { SectionProps } from './types';

/**
 * The premises and the client, as the report prints them.
 *
 * Filled from the job and the site record when the report is started, and
 * editable, because a premises name in Simpro is often the client's shorthand
 * rather than what the building is called on its front.
 */
export function JobSiteSection({ record, patch }: SectionProps) {
  return (
    <>
      <Field label="Name of premises" value={record.premisesName} onChangeText={(v) => patch({ premisesName: v })} autoCapitalize="words" />
      <Field label="Premises address" value={record.premisesAddress} onChangeText={(v) => patch({ premisesAddress: v })} autoCapitalize="words" />
      <Field label="Client" value={record.clientName} onChangeText={(v) => patch({ clientName: v })} autoCapitalize="words" />
      <Field
        label="Client contact"
        value={record.clientContact}
        onChangeText={(v) => patch({ clientContact: v })}
        placeholder="Name · phone · email"
      />
      <Field
        label="Your note on the works (optional)"
        value={record.worksNote}
        onChangeText={(v) => patch({ worksNote: v })}
        multiline
        hint="Printed on the report as the technician's note, under the summary of works."
      />
    </>
  );
}
