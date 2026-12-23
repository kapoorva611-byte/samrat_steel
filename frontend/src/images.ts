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
  return main?.id ?? (variantId === undefined ? photos[0].id : null);
}

export type PendingPhoto = {
  id: number;
  importId: number;
  revision: string;
  sampleCode?: string;
  productId: number;
  variantId: number | null;
  name: string;
  brand: string;
  modelCode: string | null;
  sku: string | null;
  page: number | null;
  sheet: string | null;
  row: number | null;
};

export function previewUrl(photo: PendingPhoto, size: "thumb" | "medium" = "thumb") {
  return `/api/catalogue-imports/${photo.importId}/images/${photo.id}/preview?size=${size}&revision=${encodeURIComponent(photo.revision)}`;
}

export type DisplayPhoto = { thumb: string; medium: string; pending: boolean };

// Keep approved photos first. A draft is a private preview, never an image ID.
export function productPhotos(images: ImageRef[], pending: PendingPhoto[] = [], variantId?: number): DisplayPhoto[] {
  const matches = (photo: { variantId: number | null }) =>
    variantId === undefined || photo.variantId === null || photo.variantId === variantId;
  const main = pickImageId(images, variantId);
  const approved = images.filter((i) => i.kind === "PHOTO" && matches(i))
    .sort((a, b) => Number(b.id === main) - Number(a.id === main));
  return [
    ...approved.map(({ id }) => ({ thumb: imageUrl(id, "thumb"), medium: imageUrl(id, "medium"), pending: false })),
    ...pending.filter((p) => !p.sampleCode && matches(p)).map((p) => ({ thumb: previewUrl(p), medium: previewUrl(p, "medium"), pending: true })),
  ];
}

// The verified manufacturer colour sample of a variant, if one was uploaded
export function sampleImageId(images: ImageRef[] | undefined, variantId: number): number | null {
  return images?.find((i) => i.kind === "COLOUR_SAMPLE" && i.variantId === variantId)?.id ?? null;
}
