export type ImageRef = {
  id: number;
  variantId: number | null;
  kind: "PHOTO" | "COLOUR_SAMPLE";
  isPrimary: boolean;
  position: number;
};

export const imageUrl = (id: number, size: "thumb" | "medium") => `/api/images/${id}/${size}`;

// Which photo to show: a variant's own photo first, otherwise the product's main photo.
// Colour samples are never used as product photos.
export function pickImageId(images: ImageRef[] | undefined, variantId?: number): number | null {
  const photos = (images ?? []).filter((i) => i.kind === "PHOTO");
  if (photos.length === 0) return null;

  if (variantId !== undefined) {
    const own = photos.find((i) => i.variantId === variantId);
    if (own) return own.id;
  }

  const wholeProduct = photos.filter((i) => i.variantId === null);
  const main = wholeProduct.find((i) => i.isPrimary) ?? wholeProduct[0];
  return (main ?? photos[0]).id;
}

// The verified manufacturer colour sample of a variant, if one was uploaded
export function sampleImageId(images: ImageRef[] | undefined, variantId: number): number | null {
  return images?.find((i) => i.kind === "COLOUR_SAMPLE" && i.variantId === variantId)?.id ?? null;
}
