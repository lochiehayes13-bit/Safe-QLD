import { nowIso } from '@/db';
import type { CommissioningPhoto, CommissioningRecord } from '@/domain/commissioning';
import { commissioningFileBase } from '@/domain/commissioningLink';
import { commissioningHtml, type CommissioningPdfPhoto } from '@/export/commissioning';
import { writePdf } from '@/export/files';
import type { WrittenFile } from '@/export/files';
import { photoExists, photoUri } from '@/export/photoFiles';
import { shrinkForDocument } from '@/export/photoResize';

/**
 * The commissioning report as a PDF on the Safe QLD letterhead.
 *
 * One builder for every path that produces the document — the preview, the
 * copy queued onto the job and the copy emailed to Lochie — so the three can
 * never differ (Form 72's renderForm72 lesson). The record decides whether it
 * prints as a draft, and the file name follows the same answer: a completed
 * revision never carries the outstanding list, and a draft preview never takes
 * the name of a file that was queued.
 */
export async function commissioningPdfFile(
  record: CommissioningRecord,
  opts: { companyName: string },
): Promise<WrittenFile> {
  const { photos, missing } = await documentPhotos(record.photos);
  const html = commissioningHtml({
    record,
    companyName: opts.companyName,
    generatedAt: nowIso(),
    photos,
    missingPhotos: missing,
  });
  return writePdf(commissioningFileBase(record), html);
}

/**
 * The record's photographs, ready for the page.
 *
 * Each is resolved from its stored path and shrunk to a document copy. A file
 * that is no longer on the phone is counted, not silently dropped, so the PDF
 * can say a photograph is missing rather than look complete without it.
 */
export async function documentPhotos(
  photos: readonly CommissioningPhoto[],
): Promise<{ photos: CommissioningPdfPhoto[]; missing: number }> {
  const out: CommissioningPdfPhoto[] = [];
  let missing = 0;
  for (const p of photos) {
    if (!p.path || !photoExists(p.path)) {
      missing++;
      continue;
    }
    // One at a time: a dozen full-size bitmaps decoded at once is how a
    // low-memory phone kills the app halfway through a PDF.
    const uri = await shrinkForDocument(photoUri(p.path));
    out.push({ uri, slot: p.slot, caption: p.caption, takenAt: p.takenAt });
  }
  return { photos: out, missing };
}
