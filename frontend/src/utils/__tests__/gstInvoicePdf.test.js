import { describe, expect, it } from "vitest";
import jsPDF from "jspdf";
import { drawInvoiceTable } from "../invoicePagination";
import {
  drawGstInvoiceHeader,
  drawGstInvoiceSummary,
  measureGstInvoiceSummary,
} from "../gstInvoicePdf";
import { resolveGstTaxSplit } from "../invoicePrint";

const buildSampleGstDoc = (itemCount, { consigneePan = "AABCB5730G" } = {}) => {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 6;
  const contentWidth = pageWidth - margin * 2;
  const blue = [0, 0, 190];
  const headerFill = [203, 239, 243];
  const colWidths = [8, 66, 14, 10, 14, 14, 15, 15, 11, 15, 16];

  const textCalls = [];
  const originalText = doc.text.bind(doc);
  doc.text = function (value, x, y, options) {
    if (typeof value === "string") {
      textCalls.push({
        value,
        x,
        y,
        options,
        width: doc.getTextWidth(value),
      });
    }
    return originalText(value, x, y, options);
  };

  const { startY, drawPageBorder } = drawGstInvoiceHeader(doc, {
    margin,
    contentWidth,
    pageHeight,
    blue,
    headerFill,
    invoiceTitle: "TAX INVOICE",
    firm: {
      name: "MAHESHWARI TRADING",
      address: "58, KHATODARA GIDC , BH SABJAIL, RING ROAD SURAT",
      phone: "9913901010",
      email: "--",
      gstin: "24ADPPC8340R1ZQ",
    },
    details: {
      billNo: "001044",
      financialYear: "26-27",
      invoiceDate: "23-12-2026",
      transport: "--",
      vehicleNo: "--",
      placeOfSupply: "AHMEDABAD",
    },
    receiver: {
      name: "BAJAJ GENERAL INSURANCE LIMITED",
      address: "402-408, TURQUOISE CG ROAD, PANCHWATI CIRCLE, AHMEDABAD, GUJARAT",
      city: "AHMEDABAD",
      pin: "--",
      phone: "7387863141",
      gstin: "24AABCB5730G1Z3",
      pan: consigneePan,
      state: "Gujarat",
      stateCode: "24",
    },
    consignee: {
      name: "BAJAJ GENERAL INSURANCE LIMITED",
      address: "402-408, TURQUOISE CG ROAD, PANCHWATI CIRCLE, AHMEDABAD, GUJARAT",
      city: "AHMEDABAD",
      pin: "--",
      gstin: "24AABCB5730G1Z3",
      pan: consigneePan,
      state: "Gujarat",
      stateCode: "24",
    },
    isGstBill: true,
    orderNo: "000230",
    brokerName: "--",
  });

  const itemRows = Array.from({ length: itemCount }, (_, idx) => [
    String(idx + 1),
    `ITEM ${idx + 1}`,
    "8421",
    "1",
    "100",
    "15",
    "100",
    "85",
    "18",
    "15",
    "100",
  ]);

  const tableOptions = {
    head: [
      [
        "Sr.",
        "Item Description",
        "HSN",
        "Qty.",
        "Rate",
        "Disc.",
        "Net Rate",
        "Taxable",
        "Tax%",
        "TaxAmt",
        "Amount",
      ],
    ],
    body: itemRows,
    startY,
    margin: { left: margin, right: margin },
    tableWidth: contentWidth,
    theme: "grid",
    styles: {
      font: "times",
      fontSize: 8,
      lineColor: [0, 0, 0],
      lineWidth: 0.25,
      minCellHeight: 4.5,
      cellPadding: { top: 0.6, right: 1.2, bottom: 0.6, left: 1.2 },
    },
    headStyles: {
      fillColor: headerFill,
      textColor: blue,
      fontStyle: "bold",
      fontSize: 8.2,
      halign: "center",
      valign: "middle",
      cellPadding: { top: 1.5, right: 1.2, bottom: 1.5, left: 1.2 },
    },
    showHead: "everyPage",
    columnStyles: Object.fromEntries(
      colWidths.map((w, idx) => [
        idx,
        { cellWidth: w, halign: idx === 0 ? "center" : idx <= 2 ? "left" : "right" },
      ]),
    ),
    didDrawPage: () => drawPageBorder(),
  };

  const summaryLayout = measureGstInvoiceSummary(doc, {
    contentWidth,
    amountInWords: "EIGHT THOUSAND TWO HUNDRED SIXTY ONLY",
    isGstBill: true,
    transportCharge: 0,
  });

  const summaryY = drawInvoiceTable(doc, tableOptions, summaryLayout.summaryHeight);

  const columnRightEdges = [];
  let runningX = margin;
  colWidths.forEach((w) => {
    runningX += w;
    columnRightEdges.push(runningX);
  });

  drawGstInvoiceSummary(doc, {
    margin,
    pageHeight,
    contentWidth,
    blue,
    headerFill,
    summaryY,
    layout: summaryLayout,
    tableColumnWidths: colWidths,
    columnRightEdges,
    hideDiscountColumns: true,
    totals: { qty: itemCount, beforeTax: 7000, tax: 1260, tableNet: "8260", finalNet: "8260" },
    bank: { name: "--", accountNo: "--", pan: "ADPPC8340R" },
    taxBreakdown: { sgst: 630, cgst: 630, igst: 0 },
    isGstBill: true,
    transportCharge: 0,
    partyContact: { name: "BAJAJ GENERAL INSURANCE LIMITED", type: "party" },
    ledgerBalance: 8260,
    lastPaymentDate: "N/A",
    lastPaymentAmount: 0,
    firmName: "MAHESHWARI TRADING",
    signatureImage: "",
    formatAmount: (v) => String(Math.round(Number(v || 0))),
  });

  return { doc, textCalls, summaryY, summaryLayout, startY };
};

