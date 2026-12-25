import ExcelJS from "exceljs";
import { toNumber } from "../services/apiUtils";

const columns = [
  { header: "Transaction Type", key: "type", width: 20 },
  { header: "Date", key: "date", width: 14 },
  { header: "Vno", key: "vno", width: 12 },
  { header: "Invoice / Bill No", key: "billNo", width: 20 },
  { header: "Account Name", key: "acName", width: 28 },
  { header: "GSTIN", key: "gstin", width: 20 },
  { header: "Item Name", key: "itemName", width: 30 },
  { header: "HSN Code", key: "hsnCode", width: 14 },
  { header: "Pcs", key: "pcs", width: 12 },
  { header: "Rate", key: "rate", width: 14 },
  { header: "Dis%", key: "dis", width: 12 },
  { header: "SpDis%", key: "spDis", width: 12 },
  { header: "Item Disc", key: "itemDiscount", width: 14 },
  { header: "Taxable Amount", key: "taxableAmount", width: 18 },
  { header: "GST%", key: "gstPercent", width: 10 },
  { header: "GST Amount", key: "gstAmount", width: 16 },
  { header: "SGST Amount", key: "sgstAmount", width: 16 },
  { header: "CGST Amount", key: "cgstAmount", width: 16 },
  { header: "IGST Amount", key: "igstAmount", width: 16 },
  { header: "Net", key: "net", width: 16 },
  { header: "Net Amount (Bill)", key: "billAmount", width: 20 },
];

const toExcelDate = (value) => {
  if (!value) return null;
  const dateOnly = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const buildGstReportExcel = async ({ displayRows = [], totals }) => {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("GST Report");

  worksheet.columns = columns;
  worksheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  worksheet.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF1F4E78" },
  };
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: columns.length },
  };

  displayRows.forEach((row) => {
    worksheet.addRow({
      ...row,
      date: toExcelDate(row.date),
      billAmount: row.showBillAmount
        ? toNumber(row.displayBillAmount ?? row.billAmount, 0)
        : null,
    });
  });

  const totalRow = worksheet.addRow({
    type: "TOTAL",
    taxableAmount: totals.taxable,
    gstAmount: totals.gst,
    sgstAmount: totals.sgst,
    cgstAmount: totals.cgst,
    igstAmount: totals.igst,
    net: totals.net,
    billAmount: totals.billAmount,
  });
  totalRow.font = { bold: true };

  worksheet.getColumn("date").numFmt = "dd/mm/yy";
  for (const key of [
    "rate",
    "itemDiscount",
    "taxableAmount",
    "gstAmount",
    "sgstAmount",
    "cgstAmount",
    "igstAmount",
    "net",
    "billAmount",
  ]) {
    worksheet.getColumn(key).numFmt = "#,##0.00";
  }

  return workbook.xlsx.writeBuffer();
};
