import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ELEMENT_COLOR, visualElement } from "../lib/battleFx/arena";
import type { StoryPicture } from "../lib/storyPictures";

/**
 * The book's own pictures, brought to life: a slow pan and zoom across each one
 * (the camera drifts, the picture never jumps), motes of the reader's element
 * rising through it, and a soft cross-fade from one picture to the next. The
 * story's words stay on the page around them.
 *
 * Only transform and opacity move, so it costs the phone nothing but the
 * pictures themselves, which load one at a time as they come up. Reduced motion
 * shows each picture still, and they change only when tapped.
 */

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** True while the element is on screen: nothing animates off screen. */
function useInView<T extends Element>() {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setInView(true); return; }
    const io = new IntersectionObserver((es) => setInView(es.some((e) => e.isIntersecting)), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, inView] as const;
}

/** Specks of the reader's element drifting up through the picture. */
function Motes({ element, mastery, count = 14 }: { element?: string | null; mastery?: string | null; count?: number }) {
  const c = ELEMENT_COLOR[visualElement(element, mastery)] ?? ELEMENT_COLOR.none;
  return (
    <div aria-hidden="true" className="shade-motes absolute inset-0 overflow-hidden pointer-events-none">
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          style={{
            "--x": `${(i * 37) % 100}%`, "--d": `${6 + ((i * 7) % 6)}s`, "--delay": `${-((i * 1.3) % 9)}s`,
            "--s": `${3 + ((i * 5) % 4)}px`, "--c": i % 3 ? c.glow : c.core,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}

/** One picture with the camera drifting across it. `variant` picks which way it drifts. */
export function StoryPictureFrame({
  picture, variant = 0, element, mastery, className = "aspect-[16/9]", children,
}: {
  picture: StoryPicture; variant?: number; element?: string | null; mastery?: string | null; className?: string; children?: ReactNode;
}) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const [failed, setFailed] = useState(false);
  // A picture the library can't serve leaves no empty black box behind.
  if (failed) return null;
  return (
    <div ref={ref} className={`relative overflow-hidden bg-black ${className}`}>
      <img
        src={picture.src} alt={picture.alt} loading="lazy" decoding="async" onError={() => setFailed(true)}
        className={`absolute inset-0 w-full h-full object-cover shade-kenburns shade-kenburns-${variant % 4} ${inView ? "" : "shade-paused"}`}
      />
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/20" />
      {inView && <Motes element={element} mastery={mastery} count={8} />}
      {children}
    </div>
  );
}

/**
 * A chapter's pictures in turn, each held about seven seconds before it
 * fades into the next. Tap the picture, or a dot, to move on yourself.
 */
export function StoryPictureShow({
  pictures: all, element, mastery, className = "h-56 sm:h-72", children, fallback = null,
}: {
  pictures: StoryPicture[]; element?: string | null; mastery?: string | null; className?: string; children?: ReactNode;
  /** Shown instead when none of the pictures will load. */
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const pictures = all.filter((p) => !failed.has(p.src));
  const [ref, inView] = useInView<HTMLDivElement>();
  const [at, setAt] = useState(0);
  // Only the picture showing and the one after it are fetched, so a phone loads them one at a time.
  const [loaded, setLoaded] = useState<Set<string>>(() => new Set(all.slice(0, 2).map((p) => p.src)));
  const [paused, setPaused] = useState(false);
  const still = prefersReducedMotion();
  const n = pictures.length;

  const go = (i: number) => {
    const next = ((i % n) + n) % n;
    setLoaded((s) => new Set(s).add(pictures[next].src).add(pictures[(next + 1) % n].src));
    setAt(next);
  };

  useEffect(() => {
    if (still || !inView || paused || n < 2) return;
    const t = window.setTimeout(() => go(at + 1), 7000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, inView, paused, still, n]);


  useEffect(() => { if (at >= n && n) setAt(0); }, [at, n]);
  if (!n) return <>{fallback}</>;
  const shown = Math.min(at, n - 1);
  return (
    <div
      ref={ref}
      className={`relative overflow-hidden bg-black select-none ${className}`}
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      role="group" aria-roledescription="slideshow" aria-label="Pictures from this chapter of the book"
    >
      <button type="button" onClick={() => go(at + 1)} className="absolute inset-0 w-full h-full cursor-pointer" aria-label="Next picture">
        {pictures.map((p, i) =>
          loaded.has(p.src) || i === shown ? (
            <img
              key={p.src} src={p.src} alt={i === shown ? p.alt : ""} aria-hidden={i !== shown} decoding="async"
              onError={() => setFailed((f) => new Set(f).add(p.src))}
              className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-[1400ms] ease-out shade-kenburns shade-kenburns-${i % 4} ${
                i === shown ? "opacity-100" : "opacity-0"
              } ${inView && i === shown ? "" : "shade-paused"}`}
            />
          ) : null,
        )}
      </button>
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-black/30 pointer-events-none" />
      {inView && <Motes element={element} mastery={mastery} />}
      <p className="sr-only" aria-live="polite">{pictures[shown].alt}</p>
      {children}
      {n > 1 && (
        <div className="absolute top-1 right-1 flex">
          {pictures.map((p, i) => (
            <button
              key={p.src} type="button" onClick={() => go(i)} aria-label={`Picture ${i + 1} of ${n}`} aria-current={i === shown}
              className="w-7 h-11 flex items-center justify-center focus-visible:outline-2 focus-visible:outline-fuchsia-400"
            >
              <span className={`block h-1.5 rounded-full transition-[width,background-color] duration-300 ${i === shown ? "w-4 bg-white" : "w-1.5 bg-white/50"}`} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
