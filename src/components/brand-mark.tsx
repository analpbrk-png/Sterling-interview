import Link from "next/link";
import { brand } from "@/config/brand";
import { cx } from "@/components/ui";

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || "";
/** Intrinsic size of public/brand/sterling-logo.webp (the original Sterling logo). */
const LOGO_W = 2000;
const LOGO_H = 717;

/**
 * The original Sterling logo, unmodified. Width is set; height follows the
 * file's own aspect ratio. Its pale gold needs a dark ground, so in light
 * mode it sits on an ink plate (see .sterling-logo in globals.css); it is never recoloured.
 */
export function SterlingLogo({ width = 140, className, alt = "Sterling Study Abroad" }: { width?: number; className?: string; alt?: string }) {
  return (
    <span className={cx("sterling-logo", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${BASE_PATH}/brand/sterling-logo.webp`} alt={alt} width={LOGO_W} height={LOGO_H} style={{ width, height: "auto" }} decoding="async" />
    </span>
  );
}

/**
 * Only the bird from the original Sterling logo (for small spaces such as the
 * collapsed sidebar). The same unmodified image is shown, cropped by its box and
 * a clip that hides the start of the wordmark; nothing is redrawn or recoloured.
 */
// Bird bounds in the 2000×717 source image.
const BIRD = { x: 150, y: 125, w: 490, h: 475, textX: 604, textY: 213 };
export function SterlingBird({ size = 40, className, alt = "Sterling Study Abroad" }: { size?: number; className?: string; alt?: string }) {
  const k = size / BIRD.w;
  return (
    <span className={cx("sterling-bird relative inline-block overflow-hidden", className)} style={{ width: size, height: Math.round(BIRD.h * k) }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${BASE_PATH}/brand/sterling-logo.webp`} alt={alt} width={LOGO_W} height={LOGO_H} decoding="async"
        style={{
          position: "absolute", maxWidth: "none", width: LOGO_W * k, height: "auto", left: -BIRD.x * k, top: -BIRD.y * k,
          clipPath: `polygon(0 0, 100% 0, 100% ${(BIRD.textY / LOGO_H) * 100}%, ${(BIRD.textX / LOGO_W) * 100}% ${(BIRD.textY / LOGO_H) * 100}%, ${(BIRD.textX / LOGO_W) * 100}% 100%, 0 100%)`,
        }} />
    </span>
  );
}

export function BrandMark({ href = "/", compact = false, label = true }: { href?: string; compact?: boolean; label?: boolean }) {
  return (
    <Link href={href} className="inline-flex items-center gap-3 min-w-0" aria-label={`${brand.name} home`}>
      <SterlingLogo width={compact ? 112 : 136} alt="" />
      {label && (
        <span className="hidden sm:inline-flex items-center gap-3 min-w-0">
          <span aria-hidden className="h-6 w-px bg-line-strong" />
          <span className="font-display text-[13px] font-medium text-ink-2 tracking-wide uppercase truncate">{brand.shortName}</span>
        </span>
      )}
    </Link>
  );
}

/**
 * Full-width ink bar carrying the logo, with the gold rule underneath. Used on every
 * page in light mode too, so the pale gold logo always sits on its proper dark ground.
 */
export function BrandBar({ children, width = 120, sticky = false, className, innerClassName }: {
  children?: React.ReactNode; width?: number; sticky?: boolean; className?: string; innerClassName?: string;
}) {
  return (
    <header className={cx("bg-sidebar text-sidebar-ink pt-[env(safe-area-inset-top)]", sticky && "sticky top-0 z-20", className)}>
      <div className={cx("mx-auto flex h-14 sm:h-16 w-full max-w-5xl items-center gap-3 px-4 sm:px-6", innerClassName)}>
        <SterlingLogo width={width} className="on-dark" />
        {children}
      </div>
      <div className="brand-rule opacity-80" />
    </header>
  );
}
