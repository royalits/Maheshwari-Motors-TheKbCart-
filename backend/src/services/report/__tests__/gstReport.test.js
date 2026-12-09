import { describe, it, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import reportService from "../report.service.js";
import User from "../../../models/auth/user.model.js";
import Challan from "../../../models/transaction/challan.model.js";
import Bill from "../../../models/transaction/bill.model.js";
import Return from "../../../models/transaction/return.model.js";
import Contact from "../../../models/master/contact.model.js";
import Item from "../../../models/master/item.model.js";
import Brand from "../../../models/master/brand.model.js";
import Hsn from "../../../models/master/hsn.model.js";

const oid = () => new mongoose.Types.ObjectId();

const stubQueryChain = (docs) => {
  const chain = {
    populate: () => chain,
    sort: () => chain,
    select: () => chain,
    lean: async () => docs,
  };
  return chain;
};

describe("ReportService.getGstReport", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it("shows only final bills while retaining legacy bill-to-challan links", async () => {
    const userId = oid();
    const linkedBillId = oid();
    const linkedChallanId = oid();
    const legacyChallanId = oid();
    const orphanChallanId = oid();
    const legacyBillId = oid();
    const makeChallan = (_id, id, billId, taxableAmount) => ({
      _id,
      id,
      bill_id: billId,
      challan_no: String(id).padStart(6, "0"),
      challan_type: "sale",
      date: new Date("2026-11-17T00:00:00.000Z"),
      amount: taxableAmount * 1.18,
      contact_id: { name: "CASHBOOK", state: "Gujarat" },
      items: [{
        item_id: { item_name: "WIPER", hsn_id: { hsn_code: "8512" } },
        quantity: 1,
        rate: taxableAmount,
        taxable_amount: taxableAmount,
        gst_percent: 18,
        gst_amount: taxableAmount * 0.18,
      }],
    });

    mock.method(User, "findById", () => ({
      lean: async () => ({ _id: userId, gst_firm: { state: "Gujarat" } }),
    }));
    mock.method(Challan, "find", () => stubQueryChain([
      makeChallan(linkedChallanId, 101, linkedBillId, 100),
      makeChallan(orphanChallanId, 102, null, 100),
      makeChallan(legacyChallanId, 103, null, 200),
    ]));
    mock.method(Bill, "find", (filter) => {
      assert.equal(filter.is_gst, 1);
      return stubQueryChain([
        { _id: linkedBillId, bill_no: "000921", amount: 118, challan_ids: [linkedChallanId] },
        { _id: legacyBillId, bill_no: "000922", amount: 236, challan_ids: [legacyChallanId] },
      ]);
    });

    const result = await reportService.getGstReport(userId, { type: "sale" });

    assert.deepEqual(result.entries.map((entry) => entry.bill_no), ["000921", "000922"]);
    assert.deepEqual(result.entries.map((entry) => entry.vno), [101, 103]);
    assert.equal(result.totals.bill_amount, 354);
  });

  it("returns all 4 transaction types for type='all' and computes unique bill_amount across multi-item bills", async () => {
    const userId = oid();
    const saleBillId = oid();
    const purchaseBillId = oid();
    const saleChallanId = oid();
    const purchaseChallanId = oid();
    const saleReturnId = oid();

    mock.method(User, "findById", () => ({
      lean: async () => ({ _id: userId, gst_firm: { state: "Maharashtra" } }),
    }));

    mock.method(Challan, "find", () =>
      stubQueryChain([
        {
          _id: saleChallanId,
          id: 101,
          challan_no: "000101",
          challan_type: "sale",
          date: new Date("2026-12-01T00:00:00.000Z"),
          bill_id: saleBillId,
          amount: 500,
          contact_id: { name: "PARTY A", gstin: "27AAA", state: "Maharashtra" },
          items: [
            {
              item_id: { item_name: "Item 1", hsn_id: { hsn_code: "8708" } },
              quantity: 2,
              rate: 100,
              taxable_amount: 200,
              gst_percent: 18,
              gst_amount: 36,
            },
            {
              item_id: { item_name: "Item 2", hsn_id: { hsn_code: "8708" } },
              quantity: 1,
              rate: 223.73,
              taxable_amount: 223.73,
              gst_percent: 18,
              gst_amount: 40.27,
            },
          ],
        },
        {
          _id: purchaseChallanId,
          id: 102,
          challan_no: "000102",
          challan_type: "purchase",
          date: new Date("2026-12-02T00:00:00.000Z"),
          bill_id: purchaseBillId,
          amount: 1180,
          contact_id: { name: "SUPPLIER B", gstin: "24BBB", state: "Gujarat" },
          items: [
            {
              item_id: { item_name: "Item 3", hsn_id: { hsn_code: "8421" } },
              quantity: 10,
              rate: 100,
              taxable_amount: 1000,
              gst_percent: 18,
              gst_amount: 180,
            },
          ],
        },
      ]),
    );

    mock.method(Bill, "find", () =>
      stubQueryChain([
        { _id: saleBillId, bill_no: "000389", amount: 500 },
        { _id: purchaseBillId, bill_no: "SUP-55", amount: 1180 },
      ]),
    );

    mock.method(Return, "find", () =>
      stubQueryChain([
        {
          _id: saleReturnId,
          id: 201,
          return_no: "RET-1",
          return_type: "sale_return",
          date: new Date("2026-12-03T00:00:00.000Z"),
          total_amount: 118,
          contact_id: { name: "PARTY A", gstin: "27AAA", state: "Maharashtra" },
          items: [
            {
              item_id: { item_name: "Item 1", hsn_id: { hsn_code: "8708" } },
              quantity: 1,
              rate: 100,
              taxable_amount: 100,
              gst_percent: 18,
              gst_amount: 18,
            },
          ],
        },
      ]),
    );

    const res = await reportService.getGstReport(userId, { type: "all" });

    assert.equal(res.entries.length, 4);
    assert.deepEqual(
      res.entries.map((e) => e.type),
      ["Sale", "Sale", "Purchase", "Sale Return"],
    );
    // Multi-item sale bill (500) appears on first row only for summation
    assert.equal(res.entries[0].bill_amount, 500);
    assert.equal(res.entries[1].bill_amount, 0);
    assert.equal(res.entries[1].voucher_bill_amount, 500);
    assert.equal(res.entries[2].bill_amount, 1180);
    assert.equal(res.entries[3].bill_amount, 118);
    assert.equal(res.totals.bill_amount, 1798);
    assert.equal(res.totals.net, 1798);
  });

  it("batches unpopulated refs and resolves HSN from item, brand, and user HSN master fallback", async () => {
    const userId = oid();
    const contactId = oid();
    const billId = oid();
    const brandId = oid();
    const hsnDirectId = oid();
    const hsnBrandId = oid();
    const hsnLegacyId = oid();
    const itemDirectId = oid();
    const itemBrandId = oid();
    const itemLegacyId = oid();
    const itemNoHsnId = oid();

    mock.method(User, "findById", () => ({
      lean: async () => ({ _id: userId, gst_firm: { state: "Gujarat" } }),
    }));
    mock.method(Challan, "find", () =>
      stubQueryChain([
        {
          _id: oid(),
          id: 501,
          challan_no: "000501",
          challan_type: "sale",
          date: new Date("2026-12-01T00:00:00.000Z"),
          bill_id: billId,
          amount: 472,
          contact_id: contactId,
          items: [
            { item_id: itemDirectId, quantity: 1, rate: 100, taxable_amount: 100, gst_percent: 18, gst_amount: 18 },
            { item_id: itemBrandId, quantity: 1, rate: 100, taxable_amount: 100, gst_percent: 18, gst_amount: 18 },
            { item_id: itemLegacyId, quantity: 1, rate: 100, taxable_amount: 100, gst_percent: 18, gst_amount: 18 },
            { item_id: itemNoHsnId, quantity: 1, rate: 100, taxable_amount: 100, gst_percent: 18, gst_amount: 18 },
          ],
        },
      ]),
    );
    mock.method(Return, "find", () => stubQueryChain([]));
    mock.method(Bill, "find", () =>
      stubQueryChain([{ _id: billId, bill_no: "K1540", amount: 472 }]),
    );
    mock.method(Contact, "find", () =>
      stubQueryChain([{ _id: contactId, name: "KALPATARU AUTO", gstin: "24AAA", state: "Gujarat" }]),
    );
    mock.method(Item, "find", () =>
      stubQueryChain([
        { _id: itemDirectId, item_name: "SWITCH 8536 18", hsn_id: hsnDirectId },
        { _id: itemBrandId, item_name: "BRANDED PART", hsn_id: null, brand_id: brandId },
        { _id: itemLegacyId, item_name: "FILTER 8421 18", hsn_id: null, brand_id: null },
        { _id: itemNoHsnId, item_name: "ITEM GST 18", hsn_id: null, brand_id: null },
      ]),
    );
    mock.method(Brand, "find", () =>
      stubQueryChain([{ _id: brandId, hsn_id: hsnBrandId }]),
    );
    mock.method(Hsn, "find", () =>
      stubQueryChain([
        { _id: hsnDirectId, hsn_code: "8536" },
        { _id: hsnBrandId, hsn_code: "8708" },
        { _id: hsnLegacyId, hsn_code: "8421" },
      ]),
    );

    const res = await reportService.getGstReport(userId, { type: "all" });

    assert.equal(res.entries.length, 4);
    assert.deepEqual(
      res.entries.map((entry) => entry.hsn_code),
      ["8536", "8708", "8421", ""],
    );
  });
});
