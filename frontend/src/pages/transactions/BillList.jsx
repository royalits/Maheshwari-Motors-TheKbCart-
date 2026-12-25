import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  // FaEye,
  FaFileInvoiceDollar,
  FaFilter,
  FaLink,
  FaEdit,
  FaTrash,
  FaDownload,
  FaPrint,
  FaSpinner,
  FaPlus,
  FaCamera,
  FaShoppingCart,
  FaChevronDown,
  FaChevronUp,
  FaChartBar,
  FaCalendarAlt,
} from "react-icons/fa";
import { DataTable, Modal, DeleteConfirmDialog } from "../../components/common";
import { Button, Input, Select } from "../../components/ui";
import BillGunScanner from "../../components/BillGunScanner";
import useStore from "../../store";
import api from "../../services/axiosInstance"; //
import { logBillScanDiagnostics } from "../../services/billScanDiagnostics";
import useKeyboardShortcuts from "../../hooks/useKeyboardShortcuts";
import {
  getResponseData,
  getResponseList,
  getEntityId,
  normalizeBill,
} from "../../services/apiUtils";
import jsPDF from "jspdf";
import {
  drawCompactInvoiceTable,
  drawCompactInvoiceAmount,
  drawInvoiceTable,
  drawInvoiceCellText,
} from "../../utils/invoicePagination";
import {
  drawFittedInvoiceNumber,
  hasCompletePrintableBill,
  isBookContact,
  loadImageDataUrl,
  openPendingPrintWindow,
  preloadSignatureDataUrl,
  resolveBillItemRemark,
  resolveGstTaxSplit,
  resolveLdBalanceAmount,
  showPdfPrintPreview,
} from "../../utils/invoicePrint";
import {
  drawGstInvoiceHeader,
  drawGstInvoiceSummary,
  measureGstInvoiceSummary,
} from "../../utils/gstInvoicePdf";

import useFirmBranding from "../../hooks/useFirmBranding";
import {
  getFinancialYearStartDate,
  getTodayDate,
  normalizeDisplayDateInput,
  toDisplayDate,
  toISODate,
} from "../../utils/dateHelpers";

const BILL_SCAN_TIMEOUT_MS = 400000;
const BILL_SCAN_MIN_STEP_MS = 1000;
const BILL_SCAN_ACCEPT = "image/*,application/pdf";
const BILL_SCAN_PROGRESS_STEPS = [
  {
    id: "uploading_images",
    label: "Uploading files",
    description: "Securely transferring selected bill files.",
  },
  {
    id: "optimizing_images",
    label: "Optimizing files",
    description: "Preparing files for accurate document analysis.",
  },
  {
    id: "analyzing_bill",
    label: "Analyzing bill",
    description: "Reading document structure and bill content.",
  },
  {
    id: "extracting_items",
    label: "Extracting items",
    description: "Converting item rows into structured bill data.",
  },
  {
    id: "matching_inventory",
    label: "Matching inventory",
    description: "Comparing extracted items with inventory records.",
  },
  {
    id: "creating_missing_items",
    label: "Creating missing items",
    description: "Adding unmatched items with zero opening stock.",
  },
  {
    id: "finalizing_results",
    label: "Finalizing results",
    description: "Validating extracted data before form preparation.",
  },
  {
    id: "opening_bill",
    label: "Opening bill",
    description: "Preparing bill form for final review.",
  },
];

const isSupportedBillScanFile = (file) =>
  file?.type?.startsWith("image/") || file?.type === "application/pdf";

const isPdfBillScanFile = (file) => file?.type === "application/pdf";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const waitForMinimumStepTime = async (startedAt) => {
  const elapsed = Date.now() - startedAt;
  if (elapsed < BILL_SCAN_MIN_STEP_MS) {
    await wait(BILL_SCAN_MIN_STEP_MS - elapsed);
  }
};

const waitForNextPaint = () =>
  new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });

const streamBillScan = ({ files, onUploadProgress, onEvent }) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const formData = new FormData();
    files.forEach((file) => formData.append("images", file));

    let parsedLength = 0;
    let responseBuffer = "";
    let result = null;
    let streamError = null;

    const parseResponse = (flush = false) => {
      const responseChunk = request.responseText.slice(parsedLength);
      parsedLength = request.responseText.length;
      responseBuffer += responseChunk;

      const lines = responseBuffer.split("\n");
      responseBuffer = flush ? "" : lines.pop() || "";

      lines
        .concat(flush && responseBuffer ? [responseBuffer] : [])
        .filter(Boolean)
        .forEach((line) => {
          const event = JSON.parse(line);
          if (event.type === "progress") onEvent(event);
          if (event.type === "result") result = event.data;
          if (event.type === "error") {
            streamError = new Error(event.message || "Bill scan failed");
          }
        });
    };

    request.open(
      "POST",
      `${api.defaults.baseURL.replace(/\/$/, "")}/bills/scan/stream`,
    );
    request.timeout = BILL_SCAN_TIMEOUT_MS;

    const token = localStorage.getItem("token");
    const financialYearId = localStorage.getItem("financial_year_id");
    if (token) request.setRequestHeader("Authorization", `Bearer ${token}`);
    if (financialYearId) {
      request.setRequestHeader("X-Financial-Year-Id", financialYearId);
    }

    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onUploadProgress(event.loaded / event.total);
      }
    };
    request.onprogress = () => parseResponse();
    request.onload = () => {
      try {
        parseResponse(true);
        if (streamError) {
          reject(streamError);
          return;
        }
        if (request.status < 200 || request.status >= 300 || !result) {
          reject(new Error("Bill scan returned no result"));
          return;
        }
        resolve(result);
      } catch (error) {
        reject(error);
      }
    };
    request.onerror = () => reject(new Error("Bill scan request failed"));
    request.ontimeout = () => reject(new Error("Bill scan request timed out"));
    request.send(formData);
  });

