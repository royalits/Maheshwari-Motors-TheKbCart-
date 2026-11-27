import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import mongoose from "mongoose";
import Bill from "../src/models/transaction/bill.model.js";
import Challan from "../src/models/transaction/challan.model.js";
import billService from "../src/services/transaction/bill.service.js";
import { round2, roundNetAmount } from "../src/utils/numberRound.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

/**
 * Recompute line item totals using exact 2-decimal paise precision.
 */
export const recalculateLine = (line) => {
  const quantity = Number(line?.quantity ?? 0);
  const rate = Number(line?.rate ?? 0);
  const discountPercent = Number(line?.discount ?? 0);
  const specialDiscount = Number(line?.special_discount ?? 0);
  const itemDiscount = Number(line?.item_discount ?? 0);
  const itemDis2 = Number(line?.item_dis2 ?? 0);
  const dis3 = Number(line?.dis3 ?? 0);
  const gstPercent = Number(line?.gst_percent ?? 0);
  const normalizedType = Number(line?.is_gst ?? 1) === 1 ? 1 : 0;

  const grossRaw = quantity * rate;
  const discountSign = grossRaw < 0 ? -1 : 1;
  const afterDiscount = grossRaw - (grossRaw * discountPercent) / 100;
  const afterSpecialDiscount =
    afterDiscount - (afterDiscount * specialDiscount) / 100;
  const afterFlatDiscount = afterSpecialDiscount - discountSign * dis3;
  const afterItemDiscount =
    afterFlatDiscount - (afterFlatDiscount * itemDiscount) / 100;
  const taxableRaw = afterItemDiscount - (afterItemDiscount * itemDis2) / 100;

  const gross_amount = round2(grossRaw);
  const discount_amount = round2(grossRaw - afterDiscount);
  const total_discount = round2(grossRaw - taxableRaw);
  const taxable_amount = round2(taxableRaw);
  const gst_amount =
    normalizedType === 1 ? round2((taxable_amount * gstPercent) / 100) : 0;
  const amount = round2(taxable_amount + gst_amount);

  return {
    ...line,
    gross_amount,
    discount_amount,
    total_discount,
    taxable_amount,
    gst_amount,
    amount,
  };
};

