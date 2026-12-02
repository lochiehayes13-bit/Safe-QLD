import { CAPTURE_QUALITY, DOCUMENT_PHOTO_MAX } from '@/domain/photoStore';
import { shrinkForDocument } from '@/export/photoResize';

/**
 * The document copy of a photograph: smaller where it is big, untouched
 * where it is not, and never a reason for a PDF to fail.
 *
 * The image library is faked at its own seam; what is under test is the
 * decision about when to resize and what comes back.
 */

const mockCalls: { manipulate: string[]; resize: { width: number; height: number }[]; save: unknown[] } = {
  manipulate: [], resize: [], save: [],
};
let mockOriginal = { width: 4000, height: 3000 };
let mockFail = false;

jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: (uri: string) => {
      mockCalls.manipulate.push(uri);
      let size = mockOriginal;
      const context = {
        resize: (to: { width: number; height: number }) => {
          mockCalls.resize.push(to);
          size = to;
          return context;
        },
        renderAsync: async () => {
          if (mockFail) throw new Error('Could not decode the image');
          return {
            ...size,
            saveAsync: async (opts: unknown) => {
              mockCalls.save.push(opts);
              return { uri: 'file:///cache/ImageManipulator/small.jpg', ...size };
            },
          };
        },
      };
      return context;
    },
  },
}));

beforeEach(() => {
  mockCalls.manipulate.length = 0;
  mockCalls.resize.length = 0;
  mockCalls.save.length = 0;
  mockOriginal = { width: 4000, height: 3000 };
  mockFail = false;
});

describe('shrinkForDocument', () => {
  it('brings a large photograph down to the document size, keeping its shape', async () => {
    mockOriginal = { width: 2048, height: 1536 };
    const uri = await shrinkForDocument('file:///documents/photos/p1.jpg');
    expect(uri).toBe('file:///cache/ImageManipulator/small.jpg');
    expect(mockCalls.resize).toEqual([{ width: DOCUMENT_PHOTO_MAX, height: 960 }]);
    expect(mockCalls.save).toEqual([{ compress: CAPTURE_QUALITY, format: 'jpeg' }]);
  });

  it('treats an upright photograph by its long edge too', async () => {
    mockOriginal = { width: 1536, height: 2048 };
    await shrinkForDocument('file:///documents/photos/p2.jpg');
    expect(mockCalls.resize).toEqual([{ width: 960, height: DOCUMENT_PHOTO_MAX }]);
  });

  it('leaves a photograph already inside the size alone, rather than re-encode it', async () => {
    mockOriginal = { width: 1200, height: 900 };
    const uri = await shrinkForDocument('file:///documents/photos/p3.jpg');
    expect(uri).toBe('file:///documents/photos/p3.jpg');
    expect(mockCalls.resize).toEqual([]);
    expect(mockCalls.save).toEqual([]);
  });

  it('hands the browser build its data URI back without decoding it', async () => {
    const data = 'data:image/jpeg;base64,/9j/AAAA';
    expect(await shrinkForDocument(data)).toBe(data);
    expect(mockCalls.manipulate).toEqual([]);
  });

  it('keeps the original when the resize fails: a big PDF beats a missing photograph', async () => {
    mockFail = true;
    expect(await shrinkForDocument('file:///documents/photos/p4.heic')).toBe('file:///documents/photos/p4.heic');
  });
});
