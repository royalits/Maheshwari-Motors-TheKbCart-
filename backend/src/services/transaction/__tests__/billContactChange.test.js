import { describe, it, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Contact from "../../../models/master/contact.model.js";
import Bill from "../../../models/transaction/bill.model.js";
import Challan from "../../../models/transaction/challan.model.js";
import Return from "../../../models/transaction/return.model.js";
import Transaction from "../../../models/transaction/transaction.model.js";
import billService from "../bill.service.js";
import {
  checkBillSettlementLock,
  extractContactIdValue,
  validateBillContactChange,
} from "../billContactChange.helper.js";

const oid = () => new mongoose.Types.ObjectId();

const makeCleanBill = (overrides = {}) => ({
  _id: oid(),
  contact_id: oid(),
  contact_type: "party",
  paid_amount: 0,
  settlement_discount: 0,
  return_amount: 0,
  payment_entries: [],
  payment_status: "due",
  is_auto_bill: false,
  challan_ids: [oid()],
  ...overrides,
});

const stubLeanQuery = (value) => ({
  select: () => ({
    lean: async () => value,
  }),
});

describe("billContactChange.helper", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it("extractContactIdValue normalizes primitives and object shapes", () => {
    assert.equal(extractContactIdValue(undefined), "");
    assert.equal(extractContactIdValue(null), "");
    assert.equal(extractContactIdValue("  abc  "), "abc");
    assert.equal(extractContactIdValue({ _id: "123" }), "123");
    assert.equal(extractContactIdValue({ partyId: "456" }), "456");
  });

  it("checkBillSettlementLock detects any payment, discount, return, or settled status", () => {
    assert.equal(checkBillSettlementLock(makeCleanBill()), false);
    assert.equal(checkBillSettlementLock(makeCleanBill({ paid_amount: 1 })), true);
    assert.equal(
      checkBillSettlementLock(makeCleanBill({ settlement_discount: 10 })),
      true,
    );
    assert.equal(
      checkBillSettlementLock(makeCleanBill({ return_amount: 50 })),
      true,
    );
    assert.equal(
      checkBillSettlementLock(makeCleanBill({ payment_entries: [{ amount: 0 }] })),
      true,
    );
    assert.equal(
      checkBillSettlementLock(makeCleanBill({ payment_status: "paid" })),
      true,
    );
  });

  it("allows changing CASHBOOK sale bill to a Party contact when clean direct bill", async () => {
    const userId = oid();
    const cashbookId = oid();
    const fashionCafeId = oid();
    const challanId = oid();
    const bill = makeCleanBill({
      contact_id: cashbookId,
      contact_type: "party",
      challan_ids: [challanId],
    });

    mock.method(Challan, "findOne", () =>
      stubLeanQuery({
        _id: challanId,
        stock_context: "bill",
        challan_type: "sale",
        converted_to_bill: true,
        bill_id: bill._id,
      }),
    );
    mock.method(Return, "exists", async () => null);
    mock.method(Transaction, "exists", async () => null);
    mock.method(Contact, "findOne", () =>
      stubLeanQuery({
        _id: fashionCafeId,
        name: "FASHION CAFE",
        type: "party",
        due_days: 15,
      }),
    );

    const res = await validateBillContactChange({
      bill,
      existingContactId: cashbookId,
      incomingContactCandidate: String(fashionCafeId),
      incomingContactType: "party",
      userId,
    });

    assert.equal(res.changed, true);
    assert.equal(res.isPurchase, false);
    assert.equal(String(res.newContact._id), String(fashionCafeId));
    assert.equal(res.newContact.name, "FASHION CAFE");
  });

  it("allows switching Supplier bill between supplier and book contacts", async () => {
    const userId = oid();
    const oldSupplierId = oid();
    const newSupplierId = oid();
    const bill = makeCleanBill({
      contact_id: oldSupplierId,
      contact_type: "supplier",
    });

    mock.method(Challan, "findOne", () =>
      stubLeanQuery({
        _id: bill.challan_ids[0],
        stock_context: "bill",
        challan_type: "purchase",
      }),
    );
    mock.method(Return, "exists", async () => null);
    mock.method(Transaction, "exists", async () => null);
    mock.method(Contact, "findOne", () =>
      stubLeanQuery({
        _id: newSupplierId,
        name: "SUPPLIER B",
        type: "supplier",
        due_days: 30,
      }),
    );

    const res = await validateBillContactChange({
      bill,
      existingContactId: oldSupplierId,
      incomingContactCandidate: String(newSupplierId),
      incomingContactType: "supplier",
      userId,
    });

    assert.equal(res.changed, true);
    assert.equal(res.isPurchase, true);
  });

  it("rejects cross-side switch from Sale (party) bill to Supplier contact", async () => {
    const userId = oid();
    const cashbookId = oid();
    const supplierId = oid();
    const bill = makeCleanBill({
      contact_id: cashbookId,
      contact_type: "party",
    });

    mock.method(Challan, "findOne", () =>
      stubLeanQuery({ _id: bill.challan_ids[0], stock_context: "bill", challan_type: "sale" }),
    );
    mock.method(Return, "exists", async () => null);
    mock.method(Transaction, "exists", async () => null);
    mock.method(Contact, "findOne", () =>
      stubLeanQuery({ _id: supplierId, name: "SUPPLIER X", type: "supplier" }),
    );

    await assert.rejects(
      () =>
        validateBillContactChange({
          bill,
          existingContactId: cashbookId,
          incomingContactCandidate: String(supplierId),
          userId,
        }),
      /party or cash\/bank book/i,
    );
  });

  it("rejects contact change on bills converted from standalone challans", async () => {
    const userId = oid();
    const bill = makeCleanBill();
    const newPartyId = oid();

    mock.method(Challan, "findOne", () =>
      stubLeanQuery({
        _id: bill.challan_ids[0],
        stock_context: "challan",
        challan_type: "sale",
      }),
    );

    await assert.rejects(
      () =>
        validateBillContactChange({
          bill,
          existingContactId: bill.contact_id,
          incomingContactCandidate: String(newPartyId),
          userId,
        }),
      /standalone challans/i,
    );
  });

  it("rejects contact change when Return or Settlement Transaction exists", async () => {
    const userId = oid();
    const bill = makeCleanBill();
    const newPartyId = oid();

    mock.method(Challan, "findOne", () =>
      stubLeanQuery({ _id: bill.challan_ids[0], stock_context: "bill", challan_type: "sale" }),
    );
    mock.method(Return, "exists", async () => ({ _id: oid() }));
    mock.method(Transaction, "exists", async () => null);
    mock.method(Contact, "findOne", () =>
      stubLeanQuery({ _id: newPartyId, name: "PARTY 2", type: "party" }),
    );

    await assert.rejects(
      () =>
        validateBillContactChange({
          bill,
          existingContactId: bill.contact_id,
          incomingContactCandidate: String(newPartyId),
          userId,
        }),
      /return or settlement/i,
    );
  });

  it("rejects contact change when multi-challan or auto bill or paid", async () => {
    const userId = oid();
    const newPartyId = oid();

    await assert.rejects(
      () =>
        validateBillContactChange({
          bill: makeCleanBill({ paid_amount: 50 }),
          existingContactId: oid(),
          incomingContactCandidate: String(newPartyId),
          userId,
        }),
      /payment, settlement/i,
    );

    await assert.rejects(
      () =>
        validateBillContactChange({
          bill: makeCleanBill({ is_auto_bill: true }),
          existingContactId: oid(),
          incomingContactCandidate: String(newPartyId),
          userId,
        }),
      /auto-generated/i,
    );

    await assert.rejects(
      () =>
        validateBillContactChange({
          bill: makeCleanBill({ challan_ids: [oid(), oid()] }),
          existingContactId: oid(),
          incomingContactCandidate: String(newPartyId),
          userId,
        }),
      /multiple challans/i,
    );
  });

  it("updateBill allows changing only bill_no on a paid bill while blocking amount/date/contact changes", async () => {
    const userId = oid();
    const billId = oid();
    const contactId = oid();
    const fyId = oid();
    const paidBill = {
      _id: billId,
      bill_no: "000100",
      date: new Date("2026-12-01T00:00:00.000Z"),
      contact_id: contactId,
      contact_type: "party",
      amount: 1000,
      paid_amount: 500,
      transport_charge: 0,
      skip_stock_calculation: false,
      financial_year_id: fyId,
      is_gst: 1,
      user_id: userId,
    };

    mock.method(Bill, "findOne", async () => paidBill);
    mock.method(billService, "_billNoExists", async () => false);
    mock.method(Bill, "exists", async () => null);
    mock.method(billService, "_updateBillAndPopulate", async (_id, update) => ({
      ...paidBill,
      ...update,
      is_auto_bill: false,
      auto_bill_items: [],
    }));

    const updated = await billService.updateBill(billId, userId, 1, {
      bill_no: "INV-101",
    });
    assert.equal(updated.bill_no, "INV-101");

    await assert.rejects(
      () =>
        billService.updateBill(billId, userId, 1, {
          bill_no: "INV-101",
          amount: 1500,
        }),
      /Cannot edit bill amount after payment/i,
    );

    await assert.rejects(
      () =>
        billService.updateBill(billId, userId, 1, {
          bill_no: "INV-101",
          contact_id: oid(),
        }),
      /Cannot change contact after payment/i,
    );

    await assert.rejects(
      () =>
        billService.updateBill(billId, userId, 1, {
          bill_no: "INV-101",
          date: "2026-12-05",
        }),
      /Cannot edit bill date after payment/i,
    );
  });
});
