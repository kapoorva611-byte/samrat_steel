import BrandLogo from "../components/BrandLogo";
import { useText } from "../language";
import LanguageToggle from "../components/LanguageToggle";
import ThemeToggle from "../components/ThemeToggle";
import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../auth";
import { ErrorText, inputClass, primaryBtn } from "../components/ui";

export default function LoginPage() {
  const tr = useText();
  const { user, login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  if (user) return <Navigate to="/" replace />;
  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      await login(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("Login failed"));
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <div className="flex min-h-screen">
      <div className="hidden w-1/2 flex-col justify-between bg-green-900 p-12 text-green-50 lg:flex">
        <BrandLogo tone="white" className="block w-72 max-w-full" />
        <div>
          <p className="max-w-md text-3xl font-semibold leading-snug">{tr("Samrat Steel inventory")}</p>
          <p className="mt-4 max-w-md text-green-200">
            {tr("Manage stock across your godowns and showrooms in Darbhanga.")}
          </p>
        </div>
        <p className="text-sm text-green-300">{tr("Authorised staff only")}</p>
      </div>
      <div className="relative flex flex-1 items-center justify-center bg-white px-6 py-20">
        <div className="absolute right-4 top-4 flex gap-2 md:right-8 md:top-6">
          <LanguageToggle />
          <ThemeToggle />
        </div>
        <form onSubmit={handleSubmit} className="w-full max-w-sm">
          <BrandLogo className="mb-7 block w-60 max-w-full lg:hidden" />
          <h1 className="text-2xl font-semibold text-gray-900">{tr("Sign in")}</h1>
          <p className="mt-1 text-sm text-gray-500">{tr("Use the email and password given to you by the owner.")}</p>
          <label className="mt-8 block text-sm font-medium text-gray-700">
            {tr("Email")}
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
            {tr("Password")}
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
            {submitting ? tr("Signing in...") : tr("Sign in")}
          </button>
          <p className="mt-4 text-center text-sm text-gray-500">
            {tr("Forgot your password? Ask the owner to reset it.")}
          </p>
        </form>
      </div>
    </div>
  );
}
