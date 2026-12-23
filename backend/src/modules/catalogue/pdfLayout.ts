import type { Proposal } from "./catalogueSheet.js";

export type Box = { x: number; y: number; w: number; h: number };
export type Label = Box & { text: string }; // origin at the top left, y is the text baseline
export type Sample = { box: Box; code: string; name?: string; shortCode?: string };
export type Candidate = {
  data: Proposal;
  region: Box;
  samples: Sample[];
  caution: string;
};
export type Layout = { models: Candidate[]; library: Sample[] };
type Info = { brand: string; category: string };
const contains = (r: Box, t: Box) => t.x >= r.x && t.x < r.x + r.w && t.y >= r.y && t.y < r.y + r.h;
const dimension = /\b[WLDH][\s-]*\d+\s*[×x]\s*[WLDH]?\s*\d+/i;
const strip = (s: string) => s.replace(/^[•›»]\s*/, "").trim();
const codePattern = /^[A-Z]{2,8}[-/]?\d{2,}[A-Z0-9-]*$/i;
const categoryPattern =
  /\b(?:bedroom set|shoe (?:cabinet|rack)|(?:corner )?sofa|(?:center |dining |study )?table|chair|stool|wardrobe|cabinet|bed|bench|recliner|ladder|rack|bean bag|dresser|nightstand)s?\b/i;
