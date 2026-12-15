import { describe, expect, it } from "vitest";
import { groupSeries, seriesDate } from "./RecurringTab";
import { formatDate } from "~/client/lib/format";

const row = {
  intervalUnit: "day" as const,
  intervalCount: 1,
  startAt: 0,
  endAt: null,
  nextOccurrenceAt: 1,
  pausedAt: null,
};
describe("recurring schedule", () => {
  it("keeps paused dates out of the scheduled list and respects the exclusive end", () => {
    const paused = { ...row, pausedAt: 0 };
    const ended = { ...row, endAt: 1 };
    const later = { ...row, nextOccurrenceAt: 4 };
    const future = { ...row, startAt: 10 };
    const input = Object.freeze([future, later, ended, paused, row]);
    expect(groupSeries(input)).toEqual({ scheduled: [row, later, future], ended: [ended], paused: [paused] });
  });
  it("preserves the UTC calendar day in local date formatting", () => {
    expect(seriesDate(Date.UTC(2028, 1, 29))).toBe(formatDate(new Date(2028, 1, 29)));
    expect(seriesDate(Date.UTC(2028, 1, 29, 23))).toBe(formatDate(new Date(2028, 1, 29)));
  });
});
