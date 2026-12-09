import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { toNumber } from "../services/apiUtils";
import {
  addBrandedReportFooters,
  drawBrandedReportHeader,
} from "./reportPdf";

export const GST_SECTION_DEFS = [
  { title: "Purchase Return", key: "Purchase Return" },
  { title: "Purchase", key: "Purchase" },
  { title: "Sale Return", key: "Sale Return" },
  { title: "Sale", key: "Sale" },
];

export const formatGstReportDate = (value) => {
  if (!value) return "-";
  const str = String(value).trim();
  const isoDateOnly = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    const [, year, month, day] = isoDateOnly;
    return `${day}/${month}/${year.slice(-2)}`;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yy = String(date.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
};

export const computeGstTotals = (rows = []) => ({
  taxable: rows.reduce((sum, r) => sum + toNumber(r.taxableAmount, 0), 0),
  gst: rows.reduce((sum, r) => sum + toNumber(r.gstAmount, 0), 0),
  sgst: rows.reduce((sum, r) => sum + toNumber(r.sgstAmount, 0), 0),
  cgst: rows.reduce((sum, r) => sum + toNumber(r.cgstAmount, 0), 0),
  igst: rows.reduce((sum, r) => sum + toNumber(r.igstAmount, 0), 0),
  net: rows.reduce((sum, r) => sum + toNumber(r.net, 0), 0),
  billAmount: rows.reduce((sum, r) => sum + toNumber(r.displayBillAmount, 0), 0),
});

export const groupGstRowsByType = (displayRows = []) => {
  const knownKeys = new Set(
    GST_SECTION_DEFS.map((section) => section.key.toLowerCase()),
  );
  const otherRows = displayRows.filter(
    (row) => !knownKeys.has(String(row.type || "").trim().toLowerCase()),
  );
  const sectionCandidates =
    otherRows.length > 0
      ? [...GST_SECTION_DEFS, { title: "Other", key: "__other__" }]
      : GST_SECTION_DEFS;

  return sectionCandidates
    .map((section) => {
      const sectionRows =
        section.key === "__other__"
          ? otherRows
          : displayRows.filter(
              (row) =>
                String(row.type || "").trim().toLowerCase() ===
                section.key.toLowerCase(),
            );
      if (sectionRows.length === 0) return null;
      return {
        ...section,
        rows: sectionRows,
        totals: computeGstTotals(sectionRows),
      };
    })
    .filter(Boolean);
};

const formatIn = (value) => toNumber(value, 0).toLocaleString("en-IN");

const toPdfEntryRow = (row) => [
  formatGstReportDate(row.date),
  row.vno || "-",
  row.billNo || "-",
  row.acName || "-",
  row.gstin || "-",
  row.itemName || "-",
  row.hsnCode || "-",
  formatIn(row.pcs),
  formatIn(row.rate),
  formatIn(row.dis),
  formatIn(row.spDis),
  formatIn(row.itemDiscount),
  formatIn(row.itemDis2),
  formatIn(row.dis3),
  formatIn(row.taxableAmount),
  formatIn(row.gstPercent),
  formatIn(row.gstAmount),
  formatIn(row.sgstAmount),
  formatIn(row.cgstAmount),
  formatIn(row.igstAmount),
  formatIn(row.net),
  row.showBillAmount ? formatIn(row.displayBillAmount) : "-",
];

const fitSingleLineText = (doc, data, colWidth) => {
  if (typeof colWidth !== "number") return;
  const text = Array.isArray(data.cell.text)
    ? data.cell.text.join(" ")
    : String(data.cell.text ?? "");
  if (!text) return;

  const font = doc.getFont();
  const fontSize = doc.getFontSize();
  doc.setFont(data.cell.styles.font, data.cell.styles.fontStyle);
  doc.setFontSize(data.cell.styles.fontSize);
  const textWidth = doc.getTextWidth(text);
  const availableWidth = colWidth - data.cell.padding("horizontal");
  if (textWidth > availableWidth && availableWidth > 0) {
    data.cell.styles.fontSize *= availableWidth / textWidth;
  }
  doc.setFont(font.fontName, font.fontStyle);
  doc.setFontSize(fontSize);
};

export const GST_PDF_COLUMN_WIDTHS = [
  12, 9.5, 17, 22, 22, 19.5, 14, 8.5, 13, 8.5, 10, 10, 10, 9, 15.5, 9,
  13, 12, 12, 12, 15.5, 15,
];

export const GST_PDF_MARGIN_X = 4;

export const buildGstReportPdfDoc = ({
  displayRows = [],
  totals = computeGstTotals(displayRows),
  filters = {},
  selectedTypeLabel = "",
  meta,
}) => {
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });
  const marginX = GST_PDF_MARGIN_X;
  const startY = drawBrandedReportHeader(doc, {
    title: "GST Report Details",
    subtitle: `Type: ${selectedTypeLabel || filters.type || "All"} | From: ${formatGstReportDate(filters.dateFrom)} | To: ${formatGstReportDate(filters.dateTo)} | Records: ${displayRows.length}`,
    marginLeft: marginX,
    marginRight: marginX,
    topY: 5,
    meta,
  });

  const bodyRows = [];
  const metaRowKinds = new Map();

  if (String(filters.type || "").toLowerCase() === "all") {
    const sections = groupGstRowsByType(displayRows);
    sections.forEach((sec) => {
      metaRowKinds.set(bodyRows.length, "section");
      bodyRows.push([
        {
          content: `${sec.title.toUpperCase()} (${sec.rows.length} items)`,
          colSpan: 22,
          styles: {
            fillColor: [226, 232, 240],
            textColor: [15, 23, 42],
            fontStyle: "bold",
            halign: "left",
          },
        },
      ]);

      sec.rows.forEach((row) => {
        bodyRows.push(toPdfEntryRow(row));
      });

      metaRowKinds.set(bodyRows.length, "subtotal");
      bodyRows.push([
        {
          content: `SUBTOTAL (${sec.title.toUpperCase()})`,
          colSpan: 7,
          styles: {
            fillColor: [241, 245, 249],
            textColor: [15, 23, 42],
            fontStyle: "bold",
            halign: "center",
          },
        },
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        formatIn(sec.totals.taxable),
        "",
        formatIn(sec.totals.gst),
        formatIn(sec.totals.sgst),
        formatIn(sec.totals.cgst),
        formatIn(sec.totals.igst),
        formatIn(sec.totals.net),
        formatIn(sec.totals.billAmount),
      ]);
    });
  } else {
    displayRows.forEach((row) => {
      bodyRows.push(toPdfEntryRow(row));
    });
  }

  const footRow = [
    [
      "",
      "",
      "",
      "TOTAL",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      formatIn(totals.taxable),
      "",
      formatIn(totals.gst),
      formatIn(totals.sgst),
      formatIn(totals.cgst),
      formatIn(totals.igst),
      formatIn(totals.net),
      formatIn(totals.billAmount),
    ],
  ];

  const columnStyles = Object.fromEntries(
    GST_PDF_COLUMN_WIDTHS.map((width, idx) => [
      idx,
      {
        cellWidth: width,
        halign: idx === 0 ? "center" : idx <= 6 ? "left" : "right",
      },
    ]),
  );

  const singleLineCols = new Set([0, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);

  autoTable(doc, {
    startY,
    head: [
      [
        "Date",
        "Vno",
        "Invoice /\nBill No",
        "Ac Name",
        "GSTIN",
        "Item",
        "HSN",
        "Pcs",
        "Rate",
        "Dis%",
        "SpDis%",
        "Item\nDisc",
        "Item\nDis2",
        "Dis3",
        "Taxable",
        "GST%",
        "GST\nAmt",
        "SGST",
        "CGST",
        "IGST",
        "Net",
        "Net Amt\n(Bill)",
      ],
    ],
    body: bodyRows,
    foot: footRow,
    styles: {
      fontSize: 7.4,
      cellPadding: { top: 1.5, right: 0.85, bottom: 1.5, left: 0.85 },
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      textColor: [31, 41, 55],
      overflow: "linebreak",
      valign: "middle",
    },
    headStyles: {
      fillColor: [226, 232, 240],
      textColor: [15, 23, 42],
      fontStyle: "bold",
      fontSize: 7.4,
      halign: "center",
      lineColor: [148, 163, 184],
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: "bold",
      fontSize: 7.4,
      lineColor: [148, 163, 184],
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles,
    didParseCell: (data) => {
      const rowKind = data.section === "body" ? metaRowKinds.get(data.row.index) : null;
      if (rowKind === "section") {
        return;
      }
      if (rowKind === "subtotal") {
        data.cell.styles.fillColor = [241, 245, 249];
        data.cell.styles.textColor = [15, 23, 42];
        data.cell.styles.fontStyle = "bold";
        if (data.column.index >= 7) {
          data.cell.styles.halign = "right";
          fitSingleLineText(doc, data, GST_PDF_COLUMN_WIDTHS[data.column.index]);
        }
        return;
      }

      if (data.column.index >= 7) {
        data.cell.styles.halign = "right";
      }
      if ((data.section === "body" || data.section === "foot") && data.column.index === 3) {
        data.cell.styles.fontStyle = "bold";
      }
      if (
        (data.section === "body" || data.section === "foot") &&
        singleLineCols.has(data.column.index)
      ) {
        fitSingleLineText(doc, data, GST_PDF_COLUMN_WIDTHS[data.column.index]);
      }
    },
    margin: { left: marginX, right: marginX, bottom: 16 },
    tableWidth: GST_PDF_COLUMN_WIDTHS.reduce((sum, width) => sum + width, 0),
  });

  addBrandedReportFooters(doc, {
    marginLeft: marginX,
    marginRight: marginX,
    meta,
  });

  return doc;
};
