import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Contact from "../../../models/master/contact.model.js";
import autoBillService from "../autoBill.service.js";

const oid = () => new mongoose.Types.ObjectId();

const contactQuery = (result) => {
  const query = {
    select: () => query,
    lean: async () => result,
  };
  return query;
};

describe("AutoBillService automation contact validation", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it("accepts a user-owned book contact such as CASHBOOK", async () => {
    const userId = oid();
    const bookId = oid();
    const book = { _id: bookId, name: "CASHBOOK", user_id: userId, type: "book" };

    mock.method(Contact, "findOne", (filter) => {
      assert.deepEqual(filter, {
        _id: bookId,
        user_id: userId,
        type: { $in: ["party", "book"] },
      });
      return contactQuery(book);
    });

    assert.equal(
      await autoBillService._validateAutomationContact(bookId, userId),
      book,
    );
  });

  it("rejects contacts outside the party and book types", async () => {
    mock.method(Contact, "findOne", (filter) => {
      assert.deepEqual(filter.type, { $in: ["party", "book"] });
      return contactQuery(null);
    });

    await assert.rejects(
      autoBillService._validateAutomationContact(oid(), oid()),
      /Party or book not found for this firm/,
    );
  });
});
