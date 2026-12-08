import { afterEach, expect, test } from "vite-plus/test";
import { cleanup, render, screen } from "@testing-library/react";
import { ServiceSheet } from "../src/components/print";
import { buildImagePdf, type PdfPageImage } from "../src/lib/pdf";
import { monthStats, serviceSheetFileName } from "../src/lib/mess";
import { emptyData } from "../src/lib/storage";

afterEach(cleanup);

const YEAR = 2026;
const MONTH = 11; // December

function sampleData() {
  const data = emptyData();
  data.settings.clientName = "Narayana School";
  data.settings.campusName = "Campus A";
  data.logs["2026-12-01"] = {
    status: "full",
    meals: { breakfast: 120, lunch: 118, hitea: 90, dinner: 115 },
    note: "Opening day",
  };
  data.logs["2026-12-02"] = {
    status: "partial",
    meals: { breakfast: 0, lunch: 110, hitea: 0, dinner: 108 },
    note: "",
  };
  return data;
}

function renderSheet(withAmounts: boolean) {
  const data = sampleData();
  const stats = monthStats(data, YEAR, MONTH);
  render(<ServiceSheet data={data} year={YEAR} month={MONTH} stats={stats} withAmounts={withAmounts} />);
  return { data, stats };
}

test("service sheet shows campus, month and year in the letterhead", () => {
  renderSheet(true);
  expect(screen.getByText("Campus A")).toBeTruthy();
  expect(screen.getByText(/December 2026/)).toBeTruthy();
  expect(screen.getByText("Narayana School")).toBeTruthy();
});

test("with-amounts sheet keeps rates, totals and the signature block", () => {
  renderSheet(true);
  expect(screen.getByText("Total payable")).toBeTruthy();
  expect(screen.getByText("Rate")).toBeTruthy();
  expect(screen.getAllByText("Amount").length).toBe(2);
  expect(screen.getByText(/Verified by \(Campus A\)/)).toBeTruthy();
  // A rupee figure must actually be printed.
  expect(screen.getAllByText(/₹/).length).toBeGreaterThan(0);
});

test("without-amounts sheet drops every rupee figure but keeps the same sections", () => {
  const { container } = (() => {
    const data = sampleData();
    const stats = monthStats(data, YEAR, MONTH);
    return render(
      <ServiceSheet data={data} year={YEAR} month={MONTH} stats={stats} withAmounts={false} />,
    );
  })();

  // No money anywhere: not the symbol, not the totals, not the rate column.
  expect(container.textContent?.includes("₹")).toBe(false);
  expect(screen.queryByText("Total payable")).toBeNull();
  expect(screen.queryByText("Rate")).toBeNull();
  expect(screen.queryByText("Amount")).toBeNull();

  // The document is still a complete statement.
  for (const heading of ["Meal-wise summary", "Date-wise service breakdown"]) {
    expect(screen.getByText(heading)).toBeTruthy();
  }
  expect(screen.getByText("Campus A")).toBeTruthy();
  expect(screen.getByText(/December 2026/)).toBeTruthy();
  expect(screen.getByText("Total plates")).toBeTruthy();
  expect(screen.getByText(/Verified by \(Campus A\)/)).toBeTruthy();
});

test("pdf filename carries campus, month, year and variant", () => {
  const base = { clientName: "Narayana School", campusName: "Campus A", year: YEAR, month: MONTH };
  expect(serviceSheetFileName({ ...base, withAmounts: true })).toBe(
    "Service_Sheet_Campus_A_December_2026_with_amounts.pdf",
  );
  expect(serviceSheetFileName({ ...base, withAmounts: false })).toBe(
    "Service_Sheet_Campus_A_December_2026_without_amounts.pdf",
  );
  // Falls back to the institution name when no campus has been named yet.
  expect(serviceSheetFileName({ ...base, campusName: "", withAmounts: true })).toContain(
    "Service_Sheet_Narayana_School_",
  );
});

function page(image: Uint8Array): PdfPageImage {
  return {
    jpeg: image,
    pixelWidth: 1520,
    pixelHeight: 2000,
    x: 22,
    y: 22,
    width: 551,
    height: 725,
  };
}

test("image pdf is structurally valid and points its xref at real objects", () => {
  const first = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const second = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 0xff, 0xd9]);
  const bytes = buildImagePdf([page(first), page(second)]);
  const text = new TextDecoder("latin1").decode(bytes);

  expect(text.startsWith("%PDF-1.4")).toBe(true);
  expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
  expect(text).toContain("/Type /Catalog");
  expect(text).toContain("/Count 2");
  expect(text).toContain("/Filter /DCTDecode");
  expect(text).toContain("/MediaBox [0 0 595.28 841.89]");
  expect(text).toContain("/Width 1520 /Height 2000");

  // Both JPEG payloads survived byte-for-byte.
  const latin1 = (source: Uint8Array) => Array.from(source, (b) => String.fromCharCode(b)).join("");
  expect(text.includes(latin1(first))).toBe(true);
  expect(text.includes(latin1(second))).toBe(true);

  // startxref must point at a real xref table, and every entry at a real object.
  const startxref = Number(/startxref\s+(\d+)/.exec(text)?.[1]);
  expect(text.slice(startxref, startxref + 4)).toBe("xref");
  const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]));
  expect(offsets).toHaveLength(8); // 2 catalog/tree + 3 per page
  offsets.forEach((offset, index) => {
    const header = text.slice(offset, offset + 24);
    expect(header.startsWith(`${index + 1} 0 obj`)).toBe(true);
  });
});
