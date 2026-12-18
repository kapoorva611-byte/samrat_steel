import { Outlet } from "react-router-dom";
import { useAuth } from "../auth";

export default function RequirePermission({ permission }: { permission: string }) {
  const { can } = useAuth();
  if (!can(permission)) return <p className="text-gray-600">You do not have access to this page.</p>;
  return <Outlet />;
}
