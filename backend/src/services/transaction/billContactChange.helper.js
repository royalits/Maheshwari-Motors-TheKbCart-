import mongoose from "mongoose";
import Contact from "../../models/master/contact.model.js";
import Challan from "../../models/transaction/challan.model.js";
import Return from "../../models/transaction/return.model.js";
import Transaction from "../../models/transaction/transaction.model.js";
import { ApiError } from "../../utils/index.js";

export function extractContactIdValue(candidate) {
  if (candidate === undefined || candidate === null || candidate === "") {
    return "";
  }
  if (typeof candidate === "object") {
    const raw =
      candidate._id ||
      candidate.id ||
      candidate.contact_id ||
      candidate.contactId ||
      candidate.party_id ||
      candidate.partyId ||
      "";
    return raw ? String(raw).trim() : "";
  }
  return String(candidate).trim();
}

export function resolveSideContactTypes(isPurchase) {
  return isPurchase ? ["supplier", "book"] : ["party", "book"];
}

export function checkBillSettlementLock(bill) {
  return (
    Number(bill?.paid_amount || 0) > 0 ||
    Number(bill?.settlement_discount || 0) > 0 ||
    Number(bill?.return_amount || 0) > 0 ||
    (Array.isArray(bill?.payment_entries) && bill.payment_entries.length > 0) ||
    Boolean(bill?.payment_status && bill.payment_status !== "due")
  );
}

/**
 * Validates whether a bill's contact_id can be safely reassigned.
 * Allows same-side reassignment (Party/Book <-> Party/Book, Supplier/Book <-> Supplier/Book)
 * only on clean, unpaid, direct (stock_context === "bill") bills with no returns or settlements.
 */
export async function validateBillContactChange({
  bill,
  existingContactId,
  incomingContactCandidate,
  incomingContactType,
  challan = null,
  userId,
}) {
  const currentType = String(bill?.contact_type || "").toLowerCase();
  const isPurchase =
    currentType === "supplier" ||
    String(challan?.challan_type || "").toLowerCase() === "purchase";

  const normalizedIncomingType = incomingContactType
    ? String(incomingContactType).trim().toLowerCase()
    : "";
  if (normalizedIncomingType) {
    if (isPurchase && normalizedIncomingType === "party") {
      throw ApiError.badRequest(
        "Cannot change contact type between party and supplier",
      );
    }
    if (!isPurchase && normalizedIncomingType === "supplier") {
      throw ApiError.badRequest(
        "Cannot change contact type between party and supplier",
      );
    }
  }

  if (incomingContactCandidate === undefined) {
    return { changed: false, newContact: null, isPurchase };
  }

  if (incomingContactCandidate === null) {
    throw ApiError.badRequest("Invalid contact_id");
  }

  const normalizedIncomingId = extractContactIdValue(incomingContactCandidate);
  if (!normalizedIncomingId) {
    return { changed: false, newContact: null, isPurchase };
  }

  if (!mongoose.Types.ObjectId.isValid(normalizedIncomingId)) {
    throw ApiError.badRequest("Invalid contact_id");
  }

  const normalizedExistingId = extractContactIdValue(existingContactId);
  if (normalizedIncomingId === normalizedExistingId) {
    return { changed: false, newContact: null, isPurchase };
  }

  if (checkBillSettlementLock(bill)) {
    throw ApiError.badRequest(
      "Cannot change contact after payment, settlement, discount, or return has been recorded",
    );
  }

  if (bill?.is_auto_bill) {
    throw ApiError.badRequest(
      "Contact cannot be changed for auto-generated bills",
    );
  }

  const linkedChallanIds = (Array.isArray(bill?.challan_ids) ? bill.challan_ids : [])
    .map((entry) => extractContactIdValue(entry))
    .filter(Boolean);

  if (linkedChallanIds.length > 1) {
    throw ApiError.badRequest(
      "Contact cannot be changed for bills linked to multiple challans",
    );
  }

  let linkedChallan = challan;
  if (!linkedChallan && linkedChallanIds.length === 1) {
    linkedChallan = await Challan.findOne({
      _id: linkedChallanIds[0],
      user_id: userId,
    })
      .select("_id stock_context challan_type converted_to_bill bill_id")
      .lean();
  }

  if (linkedChallan && linkedChallan.stock_context !== "bill") {
    throw ApiError.badRequest(
      "Contact cannot be changed for bills converted from standalone challans",
    );
  }

  const [hasReturn, hasLinkedTxn, newContact] = await Promise.all([
    Return.exists({ bill_id: bill._id, user_id: userId }),
    Transaction.exists({
      user_id: userId,
      "settlement_summary.bill_ids": bill._id,
    }),
    Contact.findOne({
      _id: normalizedIncomingId,
      user_id: userId,
    })
      .select("_id name type due_days")
      .lean(),
  ]);

  if (hasReturn || hasLinkedTxn) {
    throw ApiError.badRequest(
      "Cannot change contact because a return or settlement transaction is linked to this bill",
    );
  }

  if (!newContact) {
    throw ApiError.badRequest("Selected contact not found");
  }

  const allowedTypes = resolveSideContactTypes(isPurchase);
  if (!allowedTypes.includes(String(newContact.type || "").toLowerCase())) {
    throw ApiError.badRequest(
      isPurchase
        ? "Purchase bill contact can only be changed to another supplier or cash/bank book"
        : "Sale bill contact can only be changed to another party or cash/bank book",
    );
  }

  return { changed: true, newContact, isPurchase };
}
