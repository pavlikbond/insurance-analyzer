import { describe, expect, it } from "vitest";
import { addBusinessDays } from "../utils/business-days.js";

const due = (from: string, days = 5) => addBusinessDays(new Date(from), days).toISOString();

describe("addBusinessDays", () => {
  it.each([
    ["a plain week", "2026-03-02T15:00:00Z", "2026-03-09T21:00:00.000Z"], // also crosses into daylight saving
    ["a Sunday before New Year's Day", "2026-12-27T18:00:00Z", "2027-01-04T22:00:00.000Z"],
    ["Thanksgiving", "2026-11-23T15:00:00Z", "2026-12-01T22:00:00.000Z"],
    ["Memorial Day", "2026-05-22T15:00:00Z", "2026-06-01T21:00:00.000Z"],
    ["a Saturday holiday observed on Friday", "2026-06-29T15:00:00Z", "2026-07-07T21:00:00.000Z"],
    ["a Sunday holiday observed on Monday", "2027-07-01T15:00:00Z", "2027-07-09T21:00:00.000Z"],
    ["New Year's Day observed in the old year", "2027-12-27T15:00:00Z", "2028-01-04T22:00:00.000Z"],
    ["MLK Day", "2027-01-15T15:00:00Z", "2027-01-25T22:00:00.000Z"],
  ])("skips weekends and holidays: %s", (_name, from, expected) => {
    expect(due(from)).toBe(expected);
  });

  it("uses the Eastern date, not the UTC one", () => {
    // 10 pm Monday in New York is already Tuesday in UTC
    expect(due("2026-03-03T03:00:00Z", 1)).toBe("2026-03-03T22:00:00.000Z");
  });

  it("reads as the same date everywhere in the US and in UTC", () => {
    for (let day = 0; day < 730; day++) {
      const date = addBusinessDays(new Date(Date.UTC(2026, 0, 1 + day, 15)), 5);
      const dates = ["America/New_York", "Pacific/Honolulu", "UTC"].map((timeZone) => date.toLocaleDateString("en-US", { timeZone }));
      expect(new Set(dates).size).toBe(1);
    }
  });
});
