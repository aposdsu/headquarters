# Budgets

- Budgets: a term has one budget per group or position, so each test (`acceptance/budgets*`) makes its own group (`budgets-helpers.ts`) and never counts or totals the budgets of someone who sees them all; who the Treasurer position's holder sees is tested in Vitest only, because that position is chapter-wide. The President position is chapter-wide too: a browser test that sets it or the Treasurer goes in an `.alone.spec.ts` file, holds `holdSetupState` and uses `setPositions`, which puts both back (`setup-checklist-helpers.ts`).
