import { useAuth } from "../auth";

export default function HomePage() {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen bg-green-50 p-8">
      <div className="mx-auto max-w-xl rounded-xl bg-white p-8 shadow">
        <h1 className="text-2xl font-bold text-green-800">
          Welcome, {user?.name}
        </h1>
        <p className="mt-2 text-sm text-gray-500">
          You have {user?.permissions.length} permissions.
        </p>
        <button
          type="button"
          onClick={logout}
          className="mt-6 rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-50"
        >
          Log out
        </button>
      </div>
    </div>
  );
}