describe("gstInvoicePdf layout", () => {
  it("prints a 12-item GST invoice cleanly on a single A4 page instead of splitting onto double page", () => {
    const { doc, summaryY, summaryLayout, startY } = buildSampleGstDoc(12);

    expect(startY).toBeLessThan(112);
    expect(summaryLayout.summaryHeight).toBeLessThan(88);
    expect(doc.getNumberOfPages()).toBe(1);
    expect(summaryY + summaryLayout.summaryHeight).toBeCloseTo(291, 1);
  });

  it("fits up to 18 single-line GST items on one page and splits 25 items across two pages", () => {
    const single = buildSampleGstDoc(18);
    expect(single.doc.getNumberOfPages()).toBe(1);

    const double = buildSampleGstDoc(25);
    expect(double.doc.getNumberOfPages()).toBe(2);
    expect(double.summaryY + double.summaryLayout.summaryHeight).toBeCloseTo(291, 1);
  });

  it("keeps Consignee PAN No. and State Code cleanly inside the right border", () => {
    const { textCalls } = buildSampleGstDoc(12, { consigneePan: "AABCB5730G" });
    const panCalls = textCalls.filter((call) => call.value === "PAN No. : AABCB5730G");
    expect(panCalls).toHaveLength(2);
    panCalls.forEach((call) => {
      if (call.options?.align === "right") {
        expect(call.x).toBeLessThanOrEqual(202.5);
      } else {
        expect(call.x + call.width).toBeLessThanOrEqual(202.5);
      }
    });
  });

  it("applies IGST for out-of-Gujarat parties and SGST+CGST for Gujarat or Cash/Bank book", () => {
    const outOfState = resolveGstTaxSplit({
      isGstBill: true,
      taxTotal: 1260,
      contact: { name: "NANDURBAR PARTY", type: "party" },
      partyState: "Maharashtra",
      firmGstin: "24ADPPC8340R1ZQ",
    });
    expect(outOfState).toEqual({
      isInterState: true,
      sgstAmount: 0,
      cgstAmount: 0,
      igstAmount: 1260,
    });

    const inState = resolveGstTaxSplit({
      isGstBill: true,
      taxTotal: 1260,
      contact: { name: "SURAT PARTY", type: "party" },
      partyState: "Gujarat",
      firmGstin: "24ADPPC8340R1ZQ",
    });
    expect(inState).toEqual({
      isInterState: false,
      sgstAmount: 630,
      cgstAmount: 630,
      igstAmount: 0,
    });

    const cashbook = resolveGstTaxSplit({
      isGstBill: true,
      taxTotal: 1260,
      contact: { name: "CASHBOOK", type: "book" },
      partyState: "",
      firmGstin: "24ADPPC8340R1ZQ",
    });
    expect(cashbook).toEqual({
      isInterState: false,
      sgstAmount: 630,
      cgstAmount: 630,
      igstAmount: 0,
    });
  });
});
