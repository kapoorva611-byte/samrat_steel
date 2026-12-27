import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useText } from "../language";
import { primaryBtn } from "./ui";

export default function AppStatus() {
  const tr = useText();
  const client = useQueryClient();
  const offline = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    function disconnected() {offline.current?.showModal();}
    async function reconnect() {
      if (!navigator.onLine) return;
      try {
        await client.invalidateQueries({refetchType:"active",predicate:q=>q.queryKey[0]!=="purchase-import"}, {throwOnError:true});
        if (navigator.onLine) offline.current?.close();
      } catch { /* keep stale stock covered until a successful refresh */ }
    }
    if (!navigator.onLine) disconnected();
    window.addEventListener("offline",disconnected);
    window.addEventListener("online",reconnect);
    return ()=>{
      window.removeEventListener("offline",disconnected);
      window.removeEventListener("online",reconnect);
    };
  },[client]);
  return (
    <dialog ref={offline} onCancel={e=>e.preventDefault()} className="m-auto max-w-sm rounded-xl bg-white p-6 text-gray-900 backdrop:bg-gray-900">
      <h2 className="text-xl font-semibold">{tr("Connection lost")}</h2>
      <p className="my-3">{tr("Reconnect to check stock or save changes. Your form is still open.")}</p>
      <button className={primaryBtn} onClick={()=>window.dispatchEvent(new Event("online"))}>{tr("Retry")}</button>
    </dialog>
  );
}
