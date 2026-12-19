import { expect, it } from "vitest";
import { ringFocus } from "../src/design-system/charts/CircularChart";

const slices = (values: number[]) => values.map((value, index) =>
  ({label: `项${index}`, value, index, color: "#366e9f"}));

it("uses the explicit visible item, otherwise the sole largest real item", () => {
  const data = slices([60,25,15]);
  expect(ringFocus(data, new Set())).toMatchObject({ label:"项0", share:.6 });
  expect(ringFocus(data, new Set(), "项1")).toMatchObject({ label:"项1", share:.25 });
  expect(ringFocus(data, new Set(["项1"]), "项1")?.share).toBeCloseTo(.8);
});

it("does not invent a primary category for tied or empty values", () => {
  expect(ringFocus(slices([2,2,0]), new Set())).toBeUndefined();
  expect(ringFocus(slices([0,0]), new Set(), "项0")).toBeUndefined();
});

it("computes a proportion without overflowing when the visible values are large", () => {
  const focus = ringFocus(slices([1e308,1.5e308]), new Set());
  expect(focus?.label).toBe("项1");
  expect(focus?.share).toBeCloseTo(.6);
});
