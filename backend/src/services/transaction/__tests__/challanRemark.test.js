import { describe, it } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Challan from "../../../models/transaction/challan.model.js";
import Bill from "../../../models/transaction/bill.model.js";
import challanService from "../challan.service.js";
import billService from "../bill.service.js";

const makeItem = (remark) => ({
  item_id: new mongoose.Types.ObjectId(),
  quantity: 2,
  rate: 100,
  ...(remark === undefined ? {} : { remark }),
});

describe("bill item remarks", () => {
  it("keeps each edited remark through normalization and the MongoDB schema", () => {
    const items = challanService._processItems(
      [makeItem("  Front brake pad  "), makeItem("Rear brake pad")],
      0,
    );
    const challan = new Challan({ items });

    assert.deepEqual(
      challan.toObject().items.map((item) => item.remark),
      ["Front brake pad", "Rear brake pad"],
    );
  });

  it("allows older callers without a remark and rejects invalid remark types", () => {
    assert.equal(challanService._processItems([makeItem()], 0)[0].remark, "");
    assert.throws(
      () => challanService._processItems([makeItem(123)], 0),
      /items\[0\]\.remark must be a string/,
    );
  });

  it("preserves the remark in auto-generated bill snapshots", () => {
    const sourceChallanId = new mongoose.Types.ObjectId();
    const line = challanService._processItems(
      [makeItem("Brake pad as sold")],
      1,
    )[0];
    const snapshot = billService._buildSnapshotLine(line, sourceChallanId, 1);
    const bill = new Bill({ auto_bill_items: [snapshot] });

    assert.equal(bill.toObject().auto_bill_items[0].remark, "Brake pad as sold");
  });
});
