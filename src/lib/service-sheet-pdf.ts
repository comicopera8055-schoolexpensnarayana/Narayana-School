/**
 * Turns the real `ServiceSheet` DOM into a downloadable PDF.
 *
 * The sheet is rendered off-screen at print width, captured with the browser's
 * own layout engine (so it is pixel-identical to what `window.print()` shows),
 * then sliced into A4 pages. Text is rasterised: the trade-off is a slightly
 * larger file in exchange for "looks exactly the same" being true by
 * construction rather than by re-implementing the layout.
 */
import { toCanvas } from "html-to-image";
import { A4, buildImagePdf, type PdfPageImage } from "./pdf";
import { serviceSheetFileName, type SheetPdfOptions } from "./mess";

const MARGIN = 22;
const RENDER_WIDTH = 760;
const PIXEL_RATIO = 2;

export type { SheetPdfOptions };

/**
 * Height of one page's content, in device pixels for a given rendered width.
 * Exported so the pagination maths can be checked without a canvas.
 */
export function pageSliceHeightPx(canvasWidth: number, margin = MARGIN): number {
  const contentWidth = A4.width - margin * 2;
  const contentHeight = A4.height - margin * 2;
  const pointsPerPixel = contentWidth / canvasWidth;
  return Math.floor(contentHeight / pointsPerPixel);
}

/**
 * Chooses page-break offsets (in CSS pixels, from the sheet's top) that fall in
 * the gaps *between* rows and blocks.
 *
 * Scanning for a blank pixel row looked tempting but is wrong inside a table:
 * the cell borders run the full height, so no row is ever blank and the break
 * lands wherever it likes, slicing a line of text in half. Measuring the DOM
 * is exact — a cut between two element boxes cannot split either of them.
 */
export function planPageBreaks(
  node: HTMLElement,
  sliceHeightCss: number,
): number[] {
  const origin = node.getBoundingClientRect().top;
  const atoms: Array<{ top: number; bottom: number }> = [];

  // Things that must never be cut: table rows and leaf blocks (a heading, a
  // paragraph, a tile). Containers may span a break because their children
  // are the atoms that matter.
  node.querySelectorAll("tr, header, h2, h1, p, td, th, div, table").forEach((element) => {
    const isRow = element.tagName === "TR";
    const isLeaf = element.children.length === 0;
    if (!isRow && !isLeaf) return;
    const rect = element.getBoundingClientRect();
    if (rect.height === 0) return;
    const top = rect.top - origin;
    atoms.push({ top, bottom: top + rect.height });
  });

  /* Candidate breaks are the exact edges of the atoms. A break is exclusive
   * (the pixel at the cut belongs to the next page), so cutting at an element's
   * bottom edge leaves that element whole and starts the next page cleanly. */
  const candidates = new Set<number>();
  for (const atom of atoms) {
    candidates.add(Math.ceil(atom.top));
    candidates.add(Math.floor(atom.bottom));
  }
  const breaks: number[] = [];
  let cursor = 0;
  while (cursor + sliceHeightCss < node.offsetHeight) {
    const limit = cursor + sliceHeightCss;
    // Prefer the latest candidate that fits; fall back to a clean minimum so a
    // single over-tall row still advances instead of looping forever.
    const fitting = [...candidates]
      .filter((value) => value > cursor + 24 && value <= limit)
      .sort((a, b) => b - a);
    const cut = fitting[0] ?? limit;
    breaks.push(cut);
    cursor = cut;
  }
  return breaks;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function waitForPaint(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  try {
    await document.fonts.ready;
  } catch {
    /* font loading API unavailable: carry on with the fallback face */
  }
}

/** Renders `node` into A4 page images. Exported for tests and for reuse. */
export async function sheetToPageImages(node: HTMLElement): Promise<PdfPageImage[]> {
  await waitForPaint();

  const canvas = await toCanvas(node, {
    pixelRatio: PIXEL_RATIO,
    backgroundColor: "#ffffff",
    width: Math.max(node.offsetWidth, RENDER_WIDTH),
    height: node.offsetHeight,
    cacheBust: true,
    style: { margin: "0", transform: "none" },
  });

  const sliceHeight = pageSliceHeightPx(canvas.width);
  const contentWidth = A4.width - MARGIN * 2;
  const pointsPerPixel = contentWidth / canvas.width;
  const pixelsPerCss = canvas.height / Math.max(node.offsetHeight, 1);
  const breaks = planPageBreaks(node, sliceHeight / pixelsPerCss);
  const pages: PdfPageImage[] = [];

  let cursor = 0;
  let breakIndex = 0;
  while (cursor < canvas.height) {
    const boundary =
      breakIndex < breaks.length ? Math.min(canvas.height, Math.round(breaks[breakIndex] * pixelsPerCss)) : canvas.height;
    const height = Math.max(1, boundary - cursor);
    breakIndex += 1;

    const page = document.createElement("canvas");
    page.width = canvas.width;
    page.height = height;
    const pageContext = page.getContext("2d");
    if (!pageContext) throw new Error("Canvas is unavailable");
    pageContext.fillStyle = "#ffffff";
    pageContext.fillRect(0, 0, page.width, page.height);
    pageContext.drawImage(canvas, 0, cursor, canvas.width, height, 0, 0, canvas.width, height);

    pages.push({
      jpeg: dataUrlToBytes(page.toDataURL("image/jpeg", 0.92)),
      pixelWidth: page.width,
      pixelHeight: page.height,
      x: MARGIN,
      y: A4.height - MARGIN - height * pointsPerPixel,
      width: contentWidth,
      height: height * pointsPerPixel,
    });

    cursor += height;
    // Guard against a zero-height step ending the loop early.
    if (height <= 0) break;
  }

  return pages;
}

/** Full pipeline used by the Billing screen: render, capture, download. */
export async function downloadServiceSheetPdf(node: HTMLElement, options: SheetPdfOptions): Promise<string> {
  const pages = await sheetToPageImages(node);
  const bytes = buildImagePdf(pages);
  const filename = serviceSheetFileName(options);
  const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoke on the next tick so Safari has started the download.
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return filename;
}
