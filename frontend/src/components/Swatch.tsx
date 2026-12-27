import { useState } from "react";
import { useText } from "../language";
import { imageUrl } from "../images";

const SIZES = { sm: 20, md: 36, lg: 56 } as const;
const HEX = /^#[0-9a-f]{6}$/i;

export type SwatchState = "verified" | "approximate" | "unknown";

export function swatchState(hex: string | null | undefined, sampleImageId: number | null | undefined): SwatchState {
  if (sampleImageId) return "verified";
  if (hex && HEX.test(hex)) return "approximate";
  return "unknown";
}

export const SWATCH_TEXT: Record<SwatchState, string> = {
  verified: "Verified manufacturer sample",
  approximate: "Approximate colour, may differ from the real product",
  unknown: "Actual colour not known",
};

// One small colour sample. It shows one of three honest states:
//   verified    = a manufacturer sample photo was uploaded
//   approximate = a swatch colour was chosen (dashed edge and a ≈ mark)
//   unknown     = only the code is known (grey stripes)
export default function Swatch({
  code,
  hex,
  sampleImageId,
  library,
  name,
  size = "md",
  showCode = false,
}: {
  code?: string | null;
  hex?: string | null;
  sampleImageId?: number | null;
  library?: { brandId: number; id: number };
  name?: string | null;
  size?: keyof typeof SIZES;
  showCode?: boolean;
}) {
  const tr = useText();
  const px = SIZES[size];
  const [failed, setFailed] = useState<string>();
  const src = sampleImageId ? imageUrl(sampleImageId, "thumb") : library ? `/api/brands/${library.brandId}/colours/${library.id}/sample` : undefined;
  const state = swatchState(hex, src === failed ? null : sampleImageId ?? library?.id);
  const who = [code ? `${tr("code")} ${code}` : null, name].filter(Boolean).join(", ") || tr("no colour");
  const title = `${who}: ${tr(SWATCH_TEXT[state])}`;

  const border =
    state === "verified" ? "border-2 border-gray-700" : state === "approximate" ? "border border-dashed border-gray-500" : "border border-gray-300";

  return (
    <span className="inline-flex flex-col items-center gap-1" title={title}>
      <span
        role="img"
        aria-label={title}
        style={{ width: px, height: px }}
        className={`relative block shrink-0 overflow-hidden rounded-md ${border}`}
      >
        {state === "verified" && (
          <img loading="lazy" decoding="async" src={src} onError={() => setFailed(src)} alt="" className="h-full w-full object-cover" />
        )}
        {state === "approximate" && <span className="block h-full w-full" style={{ backgroundColor: hex as string }} />}
        {state === "unknown" && (
          <span
            className="block h-full w-full"
            style={{ backgroundImage: "repeating-linear-gradient(45deg,#e5e7eb 0 4px,#f9fafb 4px 8px)" }}
          />
        )}
        {size !== "sm" && state !== "unknown" && (
          <span className="absolute bottom-0 right-0 bg-white/85 px-0.5 text-[9px] leading-none text-gray-700">
            {state === "verified" ? "✓" : "≈"}
          </span>
        )}
      </span>
      {showCode && code && <span className="text-xs font-medium text-gray-700">{code}</span>}
    </span>
  );
}
