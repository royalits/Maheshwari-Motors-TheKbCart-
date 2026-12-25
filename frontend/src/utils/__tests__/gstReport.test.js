import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  buildGstReportPdfDoc,
  computeGstTotals,
  formatGstReportDate,
  groupGstRowsByType,
  GST_PDF_COLUMN_WIDTHS,
  GST_PDF_MARGIN_X,
} from "../gstReport";
import { buildGstReportExcel } from "../gstReportExcel";

const sampleMeta = {
  firmName: "MAHESHWARI AUTO AGENCY",
  address: "PARASH SHOPPING CENTER, SURAT",
  phone: "8866001010",
  email: "test@example.com",
  gstin: "24AEYPC8681H1ZY",
  generatedAt: "08/12/26, 6:00 pm",
};

const makeRow = (overrides = {}) => ({
  date: "2026-12-01T00:00:00.000Z",
  vno: "46",
  billNo: "INV-000857/26-27",
  docId: "bill-1",
  docKey: "bill:1",
  type: "Sale",
  acName: "KALPATARU AUTO SALES",
  gstin: "24ACYPJ0783D1ZG",
  itemName: "FILTER 8421 18",
  hsnCode: "8421",
  pcs: 40,
  rate: 240,
  dis: 0,
  spDis: 0,
  itemDiscount: 0,
  itemDis2: 0,
  dis3: 4719,
  taxableAmount: 4881,
  gstPercent: 18,
  gstAmount: 879,
  sgstAmount: 439.5,
  cgstAmount: 439.5,
  igstAmount: 0,
  net: 5760,
  showBillAmount: true,
  displayBillAmount: 5760,
  voucherBillAmount: 5760,
  ...overrides,
});

describe("gstReport helpers and PDF export", () => {
  it("formats dates in DD/MM/YY without ISO string timezone drift", () => {
    expect(formatGstReportDate("2026-04-01")).toBe("01/04/26");
    expect(formatGstReportDate("2026-12-08")).toBe("08/12/26");
    expect(formatGstReportDate(new Date(2026, 11, 1))).toBe("01/12/26");
    expect(formatGstReportDate("")).toBe("-");
    expect(formatGstReportDate("not-a-date")).toBe("-");
  });

  it("groups All-type GST rows by section with accurate subtotals", () => {
    const rows = [
      makeRow({ type: "Sale", docKey: "bill:1", taxableAmount: 100, gstAmount: 18, net: 118, displayBillAmount: 500 }),
      makeRow({ type: "Sale", docKey: "bill:1", taxableAmount: 200, gstAmount: 36, net: 236, showBillAmount: false, displayBillAmount: 0 }),
      makeRow({ type: "Purchase", docKey: "bill:2", taxableAmount: 1000, gstAmount: 180, net: 1180, displayBillAmount: 1180 }),
      makeRow({ type: "Purchase Return", docKey: "ret:1", taxableAmount: 50, gstAmount: 9, net: 59, displayBillAmount: 59 }),
    ];

    const sections = groupGstRowsByType(rows);
    expect(sections.map((s) => s.key)).toEqual(["Purchase Return", "Purchase", "Sale"]);
    expect(sections[0].totals.net).toBe(59);
    expect(sections[1].totals.billAmount).toBe(1180);
    expect(sections[2].rows).toHaveLength(2);
    expect(sections[2].totals.billAmount).toBe(500);
    expect(sections[2].totals.taxable).toBe(300);
  });

  it("exports compact-margin larger-font landscape PDF with DD/MM/YY dates and aligned All sections", () => {
    const rows = [
      makeRow({ type: "Purchase", docKey: "bill:2", taxableAmount: 1000, gstAmount: 180, sgstAmount: 0, cgstAmount: 0, igstAmount: 180, net: 1180, displayBillAmount: 1180 }),
      makeRow({ type: "Sale", docKey: "bill:1", taxableAmount: 4881, gstAmount: 879, net: 5760, displayBillAmount: 5760 }),
    ];
    const doc = buildGstReportPdfDoc({
      displayRows: rows,
      totals: computeGstTotals(rows),
      filters: { type: "all", dateFrom: "2026-04-01", dateTo: "2026-12-08" },
      selectedTypeLabel: "All",
      meta: sampleMeta,
    });

    const columnWidthSum = GST_PDF_COLUMN_WIDTHS.reduce((s, w) => s + w, 0);
    expect(columnWidthSum).toBeCloseTo(297 - GST_PDF_MARGIN_X * 2, 2);
    expect(doc.lastAutoTable.styles.styles.fontSize).toBeGreaterThanOrEqual(7.4);

    // Body should contain: [Purchase header, Purchase row, Purchase subtotal, Sale header, Sale row, Sale subtotal]
    expect(doc.lastAutoTable.body).toHaveLength(6);
    const purchaseRow = doc.lastAutoTable.body[1];
    expect(purchaseRow.cells[0].text.join("")).toBe("01/12/26");
    expect(purchaseRow.cells[2].text.join("")).toBe("INV-000857/26-27");
    expect(purchaseRow.cells[6].text.join("")).toBe("8421");
    expect(purchaseRow.cells[3].styles.fontSize).toBeGreaterThanOrEqual(7.4);

    expect(Object.values(doc.lastAutoTable.head[0].cells)).toHaveLength(20);
    expect(Object.values(purchaseRow.cells)).toHaveLength(20);
    expect(Object.values(doc.lastAutoTable.head[0].cells).flatMap((cell) => cell.text).join(" ")).not.toMatch(/Item Dis2|Dis3/);

    // Verify subtotal taxable cell aligns with the grand total footer cell.
    const purchaseSubtotal = doc.lastAutoTable.body[2];
    const footRow = doc.lastAutoTable.foot[0];
    expect(purchaseSubtotal.cells[12].text.join("")).toBe("1,000");
    expect(purchaseSubtotal.cells[12].x).toBeCloseTo(footRow.cells[12].x, 2);
    expect(purchaseSubtotal.cells[19].x).toBeCloseTo(footRow.cells[19].x, 2);
  });

  it("exports filtered rows with one bill amount per voucher and a total", async () => {
    const rows = [
      makeRow({ displayBillAmount: 500 }),
      makeRow({
        showBillAmount: false,
        displayBillAmount: 0,
      }),
      makeRow({
        type: "Purchase",
        docKey: "bill:2",
        displayBillAmount: 1180,
      }),
    ];
    const buffer = await buildGstReportExcel({
      displayRows: rows,
      totals: computeGstTotals(rows),
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const worksheet = workbook.getWorksheet("GST Report");

    expect(worksheet.getCell("A1").value).toBe("Transaction Type");
    expect(worksheet.getCell("U1").value).toBe("Net Amount (Bill)");
    expect(worksheet.getCell("U2").value).toBe(500);
    expect(worksheet.getCell("U3").value).toBeNull();
    expect(worksheet.getCell("U4").value).toBe(1180);
    expect(worksheet.getCell("U5").value).toBe(1680);
  });
});
