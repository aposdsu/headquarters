import { expect, it } from "vitest";
import { deviceName } from "@/lib/device.ts";

it("names the browser ahead of the ones it also claims to be", () => {
  const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
  expect(deviceName(`${windows} Chrome/131.0 Safari/537.36 Edg/131.0`)).toBe(
    "Windows, Edge",
  );
  const ipad = "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)";
  expect(deviceName(`${ipad} CriOS/131.0 Mobile Safari/604.1`)).toBe(
    "iPad, Chrome",
  );
  expect(deviceName("")).toBe("Unknown device, unknown browser");
});
