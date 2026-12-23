import { expect, it } from "vitest";
import { lastPage, readPaging } from "../../lib/paging.ts";

it("reads the last page there is for an address past it, and leaves any other alone", () => {
  const read = (query: Parameters<typeof readPaging>[0], total: number) =>
    lastPage(readPaging(query), total);
  expect(read({ page: "9" }, 120)).toMatchObject({ limit: 50, offset: 100 });
  expect(read({ page: "9" }, 100)).toMatchObject({ offset: 50 });
  expect(read({ page: "9", size: "25" }, 120)).toMatchObject({
    limit: 25,
    offset: 100,
  });
  // Nothing at all: the first page, which says so.
  expect(read({ page: "9" }, 0)).toMatchObject({ offset: 0 });
  expect(read({ page: "3" }, 120)).toBeNull();
  expect(read({}, 0)).toBeNull();
});
