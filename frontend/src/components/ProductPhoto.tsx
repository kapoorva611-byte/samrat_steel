import { useText } from "../language";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { DisplayPhoto } from "../images";
import Modal from "./Modal";
import Thumb from "./Thumb";
import { secondaryBtn } from "./ui";

type Props = { photo?: DisplayPhoto; name: string };

export function ProductPhoto({ photo, name, large = false }: Props & { large?: boolean }) {
  const tr = useText();
  const [failed, setFailed] = useState("");
  const src = large ? photo?.medium : photo?.thumb;
  const height = large ? "h-64 md:h-96" : "h-48";
  return (
    <div className={`relative flex w-full items-center justify-center bg-stone-50 ${height}`}>
      {src && failed !== src ? (
        <img className="size-full object-contain" src={src} alt={name} loading={large ? "eager" : "lazy"}
          onError={() => setFailed(src)} />
      ) : (
        <span className="text-sm text-stone-500">{src ? tr("Photo unavailable") : tr("No photo yet")}</span>
      )}
      {photo?.pending && <span className="absolute bottom-2 left-2 rounded bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900">
        {tr("Pending review")}
      </span>}
    </div>
  );
}

export function ProductThumb({ photo, name, size = 56 }: Props & { size?: number }) {
  const tr = useText();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState("");
  if (!photo || failed === photo.thumb) return <Thumb imageId={null} size={size} />;
  return (
    <>
      <button type="button" aria-label={`Enlarge ${name} photo`} className="relative shrink-0 cursor-zoom-in rounded-lg border border-gray-200 bg-white hover:border-green-600"
        onClick={(event) => {
          // The stock row is also an expandable summary.
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}>
        <img width={size} height={size} style={{width: size, height: size}} className="rounded-lg object-contain"
          loading="lazy" src={photo.thumb} alt={name} onError={() => setFailed(photo.thumb)} />
        {photo.pending && <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-900">{tr("Review")}</span>}
      </button>
      {open && createPortal(
        <Modal open onClose={() => setOpen(false)} title={name}>
          <ProductPhoto photo={photo} name={name} large />
          <button type="button" className={secondaryBtn + " mt-4 w-full"} onClick={() => setOpen(false)}>{tr("Close")}</button>
        </Modal>, document.body,
      )}
    </>
  );
}
