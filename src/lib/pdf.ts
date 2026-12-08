/**
 * A very small PDF writer for image-only pages.
 *
 * Why not a PDF library: the service sheet must look *exactly* like the printed
 * one, and the only way to guarantee that is to rasterise the real component
 * with the browser. A PDF library would mean rebuilding the layout a second
 * time and hoping the two agree. This writer just wraps each rendered page in
 * a JPEG stream, which is a few hundred lines instead of a heavy dependency.
 *
 * The output is PDF 1.4: one image per page, DeviceRGB, DCTDecode (JPEG).
 */

export interface PdfPageImage {
  /** JPEG bytes exactly as the browser encoded them. */
  jpeg: Uint8Array;
  /** Pixel dimensions, used for the image dictionary. */
  pixelWidth: number;
  pixelHeight: number;
  /** Placement on the page, in PostScript points (72pt = 1 inch). */
  x: number;
  y: number;
  width: number;
  height: number;
}

export const A4 = { width: 595.28, height: 841.89 } as const;

const encoder = new TextEncoder();

/** An object body kept as chunks so a 400 KB JPEG is never spread into an array. */
type Chunks = Uint8Array[];

function ascii(text: string): Uint8Array {
  return encoder.encode(text);
}

function bytes(...parts: Array<string | Uint8Array>): Chunks {
  return parts.map((part) => (typeof part === "string" ? ascii(part) : part));
}

class ByteBuilder {
  private chunks: Chunks = [];
  length = 0;

  push(value: string | Uint8Array): void {
    const chunk = typeof value === "string" ? ascii(value) : value;
    this.chunks.push(chunk);
    this.length += chunk.length;
  }

  toBytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}

function contentStream(page: PdfPageImage, imageName: string): Uint8Array {
  return ascii(
    `q\n${page.width.toFixed(2)} 0 0 ${page.height.toFixed(2)} ${page.x.toFixed(2)} ${page.y.toFixed(
      2,
    )} cm\n/${imageName} Do\nQ\n`,
  );
}

/**
 * Builds a complete, valid PDF from already-rendered page images.
 * Object layout: 1 catalog, 2 page tree, then 3 objects per page
 * (page, content stream, image).
 */
export function buildImagePdf(pages: PdfPageImage[], pageSize: { width: number; height: number } = A4): Uint8Array {
  if (pages.length === 0) throw new Error("A PDF needs at least one page");

  const objects: Chunks[] = [[], []];
  const pageObjectNumbers: number[] = [];

  pages.forEach((page, index) => {
    const pageNumber = 3 + index * 3;
    const contentNumber = pageNumber + 1;
    const imageNumber = pageNumber + 2;
    pageObjectNumbers.push(pageNumber);

    const content = contentStream(page, `Im${index}`);
    objects.push(
      bytes(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageSize.width.toFixed(2)} ${pageSize.height.toFixed(
          2,
        )}] /Resources << /XObject << /Im${index} ${imageNumber} 0 R >> /ProcSet [/PDF /ImageC] >> ` +
          `/Contents ${contentNumber} 0 R >>`,
      ),
    );
    objects.push(bytes(`<< /Length ${content.length} >>\nstream\n`, content, "\nendstream"));
    objects.push(
      bytes(
        `<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
        page.jpeg,
        "\nendstream",
      ),
    );
  });

  const kids = pageObjectNumbers.map((number) => `${number} 0 R`).join(" ");
  objects[0] = bytes("<< /Type /Catalog /Pages 2 0 R >>");
  objects[1] = bytes(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);

  const file = new ByteBuilder();
  file.push("%PDF-1.4\n");
  // A binary comment tells tools the file contains binary data, not text.
  file.push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(file.length);
    file.push(`${index + 1} 0 obj\n`);
    for (const chunk of body) file.push(chunk);
    file.push("\nendobj\n");
  });

  const xrefOffset = file.length;
  file.push(`xref\n0 ${objects.length + 1}\n`);
  file.push("0000000000 65535 f \n");
  for (const offset of offsets) {
    file.push(`${String(offset).padStart(10, "0")} 00000 n \n`);
  }
  file.push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  return file.toBytes();
}
