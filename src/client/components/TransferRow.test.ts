import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TransferRow } from "./TransferRow";
import { t } from "~/client/i18n";

// ₹3,235.00 from the viewer (Sam) to Asha.
const html = renderToStaticMarkup(
  createElement(TransferRow, {
    from: { name: "Sam", isViewer: true },
    to: { name: "Asha" },
    paise: 3235_00,
    sentence: "Sam pays Asha",
  }),
);

describe("TransferRow", () => {
  it("shows the viewer as You and everyone else by name", () => {
    expect(html).toContain(`>${t("settle.youName")}</span>`);
    expect(html).toContain(">Asha</span>");
    expect(html).not.toContain(">Sam</span>");
  });

  it("reads as one sentence, with the drawing hidden from screen readers", () => {
    expect(html).toContain('<span class="sr-only">Sam pays Asha</span>');
    expect(html.match(/aria-hidden="true"/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it("labels the amount and never truncates it", () => {
    expect(html).toContain(t("settle.amount"));
    expect(html).toContain("₹3,235.00");
    expect(html).toMatch(/whitespace-nowrap[^>]*>.*₹3,235\.00/);
  });
});
