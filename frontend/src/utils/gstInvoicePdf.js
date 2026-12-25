import { drawInvoiceCellText } from "./invoicePagination";
import { drawFittedInvoiceNumber, isBookContact } from "./invoicePrint";

export const fitGstSingleLine = (doc, text, maxWidth) => {
  const source = String(text || "");
  if (!source) return "";
  if (doc.getTextWidth(source) <= maxWidth) return source;
  let trimmed = source;
  while (
    trimmed.length > 0 &&
    doc.getTextWidth(`${trimmed}...`) > maxWidth
  ) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed ? `${trimmed}...` : "";
};

const drawRupeeSymbol = (doc, x, y, size = 8.5) => {
  const scale = size / 8.5;
  const topY = y - 1.8 * scale;
  doc.setLineWidth(0.18 * scale);
  doc.setDrawColor(0, 0, 0);

  doc.line(x, topY, x + 1.3 * scale, topY);
  doc.line(
    x + 0.1 * scale,
    topY + 0.5 * scale,
    x + 1.1 * scale,
    topY + 0.5 * scale,
  );
  doc.line(x + 0.2 * scale, topY, x + 0.2 * scale, topY + 1.0 * scale);
  doc.line(
    x + 0.2 * scale,
    topY + 1.0 * scale,
    x + 0.9 * scale,
    topY + 1.0 * scale,
  );
  doc.line(x + 0.9 * scale, topY, x + 0.9 * scale, topY + 1.0 * scale);
  doc.line(x + 0.4 * scale, topY + 1.0 * scale, x + 1.1 * scale, y);
};

