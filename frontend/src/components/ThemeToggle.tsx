import { useText } from "../language";
import { useState } from "react";
import { Moon, Sun } from "lucide-react";

export default function ThemeToggle() {
  const tr = useText();
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  const label = dark ? tr("Light mode") : tr("Dark mode");

  function toggle() {
    const mode = dark ? "light" : "dark";
    document.documentElement.dataset.theme = mode;
    setDark(!dark);
    try {
      localStorage.setItem("samrat-theme", mode);
    } catch {
      // Storage can be disabled in private browsing. The current page still switches.
    }
  }

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={toggle}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-2 text-sm font-medium text-gray-700 hover:bg-gray-50 md:px-3"
    >
      {dark ? <Sun size={19} aria-hidden /> : <Moon size={19} aria-hidden />}
      <span className="hidden md:inline">{label}</span>
    </button>
  );
}
