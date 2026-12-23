import { Languages } from "lucide-react";
import { toggleLanguage, useLanguage } from "../language";
import { secondaryBtn } from "./ui";

export default function LanguageToggle() {
  const isHindi = useLanguage() === "hi";
  return (
    <button type="button" className={secondaryBtn + " px-2"} onClick={toggleLanguage}
      lang={isHindi ? "en" : "hi"}>
      <Languages size={18} className="hidden sm:inline" aria-hidden />
      {isHindi ? "English" : "हिन्दी"}
    </button>
  );
}