const parseCliArgs = (argv) => {
  const opts = {
    apply: false,
    includePaid: false,
    allDiffs: false,
    maxDiff: 5,
    userId: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") opts.apply = true;
    else if (arg === "--include-paid") opts.includePaid = true;
    else if (arg === "--all-diffs") opts.allDiffs = true;
    else if (arg === "--user" && argv[i + 1]) opts.userId = argv[++i];
    else if (arg === "--max-diff" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 0) opts.maxDiff = n;
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node scripts/recalculate_bill_rounding.js [options]
  (default)        Dry-run mode: shows what would change without editing DB
  --apply          Persist recalculated amounts to MongoDB
  --include-paid   Also recalculate already paid/settled bills & refresh contact balance
  --user <id>      Limit to a specific MongoDB user_id
  --max-diff <n>   Skip bills with |diff| > n to protect manual overrides (default: 5)
  --all-diffs      Update even if |diff| exceeds --max-diff`);
      process.exit(0);
    }
  }
  return opts;
};

async function run() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not defined in .env");
  }

  await mongoose.connect(process.env.MONGODB_URI);
  console.log(
    `Connected to MongoDB [${opts.apply ? "APPLY MODE" : "DRY-RUN PREVIEW"}]`,
  );

  const filter = {};
  if (opts.userId) filter.user_id = new mongoose.Types.ObjectId(opts.userId);

  const bills = await Bill.find(filter)
    .populate("challan_ids")
    .sort({ user_id: 1, date: 1, bill_no: 1 })
    .lean();

  console.log(`Scanning ${bills.length} total bill(s)...\n`);

  let unchanged = 0;
  let skippedNoItems = 0;
  let skippedPaid = 0;
  let skippedLargeDiff = 0;
  let matched = 0;
  let updated = 0;
  const affectedUsers = new Set();
  const contactsToSync = new Map();

  for (const bill of bills) {
    const hasAutoItems =
      Array.isArray(bill.auto_bill_items) && bill.auto_bill_items.length > 0;
    const challans = Array.isArray(bill.challan_ids)
      ? bill.challan_ids.filter((c) => c && Array.isArray(c.items) && c.items.length > 0)
      : [];

    if (!hasAutoItems && challans.length === 0) {
      skippedNoItems += 1;
      continue;
    }

    const isSettledOrPaid =
      Number(bill.paid_amount || 0) > 0 ||
      Number(bill.settlement_discount || 0) > 0 ||
      Number(bill.return_amount || 0) > 0 ||
      bill.payment_status !== "due";

    if (isSettledOrPaid && !opts.includePaid) {
      skippedPaid += 1;
      continue;
    }

    let newAmount = 0;
    let updatedAutoItems = null;
    let updatedChallanPayloads = [];

    if (hasAutoItems) {
      updatedAutoItems = bill.auto_bill_items.map(recalculateLine);
      const subTotal = round2(
        updatedAutoItems.reduce((sum, item) => sum + Number(item.amount || 0), 0),
      );
      newAmount = roundNetAmount(subTotal);
    } else {
      let combinedSubTotal = 0;
      let combinedDiscount = 0;
      for (const ch of challans) {
        const recalculatedItems = ch.items.map(recalculateLine);
        const gross_total = round2(
          recalculatedItems.reduce((s, i) => s + Number(i.gross_amount || 0), 0),
        );
        const sub_total = round2(
          recalculatedItems.reduce((s, i) => s + Number(i.amount || 0), 0),
        );
        const chDiscount = Number(ch.discount || 0);
        const chAmount = roundNetAmount(sub_total - chDiscount);
        combinedSubTotal += sub_total;
        combinedDiscount += chDiscount;
        updatedChallanPayloads.push({
          _id: ch._id,
          items: recalculatedItems,
          gross_total,
          sub_total,
          amount: chAmount,
        });
      }
      newAmount = roundNetAmount(combinedSubTotal - combinedDiscount);
    }

    const oldAmount = Number(bill.amount || 0);
    const diff = round2(newAmount - oldAmount);

    if (Math.abs(diff) < 0.01) {
      unchanged += 1;
      continue;
    }

    if (!opts.allDiffs && Math.abs(diff) > opts.maxDiff) {
      skippedLargeDiff += 1;
      console.log(
        `[SKIP LARGE DIFF] user=${bill.user_id} bill=${bill.bill_no} old=${oldAmount} new=${newAmount} diff=${diff}`,
      );
      continue;
    }

    matched += 1;
    affectedUsers.add(String(bill.user_id));
    console.log(
      `[${opts.apply ? "UPDATE" : "WOULD UPDATE"}] user=${bill.user_id} bill=${bill.bill_no} old=${oldAmount} -> new=${newAmount} (diff=${diff > 0 ? "+" : ""}${diff})`,
    );

    if (opts.apply) {
      const updateSet = { amount: newAmount };
      if (updatedAutoItems) {
        updateSet.auto_bill_items = updatedAutoItems;
      }
      if (isSettledOrPaid) {
        updateSet.payment_status = billService._resolvePaymentStatus(
          newAmount,
          Number(bill.paid_amount || 0),
          Number(bill.settlement_discount || 0),
          Number(bill.return_amount || 0),
        );
        const syncKey = `${bill.contact_id}_${bill.user_id}_${Number(bill.is_gst ?? 1)}`;
        contactsToSync.set(syncKey, {
          contactId: bill.contact_id,
          userId: bill.user_id,
          isGst: Number(bill.is_gst ?? 1),
        });
      }

      await Bill.updateOne({ _id: bill._id }, { $set: updateSet });

      if (!bill.is_auto_bill && !hasAutoItems && challans.length === 1) {
        const ch = updatedChallanPayloads[0];
        await Challan.updateOne(
          { _id: ch._id },
          {
            $set: {
              items: ch.items,
              gross_total: ch.gross_total,
              sub_total: ch.sub_total,
              amount: ch.amount,
            },
          },
        );
      }
      updated += 1;
    }
  }

  if (opts.apply && contactsToSync.size > 0) {
    for (const entry of contactsToSync.values()) {
      await billService._recalculateContactBalance(
        entry.contactId,
        entry.userId,
        entry.isGst,
      );
    }
  }

  console.log("\n=== SUMMARY ===");
  console.log(`Unchanged (already exact): ${unchanged}`);
  console.log(`Skipped (Excel/no items):  ${skippedNoItems}`);
  console.log(`Skipped (paid/settled):    ${skippedPaid}`);
  console.log(`Skipped (diff > ${opts.maxDiff}):       ${skippedLargeDiff}`);
  console.log(`Matched rounding diff:     ${matched} across ${affectedUsers.size} user ID(s)`);
  if (opts.apply) {
    console.log(`Successfully updated:      ${updated} bill(s)`);
  } else if (matched > 0) {
    console.log(
      `\nRun with --apply to update these ${matched} bill(s) in MongoDB.`,
    );
  }

  await mongoose.disconnect();
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  run().catch((err) => {
    console.error("Migration error:", err);
    process.exit(1);
  });
}
