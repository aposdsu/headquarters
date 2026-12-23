import { describe, expect, test } from "vitest";
import { searchDirectory } from "@/app/(app)/(shell)/members/directory-search";

const person = (
  id: string,
  status: string | null,
  more: { pnmClass?: string; positions?: string[] } = {},
) => ({
  id,
  name: id,
  status: status ? { id: status, name: status } : null,
  pnmClass: more.pnmClass ?? null,
  positions: more.positions ?? [],
});

const ben = person("Ben Carter", "alumni", { pnmClass: "Fall 2019" });
const bea = person("Bea Lin", "active", { positions: ["Historian"] });
const beck = person("Beck Moss", "pnm");
const belle = person("Belle Ray", null);
const alex = person("Alex Kim", "active");
const everyone = [alex, bea, beck, belle, ben];
const order = ["active", "pnm", "alumni"];

const search = (query: string, inTab = [alex, bea]) => {
  const { here, others } = searchDirectory(everyone, inTab, query, order);
  return [here.map((m) => m.name), others.map((m) => m.name)];
};

describe("searching Members", () => {
  test("finds people on other tabs, apart from the open tab's", () => {
    expect(search("carter")).toEqual([[], ["Ben Carter"]]);
    expect(search("alex")).toEqual([["Alex Kim"], []]);
  });

  test("lists the others in the order of the tabs, those on no tab last", () => {
    expect(search("be")).toEqual([
      ["Bea Lin"],
      ["Beck Moss", "Ben Carter", "Belle Ray"],
    ]);
  });

  test("looks in positions and PNM classes too, ignoring case and spaces around", () => {
    expect(search(" HISTORIAN ")).toEqual([["Bea Lin"], []]);
    expect(search("fall 2019")).toEqual([[], ["Ben Carter"]]);
  });

  test("shows the open tab alone while nothing is searched", () => {
    expect(search("  ")).toEqual([["Alex Kim", "Bea Lin"], []]);
  });
});