// Keep GST invoice headers compact so single-page bills stay on one page and party fields stay inside their borders.
export const drawGstInvoiceHeader = (
  doc,
  {
    margin = 6,
    contentWidth,
    pageHeight,
    blue = [0, 0, 190],
    headerFill = [203, 239, 243],
    invoiceTitle = "TAX INVOICE",
    firm = {},
    details = {},
    receiver = {},
    consignee = {},
    isGstBill = true,
    orderNo = "--",
    brokerName = "--",
  },
) => {
  const drawPageBorder = () => {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.25);
    doc.rect(margin, margin, contentWidth, pageHeight - margin * 2);
  };

  drawPageBorder();
  let cursorY = margin + 2;

  doc.setFont("times", "bold");
  doc.setFontSize(12.5);
  doc.setTextColor(...blue);
  doc.text(
    String(firm.name || "").toUpperCase(),
    margin + contentWidth / 2,
    cursorY + 4,
    { align: "center" },
  );

  doc.setFont("times", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  // Keep centered firm address clear of top-right recipient copy labels.
  const firmAddressLines = doc.splitTextToSize(
    String(firm.address || ""),
    contentWidth - 88,
  );
  doc.text(firmAddressLines, margin + contentWidth / 2, cursorY + 8.5, {
    align: "center",
  });

  const addrExtraHeight = Math.max(0, firmAddressLines.length - 1) * 3.6;
  doc.text(
    `Ph.${firm.phone || ""}`,
    margin + contentWidth / 2,
    cursorY + 13.0 + addrExtraHeight,
    { align: "center" },
  );
  doc.text(
    `Email : ${firm.email || ""}`,
    margin + contentWidth / 2,
    cursorY + 17.2 + addrExtraHeight,
    { align: "center" },
  );

  doc.setFont("times", "bold");
  doc.setFontSize(10.5);
  doc.text(
    `GSTIN : ${firm.gstin || ""}`,
    margin + contentWidth / 2,
    cursorY + 21.8 + addrExtraHeight,
    { align: "center" },
  );

  doc.setFont("times", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...blue);
  doc.text(
    "Original For Recipient [ ]",
    margin + contentWidth - 2,
    cursorY + 7.5,
    { align: "right" },
  );
  doc.text(
    "Duplicate For Transporter [ ]",
    margin + contentWidth - 2,
    cursorY + 12.5,
    { align: "right" },
  );
  doc.text(
    "Triplicate For Supplier [ ]",
    margin + contentWidth - 2,
    cursorY + 17.5,
    { align: "right" },
  );

  cursorY += 24.5 + addrExtraHeight;

  doc.setFillColor(...headerFill);
  doc.rect(margin, cursorY, contentWidth, 6.5, "FD");
  doc.setFont("times", "bold");
  doc.setFontSize(11.5);
  doc.setTextColor(...blue);
  doc.text(invoiceTitle, margin + contentWidth / 2, cursorY + 4.6, {
    align: "center",
  });
  cursorY += 6.5;

  const detailSectionHeight = 22.0;
  const splitX = margin + contentWidth * 0.53;
  doc.setTextColor(0, 0, 0);
  doc.rect(margin, cursorY, contentWidth, detailSectionHeight);
  doc.line(splitX, cursorY, splitX, cursorY + detailSectionHeight);

  doc.setFont("times", "bold");
  doc.setFontSize(9.5);
  const leftX = margin + 1.8;
  const rightX = splitX + 1.8;
  const rightDetailMaxW = margin + contentWidth - rightX - 1.8;
  const baseLineY = cursorY + 4.5;
  const rowGap = 4.8;

  drawFittedInvoiceNumber(
    doc,
    `Invoice No : ${details.billNo} (${details.financialYear})`,
    leftX,
    baseLineY,
    splitX - leftX - 2,
  );
  doc.text(`Invoice Date : ${details.invoiceDate}`, leftX, baseLineY + rowGap);
  doc.text(
    "Tax is Payable On Reverse Charge (Y/N) : --",
    leftX,
    baseLineY + rowGap * 2,
  );
  doc.text(`State : ${receiver.state}`, leftX, baseLineY + rowGap * 3);
  drawInvoiceCellText(
    doc,
    `State Code : ${receiver.stateCode}`,
    splitX - 1.8,
    baseLineY + rowGap * 3,
    { align: "right", maxWidth: 40 },
  );

  drawInvoiceCellText(
    doc,
    `Transport : ${details.transport}`,
    rightX,
    baseLineY,
    { maxWidth: rightDetailMaxW },
  );
  drawInvoiceCellText(
    doc,
    `Vehicle No. : ${details.vehicleNo}`,
    rightX,
    baseLineY + rowGap,
    { maxWidth: rightDetailMaxW },
  );
  doc.text(
    `Date & Time Of Supply : ${details.invoiceDate}`,
    rightX,
    baseLineY + rowGap * 2,
  );
  drawInvoiceCellText(
    doc,
    `Place Of Supply : ${details.placeOfSupply}`,
    rightX,
    baseLineY + rowGap * 3,
    { maxWidth: rightDetailMaxW },
  );

  cursorY += detailSectionHeight;

  doc.setFillColor(...headerFill);
  doc.rect(margin, cursorY, contentWidth, 6.5, "FD");
  doc.line(splitX, cursorY, splitX, cursorY + 6.5);
  doc.setFont("times", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...blue);
  doc.text(
    "Details Of Receivers (Billed To)  Recipient",
    margin + 1.8,
    cursorY + 4.6,
  );
  doc.text("Details Of Consignee (Shipped To)", splitX + 1.8, cursorY + 4.6);
  cursorY += 6.5;

  const leftPartyX = margin + 1.8;
  const leftBoxRightX = splitX - 1.8;
  const leftPartyMaxW = leftBoxRightX - leftPartyX;
  const rightPartyX = splitX + 1.8;
  const rightBoxRightX = margin + contentWidth - 1.8;
  const rightPartyMaxW = rightBoxRightX - rightPartyX;

  doc.setFont("times", "normal");
  doc.setFontSize(9.5);
  const leftAddrLines = doc.splitTextToSize(
    String(receiver.address || ""),
    leftPartyMaxW,
  );
  const rightAddrLines = doc.splitTextToSize(
    String(consignee.address || ""),
    rightPartyMaxW,
  );
  const addrRows = Math.max(1, leftAddrLines.length, rightAddrLines.length);
  const cityOffsetY = 8.8 + addrRows * 3.6 + 1.0;
  const partyBoxHeight = isGstBill ? cityOffsetY + 15.6 : cityOffsetY + 7.2;

  doc.setTextColor(0, 0, 0);
  doc.rect(margin, cursorY, contentWidth, partyBoxHeight);
  doc.line(splitX, cursorY, splitX, cursorY + partyBoxHeight);

  const drawPartyColumn = (
    partyInfo,
    addrLines,
    colX,
    colRightX,
    colMaxW,
    includePhone,
  ) => {
    doc.setFont("times", "bold");
    doc.setFontSize(9.5);
    drawInvoiceCellText(doc, `Name : ${partyInfo.name}`, colX, cursorY + 4.6, {
      maxWidth: colMaxW,
    });
    doc.setFont("times", "normal");
    doc.text(addrLines, colX, cursorY + 8.8);
    drawInvoiceCellText(
      doc,
      `City : ${partyInfo.city}`,
      colX,
      cursorY + cityOffsetY,
      { maxWidth: colMaxW - 28 },
    );
    if (isGstBill) {
      drawInvoiceCellText(
        doc,
        `Pin : ${partyInfo.pin}`,
        colRightX,
        cursorY + cityOffsetY,
        { align: "right", maxWidth: 30 },
      );
      if (includePhone) {
        doc.text(
          `Phone : ${partyInfo.phone}`,
          colX,
          cursorY + cityOffsetY + 4.2,
        );
      }
      drawInvoiceCellText(
        doc,
        `GSTIN : ${partyInfo.gstin}`,
        colX,
        cursorY + cityOffsetY + 8.4,
        { maxWidth: colMaxW - 38 },
      );
      drawInvoiceCellText(
        doc,
        `PAN No. : ${partyInfo.pan}`,
        colRightX,
        cursorY + cityOffsetY + 8.4,
        { align: "right", maxWidth: 42 },
      );
      doc.setFont("times", "bold");
      drawInvoiceCellText(
        doc,
        `State : ${partyInfo.state}`,
        colX,
        cursorY + cityOffsetY + 12.8,
        { maxWidth: colMaxW - 32 },
      );
      drawInvoiceCellText(
        doc,
        `State Code : ${partyInfo.stateCode}`,
        colRightX,
        cursorY + cityOffsetY + 12.8,
        { align: "right", maxWidth: 34 },
      );
    } else if (includePhone) {
      doc.text(
        `Phone : ${partyInfo.phone}`,
        colX,
        cursorY + cityOffsetY + 4.2,
      );
    }
  };

  drawPartyColumn(
    receiver,
    leftAddrLines,
    leftPartyX,
    leftBoxRightX,
    leftPartyMaxW,
    true,
  );
  drawPartyColumn(
    consignee,
    rightAddrLines,
    rightPartyX,
    rightBoxRightX,
    rightPartyMaxW,
    false,
  );

  cursorY += partyBoxHeight;

  const orderRowHeight = 6.0;
  doc.rect(margin, cursorY, contentWidth, orderRowHeight);
  doc.line(splitX, cursorY, splitX, cursorY + orderRowHeight);
  doc.setFont("times", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(0, 0, 0);
  drawInvoiceCellText(doc, `Order No : ${orderNo}`, margin + 1.8, cursorY + 4.2, {
    maxWidth: splitX - margin - 3.6,
  });
  drawInvoiceCellText(doc, `Broker : ${brokerName}`, splitX + 1.8, cursorY + 4.2, {
    maxWidth: margin + contentWidth - splitX - 3.6,
  });
  cursorY += orderRowHeight;

  return { startY: cursorY, splitX, drawPageBorder };
};

export const measureGstInvoiceSummary = (
  doc,
  {
    contentWidth,
    amountInWords,
    isGstBill = true,
    isInterState = false,
    transportCharge = 0,
  },
) => {
  const totalRowHeight = 7.0;
  const midBlockHeight = transportCharge > 0 ? 23.5 : 20.5;
  const netAmountSectionWidth = 44;

  doc.setFont("times", "bold");
  doc.setFontSize(9.2);
  const wordsMaxWidth = contentWidth - netAmountSectionWidth - 3;
  const wordsLines = doc.splitTextToSize(
    `(in Words) : ${amountInWords}`,
    wordsMaxWidth,
  );
  const actualWordsRowHeight = Math.max(6.5, wordsLines.length * 4.2 + 2.3);

  const breakdownRowCount =
    1 + (isGstBill ? (isInterState ? 1 : 2) : 0) + (transportCharge > 0 ? 1 : 0);
  const abBoxTitleH = 5.5;
  const abRowH = 3.5;
  const abNetGap = 3.9;
  const amountBoxHeight = 6.8 + breakdownRowCount * abRowH + abNetGap;
  const signatureHeight = 18.5;
  const termsHeaderHeight = 10.2;
  const termsBlockHeight =
    termsHeaderHeight + amountBoxHeight + 1.0 + signatureHeight;

  const summaryHeight =
    totalRowHeight + midBlockHeight + actualWordsRowHeight + termsBlockHeight;

  return {
    summaryHeight,
    totalRowHeight,
    midBlockHeight,
    netAmountSectionWidth,
    wordsLines,
    actualWordsRowHeight,
    abBoxTitleH,
    abRowH,
    amountBoxHeight,
    signatureHeight,
    termsHeaderHeight,
    termsBlockHeight,
  };
};

export const drawGstInvoiceSummary = (
  doc,
  {
    margin = 6,
    pageHeight,
    contentWidth,
    blue = [0, 0, 190],
    headerFill = [203, 239, 243],
    summaryY,
    layout,
    tableColumnWidths,
    columnRightEdges,
    hideDiscountColumns = true,
    totals,
    bank = {},
    taxBreakdown = {},
    isGstBill = true,
    isInterState = false,
    transportCharge = 0,
    partyContact = null,
    ledgerBalance = 0,
    lastPaymentDate = "N/A",
    lastPaymentAmount = 0,
    firmName = "",
    signatureImage = "",
    formatAmount = (val) => Number(val || 0).toFixed(2),
  },
) => {
  const {
    totalRowHeight,
    midBlockHeight,
    netAmountSectionWidth,
    wordsLines,
    actualWordsRowHeight,
    abBoxTitleH,
    abRowH,
    amountBoxHeight,
    signatureHeight,
    termsHeaderHeight,
    termsBlockHeight,
  } = layout;

  const summaryRightX = margin + contentWidth;

  doc.setFillColor(...headerFill);
  doc.rect(margin, summaryY, contentWidth, totalRowHeight, "FD");
  doc.setFont("times", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...blue);
  const totalLabelCenter =
    margin + (tableColumnWidths[0] + tableColumnWidths[1] + tableColumnWidths[2]) / 2;
  doc.text("TOTAL :", totalLabelCenter, summaryY + 4.7, { align: "center" });

  const drawTotalValue = (value, columnIndex, span = 1) => {
    drawInvoiceCellText(
      doc,
      value,
      columnRightEdges[columnIndex] - 1.2,
      summaryY + 4.7,
      {
        align: "right",
        maxWidth:
          tableColumnWidths
            .slice(columnIndex - span + 1, columnIndex + 1)
            .reduce((sum, width) => sum + width, 0) - 2.4,
      },
    );
  };
  drawTotalValue(String(Math.round(totals.qty)), 3);
  drawTotalValue(
    String(formatAmount(totals.beforeTax)),
    hideDiscountColumns ? 7 : 11,
    2,
  );
  drawTotalValue(
    String(formatAmount(totals.tax)),
    hideDiscountColumns ? 9 : 13,
    2,
  );
  drawTotalValue(String(totals.tableNet), hideDiscountColumns ? 10 : 14);

  const midBlockY = summaryY + totalRowHeight;
  const rightInfoWidth = 58;
  const splitInfoX = summaryRightX - rightInfoWidth;
  doc.setTextColor(0, 0, 0);
  doc.rect(margin, midBlockY, contentWidth, midBlockHeight);
  doc.line(splitInfoX, midBlockY, splitInfoX, midBlockY + midBlockHeight);
  const bankAreaRightX = margin + 58;
  doc.line(
    bankAreaRightX,
    midBlockY,
    bankAreaRightX,
    midBlockY + midBlockHeight,
  );

  doc.setFont("times", "bold");
  doc.setFontSize(9.2);
  const midRow1Y = midBlockY + midBlockHeight * 0.25;
  const midRow2Y =
    midBlockY + midBlockHeight * (transportCharge > 0 ? 0.62 : 0.55);
  const midRow3Y = midBlockY + midBlockHeight * 0.86;
  drawInvoiceCellText(doc, bank.name || "--", margin + 1.8, midRow1Y, {
    maxWidth: 54,
  });
  drawInvoiceCellText(doc, bank.accountNo || "--", margin + 1.8, midRow2Y, {
    maxWidth: 54,
  });
  doc.text(`PAN No. : ${bank.pan || ""}`, margin + 1.8, midRow3Y);

  const taxGridLeftX = bankAreaRightX + 2;
  const taxColumnWidths = [14, 20, 14, 14, 16];
  const taxColumnStarts = [];
  const taxColumnEnds = [];
  let taxCursorX = taxGridLeftX;
  taxColumnWidths.forEach((width) => {
    taxColumnStarts.push(taxCursorX);
    taxColumnEnds.push(taxCursorX + width);
    taxCursorX += width;
  });

  doc.setFont("times", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(...blue);
  const taxHeaders = ["Tax%", "Taxable%", "SGST", "CGST", "Tax Amt."];
  taxHeaders.forEach((header, idx) => {
    const centerX = taxColumnStarts[idx] + taxColumnWidths[idx] / 2;
    doc.text(header, centerX, midRow1Y, { align: "center" });
  });
  doc.text(
    isGstBill ? "18.00" : "0.00",
    taxColumnEnds[0] - 0.8,
    midRow2Y,
    { align: "right" },
  );
  drawInvoiceCellText(
    doc,
    String(formatAmount(totals.beforeTax)),
    taxColumnEnds[1] - 0.8,
    midRow2Y,
    { align: "right", maxWidth: taxColumnWidths[1] - 1.6 },
  );
  drawInvoiceCellText(
    doc,
    String(formatAmount(taxBreakdown.sgst)),
    taxColumnEnds[2] - 0.8,
    midRow2Y,
    { align: "right", maxWidth: taxColumnWidths[2] - 1.6 },
  );
  drawInvoiceCellText(
    doc,
    String(formatAmount(taxBreakdown.cgst)),
    taxColumnEnds[3] - 0.8,
    midRow2Y,
    { align: "right", maxWidth: taxColumnWidths[3] - 1.6 },
  );
  drawInvoiceCellText(
    doc,
    String(formatAmount(totals.tax)),
    taxColumnEnds[4] - 0.8,
    midRow2Y,
    { align: "right", maxWidth: taxColumnWidths[4] - 1.6 },
  );

  doc.setFont("times", "bold");
  doc.text("* TOTAL :", taxColumnStarts[0], midRow3Y);
  drawInvoiceCellText(
    doc,
    String(formatAmount(totals.beforeTax)),
    taxColumnEnds[1] - 0.8,
    midRow3Y,
    { align: "right", maxWidth: taxColumnWidths[1] - 1.6 },
  );
  drawInvoiceCellText(
    doc,
    String(formatAmount(taxBreakdown.sgst)),
    taxColumnEnds[2] - 0.8,
    midRow3Y,
    { align: "right", maxWidth: taxColumnWidths[2] - 1.6 },
  );
  drawInvoiceCellText(
    doc,
    String(formatAmount(taxBreakdown.cgst)),
    taxColumnEnds[3] - 0.8,
    midRow3Y,
    { align: "right", maxWidth: taxColumnWidths[3] - 1.6 },
  );
  drawInvoiceCellText(
    doc,
    String(formatAmount(totals.tax)),
    taxColumnEnds[4] - 0.8,
    midRow3Y,
    { align: "right", maxWidth: taxColumnWidths[4] - 1.6 },
  );

  const rightLabelX = splitInfoX + 2;
  const rightRateRightX = summaryRightX - 15;
  const rightAmountRightX = summaryRightX - 1.6;
  doc.setTextColor(0, 0, 0);
  doc.setFont("times", "bold");
  doc.setFontSize(8.2);
  doc.text("Total Amount before Tax :", rightLabelX, midRow1Y);
  doc.text(
    String(formatAmount(totals.beforeTax)),
    rightAmountRightX,
    midRow1Y,
    { align: "right" },
  );
  if (transportCharge > 0) {
    const tcY = midBlockY + midBlockHeight * 0.43;
    doc.text("Transport Charge :", rightLabelX, tcY);
    doc.text(String(formatAmount(transportCharge)), rightAmountRightX, tcY, {
      align: "right",
    });
  }
  doc.text("+ SGST", rightLabelX, midRow2Y);
  doc.text(
    isGstBill && !isInterState ? "9.000 %" : "0.000 %",
    rightRateRightX,
    midRow2Y,
    { align: "right" },
  );
  doc.text(String(formatAmount(taxBreakdown.sgst)), rightAmountRightX, midRow2Y, {
    align: "right",
  });
  doc.text(isGstBill && !isInterState ? "+ CGST" : "+ IGST", rightLabelX, midRow3Y);
  doc.text(
    isGstBill && !isInterState ? "9.000 %" : "18.000 %",
    rightRateRightX,
    midRow3Y,
    { align: "right" },
  );
  doc.text(
    String(
      formatAmount(
        isGstBill && !isInterState ? taxBreakdown.cgst : taxBreakdown.igst,
      ),
    ),
    rightAmountRightX,
    midRow3Y,
    { align: "right" },
  );

  const wordsY = midBlockY + midBlockHeight;
  const netAmountLeftX = summaryRightX - netAmountSectionWidth;
  doc.setFillColor(...headerFill);
  doc.rect(margin, wordsY, contentWidth, actualWordsRowHeight, "FD");
  doc.line(
    netAmountLeftX,
    wordsY,
    netAmountLeftX,
    wordsY + actualWordsRowHeight,
  );
  doc.setTextColor(0, 0, 0);
  doc.setFont("times", "bold");
  doc.setFontSize(9.2);
  doc.text(wordsLines, margin + 1.8, wordsY + 4.5);

  const netAmountText = String(totals.finalNet);
  const netAmountY = wordsY + actualWordsRowHeight / 2 + 1.4;
  doc.setFontSize(11);
  const netAmountWidth = Math.min(22, doc.getTextWidth(netAmountText));
  doc.setFontSize(9.2);
  drawInvoiceCellText(doc, "NET AMOUNT :", netAmountLeftX + 2, netAmountY, {
    maxWidth: netAmountSectionWidth - 3.8 - netAmountWidth - 1.5,
  });
  doc.setTextColor(...blue);
  doc.setFontSize(11);
  drawInvoiceCellText(doc, netAmountText, summaryRightX - 1.8, netAmountY, {
    align: "right",
    maxWidth: netAmountWidth,
  });

  const termsY = wordsY + actualWordsRowHeight;
  const termsSplitX = margin + contentWidth * 0.56;
  const availableFooter = pageHeight - margin - termsY;
  const footerHeight = Math.max(termsBlockHeight, availableFooter);
  const rightColX = termsSplitX;
  const rightColWidth = summaryRightX - rightColX;

  doc.setTextColor(0, 0, 0);
  doc.rect(margin, termsY, contentWidth, footerHeight);
  doc.line(termsSplitX, termsY, termsSplitX, termsY + footerHeight);

  doc.setFont("times", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(...blue);
  doc.text("Term & Condition :-", margin + 1.8, termsY + 4.2);
  doc.setFont("times", "normal");
  doc.setTextColor(0, 0, 0);
  doc.setFontSize(8.8);
  doc.text(
    "Payment will be accepted by A/c. pay cheque only.",
    margin + 1.8,
    termsY + 8.3,
  );
  doc.text(
    "We are not responsible for any lose or damage during transit.",
    margin + 1.8,
    termsY + 12.1,
  );
  doc.text("GST Rule Follow.", margin + 1.8, termsY + 15.6);

  const labelX = margin + 1.8;
  const valueX = margin + 34;
  doc.setFont("times", "bold");
  doc.setFontSize(8.5);

  const isBook = isBookContact(partyContact);
  let currentY = termsY + 19.6;
  if (!isBook) {
    doc.text("LD Balance", labelX, currentY);
    doc.text(":", valueX, currentY);
    drawRupeeSymbol(doc, valueX + 1.8, currentY);
    doc.text(String(formatAmount(ledgerBalance)), valueX + 3.5, currentY);
    currentY += 3.8;
  }

  doc.text("Last Payment Date", labelX, currentY);
  doc.text(
    `: ${lastPaymentDate === "--" ? "N/A" : lastPaymentDate}`,
    valueX,
    currentY,
  );
  currentY += 3.8;

  doc.text("Last Payment Amount", labelX, currentY);
  doc.text(":", valueX, currentY);
  if (lastPaymentDate === "N/A" || lastPaymentDate === "--") {
    doc.text("N/A", valueX + 1.8, currentY);
  } else {
    drawRupeeSymbol(doc, valueX + 1.8, currentY);
    doc.text(String(formatAmount(lastPaymentAmount)), valueX + 3.5, currentY);
  }

  doc.setFont("times", "bold");
  doc.setFontSize(8.8);
  doc.setTextColor(0, 0, 0);
  doc.text("Electronic Reference Number", termsSplitX + 2, termsY + 4.2);
  const rightSectionWidth = summaryRightX - termsSplitX - 3.5;
  const certLine = fitGstSingleLine(
    doc,
    "Certified That Particulars Given Above Are True And Correct",
    rightSectionWidth,
  );
  doc.text(certLine, termsSplitX + 2, termsY + 8.3);

  const signatureLineY = termsY + footerHeight - signatureHeight;
  const amountBoxY = termsY + termsHeaderHeight;
  const amountBoxW = rightColWidth;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.rect(rightColX, amountBoxY, amountBoxW, amountBoxHeight);

  doc.setFont("times", "bold");
  doc.setFontSize(8);
  doc.setTextColor(...blue);
  doc.text(
    "Amount Breakdown",
    rightColX + amountBoxW / 2,
    amountBoxY + 3.9,
    { align: "center" },
  );
  doc.setDrawColor(...blue);
  doc.setLineWidth(0.2);
  doc.line(
    rightColX + 1,
    amountBoxY + abBoxTitleH - 0.6,
    rightColX + amountBoxW - 1,
    amountBoxY + abBoxTitleH - 0.6,
  );

  const abLabelX = rightColX + 2;
  const abValueX = rightColX + amountBoxW - 2;
  let abY = amountBoxY + 6.8;

  const drawAbRow = (label, value, bold = false) => {
    doc.setFont("times", bold ? "bold" : "normal");
    doc.setFontSize(bold ? 8 : 7.5);
    doc.setTextColor(...(bold ? blue : [0, 0, 0]));
    doc.text(label, abLabelX, abY);
    doc.text(value, abValueX, abY, { align: "right" });
    abY += abRowH;
  };

  drawAbRow("Taxable Amount", String(formatAmount(totals.beforeTax)));
  if (isGstBill) {
    if (isInterState) {
      drawAbRow("IGST (18%)", String(formatAmount(taxBreakdown.igst)));
    } else {
      drawAbRow("SGST (9%)", String(formatAmount(taxBreakdown.sgst)));
      drawAbRow("CGST (9%)", String(formatAmount(taxBreakdown.cgst)));
    }
  }
  if (transportCharge > 0) {
    drawAbRow("Transport Charge", String(formatAmount(transportCharge)));
  }

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.3);
  doc.line(abLabelX, abY - 1.6, abValueX, abY - 1.6);
  abY += 1.6;
  drawAbRow("Net Amount", netAmountText, true);

  const rightSectionCenterX = termsSplitX + rightColWidth / 2;
  const leftSectionCenterX = margin + (termsSplitX - margin) / 2;
  const signatureY = termsY + footerHeight - 1.6;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.line(rightColX, signatureLineY, summaryRightX, signatureLineY);

  doc.setFont("times", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...blue);
  doc.text(
    `For : ${String(firmName || "").toUpperCase()}`,
    rightSectionCenterX,
    signatureLineY + 4.5,
    { align: "center" },
  );

  if (signatureImage) {
    try {
      let imgWidth = 50;
      let imgHeight = 8.0;
      try {
        const props = doc.getImageProperties(signatureImage);
        const aspect = props.width / props.height;
        const maxW = 50;
        const maxH = 8.0;
        if (aspect > maxW / maxH) {
          imgWidth = maxW;
          imgHeight = maxW / aspect;
        } else {
          imgHeight = maxH;
          imgWidth = maxH * aspect;
        }
      } catch (e) {
        console.error("Failed to parse signature image properties:", e);
      }
      doc.addImage(
        signatureImage,
        "PNG",
        rightSectionCenterX - imgWidth / 2,
        signatureLineY + 5.7,
        imgWidth,
        imgHeight,
      );
    } catch {
      // Ignore unsupported signature images.
    }
  }

  doc.text("Receiver's Signature", leftSectionCenterX, signatureY, {
    align: "center",
  });
  doc.text("Authorised Signatory", rightSectionCenterX, signatureY, {
    align: "center",
  });
};
