import { emptyCommissioning, type CommissioningRecord } from '@/domain/commissioning';
import { commissioningAttachmentName } from '@/domain/commissioningLink';
import { commissioningPdfFile, documentPhotos } from '@/services/commissioningPdf';

/**
 * Making the commissioning PDF file: which photographs go in, at what size,
 * and what the file is called.
 *
 * The page itself is commissioningPdf.test.ts. This is the plumbing around
 * it, with the file system, the print engine and the image resizer faked —
 * the same seams the screens use. Every name and number here is made up.
 */

const mockWritten: { base: string; html: string }[] = [];
const mockPresent = new Set<string>();
const mockShrunk: string[] = [];

jest.mock('@/db', () => ({ nowIso: () => '2026-11-27T05:30:00.000Z' }));
jest.mock('@/export/files', () => ({
  writePdf: jest.fn(async (base: string, html: string) => {
    mockWritten.push({ base, html });
    return { uri: `file:///cache/exports/${base}.pdf`, name: `${base}.pdf`, size: html.length };
  }),
}));
jest.mock('@/export/photoFiles', () => ({
  photoExists: (path: string) => mockPresent.has(path),
  photoUri: (path: string) => `file:///documents/${path}`,
}));
jest.mock('@/export/photoResize', () => ({
  shrinkForDocument: jest.fn(async (uri: string) => {
    mockShrunk.push(uri);
    return uri.replace('/documents/', '/cache/small/');
  }),
}));


const AT = '2026-11-27T05:30:00.000Z';

function record(status: 'draft' | 'issued' = 'draft'): CommissioningRecord {
  const r = emptyCommissioning({
    id: 'c1', now: AT, premisesName: 'Example Tower', premisesAddress: '1 Sample Street, Exampleton QLD 4000',
    jobExternalId: '31207', workTypes: ['detection'],
  });
  r.photos = [
    { id: 'p1', slot: 'new-detectors', path: 'photos/p1.jpg', caption: 'Level 1', takenAt: AT },
    { id: 'p2', slot: 'old-detectors', path: 'photos/p2.jpg', caption: 'Date codes', takenAt: AT },
    { id: 'p3', slot: 'other', path: 'photos/gone.jpg', caption: 'Riser', takenAt: AT },
  ];
  return status === 'issued' ? { ...r, status: 'issued', revision: 1, issuedAt: AT } : r;
}

beforeEach(() => {
  mockWritten.length = 0;
  mockShrunk.length = 0;
  mockPresent.clear();
  mockPresent.add('photos/p1.jpg');
  mockPresent.add('photos/p2.jpg');
});

describe('documentPhotos', () => {
  it('shrinks each photograph that is there, in the order kept, and counts the ones that are not', async () => {
    const out = await documentPhotos(record().photos);
    expect(mockShrunk).toEqual(['file:///documents/photos/p1.jpg', 'file:///documents/photos/p2.jpg']);
    expect(out.photos.map((p) => [p.slot, p.uri, p.caption])).toEqual([
      ['new-detectors', 'file:///cache/small/photos/p1.jpg', 'Level 1'],
      ['old-detectors', 'file:///cache/small/photos/p2.jpg', 'Date codes'],
    ]);
    expect(out.missing).toBe(1);
  });

  it('counts a photo with no path as missing rather than asking the disk about nothing', async () => {
    const out = await documentPhotos([{ id: 'x', slot: 'other', path: '', caption: '', takenAt: AT }]);
    expect(out).toEqual({ photos: [], missing: 1 });
    expect(mockShrunk).toEqual([]);
  });
});

describe('commissioningPdfFile', () => {
  it('names a draft as a draft, so a preview never lands on a queued file', async () => {
    const file = await commissioningPdfFile(record(), { companyName: 'Safe QLD Fire Protection' });
    expect(mockWritten[0]!.base).toBe('Commissioning Report - 31207 - Example Tower (draft)');
    expect(file.name).toBe('Commissioning Report - 31207 - Example Tower (draft).pdf');
    expect(mockWritten[0]!.html).toContain('DRAFT — not complete.');
  });

  it('names a completed revision with the name it goes onto the job under', async () => {
    const r = record('issued');
    const file = await commissioningPdfFile(r, { companyName: 'Safe QLD Fire Protection' });
    expect(file.name).toBe(commissioningAttachmentName(r));
    expect(mockWritten[0]!.html).not.toContain('DRAFT');
  });

  it('prints the shrunk copies, and says what could not be found', async () => {
    await commissioningPdfFile(record('issued'), { companyName: 'Safe QLD Fire Protection' });
    const html = mockWritten[0]!.html;
    expect(html).toContain('src="file:///cache/small/photos/p1.jpg"');
    expect(html).toContain('src="file:///cache/small/photos/p2.jpg"');
    expect(html).not.toContain('gone.jpg');
    expect(html).toContain('1 photo not included');
    expect(html).toContain('Printed 27/11/2026');
  });
});
