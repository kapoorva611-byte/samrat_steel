// A small, downsampled image is sufficient. Only suggest actual pixel colours,
// never turn a colour into a manufacturer code, a name or a new variant.
export function pixelHex(r: number, g: number, b: number) {
  return "#" + [r, g, b].map(value => value.toString(16).padStart(2, "0")).join("");
}

export function photoColours({ data, width, height }: Pick<ImageData, "data" | "width" | "height">) {
  type Bin = { weight: number; r: number; g: number; b: number };
  const bins = new Map<number, Bin>();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (data[i + 3] < 180 || Math.min(r, g, b) > 243) continue;
    const x = ((i / 4) % width + 0.5) / width;
    const y = (Math.floor(i / 4 / width) + 0.5) / height;
    const border = x < 0.12 || x > 0.88 || y < 0.12 || y > 0.88;
    const lightBackground = Math.min(r, g, b) > 205 && Math.max(r, g, b) - Math.min(r, g, b) < 36;
    const weight = (border ? 0.25 : 1) * (lightBackground ? 0.08 : 1);
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bin = bins.get(key) ?? { weight: 0, r: 0, g: 0, b: 0 };
    bin.weight += weight;
    bin.r += r * weight;
    bin.g += g * weight;
    bin.b += b * weight;
    bins.set(key, bin);
  }
  const shades: number[][] = [];
  for (const bin of [...bins.values()].sort((a, b) => b.weight - a.weight)) {
    if (bin.weight < width * height * 0.003) break;
    const rgb = [bin.r, bin.g, bin.b].map(c => Math.round(c / bin.weight));
    if (shades.some(s => Math.hypot(...s.map((c, i) => c - rgb[i])) < 58)) continue;
    shades.push(rgb);
    if (shades.length === 6) break;
  }
  return shades.map(([r, g, b]) => pixelHex(r, g, b));
}
