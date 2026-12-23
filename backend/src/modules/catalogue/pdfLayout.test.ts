import { expect, it } from "vitest";
import { layout, type Label } from "./pdfLayout.js";

const info = { brand: "Test manufacturer", category: "Chairs" };
const label = (text: string, x: number, y: number, h = 10, w = 10): Label => ({ text, x, y, h, w });

it("keeps touching swatches together, ignores page numbers and preserves codes without inventing names", () => {
  const p = layout(
    [
      label("CH012", 60, 100, 18),
      label("W 600 x D 500 x H 800", 60, 135),
      label("Available Colours", 60, 155),
      label("09", 63, 173, 8),
      label("04", 79, 173, 8),
      label("23", 101, 173, 8),
      label("19", 60, 565, 8),
      label("Corner Chair", 600, 100, 18),
      label("W 805 x D 605 x H 822", 600, 135),
      label("Available Colours", 600, 155),
      label("15", 600, 173, 8),
    ],
    1000,
    600,
    info,
  );
  expect(p.models.map((m) => m.data.name)).toEqual(["CH012", "Corner Chair"]);
  expect(p.models[0]?.data.modelCode).toBe("CH012");
  expect(p.models[0]?.data.variants).toEqual([{ colourCode: "09/04" }, { colourCode: "23" }]);
  expect(p.models[1]?.data.variants).toEqual([{ colourCode: "15" }]);
});
it("preserves manufacturer reference samples without applying them to every model", () => {
  const p = layout(
    ["Walnut", "Blue", "Sand"].flatMap((name, i) => [
      label(String(i + 1), 70, 80 + i * 30, 9),
      label("AB" + i, 90, 75 + i * 30, 7),
      label(name, 90, 83 + i * 30, 7),
    ]),
    950,
    600,
    info,
  );
  expect(p.library.map((s) => s.name)).toEqual(["Walnut", "Blue", "Sand"]);
  expect(p.models).toHaveLength(0);
});
it("requires review of both models in one lifestyle picture", () => {
  const p = layout(
    [label("Studio – Corner Sofa", 10, 30, 20), label("Studio – Center Table", 10, 65, 20)],
    800,
    500,
    info,
  );
  expect(p.models).toHaveLength(2);
  expect(p.models.every((m) => m.caution.startsWith("Shared"))).toBe(true);
});
