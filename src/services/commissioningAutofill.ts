import {
  DETECTION_DEVICE_TYPES, newDetectionRow, type CommissioningZoneRow, type DetectionRow, type ReplacementReason,
} from '@/domain/commissioning';
import type { DeviceType, Panel, Point, Zone } from '@/domain/types';
import { DEVICE_TYPE_LABEL } from '@/parsers/deviceType';
import { fillZoneRows } from '@/services/baselineAutofill';

/**
 * A commissioning report filled from what the phone already holds about the
 * site: its imported panel, zones and devices.
 *
 * The same rule as the baseline form's fill (services/baselineAutofill.ts),
 * and the zone table goes through the very same function: only blanks are
 * filled, and a row a technician has typed in is never touched. Detection
 * rows are offered rather than written — the config says what is on each
 * zone, not what was replaced today, so the technician picks the lines that
 * match the work.
 */

/**
 * The zone test table filled from the site's devices, blanks only.
 *
 * Each row the fill writes is marked `fromConfig`: the config says what is on
 * the zone, not what was tested, so the report holds it as unconfirmed until
 * the technician confirms the table or changes the row (commissioning.ts,
 * CommissioningZoneRow).
 */
export function zoneResultsFromConfig(
  rows: readonly CommissioningZoneRow[],
  points: readonly Point[],
): { rows: CommissioningZoneRow[]; filled: string[] } {
  // fillZoneRows only writes a row that said nothing, and copies the rest as they were (flag and all).
  const said = new Set(rows.filter((z) => z.qty.trim() || z.deviceTypes.trim()).map((z) => z.zone));
  const out = fillZoneRows(rows, points);
  return {
    filled: out.filled,
    rows: out.rows.map((z) => (!said.has(z.zone) && (z.qty.trim() || z.deviceTypes.trim()) ? { ...z, fromConfig: true } : z)),
  };
}

/** One line the "pick from the panel config" list offers. */
export interface DetectionOffer {
  zone: number;
  /** The zone's programmed text, where the config has one. */
  zoneText?: string;
  deviceType: DeviceType;
  label: string;
  qty: number;
}

/**
 * The detectors on each zone, grouped by type, for a technician to pick from.
 *
 * Detectors only (DETECTION_DEVICE_TYPES): a detection replacement is not where
 * sounders and modules are recorded. Unused points and points with no zone are
 * left out, as the zone fill leaves them out.
 */
export function detectionOffers(points: readonly Point[], zones: readonly Zone[] = []): DetectionOffer[] {
  const wanted = new Set<DeviceType>(DETECTION_DEVICE_TYPES);
  const text = new Map<number, string>();
  for (const z of zones) if (z.text?.trim() && !text.has(z.number)) text.set(z.number, z.text.trim());

  const counts = new Map<string, DetectionOffer>();
  for (const p of points) {
    if (p.unused || p.zoneNumber === undefined || p.zoneNumber === null || !wanted.has(p.deviceType)) continue;
    const key = `${p.zoneNumber}|${p.deviceType}`;
    const found = counts.get(key);
    if (found) {
      found.qty++;
      continue;
    }
    counts.set(key, {
      zone: p.zoneNumber,
      zoneText: text.get(p.zoneNumber) ?? p.zoneText?.trim() ?? undefined,
      deviceType: p.deviceType,
      label: DEVICE_TYPE_LABEL[p.deviceType],
      qty: 1,
    });
  }
  const order = (t: DeviceType) => DETECTION_DEVICE_TYPES.indexOf(t);
  return [...counts.values()].sort((a, b) => a.zone - b.zone || order(a.deviceType) - order(b.deviceType));
}

/**
 * A detection row from an offer: the zone, its text and the type removed are
 * the config's. What went in starts as like for like and the reason as the
 * one picked on the quick-add line, so the common end-of-life swap is one tap
 * a zone; whether it was tested is the technician's to answer.
 */
export function detectionRowFromOffer(
  offer: DetectionOffer,
  id: string,
  opts: { reason?: ReplacementReason | '' } = {},
): DetectionRow {
  return newDetectionRow(id, {
    zone: String(offer.zone),
    location: offer.zoneText ?? '',
    oldType: offer.label,
    // Like for like, as the quick add assumes: the row says otherwise once the technician does.
    newType: offer.label,
    qty: String(offer.qty),
    reason: opts.reason ?? '',
  });
}

/** Whether a row already stands for this offer: the same zone and the same type removed. */
export function rowForOffer(rows: readonly DetectionRow[], offer: DetectionOffer): DetectionRow | undefined {
  return rows.find((r) => r.zone.trim() === String(offer.zone) && r.oldType.trim() === offer.label);
}

/**
 * Whether the row is still as the offer's chip made it, so a second tap on
 * the chip can take it off without asking.
 *
 * A row the technician has since answered or edited is theirs — so is one
 * typed on the quick-add line that only happens to share the zone and type —
 * and taking it off at a tap lost its Tested answer and notes. The reason is
 * left out of the comparison: the chip gave the row whatever the quick-add
 * line said at the time, which is not known now.
 */
export function offerRowUntouched(row: DetectionRow, offer: DetectionOffer): boolean {
  const made = detectionRowFromOffer(offer, row.id, { reason: row.reason });
  return (Object.keys(made) as (keyof DetectionRow)[]).every((k) => (row[k] ?? '') === (made[k] ?? ''));
}

/** Brand words for a panel the import catalogue cannot label, so a make is never "other". */
function brandWords(brand: Panel['brand']): string {
  return brand === 'other' ? '' : brand.charAt(0).toUpperCase() + brand.slice(1);
}

/**
 * The site's imported panel as make and model words.
 *
 * `brandLabel` is the import catalogue's name for the brand (parsers/index's
 * PANEL_CATALOGUE), passed in by the screen so this file does not load every
 * parser to spell "Ampac".
 */
export function sitePanelWords(
  panel: Pick<Panel, 'brand' | 'model' | 'location' | 'firmware'> | null | undefined,
  brandLabel?: string,
): { make: string; model: string; location: string; firmware: string } | undefined {
  if (!panel) return undefined;
  const make = brandLabel?.trim() || brandWords(panel.brand);
  const model = panel.model?.trim() ?? '';
  if (!make && !model) return undefined;
  return { make, model, location: panel.location?.trim() ?? '', firmware: panel.firmware?.trim() ?? '' };
}
