import { useText } from "../language";
import { useEffect, useRef, type ReactNode } from "react";
import { primaryBtn, secondaryBtn } from "./ui";

export default function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className="m-auto w-full max-w-md rounded-xl border border-gray-200 bg-white p-0 shadow-xl backdrop:bg-black/40"
    >
      {open && (
        <div className="p-6">
          <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
          <div className="mt-3">{children}</div>
        </div>
      )}
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const tr = useText();
  const confirmClass = danger
    ? "inline-flex items-center justify-center rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800"
    : primaryBtn;

  return (
    <Modal open={open} onClose={onCancel} title={tr(title)}>
      <p className="text-sm text-gray-600">{tr(message)}</p>
      <div className="mt-6 flex justify-end gap-3">
        <button autoFocus onClick={onCancel} className={secondaryBtn}>
          {tr("Cancel")}
        </button>
        <button onClick={onConfirm} className={confirmClass}>
          {tr(confirmLabel)}
        </button>
      </div>
    </Modal>
  );
}
