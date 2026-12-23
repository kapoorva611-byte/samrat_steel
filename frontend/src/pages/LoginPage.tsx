import ThemeToggle from "../components/ThemeToggle";
import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../auth";
import { ErrorText, inputClass, primaryBtn } from "../components/ui";

export default function LoginPage() {
  const { user, login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  if (user) return <Navigate to="/" replace />;
  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <div className="flex min-h-screen">
      <div className="hidden w-1/2 flex-col justify-between bg-green-900 p-12 text-green-50 lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-600 font-semibold text-white">
            <img src="/favicon.svg" alt="" />
          </div>
          <span className="text-lg font-semibold">Samrat Steel</span>
        </div>
        <div>
          <p className="max-w-md text-3xl font-semibold leading-snug">Samrat Steel inventory</p>
          <p className="mt-4 max-w-md text-green-200">
            Manage stock across your godowns and showrooms in Darbhanga.
          </p>
        </div>
        <p className="text-sm text-green-300">Authorised staff only</p>
      </div>
      <div className="relative flex flex-1 items-center justify-center bg-white px-6 py-20">
        <div className="absolute right-4 top-4 md:right-8 md:top-6">
          <ThemeToggle />
        </div>
        <form onSubmit={handleSubmit} className="w-full max-w-sm">
          <p className="mb-3 font-semibold text-green-700 lg:hidden">Samrat Steel</p>
          <h1 className="text-2xl font-semibold text-gray-900">Sign in</h1>
          <p className="mt-1 text-sm text-gray-500">Use the email and password given to you by the owner.</p>
          <label className="mt-8 block text-sm font-medium text-gray-700">
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="username"
              className={inputClass}
            />
          </label>
          <label className="mt-4 block text-sm font-medium text-gray-700">
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              className={inputClass}
            />
          </label>
          <ErrorText error={error ? new Error(error) : null} />
          <button type="submit" disabled={submitting} className={`${primaryBtn} mt-6 w-full py-2.5`}>
            {submitting ? "Signing in..." : "Sign in"}
          </button>
          <p className="mt-4 text-center text-sm text-gray-500">
            Forgot your password? Ask the owner to reset it.
          </p>
        </form>
      </div>
    </div>
  );
}
