import type { Area } from "../line.ts";
import type { World } from "../world.ts";

// Money, the store, credit and progress.

const id = "60000000-0000-4000-8000-000000000001";
const item = "60000000-0000-4000-8000-000000000002";
const onSale = async (w: World) => {
  await w.db.insert(w.tables.storeItems).values({ id: item, name: "Shirt" });
  await w.db
    .insert(w.tables.storeItemSizes)
    .values({ itemId: item, size: "M", priceCents: 100, position: 0 });
};
const credit = (w: World) =>
  w.db.insert(w.tables.credits).values([
    {
      id,
      requirementId: w.requirement,
      termId: w.term,
      memberId: w.people.plain,
      amount: 1,
    },
    {
      id: item,
      requirementId: w.requirement,
      termId: w.term,
      memberId: w.only["add-credit-by-hand"],
      amount: 1,
    },
  ]);

export default {
  "budgets.setBudgetAudience": {
    who: "Manage the ledger, and whoever holds the position chosen as President",
    given: async (w) => {
      await w.db.insert(w.tables.budgets).values({
        id,
        termId: w.term,
        groupId: w.group,
        name: "A budget",
        cents: 100,
      });
      await w.db
        .insert(w.tables.chapterSettings)
        .values({ name: "presidentPositionId", value: w.boardPosition });
    },
    input: () => ({
      budgetId: id,
      holdersCanSee: true,
      execBoardCanSee: true,
      people: { groupIds: [], memberIds: [] },
    }),
    allowed: ["only:manage-the-ledger", "onBoard", "admin"],
    refused: ["plain", "inGroup", "all-but:manage-the-ledger"],
  },
  "dues.downloadWhoOwes": {
    who: "with Manage dues and fees too",
    input: (w) => ({ termId: w.term }),
    allowed: ["all-but:manage-the-ledger", "admin"],
    refused: ["plain", "only:download-csvs", "all-but:manage-dues-and-fees"],
  },
  "ledger.downloadLedger": {
    who: "with Download CSVs too",
    allowed: ["all-but:view-reports", "admin"],
    refused: ["plain", "only:manage-the-ledger", "all-but:download-csvs"],
  },
  "store.placeOrder": {
    who: "everyone",
    given: onSale,
    input: () => ({ itemId: item, size: "M", quantity: 1 }),
    allowed: ["plain"],
  },
  "store.cancelOrder": {
    who: "whoever placed the order, and Manage the store",
    given: async (w) => {
      await onSale(w);
      await w.db.insert(w.tables.storeOrders).values({
        id,
        memberId: w.people.plain,
        itemId: item,
        itemName: "Shirt",
        size: "M",
        quantity: 1,
        totalCents: 100,
      });
    },
    input: () => ({ id }),
    allowed: ["plain", "only:manage-the-store", "admin"],
    refused: ["other", "all-but:manage-the-store"],
  },
  "credit.addCredit": {
    who: "but not for themself",
    input: (w) => ({
      requirementId: w.requirement,
      memberId: w.people.plain,
      amount: "1",
      note: "Helped",
    }),
    allowed: ["only:add-credit-by-hand"],
    refused: [
      "plain",
      {
        as: "only:add-credit-by-hand",
        input: (w) => ({
          requirementId: w.requirement,
          memberId: w.only["add-credit-by-hand"],
          amount: "1",
          note: "Helped",
        }),
      },
    ],
  },
  "credit.deleteCredit": {
    who: "but not their own",
    given: credit,
    input: () => ({ id }),
    allowed: ["only:add-credit-by-hand"],
    refused: [
      "plain",
      { as: "only:add-credit-by-hand", input: () => ({ id: item }) },
    ],
  },
  "progress.downloadRequirementProgress": {
    who: "with Download CSVs too, and Set requirements or Add credit by hand",
    input: (w) => ({ requirementId: w.requirement }),
    allowed: ["all-but:view-reports", "admin"],
    refused: [
      "plain",
      "only:download-csvs",
      "only:set-requirements",
      "only:add-credit-by-hand",
    ],
  },
  "progress.viewMemberProgress": {
    who: "the member themself, Set requirements, and Add credit by hand",
    input: (w) => ({ memberId: w.people.plain }),
    allowed: [
      "plain",
      "only:set-requirements",
      "only:add-credit-by-hand",
      "admin",
    ],
    refused: ["other", "only:view-reports"],
  },
  "progress.viewRequirementProgress": {
    who: "Set requirements, and Add credit by hand",
    input: (w) => ({ requirementId: w.requirement }),
    allowed: ["only:set-requirements", "only:add-credit-by-hand", "admin"],
    refused: ["plain", "only:view-reports"],
  },
} satisfies Area;
