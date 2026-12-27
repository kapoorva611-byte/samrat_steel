import { expect, it } from "vitest";
import { photoColours } from "./photoColours";

it("suggests distinct visible colours without creating shades for white or transparent backgrounds", () => {
  const data = new Uint8ClampedArray(100 * 4);
  for (let i = 0; i < 100; i++) data.set(
    i < 30 ? [255, 255, 255, 255] : i < 60 ? [180, 8, 6, 255] :
    i < 80 ? [5, 30, 170, 255] : [255, 0, 255, 0], i * 4,
  );
  expect(photoColours({ data, width: 10, height: 10 })).toEqual(["#b40806", "#051eaa"]);
  data.fill(255);
  expect(photoColours({ data, width: 10, height: 10 })).toEqual([]);
});
