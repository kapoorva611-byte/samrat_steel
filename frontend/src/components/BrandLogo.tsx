type Props = {
  compact?: boolean;
  tone?: "auto" | "white" | "print";
  className?: string;
};

/** Use the supplied artwork and its native aspect ratio on every surface. */
export default function BrandLogo({ compact = false, tone = "auto", className = "" }: Props) {
  const base = compact ? "/brand/samrat-steel-ss" : "/brand/samrat-steel-logo";
  const dimensions = compact ? { width: 320, height: 320 } : { width: 1264, height: 260 };
  return (
    <span className={`brand-logo ${className}`}>
      {tone === "auto" ? (
        <>
          <img {...dimensions} className="brand-light" src={base + ".svg"} alt="Samrat Steel" />
          <img {...dimensions} className="brand-dark" src={base + "-white.svg"} alt="Samrat Steel" />
        </>
      ) : (
        <img {...dimensions} src={base + (tone === "print" ? "-black.svg" : "-white.svg")} alt="Samrat Steel" />
      )}
    </span>
  );
}
