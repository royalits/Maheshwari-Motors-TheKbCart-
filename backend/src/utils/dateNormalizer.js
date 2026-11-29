import mongoose from "mongoose";

/**
 * Parse Date, Excel serial number, DD/MM/YYYY, or ISO string into a valid BSON Date.
 */
export const parseDateValue = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "number") {
    const excelEpoch = new Date(1900, 0, 1);
    const d = new Date(excelEpoch.getTime() + (value - 2) * 86400 * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const raw = String(value).trim();
  if (!raw) return null;

  const dmyMatch = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2}|\d{4})$/);
  if (dmyMatch) {
    const [, dd, mm, yyyy] = dmyMatch;
    const day = Number(dd);
    const month = Number(mm);
    const year =
      yyyy.length === 2
        ? Number(yyyy) >= 70
          ? 1900 + Number(yyyy)
          : 2000 + Number(yyyy)
        : Number(yyyy);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(Date.UTC(year, month - 1, day));
    }
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * Build a MongoDB $gte/$lte date filter where YYYY-MM-DD end dates include
 * the full UTC day (23:59:59.999Z) so same-day entries are never excluded.
 */
export const buildDateRangeFilter = (fromDate, toDate) => {
  if (!fromDate && !toDate) return undefined;
  const range = {};
  if (fromDate) {
    const start = parseDateValue(fromDate) || new Date(fromDate);
    if (!Number.isNaN(start.getTime())) range.$gte = start;
  }
  if (toDate) {
    const end = parseDateValue(toDate) || new Date(toDate);
    if (!Number.isNaN(end.getTime())) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(toDate).trim())) {
        end.setUTCHours(23, 59, 59, 999);
      }
      range.$lte = end;
    }
  }
  return Object.keys(range).length > 0 ? range : undefined;
};

const DATE_NORMALIZATION_TARGETS = [
  { collection: "transactions", fields: ["date"] },
  { collection: "challans", fields: ["date"] },
  { collection: "bills", fields: ["date", "due_date"] },
  { collection: "returns", fields: ["date"] },
  { collection: "expenses", fields: ["date"] },
  { collection: "financialyears", fields: ["start_date", "end_date", "closed_at"] },
];

/**
 * Idempotently convert any string-typed date fields written by legacy imports/restores
 * into real BSON Date objects so MongoDB range queries always match them.
 */
export const normalizeStoredStringDates = async (db = mongoose.connection?.db) => {
  if (!db) return { updated: 0 };

  let totalUpdated = 0;
  for (const { collection, fields } of DATE_NORMALIZATION_TARGETS) {
    for (const field of fields) {
      const stringDocs = await db
        .collection(collection)
        .find({ [field]: { $type: "string" } }, { projection: { [field]: 1 } })
        .toArray();

      if (!stringDocs.length) continue;

      const ops = [];
      for (const doc of stringDocs) {
        const parsed = parseDateValue(doc[field]);
        if (parsed) {
          ops.push({
            updateOne: {
              filter: { _id: doc._id },
              update: { $set: { [field]: parsed } },
            },
          });
        }
      }

      if (ops.length > 0) {
        const res = await db.collection(collection).bulkWrite(ops, { ordered: false });
        totalUpdated += res.modifiedCount || 0;
      }
    }
  }

  return { updated: totalUpdated };
};
