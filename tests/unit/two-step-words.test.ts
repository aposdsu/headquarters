import { expect, it } from "vitest";
import { confirmWords } from "@/app/(app)/system/settings/two-step/two-step-form.tsx";
import { wrongCodeText } from "@/components/two-step.tsx";
import {
  changesToConfirm,
  type TwoStepLevel,
  type TwoStepSettings,
} from "@/lib/two-step.ts";

// Words that decide what someone does next.

it("never says a backup code was used, because HQ can't tell a used one from a mistyped one", () => {
  expect(wrongCodeText("backup")).toBe(
    "That code didn't work. Check it, or try another one: each works once.",
  );
  expect(wrongCodeText("app")).toBe(
    "That code didn't work. Try the newest code in the app.",
  );
  expect(wrongCodeText("email")).toBe(
    "That code isn't right. Check the email and try again.",
  );
});

const HELD = "They have to before they can use the app again.";
const KEPT =
  "The app stops asking them for a code. What they set up is kept, in case you turn it back on.";

const AGAIN =
  "so the app asks them for a code again when they sign in. Anyone without their app can use a backup code or have it reset.";

/** 10 members, 3 of them admins, have it set up. 7, 2 of them admins, haven't. */
const COUNTS = {
  everyone: { setUp: 10, notSetUp: 7 },
  admins: { setUp: 3, notSetUp: 2 },
};
type Rules = [everyone: TwoStepLevel, admins: TwoStepLevel];
const rules = ([everyone, admins]: Rules): TwoStepSettings => ({
  everyone,
  admins,
  app: true,
  email: false,
});
const asks = (from: Rules, to: Rules, counts = COUNTS) => {
  const changes = changesToConfirm(rules(from), rules(to), counts);
  return changes.length ? confirmWords(changes) : null;
};

it("says who has to set it up before they can use HQ again", () => {
  expect(asks(["optional", "optional"], ["required", "required"])).toEqual({
    title: "Require two-step sign-in for everyone?",
    text: `7 members haven't set it up. ${HELD}`,
    button: "Require it",
  });
  const one = { ...COUNTS, admins: { setUp: 3, notSetUp: 1 } };
  expect(asks(["off", "optional"], ["off", "required"], one)).toEqual({
    title: "Require two-step sign-in for admins?",
    text: `1 admin hasn't set it up. ${HELD}`,
    button: "Require it",
  });
});

it("says who's asked for a code again when it's turned back on", () => {
  const on = (who: string, people: string) => ({
    title: `Turn on two-step sign-in for ${who}?`,
    text: `${people} set it up before, ${AGAIN}`,
    button: "Turn it on",
  });
  expect(asks(["off", "off"], ["optional", "optional"])).toEqual(
    on("everyone", "10 members"),
  );
  expect(asks(["off", "required"], ["optional", "required"])).toEqual(
    on("members", "7 members"),
  );
  expect(asks(["off", "off"], ["off", "optional"])).toEqual(
    on("admins", "3 admins"),
  );
  const one = { ...COUNTS, admins: { setUp: 1, notSetUp: 2 } };
  expect(asks(["off", "off"], ["off", "optional"], one)).toEqual(
    on("admins", "1 admin"),
  );
});

it("says both when it goes from Off to Required", () => {
  const required = (who: string, text: string) => ({
    title: `Require two-step sign-in for ${who}?`,
    text,
    button: "Require it",
  });
  const again = `10 members set it up before, ${AGAIN}`;
  expect(asks(["off", "off"], ["required", "required"])).toEqual(
    required("everyone", `7 members haven't set it up. ${HELD} ${again}`),
  );
  expect(asks(["off", "off"], ["optional", "required"])).toEqual(
    required("admins", `2 admins haven't set it up. ${HELD} ${again}`),
  );
  // Nobody is left to set it up.
  const all = {
    everyone: { setUp: 10, notSetUp: 0 },
    admins: { setUp: 3, notSetUp: 0 },
  };
  expect(asks(["off", "off"], ["required", "required"], all)).toEqual(
    required("everyone", again),
  );
  expect(asks(["off", "required"], ["required", "required"], all)).toEqual(
    required("everyone", `7 members set it up before, ${AGAIN}`),
  );
});

it("says that turning it off keeps what people set up", () => {
  expect(asks(["optional", "optional"], ["off", "off"])).toEqual({
    title: "Turn off two-step sign-in for everyone?",
    text: `10 members set it up. ${KEPT}`,
    button: "Turn it off",
  });
  expect(asks(["off", "required"], ["off", "off"])).toEqual({
    title: "Turn off two-step sign-in for admins?",
    text: `3 admins set it up. ${KEPT}`,
    button: "Turn it off",
  });
});

it("leaves admins out of the count when nothing changes for them", () => {
  for (const [from, to] of [
    [
      ["optional", "required"],
      ["off", "required"],
    ],
    [
      ["required", "required"],
      ["off", "optional"],
    ],
  ] as [Rules, Rules][]) {
    expect(asks(from, to)).toEqual({
      title: "Turn off two-step sign-in for members?",
      text: `7 members set it up. ${KEPT} Admins are still asked for theirs.`,
      button: "Turn it off",
    });
  }
  expect(asks(["optional", "required"], ["required", "required"])?.text).toBe(
    `5 members haven't set it up. ${HELD}`,
  );
});

it("asks about both when it's off for everyone and required for admins in one save", () => {
  const both = [
    ["optional", "optional"],
    ["off", "required"],
  ] as [Rules, Rules];
  expect(asks(...both)).toEqual({
    title: "Change two-step sign-in?",
    text: `7 members set it up. ${KEPT} 2 admins haven't set it up. ${HELD}`,
    button: "Save changes",
  });
  // With nobody in one of the counts, it's the other's own question.
  expect(
    asks(...both, { ...COUNTS, admins: { setUp: 3, notSetUp: 0 } })?.title,
  ).toBe("Turn off two-step sign-in for members?");
  expect(
    asks(...both, { ...COUNTS, everyone: { setUp: 3, notSetUp: 7 } })?.title,
  ).toBe("Require two-step sign-in for admins?");
});

it("asks nothing when saving changes nothing for anyone now", () => {
  expect(asks(["required", "required"], ["optional", "optional"])).toBeNull();
  const nobody = {
    everyone: { setUp: 0, notSetUp: 0 },
    admins: { setUp: 0, notSetUp: 0 },
  };
  expect(asks(["off", "off"], ["required", "required"], nobody)).toBeNull();
  // Nobody set it up before.
  const none = {
    everyone: { setUp: 0, notSetUp: 17 },
    admins: { setUp: 0, notSetUp: 5 },
  };
  expect(asks(["off", "off"], ["optional", "optional"], none)).toBeNull();
  expect(asks(["required", "required"], ["off", "off"], nobody)).toBeNull();
});
