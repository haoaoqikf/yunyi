// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { ContentMeasure } from "../src/design-system/components/ContentMeasure";

it.each(["150 亿元", "+24.80%", "−1,234.50\u202f吨"])("keeps the exact display text of %s", text => {
  const { container } = render(<ContentMeasure text={text} />);
  expect(container.textContent).toBe(text);
  expect(container.querySelector(".content-measure-unit")).not.toBeNull();
});

it.each(["2026-12-19", "超过 24.8%", "150 亿元\n"])("does not reinterpret %s as a standalone amount", text => {
  const { container } = render(<ContentMeasure text={text} />);
  expect(container.textContent).toBe(text);
  expect(container.querySelector(".content-measure")).toBeNull();
});
