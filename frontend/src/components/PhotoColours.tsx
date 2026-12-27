import { useState } from "react";
import { useText } from "../language";
import { photoColours, pixelHex } from "../photoColours";
import { secondaryBtn } from "./ui";

export function PhotoColours({ photos, selected, choose }: {
  photos: string[]; selected?: string; choose: (value: string) => void;
}) {
  const tr = useText();
  const [index, setIndex] = useState(0);
  if (!photos.length) return null;
  const i = Math.min(index, photos.length - 1);
  return <div className="space-y-2">
    <p>{tr("Choose a suggested shade or tap the photo. Colours are approximate.")}</p>
    <PhotoPicker key={photos[i]} src={photos[i]} selected={selected} choose={choose} />
    {photos.length > 1 && <button className={secondaryBtn} type="button"
      onClick={() => setIndex((i + 1) % photos.length)}>{tr("Next photo")} ({i + 1}/{photos.length})</button>}
  </div>;
}

function PhotoPicker({ src, selected, choose }: {
  src: string; selected?: string; choose: (value: string) => void;
}) {
  const tr = useText();
  const [tones, setTones] = useState<string[]>([]);
  const [failed, fail] = useState(false);
  function read(image: HTMLImageElement, point?: { x: number; y: number }) {
    try {
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 120 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return fail(true);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      if (!point) return setTones(photoColours(ctx.getImageData(0, 0, canvas.width, canvas.height)));
      const x = Math.min(canvas.width - 1, Math.floor(point.x * canvas.width));
      const y = Math.min(canvas.height - 1, Math.floor(point.y * canvas.height));
      const [r, g, b, alpha] = ctx.getImageData(x, y, 1, 1).data;
      if (alpha >= 180) choose(pixelHex(r, g, b));
    } catch { fail(true); }
  }
  return <>
    <img src={src} alt={tr("Choose colour from photo")} className="mx-auto max-h-52 max-w-full cursor-crosshair rounded-lg"
      onLoad={e => read(e.currentTarget)} onError={() => fail(true)}
      onClick={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        read(e.currentTarget, { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height });
      }} />
    {failed && <p role="alert">{tr("Could not read this photo.")}</p>}
    <div className="flex flex-wrap gap-2">
      {tones.map(hex => <button key={hex} type="button" aria-label={tr("Use colour") + " " + hex}
        aria-pressed={selected === hex} style={{ backgroundColor: hex }}
        className="h-11 w-11 rounded-lg border border-gray-400 aria-pressed:ring-2 aria-pressed:ring-green-700 aria-pressed:ring-offset-2"
        onClick={() => choose(hex)}/>)}
    </div>
    {selected && <p role="status" className="flex items-center gap-2">
      <span className="h-6 w-6 rounded border" style={{backgroundColor:selected}}/>{selected}
      <button type="button" className="min-h-11 underline" onClick={() => choose("")}>{tr("Clear")}</button>
    </p>}
  </>;
}
