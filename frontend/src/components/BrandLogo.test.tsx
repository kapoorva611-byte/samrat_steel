import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import BrandLogo from "./BrandLogo";

describe("Samrat Steel artwork", () => {
  it("provides both theme versions of the full logo with its original proportions", () => {
    const logo = renderToStaticMarkup(<BrandLogo />);
    expect(logo).toContain('src="/brand/samrat-steel-logo.svg"');
    expect(logo).toContain('src="/brand/samrat-steel-logo-white.svg"');
    expect(logo).toContain('alt="Samrat Steel"');
    expect(logo).toContain('width="1264" height="260"');
  });

  it("uses a square monogram for compact placements", () => {
    const logo = renderToStaticMarkup(<BrandLogo compact />);
    expect(logo).toContain('src="/brand/samrat-steel-ss.svg"');
    expect(logo).toContain('src="/brand/samrat-steel-ss-white.svg"');
    expect(logo).toContain('width="320" height="320"');
  });

  it("keeps the sidebar white and print header black in either theme", () => {
    const sidebar = renderToStaticMarkup(<BrandLogo tone="white" />);
    const print = renderToStaticMarkup(<BrandLogo tone="print" />);
    expect(sidebar).toContain('src="/brand/samrat-steel-logo-white.svg"');
    expect(print).toContain('src="/brand/samrat-steel-logo-black.svg"');
    expect(print).not.toContain("white.svg");
  });
});
