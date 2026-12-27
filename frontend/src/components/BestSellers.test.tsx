import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SalesGraphs } from "./BestSellers";

const empty = { units: 0, period: "all", brands: [], categories: [], products: [] };
it("shows an honest empty state before any sales are recorded", () => {
  const html = renderToStaticMarkup(<SalesGraphs overall={empty} monthly={[]}/>);
  expect(html).toContain("No sales recorded");
  expect(html).not.toContain("Top brands");
});

it("charts each group and labels quantities, including a month with no sales", () => {
  const brand = { id: 1, name: "Samrat", units: 12, history: { "2026-09": 12 }, brand: null, category: null, modelCode: null };
  const overall = { ...empty, units: 12, brands: [brand], categories: [{ ...brand, name: "Seats" }],
    products: [{ ...brand, name: "Vista", brand: "Samrat", category: "Seats", modelCode: "V1", units: 8 },
               { ...brand, id: 2, name: "Ruby", units: 4 }] };
  const html = renderToStaticMarkup(<SalesGraphs overall={overall}
    monthly={[{ ...empty, period: "2026-08" }, { ...overall, period: "2026-09" }]}/>);
  for (const text of ["Top brands", "Top models", "Top categories", "Vista", "Seats", "12 units sold", "width:50%", "height:0%"]) {
    expect(html).toContain(text);
  }
});