const explicit = /^(?:product(?: name)?|model(?: name| no\.?| number| code)?|item code|name)\s*[:#-]\s*/i;
function product(title: string, info: Info, category?: string): Proposal {
  const name = title
    .replace(explicit, "")
    .replace(/\s*[-–]\s+/g, " – ")
    .trim();
  const modelCode =
    codePattern.test(name) || /^(?:model (?:code|number|no)|item code)/i.test(title) ? name : undefined;
  return {
    brand: info.brand,
    category: category || name.match(categoryPattern)?.[0] || info.category,
    name,
    ...(modelCode && { modelCode }),
    specifications: [],
    variants: [{}],
  };
}
function details(data: Proposal, lines: Label[]) {
  for (const { text } of lines) {
    const value = strip(text);
    if (!value || value.length > 200) continue;
    const pair = value.match(
      /^(height|length|depth|width|weight|material|dimensions|finish|series|sku|category|description|model (?:no\.?|code|number)|product code)\s*[:#-]\s*(.+)$/i,
    );
    if (pair) {
      const field = pair[1]!.toLowerCase(),
        val = pair[2]!;
      if (field === "sku" && data.variants.length === 1) data.variants[0]!.sku = val;
      else if (field.startsWith("model") || field === "product code") data.modelCode = val;
      else if (field === "category" || field === "description" || field === "series") data[field] = val;
      else data.specifications.push({ label: pair[1]!, value: val });
    } else if (dimension.test(value) || /^[•›»]/.test(text) || /^(?:mattress|seat height)/i.test(text)) {
      data.specifications.push({ label: dimension.test(value) ? "Dimensions" : "Details", value });
    }
  }
}

// In a colour key the printed number is on the sample, followed by an abbreviation and a name.
function referenceCards(text: Label[]) {
  const samples: Sample[] = [];
  for (const number of text.filter((t) => /^\d{1,4}$/.test(t.text))) {
    const h = number.h;
    const short = text.find(
      (t) =>
        t.x > number.x + number.w &&
        t.x < number.x + 4 * h &&
        t.y < number.y &&
        number.y - t.y < h &&
        /^[A-Z][A-Z0-9-]{1,9}$/.test(t.text),
    );
    if (!short) continue;
    const name = text.find(
      (t) =>
        Math.abs(t.x - short.x) < h / 2 && t.y > short.y && t.y - short.y < 1.6 * h && /[a-z]/i.test(t.text),
    );
    if (!name) continue;
    samples.push({
      code: number.text,
      shortCode: short.text,
      name: name.text,
      box: { x: number.x + number.w / 2 - h * 1.15, y: number.y - h * 1.5, w: 2.3 * h, h: 2.3 * h },
    });
  }
  return samples.length >= 3 ? samples : [];
}
function chips(heading: Label, lines: Label[]) {
  const chips: Sample[] = [];
  const unit = heading.h;
  const numbers = lines
    .filter(
      (t) =>
        t.y > heading.y &&
        t.y < heading.y + unit * 7 &&
        t.x >= heading.x - unit / 2 &&
        t.x < heading.x + unit * 23 &&
        t.h <= unit &&
        /^\d{1,4}(?:\s+\d{1,4})*$/.test(t.text),
    )
    .flatMap((t) => {
      const parts = t.text.split(/\s+/);
      return parts.map((code, i) => ({
        code,
        y: t.y,
        x: t.x + t.w / 2 + (i - (parts.length - 1) / 2) * unit * 1.56,
      }));
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const bands: (typeof numbers)[] = [];
  for (const token of numbers) {
    const band = bands.find((b) => Math.abs(b[0]!.y - token.y) < unit * 0.55);
    if (band) band.push(token);
    else bands.push([token]);
  }
  for (const band of bands) {
    let last = -Infinity;
    for (const { x, y, code } of band.sort((a, b) => a.x - b.x)) {
      if (x - last < unit * 0.55) continue;
      // Adjacent, touching chips are a single multi-tone option. Keep the printed order.
      if (x - last < unit * 1.84) {
        const prior = chips.at(-1)!;
        prior.code += "/" + code;
        prior.box.w = x + unit * 0.79 - prior.box.x;
      } else
        chips.push({ code, box: { x: x - unit * 0.79, y: y - unit * 1.08, w: unit * 1.58, h: unit * 1.58 } });
      last = x;
    }
  }
  return chips.filter((s, i) => chips.findIndex((t) => t.code === s.code) === i);
}

function grid(text: Label[], width: number, height: number, info: Info): Candidate[] {
  const headings = text.filter((t) => /^available colou?rs?$/i.test(t.text));
  const dimensions = text.filter((t) => dimension.test(t.text));
  if (width > height && dimensions.length >= 2 && (text.some((t) => t.text === "CMYK") || headings.length)) {
    for (const d of dimensions) {
      const isNear = (t: Label) => Math.abs(t.x - d.x) < d.h * 4 && Math.abs(t.y - d.y) < height * 0.28;
      if (!headings.some(isNear)) headings.push({ ...d, text: "", y: d.y + d.h * 6 });
    }
  }
  const models: Candidate[] = [];
  for (const heading of headings) {
    const half = width / 2,
      band = height / 2;
    const bx = heading.x >= half ? half : 0,
      by = heading.y >= band ? band : 0;
    const cell = { x: bx, y: by, w: half, h: band };
    const lines = text
      .filter((t) => contains(cell, t) && Math.abs(heading.x - t.x) < heading.h * 4)
      .sort((a, b) => a.y - b.y);
    const title = lines
      .filter(
        (t) =>
          t.y < heading.y &&
          t.h >= heading.h * 1.35 &&
          /[a-z]/i.test(t.text) &&
          !/^(?:CMYK|NEW|LAUNCH|NEW LAUNCH)$/i.test(t.text),
      )
      .at(-1);
    if (!title) continue;
    const content = lines.filter((t) => t.y > title.y && t.y < heading.y);
    const subtitle = content.find(
      (t) => t.y - title.y < 2.3 * heading.h && !dimension.test(t.text) && categoryPattern.test(t.text),
    );
    const above = lines.find(
      (l) =>
        title.y > l.y &&
        title.y - l.y < 1.4 * title.h &&
        l.h === title.h &&
        Math.abs(l.x - title.x) < title.h,
    );
    const data = product(above ? above.text + " " + title.text : title.text, info, subtitle?.text);
    details(data, joinLabels(content));
    const samples = heading.text
      ? chips(
          heading,
          text.filter((t) => contains(cell, t) && t.y < height * 0.92),
        )
      : [];
    if (samples.length) data.variants = samples.map((s) => ({ colourCode: s.code }));
    if (!samples.length) {
      const configuration = content.find((t) => /^with(out)? (storage|mirror)/i.test(t.text));
      const sizes = content.map((t) => t.text.match(/^(king|queen|single|double)\s*-/i)?.[1]).filter(Boolean);
      if (sizes.length || configuration)
        data.variants = (sizes.length ? sizes : [""]).map((s) => ({
          size: [configuration?.text, s].filter(Boolean).join(" "),
        }));
    }
    const left = heading.x - bx > half * 0.48;
    const region = {
      x: bx + half * (left ? 0.032 : 0.427),
      y: by + band * 0.042,
      w: half * (left ? 0.523 : 0.54),
      h: band * 0.906,
    };
    const caution = !samples.length
      ? "Check colour options on the page"
      : !data.specifications.length
        ? "Check model details"
        : "";
    models.push({ data, region, samples, caution });
  }
  return models;
}

function joinLabels(text: Label[]) {
  const lines: Label[] = [];
  for (const t of [...text].sort((a, b) => a.x - b.x)) {
    const line = lines.find(
      (l) => Math.abs(l.y - t.y) < l.h * 0.29 && t.x >= l.x + l.w - l.h * 0.14 && t.x - l.x - l.w < l.h * 1.1,
    );
    if (line) {
      line.text += " " + t.text;
      line.w = t.x + t.w - line.x;
    } else lines.push({ ...t });
  }
  return lines.sort((a, b) => a.y - b.y || a.x - b.x);
}
export function layout(text: Label[], width: number, height: number, info: Info): Layout {
  const unique = new Map(text.map((t) => [JSON.stringify([t.text, Math.round(t.x), Math.round(t.y)]), t]));
  text = [...unique.values()];
  const library = referenceCards(text);
  if (library.length) return { models: [], library };
  const cards = grid(text, width, height, info);
  if (cards.length) return { models: cards, library };
  if (text.filter((t) => /^\d+$/.test(t.text)).length > 10 && text.some((t) => /^[›•]/.test(t.text)))
    return { models: [], library };
  text = text.filter(
    (t) =>
      !text.some(
        (l) =>
          l !== t && l.y < t.y && l.y > t.y - t.h * 0.42 && l.x <= t.x && l.x + l.w > t.x && l.h >= t.h * 0.8,
      ),
  );
  const max = Math.max(0, ...text.map((t) => t.h));
  const lines = joinLabels(text);
  const explicitTitles = lines.filter((l) => explicit.test(l.text));
  const titles = explicitTitles.length
    ? explicitTitles
    : joinLabels(text.filter((t) => t.h >= max * 0.98)).filter(
        (t) =>
          t.text.length >= 3 &&
          t.text.length <= 100 &&
          !/^(?:new|launch|CMYK|index|colou?rs?|features|catalogue|available|page)\b/i.test(t.text) &&
          (categoryPattern.test(t.text) ||
            codePattern.test(t.text) ||
            explicit.test(t.text) ||
            /[-–]\s+\w/.test(t.text)),
      );
  const models: Candidate[] = [];
  for (const title of titles.slice(0, 80)) {
    const data = product(title.text, info);
    const following = lines.filter(
      (t) =>
        t.y > title.y &&
        t.y <
          (titles.find((k) => k.y > title.y + title.h && Math.abs(title.x - k.x) < width * 0.22)?.y ??
            height) &&
        (titles.length === 1 || Math.abs(title.x - t.x) < width * 0.28),
    );
    const variants = following
      .filter((t) =>
        /^(?:(?:[A-Z]+ )?\d+\s*(?:DR|door|-\s*tier)|(?:king|queen|single|double)\s+bed)\b/i.test(
          strip(t.text),
        ),
      )
      .map((t) =>
        strip(t.text)
          .split(/:|\s+[LWDH][ -]*\d/i)[0]!
          .trim(),
      );
    if (variants.length > 1) data.variants = [...new Set(variants)].map((size) => ({ size }));
    const colours = following.find((t) => /^(?:available )?colou?rs?\s*:/i.test(t.text));
    if (colours) {
      const vals = colours.text
        .split(":")
        .slice(1)
        .join(":")
        .split(/[,;]/)
        .map((t) => t.trim())
        .filter(Boolean);
      if (vals.length)
        data.variants = vals.map((value) => {
          const pair = value.match(/^(.+?)\s*\(([\w-]+)\)$/);
          return pair
            ? { colour: pair[1]!, colourCode: pair[2]! }
            : /^(?:[A-Z]+-?)?\d+$/i.test(value)
              ? { colourCode: value }
              : { colour: value };
        });
    }
    details(data, following);
    const region =
      title.x > width * 0.54
        ? { x: 0, y: 0, w: width * 0.54, h: height }
        : { x: width * 0.44, y: 0, w: width * 0.56, h: height };
    models.push({
      data,
      region,
      samples: [],
      caution: titles.length > 1 ? "Shared layout. Verify product and photo." : "Check title and options",
    });
  }
  return { models, library };
}
