import { describe, expect, it } from "vitest";
import { panelTarget } from "@/app/(app)/(shell)/notifications/panel-target.ts";

const A = "0b6c3f5e-1d2a-4c3b-9e8f-7a6b5c4d3e2f";
const B = "9f8e7d6c-5b4a-4321-8fed-cba987654321";

describe("which notifications open beside the list", () => {
  it("opens one record's page in the panel", () => {
    expect(panelTarget(`/events/${A}`)).toEqual({ kind: "event", id: A });
    expect(panelTarget(`/tasks/${A}`)).toEqual({ kind: "task", id: A });
    expect(panelTarget(`/tasks/${A}/members/${B}`)).toEqual({
      kind: "submission",
      taskId: A,
      memberId: B,
    });
    expect(panelTarget(`/events/${A}/close`)).toEqual({
      kind: "close",
      eventId: A,
    });
    expect(panelTarget(`/blog/${A}`)).toEqual({ kind: "post", id: A });
    expect(panelTarget(`/store/orders/${A}`)).toEqual({ kind: "order", id: A });
    expect(panelTarget(`/money/members/${A}`)).toEqual({
      kind: "account",
      id: A,
    });
    expect(panelTarget(`/message-reports/${A}`)).toEqual({
      kind: "report",
      id: A,
    });
  });

  it("reads the page past a query or a hash", () => {
    expect(panelTarget(`/blog/${A}?from=bell`)).toEqual({
      kind: "post",
      id: A,
    });
    expect(panelTarget(`/tasks/${A}#answers`)).toEqual({ kind: "task", id: A });
  });

  it("sends every other link to its page", () => {
    for (const href of [
      "/owe",
      "/closing-queue",
      "/requirements",
      `/announcements#announcement-${A}`,
      `/blog/${A}/edit`,
      `/groups/assign?term=${A}`,
      `/settings/chapter/terms/${A}/start`,
      `/events/${A}/carpools`,
      "/messages",
      `/tasks/${A}/members`,
      "/tasks/not-an-id",
    ]) {
      expect(panelTarget(href), href).toBeNull();
    }
  });

  it("opens nothing for a row that isn't a link", () => {
    expect(panelTarget(null)).toBeNull();
    expect(panelTarget("")).toBeNull();
  });
});
