import { useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { imageUrl } from "../images";

export default function Thumb({
  imageId,
  size = 48,
  alt = "",
}: {
  imageId: number | null;
  size?: number;
  alt?: string;
}) {
  const [failedId, setFailedId] = useState<number | null>(null);

  if (!imageId || failedId === imageId) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex shrink-0 items-center justify-center rounded-md bg-gray-100 text-gray-400"
      >
        <ImageIcon size={Math.round(size / 2.5)} />
      </div>
    );
  }

  return (
    <img
      src={imageUrl(imageId, "thumb")}
      alt={alt}
      loading="lazy"
      onError={() => setFailedId(imageId)}
      style={{ width: size, height: size }}
      className="shrink-0 rounded-md border border-gray-200 bg-white object-contain"
    />
  );
}
