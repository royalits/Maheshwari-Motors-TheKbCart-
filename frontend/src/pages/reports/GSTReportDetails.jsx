import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Select } from "../../components/ui";
import api from "../../services/axiosInstance";
import useStore from "../../store";
import {
  getResponseData,
  toNumber,
} from "../../services/apiUtils";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { FaPrint, FaSyncAlt } from "react-icons/fa";
import {
  addBrandedReportFooters,
  drawBrandedReportHeader,
} from "../../utils/reportPdf";
import {
  buildGstReportPdfDoc,
  computeGstTotals,
  formatGstReportDate,
  groupGstRowsByType,
} from "../../utils/gstReport";
import {
  getFinancialYearStartDate,
  getTodayDate,
  toISODate,
} from "../../utils/dateHelpers";

const GST_REPORT_TYPES = [
  { label: "All", value: "all" },
  { label: "Sale", value: "sale" },
  { label: "Purchase", value: "purchase" },
  { label: "Sale Return", value: "sale_return" },
  { label: "Purchase Return", value: "purchase_return" },
  { label: "Return (All)", value: "return" },
];

const GSTReportDetails = () => {
  const { showToast } = useStore();
  const activeRequestControllerRef = useRef(null);

  const [filters, setFilters] = useState({
    type: "sale",
    dateFrom: getFinancialYearStartDate(),
    dateTo: getTodayDate(),
    acName: "",
    gstin: "",
    hsnCode: "",
  });
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);

  const selectedTypeLabel =
    GST_REPORT_TYPES.find((option) => option.value === filters.type)?.label ||
    filters.type;

  const handlePrint = () => {
    const doc = buildGstReportPdfDoc({
      displayRows,
      totals,
      filters,
      selectedTypeLabel,
    });
    doc.save(
      `gst-report-${filters.type}-${filters.dateFrom || "all"}-to-${filters.dateTo || "all"}.pdf`,
    );
  };

  const handleIndividualPrint = (row) => {
    const printContent = `
      <html>
        <head>
          <title>GST Report - ${row.vno}</title>
          <style>
            body { font-family: Arial, sans-serif; margin: 12mm; font-size: 13px; color: #111827; }
            .header { text-align: center; margin-bottom: 16px; border: 2px solid #111827; padding: 12px 14px; }
            .header h1 { margin: 0; font-size: 19px; }
            .header p { margin: 4px 0 0; font-size: 12px; color: #4b5563; }
            .details { margin: 18px 0; border: 1px solid #9ca3af; padding: 12px 14px; }
            .row { display: flex; margin-bottom: 8px; }
            .label { font-weight: bold; width: 130px; }
            .value { flex: 1; }
            table { width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13px; }
            th, td { border: 1px solid #9ca3af; padding: 8px; text-align: left; }
            th { background-color: #e5e7eb; font-weight: bold; }
            .amount { text-align: right; }
            @media print { body { margin: 8mm; } }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>GST Report Details</h1>
            <p>Individual Transaction Report</p>
          </div>
          
          <div class="details">
            <div class="row"><span class="label">Date:</span><span class="value">${formatDate(row.date)}</span></div>
            <div class="row"><span class="label">Voucher No:</span><span class="value">${row.vno || "-"}</span></div>
            <div class="row"><span class="label">Account Name:</span><span class="value">${row.acName || "-"}</span></div>
            <div class="row"><span class="label">GSTIN:</span><span class="value">${row.gstin || "-"}</span></div>
            <div class="row"><span class="label">Item Name:</span><span class="value">${row.itemName || "-"}</span></div>
            <div class="row"><span class="label">HSN Code:</span><span class="value">${row.hsnCode || "-"}</span></div>
          </div>

          <table>
            <thead>
              <tr>
                <th>Description</th>
                <th class="amount">Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr><td>Quantity (Pcs)</td><td class="amount">${row.pcs}</td></tr>
              <tr><td>Rate</td><td class="amount">₹${toNumber(row.rate, 0).toLocaleString()}</td></tr>
              <tr><td>Discount %</td><td class="amount">${row.dis}%</td></tr>
              <tr><td>Special Discount %</td><td class="amount">${row.spDis}%</td></tr>
              <tr><td>Discount 3</td><td class="amount">${toNumber(row.dis3, 0).toLocaleString()}</td></tr>
              <tr><td>Taxable Amount</td><td class="amount">₹${toNumber(row.taxableAmount, 0).toLocaleString()}</td></tr>
              <tr><td>GST %</td><td class="amount">${row.gstPercent}%</td></tr>
              <tr><td>GST Amount</td><td class="amount">₹${toNumber(row.gstAmount, 0).toLocaleString()}</td></tr>
              <tr><td>SGST Amount</td><td class="amount">₹${toNumber(row.sgstAmount, 0).toLocaleString()}</td></tr>
              <tr><td>CGST Amount</td><td class="amount">₹${toNumber(row.cgstAmount, 0).toLocaleString()}</td></tr>
              <tr><td>IGST Amount</td><td class="amount">₹${toNumber(row.igstAmount, 0).toLocaleString()}</td></tr>
              <tr><td>Item Net</td><td class="amount">₹${toNumber(row.net, 0).toLocaleString()}</td></tr>
              <tr style="font-weight: bold; background-color: #f0f0f0;">
                <td>Net Amount (Bill)</td>
                <td class="amount">₹${toNumber(row.voucherBillAmount ?? row.billAmount, 0).toLocaleString()}</td>
              </tr>
            </tbody>
          </table>
          
          <div style="margin-top: 30px; text-align: center; font-size: 10px; color: #666;">
            Generated on ${new Date().toLocaleString()}
          </div>
        </body>
      </html>
    `;

    const printWindow = window.open("", "_blank", "width=800,height=600");
    printWindow.document.write(printContent);
    printWindow.document.close();
    setTimeout(() => {
      printWindow.print();
    }, 250);
  };

  const handleIndividualDownload = (row) => {
    const doc = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
    });

    let yPos = drawBrandedReportHeader(doc, {
      title: "GST Report Details",
      subtitle: `Individual Transaction Report | Voucher: ${row.vno || "-"} | Date: ${formatDate(row.date)}`,
    });
    yPos += 3;

    // Transaction Details
    doc.setFontSize(11);
    doc.setFont("helvetica", "bold");
    const details = [
      ["Date:", formatDate(row.date)],
      ["Voucher No:", String(row.vno || "-")],
      ["Account Name:", String(row.acName || "-")],
      ["GSTIN:", String(row.gstin || "-")],
      ["Item Name:", String(row.itemName || "-")],
      ["HSN Code:", String(row.hsnCode || "-")],
    ];

    details.forEach(([label, value]) => {
      doc.text(label, 20, yPos);
      doc.setFont("helvetica", "normal");
      doc.text(value, 60, yPos);
      doc.setFont("helvetica", "bold");
      yPos += 6.5;
    });

    yPos += 10;

    // Amount Details Table
    const tableData = [
      ["Quantity (Pcs)", row.pcs.toString()],
      ["Rate", `₹${toNumber(row.rate, 0).toLocaleString()}`],
      ["Discount %", `${row.dis}%`],
      ["Special Discount %", `${row.spDis}%`],
      ["Discount 3", toNumber(row.dis3, 0).toLocaleString()],
      ["Taxable Amount", `₹${toNumber(row.taxableAmount, 0).toLocaleString()}`],
      ["GST %", `${row.gstPercent}%`],
      ["GST Amount", `₹${toNumber(row.gstAmount, 0).toLocaleString()}`],
      ["SGST Amount", `₹${toNumber(row.sgstAmount, 0).toLocaleString()}`],
      ["CGST Amount", `₹${toNumber(row.cgstAmount, 0).toLocaleString()}`],
      ["IGST Amount", `₹${toNumber(row.igstAmount, 0).toLocaleString()}`],
      ["Item Net", `₹${toNumber(row.net, 0).toLocaleString()}`],
      ["Net Amount (Bill)", `₹${toNumber(row.voucherBillAmount ?? row.billAmount, 0).toLocaleString()}`],
    ];

    autoTable(doc, {
      startY: yPos,
      head: [["Description", "Amount"]],
      body: tableData,
      styles: {
        fontSize: 10,
        cellPadding: 3.2,
        lineColor: [156, 163, 175],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [240, 240, 240],
        textColor: [0, 0, 0],
        fontStyle: "bold",
      },
      columnStyles: {
        1: { halign: "right" },
      },
      didParseCell: (data) => {
        if (
          data.section === "body" &&
          data.row.index === tableData.length - 1
        ) {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.fillColor = [240, 240, 240];
        }
      },
    });

    addBrandedReportFooters(doc);

    // Save PDF
    const fileName = `GST_Report_${row.vno || "Unknown"}_${new Date().toISOString().split("T")[0]}.pdf`;
    doc.save(fileName);
  };

  const handleRefresh = () => {
    setFilters({
      type: "sale",
      dateFrom: getFinancialYearStartDate(),
      dateTo: getTodayDate(),
      acName: "",
      gstin: "",
      hsnCode: "",
    });
    setRows([]);
  };

  const handleView = async (signal) => {
    setLoading(true);
    try {
      const fromIso = toISODate(filters.dateFrom) || filters.dateFrom || undefined;
      const toIso = toISODate(filters.dateTo) || filters.dateTo || undefined;

      const params = {
        type: filters.type,
        from_date: fromIso,
        to_date: toIso,
        ac_name: filters.acName || undefined,
        gstin: filters.gstin || undefined,
        hsn_code: filters.hsnCode || undefined,
      };

      Object.keys(params).forEach((key) => {
        if (params[key] === undefined) {
          delete params[key];
        }
      });

      const res = await api.get("/reports/gst-report", {
        params,
        signal,
        timeout: 60000,
      });
      if (signal?.aborted) return;

      const payload = getResponseData(res) || {};
      const entries = Array.isArray(payload.entries)
        ? payload.entries
        : Array.isArray(payload)
          ? payload
          : [];

      const mapped = entries.map((e) => ({
        date: e.date,
        vno: e.vno ?? e.v_no ?? "",
        docId: e.doc_id || "",
        docKey: e.doc_key || "",
        billNo: e.bill_no || "",
        type: e.type || "",
        acName: e.ac_name || "",
        gstin: e.gstin || "",
        itemName: e.item_name || "",
        hsnCode: e.hsn_code || "",
        pcs: toNumber(e.pcs, 0),
        rate: toNumber(e.rate, 0),
        dis: toNumber(e.discount, 0),
        spDis: toNumber(e.special_discount, 0),
        itemDiscount: toNumber(e.item_discount, 0),
        itemDis2: toNumber(e.item_dis2, 0),
        // Keep compatibility with older records where this value lived in item_discount.
        dis3: toNumber(e.dis3 || 0, 0),
        taxableAmount: toNumber(e.taxable_amount, 0),
        gstPercent: toNumber(e.gst_percent, 0),
        gstAmount: toNumber(e.gst_amount, 0),
        sgstAmount: toNumber(e.sgst_amount, 0),
        cgstAmount: toNumber(e.cgst_amount, 0),
        igstAmount: toNumber(e.igst_amount, 0),
        net: toNumber(e.net_amount, 0),
        billAmount: toNumber(e.bill_amount, 0),
        voucherBillAmount: toNumber(
          e.voucher_bill_amount ?? e.bill_amount,
          0,
        ),
      }));

      setRows(mapped);
    } catch (error) {
      if (
        signal?.aborted ||
        error?.code === "ERR_CANCELED" ||
        error?.name === "CanceledError"
      ) {
        return;
      }
      console.error("Failed to load GST report", error);
      showToast(
        error?.response?.data?.message || "Failed to load GST report",
        "error",
      );
      setRows([]);
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  };

  const formatDate = formatGstReportDate;

  useEffect(() => {
    const timeout = setTimeout(() => {
      if (activeRequestControllerRef.current) {
        activeRequestControllerRef.current.abort();
      }
      const controller = new AbortController();
      activeRequestControllerRef.current = controller;
      handleView(controller.signal);
    }, 300);

    return () => {
      clearTimeout(timeout);
      if (activeRequestControllerRef.current) {
        activeRequestControllerRef.current.abort();
        activeRequestControllerRef.current = null;
      }
    };
  }, [
    filters.type,
    filters.dateFrom,
    filters.dateTo,
    filters.acName,
    filters.gstin,
    filters.hsnCode,
  ]);

  const filteredRows = useMemo(() => {
    const fromIso = toISODate(filters.dateFrom);
    const toIso = toISODate(filters.dateTo);

    return rows.filter((row) => {
      if (
        filters.acName &&
        !row.acName.toLowerCase().includes(filters.acName.toLowerCase())
      )
        return false;
      if (
        filters.gstin &&
        !row.gstin.toLowerCase().includes(filters.gstin.toLowerCase())
      )
        return false;
      if (
        filters.hsnCode &&
        !row.hsnCode.toLowerCase().includes(filters.hsnCode.toLowerCase())
      )
        return false;
      if (fromIso) {
        const fromDate = new Date(fromIso);
        fromDate.setHours(0, 0, 0, 0);
        if (new Date(row.date) < fromDate) return false;
      }
      if (toIso) {
        const toDate = new Date(toIso);
        toDate.setHours(23, 59, 59, 999);
        if (new Date(row.date) > toDate) return false;
      }
      return true;
    });
  }, [rows, filters]);

  const displayRows = useMemo(() => {
    const seenVoucherKeys = new Set();
    return filteredRows.map((row, idx) => {
      const voucherKey =
        row.docKey || `${row.type || ""}::${row.docId || row.vno || idx}`;
      const isFirstVoucherRow = !seenVoucherKeys.has(voucherKey);
      if (isFirstVoucherRow) {
        seenVoucherKeys.add(voucherKey);
      }
      const fullBillAmt = toNumber(row.voucherBillAmount ?? row.billAmount, 0);
      return {
        ...row,
        showBillAmount: isFirstVoucherRow,
        displayBillAmount: isFirstVoucherRow ? fullBillAmt : 0,
        voucherBillAmount: fullBillAmt,
      };
    });
  }, [filteredRows]);

  const totals = useMemo(() => computeGstTotals(displayRows), [displayRows]);

  const groupedSections = useMemo(
    () => (filters.type === "all" ? groupGstRowsByType(displayRows) : []),
    [displayRows, filters.type],
  );

  const renderEntryRow = (row, key) => (
    <tr key={key} className="border-b last:border-b-0">
      <td className="px-1.5 py-1.5 gst-col-date">{formatDate(row.date)}</td>
      <td className="px-1.5 py-1.5 gst-col-text">{row.vno}</td>
      <td className="px-1.5 py-1.5 gst-col-text gst-col-medium font-semibold">
        {row.acName}
      </td>
      <td className="px-1.5 py-1.5 gst-col-text gst-col-gstin">{row.gstin}</td>
      <td className="px-1.5 py-1.5 gst-col-text gst-col-wide">{row.itemName}</td>
      <td className="px-1.5 py-1.5 gst-col-text gst-col-hsn">
        {row.hsnCode || "-"}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.pcs, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.rate, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.dis, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.spDis, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.itemDiscount, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.itemDis2, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.dis3, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.taxableAmount, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.gstPercent, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.gstAmount, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.sgstAmount, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.cgstAmount, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.igstAmount, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num">
        {toNumber(row.net, 0).toLocaleString()}
      </td>
      <td className="px-1.5 py-1.5 gst-col-num font-semibold text-gray-900">
        {row.showBillAmount
          ? toNumber(row.displayBillAmount, 0).toLocaleString("en-IN")
          : "-"}
      </td>
      <td className="px-1.5 py-1.5 text-center gst-print-hide">
        <div className="flex items-center justify-center gap-1">
          <button
            onClick={() => handleIndividualPrint(row)}
            className="p-1 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded"
            title="Print Individual Report"
          >
            <FaPrint size={13} />
          </button>
        </div>
      </td>
    </tr>
  );

  return (
    <div className="space-y-6">
      <style>{`
        .gst-print-header { display: none; }
        .gst-print-table { border-collapse: collapse; width: 100%; font-size: 13px; line-height: 1.35; }
        .gst-print-table th, .gst-print-table td { border: 1px solid #9ca3af; }
        .gst-print-table thead th { font-size: 12px; font-weight: 700; white-space: nowrap; }
        .gst-col-text { text-align: left; }
        .gst-col-date { text-align: center; white-space: nowrap; }
        .gst-col-num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .gst-col-wide { min-width: 110px; }
        .gst-col-medium { min-width: 90px; }
        .gst-col-gstin { min-width: 120px; }
        .gst-col-hsn { min-width: 68px; }
        @media print {
          .gst-print-hide { display: none !important; }
          .gst-print-header { display: block; text-align: center; border: 2px solid #111827; padding: 8px 12px; margin-bottom: 10px; }
          .gst-print-table { font-size: 9px; }
          .gst-print-table thead th { font-size: 9px; }
          .gst-print-table th, .gst-print-table td { border: 1px solid #9ca3af; padding: 3px 4px; }
          .gst-print-table thead th { background: #e5e7eb !important; }
          .gst-print-summary { border-top: 1px solid #d1d5db; margin-top: 8px; padding-top: 6px; font-size: 11px; }
          @page { size: A4 landscape; margin: 6mm; }
        }
      `}</style>

      <div className="flex flex-wrap items-center justify-between gap-3 gst-print-hide">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            GST Report Details
          </h1>
          <p className="text-gray-600">
            GST line-item details for sales, purchases, and returns.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={handleRefresh}
            className="flex items-center gap-2"
          >
            <FaSyncAlt /> Refresh
          </Button>
          <Button onClick={handlePrint} className="flex items-center gap-2">
            <FaPrint /> Print
          </Button>
        </div>
      </div>

      <div className="gst-print-header">
        <div className="text-lg font-semibold">GST Report Details</div>
        <div className="text-xs text-gray-600 mt-1">
          GST line-item details for sales, purchases, and returns.
        </div>
        <div className="mt-2 text-xs text-gray-700">
          <span className="font-semibold">Type:</span> {selectedTypeLabel}{" "}
          <span className="font-semibold ml-3">From:</span>{" "}
          {formatDate(filters.dateFrom)}{" "}
          <span className="font-semibold ml-3">To:</span>{" "}
          {formatDate(filters.dateTo)}
        </div>
        <div className="mt-1 text-xs text-gray-700">
          <span className="font-semibold">A/c Name:</span>{" "}
          {filters.acName || "-"}{" "}
          <span className="font-semibold ml-3">GSTIN:</span>{" "}
          {filters.gstin || "-"}{" "}
          <span className="font-semibold ml-3">HSN:</span>{" "}
          {filters.hsnCode || "-"}
        </div>
      </div>

      <div className="bg-white border rounded-lg p-4 gst-print-hide">
        <h3 className="font-medium text-gray-900 mb-3">Filters</h3>
        <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Type
            </label>
            <Select
              value={filters.type}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, type: value }))
              }
            >
              {GST_REPORT_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              From Date
            </label>
            <Input
              type="date"
              value={filters.dateFrom}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, dateFrom: value }))
              }
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              To Date
            </label>
            <Input
              type="date"
              value={filters.dateTo}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, dateTo: value }))
              }
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              A/c Name
            </label>
            <Input
              value={filters.acName}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, acName: value }))
              }
              placeholder="Filter by account/contact name"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              GSTIN
            </label>
            <Input
              value={filters.gstin}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, gstin: value }))
              }
              placeholder="Filter by GSTIN"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              HSN Code
            </label>
            <Input
              value={filters.hsnCode}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, hsnCode: value }))
              }
              placeholder="Filter by HSN code"
            />
          </div>
        </div>
      </div>

      <div className="bg-white border rounded-lg p-3">
        <div className="overflow-x-auto">
          <table className="w-full gst-print-table">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-1.5 py-2 text-left">Date</th>
                <th className="px-1.5 py-2 text-left">Vno</th>
                <th className="px-1.5 py-2 text-left">AcName</th>
                <th className="px-1.5 py-2 text-left">GSTIN</th>
                <th className="px-1.5 py-2 text-left">ItemName</th>
                <th className="px-1.5 py-2 text-left">HSNCode</th>
                <th className="px-1.5 py-2 text-right">Pcs</th>
                <th className="px-1.5 py-2 text-right">Rate</th>
                <th className="px-1.5 py-2 text-right">Dis%</th>
                <th className="px-1.5 py-2 text-right">SpDis%</th>
                <th className="px-1.5 py-2 text-right">Item Disc</th>
                <th className="px-1.5 py-2 text-right">Item Dis2</th>
                <th className="px-1.5 py-2 text-right">Dis3</th>
                <th className="px-1.5 py-2 text-right">Taxable Amount</th>
                <th className="px-1.5 py-2 text-right">Gst%</th>
                <th className="px-1.5 py-2 text-right">Gst Amount</th>
                <th className="px-1.5 py-2 text-right">SGST Amount</th>
                <th className="px-1.5 py-2 text-right">CGST Amount</th>
                <th className="px-1.5 py-2 text-right">IGST Amount</th>
                <th className="px-1.5 py-2 text-right">Net</th>
                <th className="px-1.5 py-2 text-right">Net Amount (Bill)</th>
                <th className="px-1.5 py-2 text-center gst-print-hide">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td
                    className="px-3 py-6 text-center text-gray-500"
                    colSpan={22}
                  >
                    Loading GST report...
                  </td>
                </tr>
              ) : filters.type === "all" ? (
                groupedSections.map((sec) => (
                  <React.Fragment key={sec.key}>
                    <tr className="bg-slate-100 border-t border-b border-slate-200">
                      <td colSpan={22} className="px-3 py-2 font-bold text-slate-700 text-[13px]">
                        {sec.title.toUpperCase()} ({sec.rows.length} items)
                      </td>
                    </tr>
                    {sec.rows.map((row, idx) =>
                      renderEntryRow(row, `${sec.key}-${row.docKey || row.vno}-${idx}`),
                    )}
                    <tr className="bg-slate-50 border-b font-bold text-slate-800 border-slate-200">
                      <td colSpan={6} className="px-3 py-2 text-center text-[13px]">
                        SUBTOTAL ({sec.title.toUpperCase()})
                      </td>
                      <td className="px-1.5 py-2 text-right text-[13px]"></td>
                      <td className="px-1.5 py-2 text-right text-[13px]"></td>
                      <td className="px-1.5 py-2 text-right text-[13px]"></td>
                      <td className="px-1.5 py-2 text-right text-[13px]"></td>
                      <td className="px-1.5 py-2 text-right text-[13px]"></td>
                      <td className="px-1.5 py-2 text-right text-[13px]"></td>
                      <td className="px-1.5 py-2 text-right text-[13px]"></td>
                      <td className="px-1.5 py-2 text-right text-[13px] font-bold text-slate-900">
                        ₹{sec.totals.taxable.toLocaleString()}
                      </td>
                      <td className="px-1.5 py-2 text-right text-[13px]"></td>
                      <td className="px-1.5 py-2 text-right text-[13px] font-bold text-slate-900">
                        ₹{sec.totals.gst.toLocaleString()}
                      </td>
                      <td className="px-1.5 py-2 text-right text-[13px] font-bold text-slate-900">
                        ₹{sec.totals.sgst.toLocaleString()}
                      </td>
                      <td className="px-1.5 py-2 text-right text-[13px] font-bold text-slate-900">
                        ₹{sec.totals.cgst.toLocaleString()}
                      </td>
                      <td className="px-1.5 py-2 text-right text-[13px] font-bold text-slate-900">
                        ₹{sec.totals.igst.toLocaleString()}
                      </td>
                      <td className="px-1.5 py-2 text-right text-[13px] font-bold text-slate-900">
                        ₹{sec.totals.net.toLocaleString()}
                      </td>
                      <td className="px-1.5 py-2 text-right text-[13px] font-bold text-slate-900">
                        ₹{sec.totals.billAmount.toLocaleString("en-IN")}
                      </td>
                      <td className="px-1.5 py-2 gst-print-hide"></td>
                    </tr>
                  </React.Fragment>
                ))
              ) : (
                displayRows.map((row, idx) =>
                  renderEntryRow(row, `${row.docKey || row.vno}-${idx}`),
                )
              )}
              {!loading && displayRows.length === 0 && (
                <tr>
                  <td
                    className="px-3 py-6 text-center text-gray-500"
                    colSpan={22}
                  >
                    No GST report entries found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 border-t pt-3 text-sm text-gray-700 gst-print-summary">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              Records:{" "}
              <span className="font-semibold">{displayRows.length}</span>
            </div>
            <div>
              Taxable:{" "}
              <span className="font-semibold">
                ₹{totals.taxable.toLocaleString()}
              </span>
            </div>
            <div>
              GST:{" "}
              <span className="font-semibold">
                ₹{totals.gst.toLocaleString()}
              </span>
            </div>
            <div>
              SGST:{" "}
              <span className="font-semibold">
                ₹{totals.sgst.toLocaleString()}
              </span>
            </div>
            <div>
              CGST:{" "}
              <span className="font-semibold">
                ₹{totals.cgst.toLocaleString()}
              </span>
            </div>
            <div>
              IGST:{" "}
              <span className="font-semibold">
                ₹{totals.igst.toLocaleString()}
              </span>
            </div>
            <div>
              Item Net:{" "}
              <span className="font-semibold">
                ₹{totals.net.toLocaleString()}
              </span>
            </div>
            <div>
              Net Amount (Bill):{" "}
              <span className="font-semibold text-gray-900">
                ₹{totals.billAmount.toLocaleString("en-IN")}
              </span>
            </div>
          </div>
          {/* <div className="mt-2 text-center text-gray-500 gst-print-hide">
            <small>💡 Tip: Use the action buttons in each row to print or download individual reports</small>
          </div> */}
        </div>
      </div>
    </div>
  );
};

export default GSTReportDetails;