const getToday = () => {
  const today = new Date();
  const dd = String(today.getDate()).padStart(2, "0");
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  const yy = String(today.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
};

const convertDateToISO = (ddmmyy) => {
  if (!ddmmyy) return "";
  const parts = ddmmyy.split("/");
  if (parts.length !== 3) return "";
  const [dd, mm, yy] = parts;
  const fullYear = yy.length === 2 ? `20${yy}` : yy;
  return `${fullYear}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
};

const convertDateFromISO = (isoDate) => {
  if (!isoDate) return "";
  const date = new Date(isoDate);
  if (isNaN(date.getTime())) return "";
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yy = String(date.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
};

const extractSixDigitPin = (...values) => {
  for (const value of values) {
    const text = String(value || "").trim();
    if (!text) continue;
    const match = text.match(/\b\d{6}\b/);
    if (match) return match[0];
  }
  return "";
};

const extractPanFromValues = (...values) => {
  for (const value of values) {
    const text = String(value || "")
      .trim()
      .toUpperCase();
    if (/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(text)) return text;
  }
  return "";
};

const STATE_CODE_MAP = {
  "jammu and kashmir": "01",
  "jammu & kashmir": "01",
  "himachal pradesh": "02",
  punjab: "03",
  chandigarh: "04",
  uttarakhand: "05",
  haryana: "06",
  delhi: "07",
  "new delhi": "07",
  rajasthan: "08",
  "uttar pradesh": "09",
  bihar: "10",
  sikkim: "11",
  "arunachal pradesh": "12",
  nagaland: "13",
  manipur: "14",
  mizoram: "15",
  tripura: "16",
  meghalaya: "17",
  assam: "18",
  "west bengal": "19",
  jharkhand: "20",
  odisha: "21",
  orissa: "21",
  chhattisgarh: "22",
  "madhya pradesh": "23",
  madhyapradesh: "23",
  gujarat: "24",
  "daman and diu": "25",
  "dadra and nagar haveli and daman and diu": "26",
  maharashtra: "27",
  karnataka: "29",
  goa: "30",
  lakshadweep: "31",
  kerala: "32",
  "tamil nadu": "33",
  tamilnadu: "33",
  puducherry: "34",
  pondicherry: "34",
  "andaman and nicobar islands": "35",
  telangana: "36",
  "andhra pradesh": "37",
  ladakh: "38",
};

const normalizeStateCode = (...values) => {
  for (const value of values) {
    const text = String(value || "").trim();
    if (!text) continue;
    const digits = text.match(/\d{1,2}/);
    if (digits) return digits[0].padStart(2, "0");
    const normalized = text
      .toLowerCase()
      .replace(/[.,]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (STATE_CODE_MAP[normalized]) return STATE_CODE_MAP[normalized];
  }
  return "";
};

const buildPrintableContact = (contact = {}) => {
  const gstin = contact?.gstin || "";
  const pin = extractSixDigitPin(
    contact?.pincode,
    contact?.pin,
    contact?.postal_code,
    contact?.zip,
    contact?.area_id?.pincode,
    contact?.area?.pincode,
    contact?.address,
  );
  return {
    ...contact,
    name: contact?.name || contact?.customer_name || "",
    phone:
      contact?.phone ||
      contact?.mobile ||
      contact?.mobile_number ||
      contact?.whatsapp ||
      contact?.whatsapp_number ||
      "",
    city: contact?.city || contact?.area_id?.city || contact?.area?.city || "",
    state:
      contact?.state || contact?.area_id?.state || contact?.area?.state || "",
    pin,
    pincode: pin,
    gstin,
    pan: extractPanFromValues(
      contact?.pan,
      contact?.pan_number,
      contact?.reg_number,
      gstin ? gstin.slice(2, 12) : "",
    ),
    state_code: normalizeStateCode(
      contact?.state_code,
      contact?.stateCode,
      contact?.gst_state_code,
      contact?.state,
      contact?.area_id?.state,
      contact?.area?.state,
      gstin ? gstin.slice(0, 2) : "",
    ),
  };
};

const normalizeSelectedFirmKey = (value) =>
  String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[-\s]/g, "_");

const resolveFirmPrintData = (selectedFirm, user) => {
  const selectedKey = normalizeSelectedFirmKey(
    selectedFirm?.id ||
      selectedFirm?.type ||
      selectedFirm?.firm_type ||
      user?.current_firm_type ||
      user?.firm_data?.firm_type,
  );
  const profileFirm =
    selectedKey === "NON_GST" || selectedKey === "NONGST" ? user?.nongst_firm
    : selectedKey === "GST" ? user?.gst_firm
    : user?.gst_firm || user?.nongst_firm || null;
  const firmData = user?.firm_data || {};

  const pickFirstFilled = (...values) => {
    for (const value of values) {
      if (value === null || value === undefined) continue;
      if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed) return trimmed;
        continue;
      }
      return value;
    }
    return "";
  };

  const bankRef =
    profileFirm?.bank_ids?.[0] ||
    profileFirm?.banks?.[0] ||
    selectedFirm?.bank_ids?.[0] ||
    selectedFirm?.banks?.[0] ||
    firmData?.bank_ids?.[0] ||
    {};

  return {
    name: pickFirstFilled(
      profileFirm?.name,
      firmData?.name,
      selectedFirm?.name,
    ),
    address: pickFirstFilled(
      profileFirm?.address,
      firmData?.address,
      selectedFirm?.address,
      profileFirm?.godown_address,
      firmData?.godown_address,
      selectedFirm?.godown_address,
    ),
    phone: pickFirstFilled(
      profileFirm?.phone,
      firmData?.phone,
      selectedFirm?.phone,
      profileFirm?.mobile,
      firmData?.mobile,
      selectedFirm?.mobile,
      profileFirm?.mobile_number,
      firmData?.mobile_number,
      selectedFirm?.mobile_number,
    ),
    email: pickFirstFilled(
      profileFirm?.email,
      firmData?.email,
      selectedFirm?.email,
    ),
    gstin: pickFirstFilled(
      profileFirm?.GSTIN,
      profileFirm?.gstin,
      firmData?.GSTIN,
      firmData?.gstin,
      selectedFirm?.GSTIN,
      selectedFirm?.gstin,
      profileFirm?.gst,
      firmData?.gst,
      selectedFirm?.gst,
    ),
    signature: pickFirstFilled(
      profileFirm?.signature,
      profileFirm?.signature_url,
      profileFirm?.signatureUrl,
      firmData?.signature,
      firmData?.signature_url,
      firmData?.signatureUrl,
      selectedFirm?.signature,
      selectedFirm?.signature_url,
      selectedFirm?.signatureUrl,
      user?.signature,
    ),
    bank_name:
      bankRef?.bank_name ||
      bankRef?.name ||
      profileFirm?.bank_name ||
      firmData?.bank_name ||
      selectedFirm?.bank_name ||
      profileFirm?.bankName ||
      firmData?.bankName ||
      selectedFirm?.bankName ||
      "",
    account_number:
      bankRef?.account_number ||
      profileFirm?.account_number ||
      firmData?.account_number ||
      selectedFirm?.account_number ||
      profileFirm?.accountNumber ||
      firmData?.accountNumber ||
      selectedFirm?.accountNumber ||
      "",
    ifsc_code:
      bankRef?.ifsc_code ||
      profileFirm?.ifsc_code ||
      firmData?.ifsc_code ||
      selectedFirm?.ifsc_code ||
      profileFirm?.ifscCode ||
      firmData?.ifscCode ||
      selectedFirm?.ifscCode ||
      "",
    bank_branch:
      bankRef?.bank_branch ||
      profileFirm?.bank_branch ||
      firmData?.bank_branch ||
      selectedFirm?.bank_branch ||
      profileFirm?.bankBranch ||
      firmData?.bankBranch ||
      selectedFirm?.bankBranch ||
      "",
    firm_type:
      selectedKey === "NON_GST" || selectedKey === "NONGST" ? "NON_GST" : "GST",
  };
};

const formatDate = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yy = String(date.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
};

const BillList = () => {
  const navigate = useNavigate();
  const { showToast, selectedFirm, user, selectedFinancialYearId } = useStore();
  const firmBranding = useFirmBranding();
  const [bills, setBills] = useState([]);
  const [loading, setLoading] = useState(true);
  const [transports, setTransports] = useState([]);
  const [isLoadingTransports, setIsLoadingTransports] = useState(false);
  const [editDialog, setEditDialog] = useState({
    isOpen: false,
    bill: null,
  });
  const [editForm, setEditForm] = useState({
    date: "",
    billNumber: "",
    transportId: "",
    transportCharge: "",
    customerName: "",
    vehicleNumber: "",
  });
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [activeBillPdfAction, setActiveBillPdfAction] = useState(null);
  const [showSummaryMetrics, setShowSummaryMetrics] = useState(false);
  const [summaryScope, setSummaryScope] = useState("current_month");
  const downloadingBillId =
    activeBillPdfAction?.action === "download" ? activeBillPdfAction.id : null;
  const printingBillId =
    activeBillPdfAction?.action === "print" ? activeBillPdfAction.id : null;

  useEffect(() => {
    const profileFirm = resolveFirmPrintData(selectedFirm, user);
    const sig = firmBranding.signature || profileFirm.signature;
    const firmType = firmBranding.firm_type || profileFirm.firm_type;
    preloadSignatureDataUrl(api, sig, firmType);
  }, [firmBranding.signature, firmBranding.firm_type, selectedFirm, user]);

  const getBillSortTime = (item) => {
    const raw = item?.date || item?.raw?.date || item?.createdAt || "";
    if (!raw) return 0;
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.getTime();
    const str = String(raw).trim();
    const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2}|\d{4})/);
    if (dmy) {
      const [, dd, mm, yyyy] = dmy;
      const year = yyyy.length === 2 ? 2000 + Number(yyyy) : Number(yyyy);
      return new Date(year, Number(mm) - 1, Number(dd)).getTime() || 0;
    }
    const time = new Date(str).getTime();
    return Number.isFinite(time) ? time : 0;
  };

  const sortBills = (items) =>
    [...items].sort((a, b) => {
      const timeA = getBillSortTime(a);
      const timeB = getBillSortTime(b);
      if (timeA !== timeB) return timeB - timeA;
      const noA = Number(String(a?.billNo || a?.bill_no || "").replace(/\D/g, "")) || 0;
      const noB = Number(String(b?.billNo || b?.bill_no || "").replace(/\D/g, "")) || 0;
      if (noA !== noB) return noB - noA;
      const createdA = new Date(a?.createdAt || 0).getTime() || 0;
      const createdB = new Date(b?.createdAt || 0).getTime() || 0;
      return createdB - createdA;
    });

  const handleOpenUploadModal = () => {
    const userRole = localStorage.getItem("userRole");
    const isMasterOrAdmin = userRole === "master" || userRole === "admin" || user?.type === "main";
    const canUpload = isMasterOrAdmin || Boolean(user?.allow_bill_upload);

    if (!canUpload) {
      showToast("Bill Upload feature is disabled for your firm. Please contact Super Admin.", "error");
      return;
    }
    setIsUploadModalOpen(true);
  };

  const toInputDate = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const dd = String(date.getDate()).padStart(2, "0");
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const yy = String(date.getFullYear()).slice(-2);
    return `${dd}/${mm}/${yy}`;
  };

  const fetchBills = async () => {
    setLoading(true);
    try {
      let allBills = [];
      let page = 1;
      let hasMore = true;

      while (hasMore && page <= 50) {
        const response = await api.get("/bills", {
          params: { page, limit: 100 },
          skipCache: true,
        });
        const data = response?.data?.data;

        let pageData = [];
        if (Array.isArray(data)) {
          pageData = data;
          hasMore = false;
        } else {
          pageData = data?.data || [];
          if (data?.meta?.hasNextPage) {
            page++;
          } else {
            hasMore = false;
          }
        }
        allBills = [...allBills, ...pageData];
      }

      setBills(sortBills(allBills.map(normalizeBill)));
    } catch (error) {
      console.error("Failed to fetch bills", error);
      showToast(
        error?.response?.data?.message || "Failed to load bills",
        "error",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setFilters((prev) => ({
      ...prev,
      dateFrom: getFinancialYearStartDate(),
      dateTo: getTodayDate(),
    }));
    fetchBills();
  }, [selectedFinancialYearId]);

  const loadTransports = async () => {
    if (isLoadingTransports) return;
    setIsLoadingTransports(true);
    try {
      const response = await api.get("/transports", {
        params: { page: 1, limit: 200 },
      });
      setTransports(getResponseList(response));
    } catch (error) {
      console.error("Failed to fetch transports", error);
      showToast(
        error?.response?.data?.message || "Failed to load transports",
        "error",
      );
    } finally {
      setIsLoadingTransports(false);
    }
  };

  const openEditDialog = (bill) => {
    if (!bill?.id) return;
    const rawBill = bill?.raw || {};
    const transportRef =
      rawBill?.transport_id || rawBill?.transportId || rawBill?.transport || "";
    const transportId =
      typeof transportRef === "object" ? transportRef?._id || "" : transportRef;
    const transportChargeRaw =
      rawBill?.transport_charge ??
      rawBill?.transportCharge ??
      rawBill?.transportcharge;
    setEditForm({
      date: toInputDate(rawBill?.date || bill?.date),
      billNumber: rawBill?.bill_no || bill?.billNo || "",
      transportId: transportId || "",
      transportCharge:
        transportChargeRaw === 0 || transportChargeRaw ?
          String(transportChargeRaw)
        : "",
      customerName: rawBill?.customer_name || rawBill?.customerName || "",
      vehicleNumber:
        rawBill?.vehicle_number ||
        rawBill?.vehicle_no ||
        rawBill?.vehicleNumber ||
        "",
    });
    setEditDialog({ isOpen: true, bill });
    if (transports.length === 0) {
      loadTransports();
    }
  };

  const closeEditDialog = () => {
    setEditDialog({ isOpen: false, bill: null });
    setEditForm({
      date: "",
      billNumber: "",
      transportId: "",
      transportCharge: "",
      customerName: "",
      vehicleNumber: "",
    });
  };

  const isPurchaseBill = (bill) => {
    const rawBill = bill?.raw || {};
    const contactType =
      rawBill?.contact_type ||
      rawBill?.contactType ||
      rawBill?.contact_id?.type ||
      rawBill?.party_id?.type ||
      "";
    if (String(contactType).toLowerCase() === "supplier") return true;

    return (rawBill?.challan_ids || []).some(
      (challan) =>
        String(challan?.challan_type || "").toLowerCase() === "purchase",
    );
  };

  const openPurchaseBillAsSale = async (bill) => {
    if (!bill?.id) return;

    try {
      const response = await api.get(`/bills/${bill.id}`);
      const billData = getResponseData(response) || bill.raw || bill;
      navigate("/transactions/bills/create", {
        state: {
          cloneBill: billData,
          cloneMode: "purchase-to-sale",
        },
      });
    } catch (error) {
      console.error("Failed to clone purchase bill", error);
      showToast(
        error?.response?.data?.message || "Failed to load purchase bill",
        "error",
      );
    }
  };

  const saveEdit = async () => {
    if (!editDialog?.bill?.id || isSavingEdit) return;
    const trimmedBillNo = String(editForm.billNumber || "").trim();
    if (!trimmedBillNo) {
      showToast("Bill number is required", "error");
      return;
    }
    const isPaidLocked = Number(editDialog.bill?.raw?.paid_amount || 0) > 0;
    if (!isPaidLocked && !editForm.date) {
      showToast("Bill date is required", "error");
      return;
    }
    setIsSavingEdit(true);
    try {
      const chargeValue = Number(editForm.transportCharge);
      const payload = isPaidLocked
        ? { bill_no: trimmedBillNo }
        : {
            date: convertDateToISO(editForm.date),
            bill_no: trimmedBillNo,
            transport_id: editForm.transportId || null,
            transport_charge: Number.isFinite(chargeValue) ? chargeValue : 0,
            customer_name: editForm.customerName,
            vehicle_number: editForm.vehicleNumber,
          };
      const response = await api.put(`/bills/${editDialog.bill.id}`, payload);
      const updatedBill = getResponseData(response);
      if (updatedBill) {
        const normalized = normalizeBill(updatedBill);
        setBills((prev) => {
          const index = prev.findIndex((item) => item.id === normalized.id);
          const next = [...prev];
          if (index >= 0) {
            next[index] = normalized;
          } else {
            next.unshift(normalized);
          }
          return sortBills(next);
        });
      }
      showToast("Bill updated successfully", "success");
      closeEditDialog();
    } catch (error) {
      console.error("Failed to update bill", error);
      showToast(
        error?.response?.data?.message || "Failed to update bill",
        "error",
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  const [filters, setFilters] = useState({
    dateFrom: getFinancialYearStartDate(),
    dateTo: getTodayDate(),
    party: "",
    contactType: "all",
  });

  const [selectedBill] = useState(null);
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);

  useKeyboardShortcuts({
    onAdd: () => navigate("/transactions/bills/create"),
    onRefresh: () => window.location.reload(),
    onResetFilters: () =>
      setFilters({
        dateFrom: getFinancialYearStartDate(),
        dateTo: getTodayDate(),
        party: "",
        contactType: "all",
      }),
  });
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [uploadFiles, setUploadFiles] = useState([]);
  const [uploadPreviews, setUploadPreviews] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [billScanProgress, setBillScanProgress] = useState({
    isActive: false,
    currentStageId: BILL_SCAN_PROGRESS_STEPS[0].id,
    completedStageIds: [],
    uploadRatio: 0,
  });
  const uploadInputRef = React.useRef(null);
  const uploadPreviewsRef = React.useRef([]);
  const [deleteDialog, setDeleteDialog] = useState({
    isOpen: false,
    bill: null,
  });

  useEffect(() => {
    uploadPreviewsRef.current = uploadPreviews;
  }, [uploadPreviews]);

  useEffect(() => {
    return () => {
      uploadPreviewsRef.current.forEach((previewUrl) =>
        URL.revokeObjectURL(previewUrl),
      );
    };
  }, []);

  const resetBillUpload = () => {
    uploadPreviews.forEach((previewUrl) => URL.revokeObjectURL(previewUrl));
    setUploadFiles([]);
    setUploadPreviews([]);
    setBillScanProgress({
      isActive: false,
      currentStageId: BILL_SCAN_PROGRESS_STEPS[0].id,
      completedStageIds: [],
      uploadRatio: 0,
    });
    if (uploadInputRef.current) uploadInputRef.current.value = "";
  };

  const handleBillImageFiles = (fileList, { append = false } = {}) => {
    const selectedFiles = Array.from(fileList || []);
    if (selectedFiles.length === 0) return;

    const billScanFiles = selectedFiles.filter(isSupportedBillScanFile);
    if (billScanFiles.length !== selectedFiles.length) {
      showToast("Only image and PDF files are allowed", "error");
      return;
    }
    const nextFiles =
      append ? [...uploadFiles, ...billScanFiles] : billScanFiles;
    if (nextFiles.length > 8) {
      showToast("Maximum 8 bill files allowed", "error");
      return;
    }

    if (!append) {
      uploadPreviews.forEach((previewUrl) => URL.revokeObjectURL(previewUrl));
    }
    setUploadFiles(nextFiles);
    setUploadPreviews((prev) => {
      const newPreviews = billScanFiles.map((file) =>
        URL.createObjectURL(file),
      );
      return append ? [...prev, ...newPreviews] : newPreviews;
    });
  };

  const removeBillImage = (indexToRemove) => {
    const previewToRemove = uploadPreviews[indexToRemove];
    if (previewToRemove) URL.revokeObjectURL(previewToRemove);
    setUploadFiles((prev) =>
      prev.filter((_, index) => index !== indexToRemove),
    );
    setUploadPreviews((prev) =>
      prev.filter((_, index) => index !== indexToRemove),
    );
  };

  const processUploadedBillImages = async () => {
    if (uploadFiles.length === 0 || isUploading) return;

    try {
      setIsUploading(true);
      const completedStageIds = new Set();
      let visibleStageId = BILL_SCAN_PROGRESS_STEPS[0].id;
      let visibleStageStartedAt = Date.now();
      let progressEventQueue = Promise.resolve();

      const publishProgress = (updates = {}) => {
        setBillScanProgress((current) => ({
          ...current,
          isActive: true,
          currentStageId: visibleStageId,
          completedStageIds: [...completedStageIds],
          ...updates,
        }));
      };

      const displayProgressEvent = async ({ stage, status }) => {
        if (!BILL_SCAN_PROGRESS_STEPS.some((step) => step.id === stage)) return;

        if (visibleStageId !== stage) {
          visibleStageId = stage;
          visibleStageStartedAt = Date.now();
          publishProgress();
          await waitForNextPaint();
        }

        if (status === "completed") {
          await waitForMinimumStepTime(visibleStageStartedAt);
          completedStageIds.add(stage);
          publishProgress(
            stage === "uploading_images" ? { uploadRatio: 1 } : {},
          );
        }
      };

      const enqueueProgressEvent = (event) => {
        progressEventQueue = progressEventQueue.then(() =>
          displayProgressEvent(event),
        );
      };

      publishProgress({ uploadRatio: 0 });
      await waitForNextPaint();

      const scanResult = await streamBillScan({
        files: uploadFiles,
        onUploadProgress: (uploadRatio) => {
          setBillScanProgress((current) => ({
            ...current,
            uploadRatio,
          }));
        },
        onEvent: enqueueProgressEvent,
      });
      await progressEventQueue;
      logBillScanDiagnostics(scanResult);

      await displayProgressEvent({
        stage: "opening_bill",
        status: "started",
      });
      await displayProgressEvent({
        stage: "opening_bill",
        status: "completed",
      });

      setIsUploadModalOpen(false);
      resetBillUpload();
      navigate("/transactions/bills/create", {
        state: {
          aiExtracted: scanResult,
          scanRequestId: `${Date.now()}`,
        },
      });
    } catch (error) {
      const scanErrorMessage =
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        error?.message ||
        "Failed to scan bill images";
      showToast(scanErrorMessage, "error");
      setBillScanProgress({
        isActive: false,
        currentStageId: BILL_SCAN_PROGRESS_STEPS[0].id,
        completedStageIds: [],
        uploadRatio: 0,
      });
    } finally {
      setIsUploading(false);
    }
  };

  const generateBillPDF = async (bill, action = "download") => {
    if (!bill?.id) {
      showToast("Invalid bill selected", "error");
      return;
    }
    if (
      activeBillPdfAction?.id === bill.id &&
      activeBillPdfAction?.action === action
    ) {
      return;
    }

    setActiveBillPdfAction({ id: bill.id, action });

    const initialRaw = bill?.raw || {};
    const preContact = initialRaw?.contact_id || {};
    const initialContactId = getEntityId(preContact) || bill?.partyId || "";
    const initialIsGst = Number(initialRaw?.is_gst ?? bill?.gstType ?? 1) === 1;
    const initialIsBook = isBookContact(preContact);
    const pendingPrintWindow =
      action === "print" ? openPendingPrintWindow() : null;
    let previewAttached = false;

    const profileFirm = resolveFirmPrintData(selectedFirm, user);
    const resolvedFirm = {
      ...profileFirm,
      ...firmBranding,
      signature: firmBranding.signature || profileFirm.signature,
    };

    const needsBillFetch = !hasCompletePrintableBill(initialRaw);

    let billData = initialRaw;
    try {
      const [billRes, signatureImage, paymentRes, prefetchedLdBalance] =
        await Promise.all([
          needsBillFetch ?
            api.get(`/bills/${bill.id}`).catch((error) => ({ __error: error }))
          : Promise.resolve(null),
          loadImageDataUrl(api, resolvedFirm.signature, resolvedFirm.firm_type),
          initialContactId ?
            api
              .get(`/transactions/last-payment`, {
                params: {
                  contact_id: initialContactId,
                  is_gst: initialIsGst ? 1 : 0,
                },
                skipCache: true,
              })
              .catch((error) => {
                console.error("Failed to fetch last payment:", error);
                return null;
              })
          : Promise.resolve(null),
          initialContactId && !initialIsBook ?
            resolveLdBalanceAmount({
              apiClient: api,
              contactId: initialContactId,
              currentAmount: bill?.amount ?? initialRaw?.amount ?? 0,
            })
          : Promise.resolve(0),
        ]);

      if (resolvedFirm.signature && !signatureImage) {
        showToast("Signature could not load; this PDF will not contain it.", "warning");
      }

      if (billRes?.__error) {
        console.error("Failed to fetch bill details for PDF:", billRes.__error);
        showToast("Failed to load bill details for PDF", "error");
        return;
      }

      if (billRes) {
        billData = getResponseData(billRes) || billData;
      }

      const challans =
        Array.isArray(billData?.challan_ids) ?
          billData.challan_ids.filter(Boolean)
        : [];
      if (challans.length === 0) {
        showToast("No challan found in this bill", "error");
        return;
      }

    const toMandatoryText = (value, fallback = "--") => {
      if (value === 0) return "0";
      if (value === null || value === undefined) return fallback;
      const text = String(value).trim();
      return text ? text : fallback;
    };

    const toNumberValue = (value, fallback = 0) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : fallback;
    };

    const formatDateDDMMYYYY = (value) => {
      const date = value ? new Date(value) : new Date();
      if (Number.isNaN(date.getTime())) return "--";
      const dd = String(date.getDate()).padStart(2, "0");
      const mm = String(date.getMonth() + 1).padStart(2, "0");
      const yyyy = date.getFullYear();
      return `${dd}-${mm}-${yyyy}`;
    };

    const formatAmount = (value) => Math.round(toNumberValue(value, 0));

    const extractStateCode = (gstinValue) => {
      const gstin = String(gstinValue || "").trim();
      const code = gstin.slice(0, 2);
      return /^\d{2}$/.test(code) ? code : "--";
    };

    const extractPan = (gstinValue) => {
      const gstin = String(gstinValue || "").trim();
      return gstin.length >= 12 ? gstin.slice(2, 12) : "--";
    };

    const extractPincode = (value) => {
      const raw = String(value || "").trim();
      if (!raw) return "--";
      const match = raw.match(/\b\d{6}\b/);
      return match ? match[0] : "--";
    };

    const resolvePan = (...values) => {
      for (const value of values) {
        const text = String(value || "")
          .trim()
          .toUpperCase();
        if (/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(text)) return text;
      }
      return "--";
    };

    const resolvePartyPincode = (party = {}) => {
      const candidates = [
        party?.pincode,
        party?.pin,
        party?.zip,
        party?.postal_code,
        party?.area_id?.pincode,
        party?.area?.pincode,
        party?.area,
        party?.address,
      ];
      for (const candidate of candidates) {
        const parsed = extractPincode(candidate);
        if (parsed !== "--") return parsed;
      }
      return "--";
    };

    const firmName = toMandatoryText(resolvedFirm.name || "");
    const firmAddress = toMandatoryText(resolvedFirm.address);
    const firmPhone = toMandatoryText(resolvedFirm.phone);
    const firmEmail = toMandatoryText(resolvedFirm.email);
    const firmGstin = toMandatoryText(resolvedFirm.gstin);
    const firmPan = extractPan(firmGstin);
    const bankName = toMandatoryText(
      resolvedFirm.bank_name || "",
    );
    const bankAccountNo = toMandatoryText(
      resolvedFirm.account_number || "",
    );
    const invoiceDateObj =
      billData?.date ? new Date(billData.date) : new Date();
    const invoiceDate = formatDateDDMMYYYY(invoiceDateObj);
    const financialYearStart =
      invoiceDateObj.getMonth() >= 3 ?
        invoiceDateObj.getFullYear()
      : invoiceDateObj.getFullYear() - 1;
    const financialYear = `${String(financialYearStart).slice(-2)}-${String(
      financialYearStart + 1,
    ).slice(-2)}`;

    let contact = buildPrintableContact(billData?.contact_id || {});
    const contactId = getEntityId(contact) || initialContactId;
    if (contactId && !contact?.name) {
      try {
        const contactRes = await api.get(`/contacts/${contactId}`);
        const fullContact = getResponseData(contactRes);
        if (fullContact) {
          contact = buildPrintableContact(fullContact);
        }
      } catch (error) {
        console.error("Failed to fetch contact details for PDF:", error);
      }
    }
    const transport = billData?.transport_id || {};

    let resolvedPaymentRes = paymentRes;
    if (!resolvedPaymentRes && contactId && contactId !== initialContactId) {
      try {
        resolvedPaymentRes = await api.get(`/transactions/last-payment`, {
          params: {
            contact_id: contactId,
            is_gst:
              Number(billData?.is_gst ?? bill?.gstType ?? 1) === 1 ? 1 : 0,
          },
          skipCache: true,
        });
      } catch (error) {
        console.error("Failed to fetch last payment:", error);
      }
    }

    let lastPaymentDate = "N/A";
    let lastPaymentAmount = 0;
    const paymentData = getResponseData(resolvedPaymentRes);
    if (paymentData?.last_payment_date) {
      lastPaymentDate = formatDateDDMMYYYY(paymentData.last_payment_date);
    }
    if (
      paymentData?.last_payment_amount !== undefined &&
      paymentData?.last_payment_amount !== null
    ) {
      lastPaymentAmount = toNumberValue(paymentData.last_payment_amount, 0);
    }

    const receiverName = toMandatoryText(
      billData?.customer_name ||
        bill?.customerName ||
        contact?.name ||
        contact?.customer_name ||
        billData?.contact_id?.name ||
        bill?.party ||
        "CASH BOOK",
    );
    const receiverAddress = toMandatoryText(contact?.address);
    const receiverCity = toMandatoryText(contact?.city);
    const receiverState = toMandatoryText(contact?.state);
    const receiverGstin = toMandatoryText(contact?.gstin);
    const receiverStateCode = toMandatoryText(
      contact?.state_code,
      normalizeStateCode(
        contact?.state,
        contact?.area_id?.state,
        contact?.area?.state,
      ),
      extractStateCode(contact?.gstin),
    );
    const receiverPhone = toMandatoryText(contact?.phone);
    const receiverPin = resolvePartyPincode(contact);
    const receiverPan = resolvePan(
      contact?.pan,
      contact?.pan_number,
      contact?.pan,
      contact?.reg_number,
      extractPan(contact?.gstin),
    );

    const hasCustomShipping = Boolean(
      billData?.has_custom_shipping ||
        bill?.has_custom_shipping ||
        billData?.shipping_name ||
        bill?.shipping_name ||
        billData?.shipping_address ||
        bill?.shipping_address,
    );

    const consigneeName = toMandatoryText(
      (hasCustomShipping &&
        (billData?.shipping_name ||
          bill?.shipping_name ||
          billData?.shippingName ||
          bill?.shippingName)) ||
        billData?.customer_name ||
        bill?.customerName ||
        contact?.name ||
        contact?.customer_name ||
        receiverName,
    );
    const consigneeAddress = toMandatoryText(
      (hasCustomShipping &&
        (billData?.shipping_address ||
          bill?.shipping_address ||
          billData?.shippingAddress ||
          bill?.shippingAddress)) ||
        contact?.address ||
        receiverAddress,
    );
    const consigneeCity = toMandatoryText(
      (hasCustomShipping &&
        (billData?.shipping_city ||
          bill?.shipping_city ||
          billData?.shippingCity ||
          bill?.shippingCity)) ||
        contact?.city ||
        receiverCity,
    );
    const consigneeState = toMandatoryText(
      (hasCustomShipping &&
        (billData?.shipping_state ||
          bill?.shipping_state ||
          billData?.shippingState ||
          bill?.shippingState)) ||
        contact?.state ||
        receiverState,
    );
    const consigneeGstin = toMandatoryText(
      (hasCustomShipping &&
        (billData?.shipping_gstin ||
          bill?.shipping_gstin ||
          billData?.shippingGstin ||
          bill?.shippingGstin)) ||
        contact?.gstin ||
        receiverGstin,
    );
    const consigneeStateCode = toMandatoryText(
      normalizeStateCode(
        hasCustomShipping ?
          billData?.shipping_state_code ||
          bill?.shipping_state_code ||
          billData?.shippingStateCode ||
          bill?.shippingStateCode
        : "",
        hasCustomShipping ?
          billData?.shipping_state || bill?.shipping_state
        : "",
        (
          hasCustomShipping &&
          (billData?.shipping_gstin || bill?.shipping_gstin)
        ) ?
          String(billData?.shipping_gstin || bill?.shipping_gstin).slice(0, 2)
        : "",
        contact?.state_code,
        contact?.state,
        receiverStateCode,
      ),
      extractStateCode(
        (hasCustomShipping &&
          (billData?.shipping_gstin || bill?.shipping_gstin)) ||
          contact?.gstin ||
          receiverGstin,
      ),
    );
    const consigneePin = (() => {
      const candidates = [
        ...(hasCustomShipping ?
          [
            billData?.shipping_pincode,
            bill?.shipping_pincode,
            billData?.shippingPincode,
            bill?.shippingPincode,
            billData?.shipping_pin,
            bill?.shipping_pin,
            billData?.shipping_zip,
            billData?.shipping_postal_code,
            billData?.shipping_address,
            bill?.shipping_address,
          ]
        : []),
        resolvePartyPincode(contact),
        receiverPin,
      ];
      for (const candidate of candidates) {
        const parsed = extractPincode(candidate);
        if (parsed !== "--") return parsed;
      }
      return "--";
    })();
    const consigneePan = resolvePan(
      hasCustomShipping ?
        billData?.shipping_pan ||
        bill?.shipping_pan ||
        billData?.shipping_pan_no ||
        billData?.shipping_reg_no
      : "",
      extractPan(
        (hasCustomShipping &&
          (billData?.shipping_gstin || bill?.shipping_gstin)) ||
          contact?.gstin ||
          receiverGstin,
      ),
      receiverPan,
    );

    const billNo = toMandatoryText(
      billData?.bill_no || billData?.billNo || bill?.billNo,
    );
    const challanNos = challans
      .map((challan) => challan?.challan_no || challan?.challanNo || "")
      .filter(Boolean)
      .join(", ");


    const missingItemIds = Array.from(
      new Set(
        challans.flatMap((challan) =>
          (Array.isArray(challan?.items) ? challan.items : [])
            .map((item) => {
              const itemRef = item?.item_id || {};
              const itemId = getEntityId(itemRef) || getEntityId(item?.item_id);
              const needsLookup =
                itemId && !("hsn_id" in itemRef) && !itemRef?.hsn_code;
              return needsLookup ? String(itemId) : "";
            })
            .filter(Boolean),
        ),
      ),
    );

    const fetchedItemMap = new Map();
    if (missingItemIds.length > 0) {
      await Promise.all(
        missingItemIds.map(async (id) => {
          try {
            const itemRes = await api.get(`/items/${id}`);
            const itemData = getResponseData(itemRes);
            if (itemData) {
              fetchedItemMap.set(String(id), itemData);
            }
          } catch {
            /* use existing itemRef */
          }
        }),
      );
    }

    const parsedItems = challans.flatMap((challan) => {
      const challanItems = Array.isArray(challan?.items) ? challan.items : [];
      return challanItems.map((item) => {
        const itemRef = item?.item_id || {};
        const itemId = getEntityId(itemRef) || getEntityId(item?.item_id);
        const fullItemRef =
          (itemId && fetchedItemMap.get(String(itemId))) || itemRef;

        const itemName =
          fullItemRef?.item_name ||
          fullItemRef?.name ||
          itemRef?.item_name ||
          itemRef?.name ||
          item?.item_name ||
          item?.remark ||
          "";
        const hsn =
          fullItemRef?.hsn_id?.hsn_code ||
          fullItemRef?.hsn_id?.code ||
          fullItemRef?.brand_id?.hsn_id?.hsn_code ||
          fullItemRef?.hsn_code ||
          fullItemRef?.hsn ||
          itemRef?.hsn_id?.hsn_code ||
          itemRef?.brand_id?.hsn_id?.hsn_code ||
          itemRef?.hsn_code ||
          itemRef?.hsn ||
          item?.hsn_code ||
          item?.hsn ||
          "";
        const description = resolveBillItemRemark(
          item?.remark || item?.remarks,
          itemName,
        );

        const quantity = toNumberValue(item?.quantity, 0);
        const rate = toNumberValue(item?.rate, 0);
        const discount = toNumberValue(item?.discount, 0);
        const specialDiscount = toNumberValue(item?.special_discount, 0);
        const itemDiscount = toNumberValue(item?.item_discount, 0);
        const itemDis2 = toNumberValue(item?.item_dis2, 0);
        const dis3 = toNumberValue(item?.dis3, 0);
        const taxable = toNumberValue(item?.taxable_amount, 0);
        const taxPercent = toNumberValue(item?.gst_percent, 0);
        const taxAmount = toNumberValue(item?.gst_amount, 0);
        const calculatedAmount = taxable + taxAmount;
        const amount = toNumberValue(item?.amount, calculatedAmount);
        const netRate = quantity !== 0 ? amount / quantity : 0;

        return {
          description,
          hsn,
          quantity,
          rate,
          discount,
          specialDiscount,
          itemDiscount,
          itemDis2,
          dis3,
          taxable,
          taxPercent,
          taxAmount,
          amount,
          netRate,
        };
      });
    });

    const hideDiscountColumns =
      localStorage.getItem("hide_discount_columns") !== "false";

    const itemRows = parsedItems.map((item, index) => {
      const totalDiscount = toNumberValue(
        item.total_discount,
        item.quantity * item.rate - item.taxable,
      );
      return hideDiscountColumns ?
          [
            String(index + 1),
            item.description,
            item.hsn,
            String(item.quantity),
            formatAmount(item.rate),
            formatAmount(totalDiscount),
            formatAmount(item.netRate),
            formatAmount(item.taxable),
            formatAmount(item.taxPercent),
            formatAmount(item.taxAmount),
            formatAmount(item.amount),
          ]
        : [
            String(index + 1),
            item.description,
            item.hsn,
            String(item.quantity),
            formatAmount(item.rate),
            formatAmount(item.discount),
            formatAmount(item.specialDiscount),
            formatAmount(item.itemDiscount),
            formatAmount(item.itemDis2),
            formatAmount(item.dis3),
            formatAmount(item.netRate),
            formatAmount(item.taxable),
            formatAmount(item.taxPercent),
            formatAmount(item.taxAmount),
            formatAmount(item.amount),
          ];
    });

    const taxableTotal = parsedItems.reduce(
      (sum, item) => sum + item.taxable,
      0,
    );
    const taxTotal = parsedItems.reduce((sum, item) => sum + item.taxAmount, 0);
    const totalFromItems = parsedItems.reduce(
      (sum, item) => sum + item.amount,
      0,
    );
    const totalQty = parsedItems.reduce((sum, item) => sum + item.quantity, 0);
    const transportCharge = toNumberValue(billData?.transport_charge, 0);
    const isGstBill = Number(billData?.is_gst ?? bill?.gstType ?? 1) === 1;
    const storedBillAmount = toNumberValue(billData?.amount, totalFromItems);
    const netTotal = Math.round(
      isGstBill ? storedBillAmount : storedBillAmount + transportCharge,
    );
    const totalAmount = isGstBill ? netTotal : netTotal - transportCharge;
    const { isInterState, sgstAmount, cgstAmount, igstAmount } =
      resolveGstTaxSplit({
        isGstBill,
        taxTotal,
        contact,
        partyState: consigneeState !== "--" ? consigneeState : receiverState,
        partyStateCode:
          consigneeStateCode !== "--" ? consigneeStateCode : receiverStateCode,
        partyGstin: consigneeGstin !== "--" ? consigneeGstin : receiverGstin,
        firmState: resolvedFirm?.state || "",
        firmStateCode: resolvedFirm?.state_code || "",
        firmGstin,
      });
    const totalBeforeTax = taxableTotal;

    const amountInWords = (() => {
      const ones = [
        "",
        "ONE",
        "TWO",
        "THREE",
        "FOUR",
        "FIVE",
        "SIX",
        "SEVEN",
        "EIGHT",
        "NINE",
        "TEN",
        "ELEVEN",
        "TWELVE",
        "THIRTEEN",
        "FOURTEEN",
        "FIFTEEN",
        "SIXTEEN",
        "SEVENTEEN",
        "EIGHTEEN",
        "NINETEEN",
      ];
      const tens = [
        "",
        "",
        "TWENTY",
        "THIRTY",
        "FORTY",
        "FIFTY",
        "SIXTY",
        "SEVENTY",
        "EIGHTY",
        "NINETY",
      ];
      const convertTwoDigits = (num) => {
        if (num < 20) return ones[num];
        const ten = Math.floor(num / 10);
        const unit = num % 10;
        return `${tens[ten]}${unit ? ` ${ones[unit]}` : ""}`.trim();
      };
      const convertThreeDigits = (num) => {
        const hundred = Math.floor(num / 100);
        const rest = num % 100;
        if (!hundred) return convertTwoDigits(rest);
        return `${ones[hundred]} HUNDRED${rest ? ` ${convertTwoDigits(rest)}` : ""}`;
      };
      const toWordsIndian = (num) => {
        if (num === 0) return "ZERO";
        const crore = Math.floor(num / 10000000);
        const lakh = Math.floor((num % 10000000) / 100000);
        const thousand = Math.floor((num % 100000) / 1000);
        const hundred = num % 1000;
        const parts = [];
        if (crore) parts.push(`${convertTwoDigits(crore)} CRORE`);
        if (lakh) parts.push(`${convertTwoDigits(lakh)} LAKH`);
        if (thousand) parts.push(`${convertTwoDigits(thousand)} THOUSAND`);
        if (hundred) parts.push(convertThreeDigits(hundred));
        return parts.join(" ").trim();
      };

      const rupees = Math.floor(toNumberValue(netTotal, 0));
      const paise = Math.round((toNumberValue(netTotal, 0) - rupees) * 100);
      const rupeesText = toWordsIndian(rupees);
      if (paise > 0) {
        return `${rupeesText} RUPEES AND ${toWordsIndian(paise)} PAISE ONLY`;
      }
      return `${rupeesText} ONLY`;
    })();
    const resolvedIsBook = isBookContact(contact);
    const ledgerBalance =
      resolvedIsBook ? 0
      : contactId === initialContactId && !initialIsBook ? prefetchedLdBalance
      : await resolveLdBalanceAmount({
          apiClient: api,
          contactId,
          currentAmount: netTotal,
          skipLookup: resolvedIsBook,
        });

    const safeBillNo = String(billNo || bill?.billNo || bill?.id).replace(
      /[^\w-]+/g,
      "_",
    );
    const outputFileName = `${firmName.replace(/[^\w-]+/g, "_")}_Invoice_${safeBillNo}.pdf`;

    if (!isGstBill) {
      const compactDoc = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: "a4",
      });
      const compactPageWidth = compactDoc.internal.pageSize.getWidth();
      const compactMargin = 6;
      const compactContentWidth = 133;
      const compactX = compactPageWidth - compactMargin - compactContentWidth;
      const compactBlue = [0, 0, 190];
      const compactBorder = [35, 35, 35];
      const compactHeaderFill = [247, 247, 247];

      const compactRows = parsedItems.map((item) => {
        return [
          item.description || "--",
          String(item.quantity || 0),
          formatAmount(item.rate),
          formatAmount(item.discount),
          formatAmount(item.specialDiscount),
          formatAmount(item.netRate),
          formatAmount(item.amount),
        ];
      });


      let compactY = compactMargin + 4;

      compactDoc.setFont("times", "bold");
      compactDoc.setFontSize(14.5);
      compactDoc.setTextColor(...compactBlue);
      compactDoc.text(
        String(firmName || "").toUpperCase(),
        compactX + compactContentWidth / 2,
        compactY,
        { align: "center" },
      );

      compactDoc.setFont("times", "normal");
      compactDoc.setFontSize(8.0);
      compactDoc.text(
        "DELIVERY CHALLAN",
        compactX + compactContentWidth / 2,
        compactY + 4.2,
        { align: "center" },
      );
      compactDoc.setTextColor(0, 0, 0);
      const compactFirmAddress = compactDoc.splitTextToSize(
        firmAddress === "--" ? "" : firmAddress,
        compactContentWidth - 12,
      );
      if (compactFirmAddress.length > 0) {
        compactDoc.text(
          compactFirmAddress.slice(0, 1),
          compactX + compactContentWidth / 2,
          compactY + 7.6,
          {
            align: "center",
          },
        );
      }
      compactDoc.setFontSize(7.5);
      compactDoc.text(
        `Ph., ${toMandatoryText(firmPhone, "--")}`,
        compactX + compactContentWidth / 2,
        compactY + 11.0,
        { align: "center" },
      );
      compactDoc.setFont("times", "bold");
      compactDoc.setFontSize(10.0);
      compactDoc.text(
        `GSTIN : ${firmGstin === "--" ? "APPLY FOR REGISTRATION" : firmGstin}`,
        compactX + compactContentWidth / 2,
        compactY + 15.5,
        { align: "center" },
      );

      compactY += 17.5;

      compactDoc.setFillColor(...compactHeaderFill);
      compactDoc.rect(compactX, compactY, compactContentWidth, 6.5, "FD");
      compactDoc.setFont("times", "bold");
      compactDoc.setFontSize(11);
      compactDoc.setTextColor(...compactBlue);
      compactDoc.text(
        "* INVOICE *",
        compactX + compactContentWidth / 2,
        compactY + 4.5,
        {
          align: "center",
        },
      );

      compactY += 6.5;

      const detailsSplitX = compactX + compactContentWidth * 0.655;
      compactDoc.setDrawColor(...compactBorder);
      compactDoc.rect(compactX, compactY, compactContentWidth, 25);
      compactDoc.line(detailsSplitX, compactY, detailsSplitX, compactY + 25);

      compactDoc.setFont("times", "bold");
      compactDoc.setFontSize(9.5);
      compactDoc.setTextColor(0, 0, 0);
      compactDoc.setTextColor(...compactBlue);
      compactDoc.text(`M/s. : ${receiverName}`, compactX + 2, compactY + 5);
      compactDoc.setFont("times", "normal");
      compactDoc.setFontSize(8.5);
      compactDoc.setTextColor(0, 0, 0);
      compactDoc.text(
        compactDoc
          .splitTextToSize(
            receiverAddress === "--" ? receiverCity : receiverAddress,
            compactContentWidth * 0.52,
          )
          .slice(0, 2),
        compactX + 9,
        compactY + 9.5,
      );
      compactDoc.text(
        `City --${receiverCity === "--" ? "" : receiverCity}--  Contact No.${receiverPhone === "--" ? "" : receiverPhone}`,
        compactX + 9,
        compactY + 18,
      );

      compactDoc.setFont("times", "bold");
      compactDoc.setFontSize(9.5);
      compactDoc.setTextColor(0, 0, 0);
      drawFittedInvoiceNumber(
        compactDoc,
        `Invoice No.: ${billNo}`,
        detailsSplitX + 2,
        compactY + 6,
        compactX + compactContentWidth - detailsSplitX - 4,
      );
      compactDoc.text(
        `Date          : ${invoiceDate}`,
        detailsSplitX + 2,
        compactY + 12,
      );
      compactDoc.text(
        `Vehicle No : ${toMandatoryText(
          billData?.vehicle_number ||
            billData?.vehicle_no ||
            billData?.vehicleNumber,
          "",
        )}`,
        detailsSplitX + 2,
        compactY + 18,
      );

      compactY += 25;

      const {
        summaryY: compactSummaryY,
        invoiceBottomY,
        columnStarts,
        columnDefs,
        summaryBoxHeight,
      } = drawCompactInvoiceTable(compactDoc, {
        rows: compactRows,
        startY: compactY,
        x: compactX,
        width: compactContentWidth,
        margin: compactMargin,
        border: compactBorder,
        headerFill: compactHeaderFill,
        blue: compactBlue,
      });
      const summaryY = compactSummaryY;
      compactDoc.rect(
        compactX,
        summaryY,
        compactContentWidth,
        summaryBoxHeight,
      );
      let summaryLineX = compactX;
      columnDefs.forEach((column, index) => {
        summaryLineX += column.width;
        if (index < columnDefs.length - 1) {
          compactDoc.line(
            summaryLineX,
            summaryY,
            summaryLineX,
            summaryY + summaryBoxHeight,
          );
        }
      });
      compactDoc.setFont("times", "bold");
      compactDoc.setFontSize(9.5);
      compactDoc.setTextColor(0, 0, 0);
      compactDoc.text("Total :", columnStarts[2] - 1.2, summaryY + 5.5, {
        align: "right",
      });
      compactDoc.setFont("times", "bold");
      drawInvoiceCellText(compactDoc,
        String(Math.round(totalQty)),
        columnStarts[3] - 1.2,
        summaryY + 5.5,
        {
          align: "right",
          maxWidth: columnDefs[2].width - 2.4,
        },
      );
      drawInvoiceCellText(compactDoc,
        String(formatAmount(netTotal)),
        compactX + compactContentWidth - 1.2,
        summaryY + 5.5,
        {
          align: "right",
          maxWidth: columnDefs.at(-1).width - 2.4,
        },
      );

      const compactFooterY = summaryY + summaryBoxHeight;
      const compactFooterHeight =
        invoiceBottomY - compactFooterY;
      compactDoc.rect(
        compactX,
        compactFooterY,
        compactContentWidth,
        compactFooterHeight,
      );
      compactDoc.setFont("times", "bold");
      compactDoc.setFontSize(8.5);
      compactDoc.text("Remarks :", compactX + 1.5, compactFooterY + 4.5);
      compactDoc.setFont("times", "bold");
      compactDoc.setTextColor(...compactBlue);
      compactDoc.setFontSize(9.0);
      compactDoc.text(
        `LD BAL. : ${formatAmount(ledgerBalance)}`,
        compactX + 1.5,
        compactFooterY + 10,
      );
      compactDoc.text(
        `Last Pay Date : ${lastPaymentDate === "--" ? "N/A" : lastPaymentDate}`,
        compactX + 1.5,
        compactFooterY + 15,
      );
      compactDoc.text(
        `Last Pay Amt. : ${lastPaymentDate === "N/A" || lastPaymentDate === "--" ? "N/A" : formatAmount(lastPaymentAmount)}`,
        compactX + 1.5,
        compactFooterY + 20,
      );

      drawCompactInvoiceAmount(compactDoc, {
        x: compactX,
        width: compactContentWidth,
        y: compactFooterY,
        amount: netTotal,
        amountInWords,
        blue: compactBlue,
      });
      compactDoc.setDrawColor(...compactBorder);
      compactDoc.setLineWidth(0.2);
      compactDoc.line(
        compactX,
        compactFooterY + 31,
        compactX + compactContentWidth,
        compactFooterY + 31,
      );
      compactDoc.setTextColor(0, 0, 0);

      compactDoc.setFont("times", "bold");
      compactDoc.setFontSize(10.0);
      compactDoc.setTextColor(...compactBlue);
      compactDoc.text(
        "Receiver's Signature",
        compactX + 1.5,
        invoiceBottomY - 3.2,
      );
      compactDoc.text(
        `FOR ${String(firmName || "").toUpperCase()}`,
        compactX + compactContentWidth - 2,
        compactFooterY + 34.2,
        {
          align: "right",
        },
      );
      if (signatureImage) {
        try {
          let imgWidth = 28;
          let imgHeight = 9;
          try {
            const props = compactDoc.getImageProperties(signatureImage);
            const aspect = props.width / props.height;
            const maxW = 28;
            const maxH = 9;
            if (aspect > maxW / maxH) {
              imgWidth = maxW;
              imgHeight = maxW / aspect;
            } else {
              imgHeight = maxH;
              imgWidth = maxH * aspect;
            }
          } catch (e) {
            console.error(
              "Failed to parse compact signature image properties:",
              e,
            );
          }
          compactDoc.addImage(
            signatureImage,
            "PNG",
            compactX + compactContentWidth - 2 - imgWidth,
            invoiceBottomY - 5.8 - imgHeight,
            imgWidth,
            imgHeight,
          );
        } catch {
          // Ignore unsupported signature images.
        }
      }
      compactDoc.text(
        "Authorised Signatory",
        compactX + compactContentWidth - 2,
        invoiceBottomY - 3.2,
        {
          align: "right",
        },
      );

      if (action === "download") {
        compactDoc.save(outputFileName);
      } else {
        const opened = showPdfPrintPreview(compactDoc, {
          previewWindow: pendingPrintWindow,
          onPopupBlocked: () => {
            compactDoc.save(outputFileName);
            showToast(
              "Popup blocked. PDF downloaded; open it to print.",
              "warning",
            );
          },
        });
        if (opened) previewAttached = true;
      }
      return;
    }

    const invoiceTitleInput = window.prompt("Enter bill title", "TAX INVOICE");
    const invoiceTitle = toMandatoryText(
      invoiceTitleInput,
      "TAX INVOICE",
    ).toUpperCase();

    const doc = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
    });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 6;
    const contentWidth = pageWidth - margin * 2;
    const blue = [0, 0, 190];
    const headerFill = [203, 239, 243];
    const { startY: headerEndY, drawPageBorder } = drawGstInvoiceHeader(doc, {
      margin,
      contentWidth,
      pageHeight,
      blue,
      headerFill,
      invoiceTitle,
      firm: {
        name: firmName,
        address: firmAddress,
        phone: firmPhone,
        email: firmEmail,
        gstin: firmGstin,
      },
      details: {
        billNo,
        financialYear,
        invoiceDate,
        transport: toMandatoryText(transport?.name || contact?.transport),
        vehicleNo: toMandatoryText(
          billData?.vehicle_number ||
            billData?.vehicle_no ||
            billData?.vehicleNumber,
        ),
        placeOfSupply: receiverCity,
      },
      receiver: {
        name: receiverName,
        address: receiverAddress,
        city: receiverCity,
        pin: receiverPin,
        phone: receiverPhone,
        gstin: receiverGstin,
        pan: receiverPan,
        state: receiverState,
        stateCode: receiverStateCode,
      },
      consignee: {
        name: consigneeName,
        address: consigneeAddress,
        city: consigneeCity,
        pin: consigneePin,
        gstin: consigneeGstin,
        pan: consigneePan,
        state: consigneeState,
        stateCode: consigneeStateCode,
      },
      isGstBill,
      orderNo: toMandatoryText(challanNos),
      brokerName: toMandatoryText(
        billData?.broker_name ||
          billData?.agent_name ||
          billData?.agent_id?.name ||
          contact?.agent_id?.name,
      ),
    });
    let cursorY = headerEndY;

    const cellPad = 0.6;
    const fs = hideDiscountColumns ? 8 : 7;
    const headFs = hideDiscountColumns ? 8.2 : 7.2;
    const headPad = 1.5;

    // COL_W sum = 198mm
    const COL_W =
      hideDiscountColumns ?
        [8, 66, 14, 10, 14, 14, 15, 15, 11, 15, 16]
      : [7, 42, 14, 10, 14, 9, 9, 10, 10, 10, 14, 10, 14, 9, 16];

    const headers =
      hideDiscountColumns ?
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
        ]
      : [
          "Sr.",
          "Item Description",
          "HSN",
          "Qty.",
          "Rate",
          "D1%",
          "D2%",
          "I1",
          "I2",
          "D3RS",
          "Net Rate",
          "Taxable",
          "Tax%",
          "TaxAmt",
          "Amount",
        ];

    const fallbackRow =
      hideDiscountColumns ?
        ["1", "--", "--", "0", "0", "0", "0", "0", "0", "0", "0"]
      : [
          "1",
          "--",
          "--",
          "0",
          "0",
          "0",
          "0",
          "0",
          "0",
          "0",
          "0",
          "0",
          "0",
          "0",
          "0",
        ];

    const colStyles = {};
    COL_W.forEach((w, idx) => {
      colStyles[idx] = {
        cellWidth: w,
        halign:
          idx === 0 ? "center"
          : idx === 1 || idx === 2 ? "left"
          : "right",
      };
    });

    const tableOptions = {
      head: [headers],
      body: itemRows.length ? itemRows : [fallbackRow],
      startY: cursorY,
      margin: { left: margin, right: margin },
      tableWidth: contentWidth,
      theme: "grid",
      styles: {
        font: "times",
        fontSize: fs,
        lineColor: [0, 0, 0],
        lineWidth: 0.25,
        minCellHeight: 4.5,
        cellPadding: { top: cellPad, right: 1.2, bottom: cellPad, left: 1.2 },
      },
      headStyles: {
        fillColor: headerFill,
        textColor: blue,
        fontStyle: "bold",
        fontSize: headFs,
        halign: "center",
        valign: "middle",
        cellPadding: { top: headPad, right: 1.2, bottom: headPad, left: 1.2 },
      },
      showHead: "everyPage",
      columnStyles: colStyles,
      didDrawPage: () => drawPageBorder(),
    };

    const tableColumnWidths = COL_W;
    const columnRightEdges = [];
    let runningX = margin;
    tableColumnWidths.forEach((width) => {
      runningX += width;
      columnRightEdges.push(runningX);
    });

    const summaryLayout = measureGstInvoiceSummary(doc, {
      contentWidth,
      amountInWords,
      isGstBill,
      isInterState,
      transportCharge,
    });

    const summaryY = drawInvoiceTable(
      doc,
      tableOptions,
      summaryLayout.summaryHeight,
    );

    drawGstInvoiceSummary(doc, {
      margin,
      pageHeight,
      contentWidth,
      blue,
      headerFill,
      summaryY,
      layout: summaryLayout,
      tableColumnWidths,
      columnRightEdges,
      hideDiscountColumns,
      totals: {
        qty: totalQty,
        beforeTax: totalBeforeTax,
        tax: taxTotal,
        tableNet: String(formatAmount(netTotal)),
        finalNet: String(formatAmount(netTotal)),
      },
      bank: {
        name: bankName,
        accountNo: bankAccountNo,
        pan: firmPan,
      },
      taxBreakdown: {
        sgst: sgstAmount,
        cgst: cgstAmount,
        igst: igstAmount,
      },
      isGstBill,
      isInterState,
      transportCharge,
      partyContact: contact,
      ledgerBalance,
      lastPaymentDate,
      lastPaymentAmount,
      firmName,
      signatureImage,
      formatAmount,
    });

    if (action === "download") {
      doc.save(outputFileName);
    } else {
      const opened = showPdfPrintPreview(doc, {
        previewWindow: pendingPrintWindow,
        onPopupBlocked: () => {
          doc.save(outputFileName);
          showToast(
            "Popup blocked. PDF downloaded; open it to print.",
            "warning",
          );
        },
      });
      if (opened) previewAttached = true;
    }
  } catch (error) {
    console.error("Failed to generate PDF:", error);
    showToast("Failed to generate PDF", "error");
  } finally {
    if (
      pendingPrintWindow &&
      !previewAttached &&
      !pendingPrintWindow.closed
    ) {
      pendingPrintWindow.close();
    }
    setActiveBillPdfAction(null);
  }
};

  const columns = [
    {
      key: "billNo",
      label: "Bill No",
      render: (value, row) => (
        <span
          className={`text-xs sm:text-sm ${
            row?.skipStockCalculation ? "font-bold" : "font-medium"
          }`}
        >
          {value}
        </span>
      ),
    },
    {
      key: "date",
      label: "Date",
      render: (value) => (
        <span className="text-xs sm:text-sm">{formatDate(value)}</span>
      ),
    },
    {
      key: "party",
      label: "Party",
      render: (value) => (
        <span className="text-xs sm:text-sm truncate">{value}</span>
      ),
    },
    {
      key: "amount",
      label: "Amount",
      render: (value) => (
        <span className="text-xs sm:text-sm">
          ₹{Math.round(Number(value) || 0).toLocaleString()}
        </span>
      ),
    },
    {
      key: "settlementDiscount",
      label: "Settlement Discount",
      render: (value) => (
        <span className="text-xs sm:text-sm">
          ₹{Math.round(Number(value) || 0).toLocaleString()}
        </span>
      ),
    },
    {
      key: "linkedChallans",
      label: "Linked Challans",
      render: (value) => (
        <div className="flex items-center gap-1">
          <FaLink className="text-gray-400 text-xs" />
          <span className="text-xs sm:text-sm">{value.length} challan(s)</span>
        </div>
      ),
    },
  ];

  const actions = [
    {
      label: (
        <span className="inline-flex items-center gap-1">
          <FaShoppingCart size={10} className="sm:size-3 md:size-4" />
          <span>Sell</span>
        </span>
      ),
      show: isPurchaseBill,
      onClick: openPurchaseBillAsSale,
      className:
        "bg-emerald-600 text-white hover:bg-emerald-700 p-1 sm:p-1.5 md:p-2 text-xs",
    },
    {
      label: <FaEdit size={10} className="sm:size-3 md:size-4" />,
      onClick: (bill) => navigate(`/transactions/bills/edit/${bill.id}`),
      className:
        "bg-blue-600 text-white hover:bg-blue-700 p-1 sm:p-1.5 md:p-2 text-xs",
    },
    {
      label: <FaTrash size={10} className="sm:size-3 md:size-4" />,
      onClick: (bill) => setDeleteDialog({ isOpen: true, bill }),
      className:
        "bg-red-600 text-white hover:bg-red-700 p-1 sm:p-1.5 md:p-2 text-xs",
    },
    {
      label: (bill) =>
        downloadingBillId === bill?.id ? (
          <FaSpinner size={10} className="sm:size-3 md:size-4 animate-spin" />
        ) : (
          <FaDownload size={10} className="sm:size-3 md:size-4" />
        ),
      onClick: (bill) => generateBillPDF(bill, "download"),
      disabled: (bill) => activeBillPdfAction?.id === bill?.id,
      title: (bill) =>
        downloadingBillId === bill?.id ? "Downloading..." : "Download PDF",
      className:
        "bg-green-600 text-white hover:bg-green-700 p-1 sm:p-1.5 md:p-2 text-xs flex items-center justify-center disabled:opacity-60",
    },
    {
      label: (bill) =>
        printingBillId === bill?.id ? (
          <FaSpinner size={10} className="sm:size-3 md:size-4 animate-spin" />
        ) : (
          <FaPrint size={10} className="sm:size-3 md:size-4" />
        ),
      onClick: (bill) => generateBillPDF(bill, "print"),
      disabled: (bill) => activeBillPdfAction?.id === bill?.id,
      title: (bill) =>
        printingBillId === bill?.id ? "Preparing print..." : "Print Bill",
      className:
        "bg-cyan-600 text-white hover:bg-cyan-700 p-1 sm:p-1.5 md:p-2 text-xs flex items-center justify-center disabled:opacity-60",
    },
  ];

  // Apply filters
  const filteredBills = bills.filter((bill) => {
    const defaultDateFrom = getFinancialYearStartDate();
    const defaultDateTo = getTodayDate();
    const billFinancialYearId = getEntityId(bill?.raw?.financial_year_id);
    const isDefaultFinancialYearRange =
      selectedFinancialYearId &&
      billFinancialYearId &&
      String(billFinancialYearId) === String(selectedFinancialYearId) &&
      filters.dateFrom === defaultDateFrom &&
      filters.dateTo === defaultDateTo;

    if (filters.contactType !== "all") {
      const rawContactType = String(
        bill?.raw?.contact_type ||
          bill?.raw?.contactType ||
          bill?.raw?.contact_id?.type ||
          "",
      ).toLowerCase();
      const effectiveContactType =
        rawContactType === "party" || rawContactType === "supplier" ?
          rawContactType
        : isPurchaseBill(bill) ?
          "supplier"
        : "party";
      if (effectiveContactType !== filters.contactType) return false;
    }
    if (!isDefaultFinancialYearRange) {
      if (filters.dateFrom && new Date(bill.date) < new Date(filters.dateFrom))
        return false;
      if (filters.dateTo) {
        const toDate = new Date(filters.dateTo);
        toDate.setHours(23, 59, 59, 999);
        if (new Date(bill.date) > toDate) return false;
      }
    }
    return true;
  });

  const currentBillScanStep =
    BILL_SCAN_PROGRESS_STEPS.find(
      (step) => step.id === billScanProgress.currentStageId,
    ) || BILL_SCAN_PROGRESS_STEPS[0];
  const currentBillScanStepIndex = BILL_SCAN_PROGRESS_STEPS.findIndex(
    (step) => step.id === currentBillScanStep.id,
  );
  const completedBillScanSteps = new Set(
    billScanProgress.completedStageIds || [],
  );
  const uploadProgressUnits =
    (
      currentBillScanStep.id === "uploading_images" &&
      !completedBillScanSteps.has("uploading_images")
    ) ?
      billScanProgress.uploadRatio
    : 0;
  const billScanProgressPercent = Math.round(
    ((completedBillScanSteps.size + uploadProgressUnits) /
      BILL_SCAN_PROGRESS_STEPS.length) *
      100,
  );

  const summaryMetrics = useMemo(() => {
    const today = new Date();
    const currentYear = today.getFullYear();
    const currentMonth = today.getMonth(); // 0 to 11
    const monthNames = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];
    const currentMonthName = `${monthNames[currentMonth]} ${currentYear}`;

    const isCurrentMonthBill = (bill) => {
      const dateVal = bill.date || bill.createdAt;
      if (!dateVal) return false;
      const d = new Date(dateVal);
      if (Number.isNaN(d.getTime())) return false;
      return d.getFullYear() === currentYear && d.getMonth() === currentMonth;
    };

    const currentMonthBillsList = bills.filter(isCurrentMonthBill);

    const currentMonthBillsCount = currentMonthBillsList.length;
    const currentMonthTotalAmount = currentMonthBillsList.reduce(
      (sum, b) => sum + (Number(b.amount) || 0),
      0,
    );
    const currentMonthSaleAmount = currentMonthBillsList
      .filter((b) => String(b.raw?.contact_type || "").toLowerCase() === "party")
      .reduce((sum, b) => sum + (Number(b.amount) || 0), 0);
    const currentMonthPurchaseAmount = currentMonthBillsList
      .filter((b) => String(b.raw?.contact_type || "").toLowerCase() === "supplier")
      .reduce((sum, b) => sum + (Number(b.amount) || 0), 0);

    const overallBillsCount = filteredBills.length;
    const overallTotalAmount = filteredBills.reduce(
      (sum, b) => sum + (Number(b.amount) || 0),
      0,
    );
    const overallSaleAmount = filteredBills
      .filter((b) => String(b.raw?.contact_type || "").toLowerCase() === "party")
      .reduce((sum, b) => sum + (Number(b.amount) || 0), 0);
    const overallPurchaseAmount = filteredBills
      .filter((b) => String(b.raw?.contact_type || "").toLowerCase() === "supplier")
      .reduce((sum, b) => sum + (Number(b.amount) || 0), 0);

    return {
      currentMonthName,
      currentMonth: {
        totalBills: currentMonthBillsCount,
        totalAmount: currentMonthTotalAmount,
        saleAmount: currentMonthSaleAmount,
        purchaseAmount: currentMonthPurchaseAmount,
      },
      overall: {
        totalBills: overallBillsCount,
        totalAmount: overallTotalAmount,
        saleAmount: overallSaleAmount,
        purchaseAmount: overallPurchaseAmount,
      },
    };
  }, [bills, filteredBills]);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-0">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900">
            Bill List
          </h1>
          <p className="text-gray-600 text-xs sm:text-sm">
            View and manage final bills
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            onClick={handleOpenUploadModal}
            variant="outline"
            className="flex items-center gap-2 text-xs sm:text-sm w-full sm:w-auto justify-center sm:justify-start"
          >
            <FaCamera className="text-sm sm:text-base" />
            Upload Bill
          </Button>
          <Button
            onClick={() => navigate("/transactions/bills/create")}
            className="flex items-center gap-2 text-xs sm:text-sm w-full sm:w-auto justify-center sm:justify-start"
          >
            <FaPlus className="text-sm sm:text-base" />
            Create Bill
          </Button>
        </div>
      </div>

      {/* Collapsible Summary Metrics (Default: Closed for Privacy) */}
      <div className="bg-white border border-gray-200 rounded-lg shadow-sm overflow-hidden">
        <div
          onClick={() => setShowSummaryMetrics((prev) => !prev)}
          className="flex items-center justify-between p-3 sm:p-3.5 bg-gray-50/90 hover:bg-gray-100/90 cursor-pointer select-none transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-100 text-xs flex-shrink-0">
              <FaChartBar />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-bold text-gray-800">
                  {summaryScope === "current_month"
                    ? `Current Month Summary (${summaryMetrics.currentMonthName})`
                    : "Filtered Period Summary"}
                </span>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                  {summaryScope === "current_month" ? "Current Month" : "Total Range"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {showSummaryMetrics && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="hidden sm:flex items-center bg-white border border-gray-300 rounded-md p-0.5 text-xs shadow-inner"
              >
                <button
                  type="button"
                  onClick={() => setSummaryScope("current_month")}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    summaryScope === "current_month"
                      ? "bg-blue-600 text-white shadow-sm font-semibold"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  Current Month
                </button>
                <button
                  type="button"
                  onClick={() => setSummaryScope("all_filtered")}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    summaryScope === "all_filtered"
                      ? "bg-blue-600 text-white shadow-sm font-semibold"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  All Filtered
                </button>
              </div>
            )}

            <button
              type="button"
              className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold rounded-md border border-gray-300 shadow-sm transition-colors"
            >
              {showSummaryMetrics ? (
                <>
                  <span>Hide</span>
                  <FaChevronUp className="text-gray-500 text-[11px]" />
                </>
              ) : (
                <>
                  <span>Show Metrics</span>
                  <FaChevronDown className="text-gray-500 text-[11px]" />
                </>
              )}
            </button>
          </div>
        </div>

        {/* Expanded Metric Cards */}
        {showSummaryMetrics && (
          <div className="p-3 sm:p-4 bg-white border-t border-gray-200">
            {/* Mobile Scope Selector */}
            <div className="flex sm:hidden items-center justify-center bg-gray-100 border border-gray-200 rounded-md p-1 mb-3 text-xs">
              <button
                type="button"
                onClick={() => setSummaryScope("current_month")}
                className={`flex-1 py-1 rounded text-xs font-medium transition-colors text-center ${
                  summaryScope === "current_month"
                    ? "bg-blue-600 text-white font-semibold"
                    : "text-gray-600"
                }`}
              >
                Current Month
              </button>
              <button
                type="button"
                onClick={() => setSummaryScope("all_filtered")}
                className={`flex-1 py-1 rounded text-xs font-medium transition-colors text-center ${
                  summaryScope === "all_filtered"
                    ? "bg-blue-600 text-white font-semibold"
                    : "text-gray-600"
                }`}
              >
                All Filtered
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {/* Total Bills Card */}
              <div className="bg-blue-50/80 p-3 sm:p-4 rounded-lg border-l-4 border-l-blue-500 border border-blue-100 shadow-sm">
                <h3 className="text-xs sm:text-sm font-semibold text-blue-800 uppercase tracking-wider">
                  {summaryScope === "current_month"
                    ? "Month Bills"
                    : "Total Bills"}
                </h3>
                <p className="text-lg sm:text-xl md:text-2xl font-bold text-blue-900 mt-1">
                  {summaryScope === "current_month"
                    ? summaryMetrics.currentMonth.totalBills
                    : summaryMetrics.overall.totalBills}
                </p>
                <p className="text-[11px] text-blue-700 mt-0.5">
                  {summaryScope === "current_month"
                    ? `In ${summaryMetrics.currentMonthName}`
                    : "Across selected dates"}
                </p>
              </div>

              {/* Total Amount Card */}
              <div className="bg-green-50/80 p-3 sm:p-4 rounded-lg border-l-4 border-l-green-500 border border-green-100 shadow-sm">
                <h3 className="text-xs sm:text-sm font-semibold text-green-800 uppercase tracking-wider">
                  {summaryScope === "current_month"
                    ? "Month Total Amount"
                    : "Total Amount"}
                </h3>
                <p className="text-lg sm:text-xl md:text-2xl font-bold text-green-900 mt-1">
                  ₹
                  {Math.round(
                    summaryScope === "current_month"
                      ? summaryMetrics.currentMonth.totalAmount
                      : summaryMetrics.overall.totalAmount,
                  ).toLocaleString()}
                </p>
                <p className="text-[11px] text-green-700 mt-0.5">
                  Combined Sales + Purchases
                </p>
              </div>

              {/* Current Month Sale Amount Card */}
              <div className="bg-emerald-50/80 p-3 sm:p-4 rounded-lg border-l-4 border-l-emerald-600 border border-emerald-100 shadow-sm">
                <h3 className="text-xs sm:text-sm font-semibold text-emerald-800 uppercase tracking-wider">
                  {summaryScope === "current_month"
                    ? "Current Month Sale"
                    : "Total Sale Amount"}
                </h3>
                <p className="text-lg sm:text-xl md:text-2xl font-bold text-emerald-900 mt-1">
                  ₹
                  {Math.round(
                    summaryScope === "current_month"
                      ? summaryMetrics.currentMonth.saleAmount
                      : summaryMetrics.overall.saleAmount,
                  ).toLocaleString()}
                </p>
                <p className="text-[11px] text-emerald-700 mt-0.5">
                  {summaryScope === "current_month"
                    ? `${summaryMetrics.currentMonthName} Party Bills`
                    : "Party Invoices"}
                </p>
              </div>

              {/* Current Month Purchase Amount Card */}
              <div className="bg-amber-50/80 p-3 sm:p-4 rounded-lg border-l-4 border-l-amber-500 border border-amber-100 shadow-sm">
                <h3 className="text-xs sm:text-sm font-semibold text-amber-800 uppercase tracking-wider">
                  {summaryScope === "current_month"
                    ? "Current Month Purchase"
                    : "Total Purchase Amount"}
                </h3>
                <p className="text-lg sm:text-xl md:text-2xl font-bold text-amber-900 mt-1">
                  ₹
                  {Math.round(
                    summaryScope === "current_month"
                      ? summaryMetrics.currentMonth.purchaseAmount
                      : summaryMetrics.overall.purchaseAmount,
                  ).toLocaleString()}
                </p>
                <p className="text-[11px] text-amber-700 mt-0.5">
                  {summaryScope === "current_month"
                    ? `${summaryMetrics.currentMonthName} Supplier Bills`
                    : "Supplier Invoices"}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white p-3 sm:p-4 rounded-lg border">
        <div className="flex items-center gap-2 mb-3 sm:mb-4">
          <FaFilter className="text-gray-500 text-sm sm:text-base" />
          <h3 className="font-medium text-gray-900 text-sm sm:text-base">
            Filters
          </h3>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <select
            value={filters.contactType}
            onChange={(e) =>
              setFilters((prev) => ({ ...prev, contactType: e.target.value }))
            }
            className="px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-xs sm:text-sm"
          >
            <option value="all">All Contact Types</option>
            <option value="party">Party</option>
            <option value="supplier">Supplier</option>
          </select>
          <Input
            type="date"
            calendarButton
            value={filters.dateFrom}
            onChange={(val) => {
              setFilters((prev) => ({
                ...prev,
                dateFrom: val,
              }));
            }}
            placeholder="dd/mm/yyyy"
            title="From Date"
          />
          <Input
            type="date"
            calendarButton
            value={filters.dateTo}
            onChange={(val) => {
              setFilters((prev) => ({
                ...prev,
                dateTo: val,
              }));
            }}
            placeholder="dd/mm/yyyy"
            title="To Date"
          />
          <Button
            variant="outline"
            onClick={() =>
              setFilters({
                dateFrom: getFinancialYearStartDate(),
                dateTo: getTodayDate(),
                party: "",
                contactType: "all",
              })
            }
            className="text-xs sm:text-sm py-1.5 sm:py-2"
          >
            Clear
          </Button>
        </div>
      </div>

      {/* Bills Table */}
      <div className="overflow-x-auto -mx-2 px-2 sm:mx-0 sm:px-0">
        <DataTable
          loading={loading}
          columns={columns}
          data={filteredBills}
          actions={actions}
          searchable={true}
          sortable={true}
          pagination={true}
          className="text-xs sm:text-sm"
          minWidth="700px"
        />
      </div>

      {/* View Bill Modal */}
      <Modal
        isOpen={isViewModalOpen}
        onClose={() => setIsViewModalOpen(false)}
        title={`Bill Details - ${selectedBill?.billNo}`}
        size="lg"
      >
        {selectedBill && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  Bill No
                </label>
                <p className="text-gray-900 font-medium">
                  {selectedBill.billNo}
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  Date
                </label>
                <p className="text-gray-900">{formatDate(selectedBill.date)}</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  Party
                </label>
                <p className="text-gray-900">{selectedBill.party}</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  Amount
                </label>
                <p className="text-gray-900 font-bold">
                  ₹
                  {Math.round(
                    Number(selectedBill.amount) || 0,
                  ).toLocaleString()}
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  Settlement Discount
                </label>
                <p className="text-gray-900 font-bold">
                  ₹
                  {Math.round(
                    Number(selectedBill.settlementDiscount) || 0,
                  ).toLocaleString()}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Linked Challans
              </label>
              <div className="bg-gray-50 p-3 rounded-lg">
                <div className="flex flex-wrap gap-2">
                  {selectedBill.linkedChallans.map((challan, index) => (
                    <span
                      key={index}
                      className="px-2 py-1 bg-blue-100 text-blue-800 text-xs rounded"
                    >
                      {challan}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-4">
              <Button className="flex items-center gap-2">
                <FaFileInvoiceDollar />
                Print Bill
              </Button>
              <Button
                variant="outline"
                onClick={() => setIsViewModalOpen(false)}
              >
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Bill Modal */}
      <Modal
        isOpen={editDialog.isOpen}
        onClose={closeEditDialog}
        title={`Edit Bill${editDialog.bill?.billNo ? ` - ${editDialog.bill.billNo}` : ""}`}
        size="lg"
      >
        <div className="space-y-4">
          {Number(editDialog.bill?.raw?.paid_amount || 0) > 0 && (
            <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
              Payment already recorded on this bill. Only Bill Number can be
              updated.
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Date
              </label>
              <input
                type="text"
                placeholder="dd/mm/yy"
                disabled={Number(editDialog.bill?.raw?.paid_amount || 0) > 0}
                value={editForm.date}
                onChange={(e) => {
                  const value = e.target.value;
                  const filtered = value.replace(/[^0-9/]/g, "");
                  let formatted = filtered;
                  if (filtered.length >= 2 && !filtered.includes("/")) {
                    formatted = filtered.slice(0, 2) + "/" + filtered.slice(2);
                  }
                  if (
                    filtered.length >= 5 &&
                    filtered.split("/").length === 2
                  ) {
                    const parts = filtered.split("/");
                    formatted =
                      parts[0] +
                      "/" +
                      parts[1].slice(0, 2) +
                      "/" +
                      parts[1].slice(2);
                  }
                  if (formatted.length <= 8) {
                    setEditForm((prev) => ({ ...prev, date: formatted }));
                  }
                }}
                className="w-full px-3 py-2 border rounded-md text-sm disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Bill Number
              </label>
              <Input
                value={editForm.billNumber}
                onChange={(value) =>
                  setEditForm((prev) => ({
                    ...prev,
                    billNumber: value,
                  }))
                }
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Transport
              </label>
              <Select
                value={editForm.transportId}
                onChange={(value) => {
                  const selectedTransport = transports.find((transport) => {
                    const id = transport?._id || transport?.id;
                    return id === value;
                  });
                  const charge =
                    selectedTransport?.transport_charge ??
                    selectedTransport?.charge ??
                    selectedTransport?.transportCharge;
                  setEditForm((prev) => ({
                    ...prev,
                    transportId: value,
                    transportCharge:
                      charge === 0 || charge ?
                        String(charge)
                      : prev.transportCharge,
                  }));
                }}
                disabled={
                  isLoadingTransports ||
                  Number(editDialog.bill?.raw?.paid_amount || 0) > 0
                }
              >
                <option value="">No Transport</option>
                {transports.map((transport) => {
                  const id = transport?._id || transport?.id;
                  if (!id) return null;
                  const label =
                    transport?.name ||
                    transport?.transport_name ||
                    transport?.transportName ||
                    "Transport";
                  return (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  );
                })}
              </Select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Transport Charge
              </label>
              <Input
                type="number"
                min="0"
                step="0.01"
                disabled={Number(editDialog.bill?.raw?.paid_amount || 0) > 0}
                value={editForm.transportCharge}
                onChange={(value) =>
                  setEditForm((prev) => ({
                    ...prev,
                    transportCharge: value,
                  }))
                }
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Customer Name
              </label>
              <Input
                disabled={Number(editDialog.bill?.raw?.paid_amount || 0) > 0}
                value={editForm.customerName}
                onChange={(value) =>
                  setEditForm((prev) => ({
                    ...prev,
                    customerName: value,
                  }))
                }
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Vehicle Number
              </label>
              <Input
                disabled={Number(editDialog.bill?.raw?.paid_amount || 0) > 0}
                value={editForm.vehicleNumber}
                onChange={(value) =>
                  setEditForm((prev) => ({
                    ...prev,
                    vehicleNumber: value,
                  }))
                }
              />
            </div>
          </div>
          <div className="flex gap-3 pt-4">
            <Button onClick={saveEdit} disabled={isSavingEdit}>
              Save Changes
            </Button>
            <Button variant="outline" onClick={closeEditDialog}>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      {/* Upload Bill Modal */}
      {isUploadModalOpen &&
        createPortal(
          <div className="fixed left-0 top-0 z-[9999] flex h-screen w-screen items-center justify-center bg-black/50 p-4">
            <div className="relative w-full max-w-3xl overflow-hidden rounded-xl bg-white shadow-2xl">
              <div className="flex items-center justify-between px-5 py-4 border-b">
                <div>
                  <h2 className="text-base font-semibold text-gray-900">
                    Upload Bill
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Upload bill images or PDF documents for automatic data
                    extraction.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (isUploading) return;
                    setIsUploadModalOpen(false);
                    resetBillUpload();
                  }}
                  disabled={isUploading}
                  className="text-gray-400 hover:text-gray-600 disabled:cursor-not-allowed disabled:opacity-50 text-xl leading-none"
                >
                  ×
                </button>
              </div>

              <div className="p-5 space-y-4">
                {/* Drop zone */}
                <div
                  onClick={() => {
                    if (!isUploading) uploadInputRef.current?.click();
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (isUploading) return;
                    handleBillImageFiles(e.dataTransfer.files, {
                      append: uploadFiles.length > 0,
                    });
                  }}
                  className={`border-2 border-dashed border-gray-300 rounded-lg p-8 text-center transition-colors ${
                    isUploading ?
                      "cursor-not-allowed opacity-90"
                    : "cursor-pointer hover:border-blue-400 hover:bg-blue-50"
                  }`}
                >
                  <input
                    ref={uploadInputRef}
                    type="file"
                    accept={BILL_SCAN_ACCEPT}
                    multiple
                    disabled={isUploading}
                    className="hidden"
                    onChange={(e) => {
                      handleBillImageFiles(e.target.files, {
                        append: uploadFiles.length > 0,
                      });
                      e.target.value = "";
                    }}
                  />
                  {uploadFiles.length > 0 ?
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {uploadPreviews.map((previewUrl, index) => (
                          <div key={previewUrl} className="relative">
                            {isPdfBillScanFile(uploadFiles[index]) ?
                              <div className="flex h-24 w-full flex-col items-center justify-center rounded border bg-white px-2 text-center">
                                <FaFileInvoiceDollar className="mb-1 text-xl text-red-600" />
                                <span className="max-w-full truncate text-xs font-medium text-gray-700">
                                  {uploadFiles[index]?.name || "Bill PDF"}
                                </span>
                                <span className="text-[10px] uppercase text-gray-400">
                                  PDF
                                </span>
                              </div>
                            : <img
                                src={previewUrl}
                                alt={`Bill file ${index + 1}`}
                                className="h-24 w-full rounded border object-contain bg-white"
                              />
                            }
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                if (isUploading) return;
                                removeBillImage(index);
                              }}
                              disabled={isUploading}
                              className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white shadow hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                              aria-label={`Remove bill file ${index + 1}`}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                      <p className="text-sm font-medium text-gray-800 truncate">
                        {uploadFiles.length} bill file
                        {uploadFiles.length === 1 ? "" : "s"} selected
                      </p>
                      <p className="text-xs text-gray-400">
                        Drag more files here or use Add File below.
                      </p>
                      <div className="pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            if (isUploading) return;
                            uploadInputRef.current?.click();
                          }}
                          disabled={isUploading}
                        >
                          Add File
                        </Button>
                      </div>
                    </div>
                  : <div className="space-y-2">
                      <div className="text-4xl">📁</div>
                      <p className="text-sm font-medium text-gray-700">
                        Click Add File or drag & drop
                      </p>
                      <p className="text-xs text-gray-400">
                        Select one or more bill images or PDF documents.
                      </p>
                      <div className="pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            if (isUploading) return;
                            uploadInputRef.current?.click();
                          }}
                          disabled={isUploading}
                        >
                          Add File
                        </Button>
                      </div>
                    </div>
                  }
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-blue-100 bg-blue-50 px-3 py-3">
                  <FaFileInvoiceDollar className="mt-0.5 flex-shrink-0 text-blue-600" />
                  <p className="text-xs leading-5 text-blue-900">
                    <span className="font-semibold">
                      Automated bill extraction
                    </span>{" "}
                    reviews every selected file, structures item details, and
                    prepares the bill form for your verification.
                  </p>
                </div>
              </div>

              {billScanProgress.isActive ?
                <div className="border-t bg-gray-50 p-5">
                  <div className="rounded-xl border border-blue-100 bg-white px-5 py-5 shadow-sm">
                    <div className="flex items-center gap-4">
                      <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-full bg-blue-50">
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          width="32"
                          height="32"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#2563eb"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                        </svg>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-base font-semibold text-blue-700">
                          Step {currentBillScanStepIndex + 1} of{" "}
                          {BILL_SCAN_PROGRESS_STEPS.length}
                        </p>
                        <p className="mt-1 text-lg font-semibold text-gray-900">
                          {currentBillScanStep.label}
                        </p>
                        <p className="mt-1 text-sm text-gray-600">
                          {currentBillScanStep.description}
                        </p>
                      </div>
                      <span className="flex-shrink-0 text-xl font-semibold text-gray-700">
                        {billScanProgressPercent}%
                      </span>
                    </div>
                    <div className="mt-5 h-2.5 w-full overflow-hidden rounded-full bg-gray-200">
                      <div
                        className="relative h-full overflow-hidden rounded-full bg-blue-600 transition-all duration-500"
                        style={{ width: `${billScanProgressPercent}%` }}
                      >
                        <span className="bill-scan-progress-shimmer absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/40 to-transparent" />
                      </div>
                    </div>
                  </div>
                </div>
              : <div className="flex justify-end gap-2 border-t bg-gray-50 px-5 py-4">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setIsUploadModalOpen(false);
                      resetBillUpload();
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={uploadFiles.length === 0}
                    onClick={processUploadedBillImages}
                  >
                    Process & Create Bill
                  </Button>
                </div>
              }
            </div>
          </div>,
          document.body,
        )}

      <DeleteConfirmDialog
        isOpen={deleteDialog.isOpen}
        onClose={() => setDeleteDialog({ isOpen: false, bill: null })}
        onConfirm={async () => {
          try {
            await api.delete(`/bills/${deleteDialog.bill.id}`);
            showToast("Bill deleted successfully", "success");
            setBills((prev) =>
              prev.filter((b) => b.id !== deleteDialog.bill.id),
            );
            setDeleteDialog({ isOpen: false, bill: null });
          } catch (error) {
            console.error(error);
            showToast(
              error?.response?.data?.message || "Failed to delete bill",
              "error",
            );
          }
        }}
        itemName={deleteDialog.bill?.billNo}
      />
    </div>
  );
};

export default BillList;
