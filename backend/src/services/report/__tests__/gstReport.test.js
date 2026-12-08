import { describe, it, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import reportService from "../report.service.js";
import User from "../../../models/auth/user.model.js";
import Challan from "../../../models/transaction/challan.model.js";
import Bill from "../../../models/transaction/bill.model.js";
import Return from "../../../models/transaction/return.model.js";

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
});
