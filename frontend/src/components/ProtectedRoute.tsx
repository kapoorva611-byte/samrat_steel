import { useText } from "../language";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth";

export default function ProtectedRoute() {
  const tr = useText();
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <p className="p-8 text-gray-500">{tr("Loading...")}</p>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (user.mustChangePassword && location.pathname !== "/account") {
    return <Navigate to="/account" replace />;
  }
  return <Outlet />;
}
