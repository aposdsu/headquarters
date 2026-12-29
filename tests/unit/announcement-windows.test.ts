import { describe, expect, it } from "vitest";
import {
  firstDayToPost,
  windowError,
  type When,
} from "../../lib/announcement-windows";
import { bannerLead } from "../../lib/announcements";

const at = (date: string, time = 9 * 60): When => ({ date, time });
const now = at("2027-03-15", 10 * 60);

describe("a banner or pop-up's window", () => {
  it("needs an end", () => {
    expect(windowError("banner", { from: now, until: null }, now, now)).toBe(
      "Choose when the banner ends.",
    );
    expect(windowError("pop-up", { from: now, until: null }, now, now)).toBe(
      "Choose when the pop-up ends.",
    );
  });

  it("must end after it starts, counting from when the announcement posts", () => {
    const posting = at("2027-03-20");
    // "Show from" now counts from the posting time, so ending before it is wrong.
    expect(
      windowError(
        "banner",
        { from: now, until: at("2027-03-18") },
        now,
        posting,
      ),
    ).toBe("Choose a time after the banner starts.");
    expect(
      windowError(
        "banner",
        { from: now, until: at("2027-03-22") },
        now,
        posting,
      ),
    ).toBeUndefined();
  });

  it("can't end in the past", () => {
    expect(
      windowError(
        "banner",
        { from: at("2027-03-10"), until: at("2027-03-15", 9 * 60) },
        now,
        now,
      ),
    ).toBe("Choose a time that hasn't passed.");
  });

  it("runs up to 30 days and no more", () => {
    expect(
      windowError(
        "banner",
        { from: now, until: at("2027-04-14", 10 * 60) },
        now,
        now,
      ),
    ).toBeUndefined();
    expect(
      windowError(
        "banner",
        { from: now, until: at("2027-04-14", 10 * 60 + 15) },
        now,
        now,
      ),
    ).toBe("A banner can show for up to 30 days.");
    expect(
      windowError("pop-up", { from: now, until: at("2027-05-01") }, now, now),
    ).toBe("A pop-up can show for up to 30 days.");
  });

  it("counts the 30 days from a later posting time", () => {
    const posting = at("2027-03-25");
    expect(
      windowError(
        "banner",
        { from: now, until: at("2027-04-20") },
        now,
        posting,
      ),
    ).toBeUndefined();
  });
});

describe("a banner's lead", () => {
  it("is the poster's name, or the name and Exec board for the board's", () => {
    expect(bannerLead("Diego Flores", false)).toEqual({
      bold: "Diego Flores:",
      rest: "",
    });
    expect(bannerLead("Diego Flores", true)).toEqual({
      bold: "Diego Flores",
      rest: " · Exec board:",
    });
  });
});

describe("the day the schedule dialog opens on", () => {
  it("is today while today has a quarter hour left", () => {
    expect(firstDayToPost(at("2027-03-15", 0))).toBe("2027-03-15");
    expect(firstDayToPost(at("2027-03-15", 23 * 60 + 44))).toBe("2027-03-15");
  });

  it("is tomorrow once the day's last quarter hour has come", () => {
    expect(firstDayToPost(at("2027-03-15", 23 * 60 + 45))).toBe("2027-03-16");
    expect(firstDayToPost(at("2027-12-31", 23 * 60 + 59))).toBe("2028-01-01");
  });
});
