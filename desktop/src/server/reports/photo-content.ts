import { createHash } from 'node:crypto';
import { PDFDocument } from '@pdfme/pdf-lib';
import sharp from 'sharp';
import { maxReportSourceBytes, ReportSourceLimitError, type ReportPhotoContent } from './project-sources';

export const maxReportPhotoBytes = 2 * 1024 * 1024;
export const maxReportPhotoSourceBytes = 4 * 1024 * 1024;
const maxPixels = 16_000_000;
const captionAndTextBudget = 1024 * 1024;
const jpegEnd = Buffer.from([0xff, 0xd9]);

export async function readReportImageContent(source: { body: ReadableStream<Uint8Array>; type: string },
  signal: AbortSignal, maximumBytes?: number) {
  const mime = source.type;
  if (mime !== 'image/png' && mime !== 'image/jpeg') {
    await source.body.cancel().catch(() => {});
    return null;
  }
  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxReportPhotoSourceBytes) return null;
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return prepareReportPhoto(Buffer.concat(chunks, size), mime, maximumBytes, signal);
}

export function reportPhotoByteBudget(count: number) {
  // Base64 uses four bytes for every three input bytes. Allow for each data URI and its padding.
  const available = maxReportSourceBytes - captionAndTextBudget - count * 32;
  return Math.min(maxReportPhotoBytes, Math.floor(available / (4 * count)) * 3);
}

export async function prepareReportPhoto(bytes: Buffer, mime: 'image/png' | 'image/jpeg', maximumBytes = maxReportPhotoBytes,
  signal?: AbortSignal): Promise<ReportPhotoContent | null> {
  if (bytes.length > maxReportPhotoSourceBytes) return null;
  const budget = Math.min(maximumBytes, maxReportPhotoBytes);
  const pdf = await PDFDocument.create();
  const jpegHasTrailer = mime === 'image/jpeg' && !bytes.subarray(-2).equals(jpegEnd);
  if (mime === 'image/png') {
    if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
      || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > maxPixels) return null;
    // The PNG decoder reads its ArrayBuffer from offset zero.
    await pdf.embedPng(Uint8Array.from(bytes));
  } else {
    if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || (jpegHasTrailer && !bytes.includes(jpegEnd, 2))) return null;
    // The JPEG decoder also assumes the underlying ArrayBuffer starts at the image.
    const image = await pdf.embedJpg(Uint8Array.from(bytes));
    if (image.width * image.height > maxPixels) return null;
  }
  signal?.throwIfAborted();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  let rendered = bytes;
  // Legacy cameras can append data after the JPEG image. Decode it through Sharp for the PDF and retain the source hash.
  if (jpegHasTrailer || bytes.length > budget) {
    for (const [pixels, quality] of [[1600, 90], [1200, 88], [960, 86], [800, 84]]) {
      const image = sharp(bytes, { limitInputPixels: maxPixels }).autoOrient()
        .resize({ width: pixels, height: pixels, fit: 'inside', withoutEnlargement: true });
      rendered = await (mime === 'image/png'
        ? image.png({ compressionLevel: 9 })
        : image.jpeg({ quality, chromaSubsampling: '4:4:4' })).toBuffer();
      signal?.throwIfAborted();
      if (rendered.length <= budget) break;
    }
    if (rendered.length > budget) throw new ReportSourceLimitError();
  }
  return { image: `data:${mime};base64,${rendered.toString('base64')}`, sha256,
    ...(rendered === bytes ? {} : { renderedSha256: createHash('sha256').update(rendered).digest('hex') }) };
}
