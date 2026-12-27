import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Share2, Download } from "lucide-react";
import { ErrorText, secondaryBtn } from "../components/ui";
import { useText } from "../language";

export function PdfActions({
  pdf,
  file,
  label = "Download PDF",
  whatsapp = false,
}: {
  pdf: string;
  file: string;
  label?: string;
  whatsapp?: boolean;
}) {
  const tr = useText();
  const [message, notice] = useState("");
  const share = useMutation({
    mutationFn: async () => {
      const response = await fetch(pdf);
      if (!response.ok || !response.headers.get("Content-Type")?.includes("pdf"))
        throw Error("Could not load PDF");
      const f = new File([await response.blob()], file, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [f] })) {
        try {
          await navigator.share({ files: [f], title: file });
          return;
        } catch (e) {
          if ((e as Error).name === "AbortError") return;
        }
      }
      const a = document.createElement("a");
      a.download = file;
      a.href = URL.createObjectURL(f);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      notice(tr("Downloaded. Attach this PDF in WhatsApp."));
    },
  });
  return (
    <>
      <a className={secondaryBtn} href={pdf} download={file}>
        <Download size={18} />
        {tr(label)}
      </a>
      <button className={secondaryBtn} onClick={() => share.mutate()} disabled={share.isPending}>
        <Share2 size={18} />
        {tr(whatsapp ? "Share via WhatsApp" : "Share")}
      </button>
      <ErrorText error={share.error} />
      {message && <p role="status">{message}</p>}
    </>
  );
}
