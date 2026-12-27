import { Statement } from "./Statement";
import { History, Customers, Daily, Business } from "./History";
import { Link, Routes, Route, useParams, useSearchParams, Navigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useGodowns } from "../hooks";
import { useText } from "../language";
import { Card, PageHeader, primaryBtn, secondaryBtn, ErrorText, Loading } from "../components/ui";
import { Checkout } from "./Checkout";
import Document from "./Document";
import {
  blankForm,
  blankPayment,
  copyForm,
  type Draft,
  type Kind,
  type Detail,
  type Settings,
  displayDate,
} from "./model";

type Held = { data: Draft; id: string; updatedAt: string; godown: { name: string } };
function useDrafts(enabled = true) {
  return useQuery({ queryKey: ["sales", "drafts"], queryFn: () => api<Held[]>("/sales/drafts"), enabled });
}
function HeldBills() {
  const tr = useText(),
    list = useDrafts(),
    client = useQueryClient();
  const discard = useMutation({
    mutationFn: (id: string) => api("/sales/drafts/" + id, { method: "DELETE" }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["sales", "drafts"] }),
  });
  return (
    <>
      <PageHeader title="Held bills">
        <Link to="/sales/new" className={primaryBtn}>
          {tr("New bill")}
        </Link>
      </PageHeader>
      <ErrorText error={list.error || discard.error} />
      {list.isLoading && <Loading />}
      {list.data?.length === 0 && <p>{tr("No drafts")}</p>}
      {list.data?.map((d) => (
        <Card className="mb-3 flex flex-wrap items-center justify-between gap-2" key={d.id}>
          <div>
            <b>
              {tr(d.data.form.kind)} · {d.data.form.buyer.name || tr("Walk-in")}
            </b>
            <p>
              {d.godown.name} · {d.data.form.items.length} {tr("Items")} · {displayDate(d.updatedAt)}
            </p>
          </div>
          <Link className={primaryBtn} to={"/sales/new?draft=" + d.id}>
            {tr("Resume")}
          </Link>
          <button
            className={secondaryBtn}
            onClick={() => {
              if (window.confirm(tr("Discard this draft?"))) discard.mutate(d.id);
            }}
          >
            {tr("Discard")}
          </button>
        </Card>
      ))}
    </>
  );
}
function Start({ kind }: { kind: Kind }) {
  const [params] = useSearchParams(),
    tr = useText();
  const key = params.get("draft") ?? undefined,
    source = params.get("source") || params.get("copy");
  const settings = useQuery({
    queryKey: ["sales", "settings"],
    queryFn: () => api<Settings>("/sales/settings"),
  });
  const places = useGodowns(),
    drafts = useDrafts(!!key);
  const original = useQuery({
    queryKey: ["sales", "doc", Number(source)],
    queryFn: () => api<Detail>("/sales/documents/" + source),
    enabled: !!source,
  });
  const error = places.error || drafts.error || settings.error || original.error;
  if (error) return <ErrorText error={error} />;
  if (!places.data || !settings.data || (source && !original.data) || (key && !drafts.data))
    return <Loading />;
  const locations = places.data.filter((g) => g.isActive);
  if (!locations.length) return <p>{tr("Choose an assigned, active location")}</p>;
  const draft = key ? drafts.data?.find((d) => d.id === key)?.data : undefined;
  if (key && !draft)
    return (
      <Link className={secondaryBtn} to="/sales/held">
        {tr("Held bills")}
      </Link>
    );
  const form = original.data
    ? copyForm(original.data, kind, params.has("source"))
    : blankForm(kind, locations[0].id);
  return (
    <Checkout
      key={kind + params.toString()}
      settings={settings.data}
      locations={locations}
      draftKey={key}
      initial={draft ?? { form, mode: "Cash", payment: [blankPayment()] }}
    />
  );
}
function Ledger() {
  return <Statement key={useParams().id} />;
}
function Show() {
  return <Document id={Number(useParams().id)} />;
}
export default function SalesPage() {
  const { user } = useAuth();
  if (!["Admin", "Staff", "Billing Staff", "Godown Manager"].includes(user?.role ?? ""))
    return <Navigate to="/" replace />;
  return (
    <Routes>
      <Route path="new" element={<Start kind="BILL" />} />
      <Route path="quote" element={<Start kind="QUOTE" />} />
      <Route path="order" element={<Start kind="ORDER" />} />
      <Route path="held" element={<HeldBills />} />
      <Route path="view/:id" element={<Show />} />
      {["history", "orders", "quotes"].map((view) => (
        <Route key={view} path={view} element={<History key={view} view={view} />} />
      ))}
      <Route path="due" element={<Customers pending />} />
      <Route path="customers" element={<Customers />} />
      <Route path="customers/:id" element={<Ledger />} />
      {user?.role === "Admin" && (
        <>
          <Route path="daily" element={<Daily />} />
          <Route path="settings" element={<Business />} />
        </>
      )}
      <Route path="*" element={<Navigate to="/sales/new" replace />} />
    </Routes>
  );
}
