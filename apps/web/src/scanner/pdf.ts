import { PDFDocument } from "pdf-lib";

/** A4 in PDF points (1/72 inch). */
export const A4_PT = { width: 595.28, height: 841.89 };

/**
 * FR-DOC-009: the straightened pages (JPEG) as one A4 PDF, made on the phone. Each page fills an A4 sheet in its
 * own orientation (a page photographed sideways gets a landscape sheet). No title or author: the file carries
 * nothing about the renter beyond the pages themselves.
 */
export async function buildPdf(pages: Uint8Array[], now = new Date()): Promise<Uint8Array> {
  // updateMetadata off: otherwise pdf-lib writes its own producer and dates on save, over these.
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setProducer("UnitKeeper");
  pdf.setCreator("UnitKeeper scanner");
  pdf.setCreationDate(now);
  pdf.setModificationDate(now);
  for (const bytes of pages) {
    const image = await pdf.embedJpg(bytes);
    const landscape = image.width > image.height;
    const sheet = landscape ? { width: A4_PT.height, height: A4_PT.width } : A4_PT;
    const page = pdf.addPage([sheet.width, sheet.height]);
    // Fitted inside the sheet, centred: an A4-shaped page fills it exactly.
    const scale = Math.min(sheet.width / image.width, sheet.height / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    page.drawImage(image, { x: (sheet.width - w) / 2, y: (sheet.height - h) / 2, width: w, height: h });
  }
  return pdf.save();
}
