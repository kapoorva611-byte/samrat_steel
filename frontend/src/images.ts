export type ImageRef = {
  id: number;
  variantId: number | null;
  isPrimary: boolean;
  position: number;
};

export const imageUrl = (id: number, size: "thumb" | "medium") =>
  `/api/images/${id}/${size}`;

export function pickImageId(images: ImageRef[] | undefined, variantId?: number): number | null {
  if (!images || images.length === 0) return null;

  if (variantId !== undefined) {
    const own = images.find((image) => image.variantId === variantId);
    if (own) return own.id;
  }

  const wholeProduct = images.filter((image) => image.variantId === null);
  const main = wholeProduct.find((image) => image.isPrimary) ?? wholeProduct[0];
  return (main ?? images[0]).id;
}
