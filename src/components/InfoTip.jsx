import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import "../info-tip.css";

/**
 * The ⓘ info bubble (December 2026).
 *
 * Partners read the headline; the technical detail sits one tap away. Put an
 * <InfoTip label="…">detail</InfoTip> beside a heading or a figure: the main
 * text stays to one or two plain sentences, the bubble carries the rest.
 *
 * Tap or click the ⓘ to open; tap elsewhere, press Escape or tap ⓘ again to
 * close. It is a real button (keyboard and screen readers reach it), the
 * bubble is linked to it, and it is placed on screen so it never runs off the
 * edge of a phone.
 *
 * label: what the detail is about, read out as "More about <label>".
 */
export function InfoTip({ label, children, width = 300 }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const buttonRef = useRef(null);
  const bubbleRef = useRef(null);
  const id = useId();

  const place = useCallback(() => {
    const b = buttonRef.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    const vw = window.innerWidth;
    const w = Math.min(width, vw - 24);
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(12, Math.min(left, vw - w - 12));
    const bubbleH = bubbleRef.current?.offsetHeight ?? 0;
    const below = r.bottom + 8;
    const above = r.top - 8 - bubbleH;
    const top = below + bubbleH > window.innerHeight - 8 && above > 8 ? above : below;
    setPos({ left, top, width: w });
  }, [width]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    function onPointer(e) {
      if (buttonRef.current?.contains(e.target) || bubbleRef.current?.contains(e.target)) return;
      setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("touchstart", onPointer);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("touchstart", onPointer);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  return (
    <span className="infotip">
      <button
        ref={buttonRef}
        type="button"
        className={`infotip-btn${open ? " open" : ""}`}
        aria-label={`More about ${label}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
          <circle cx="10" cy="10" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="10" cy="6.3" r="1.1" fill="currentColor" />
          <path d="M10 9v5.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <span
          ref={bubbleRef}
          id={id}
          className="infotip-bubble"
          style={pos ? { left: pos.left, top: pos.top, width: pos.width } : { visibility: "hidden" }}
        >
          <span className="infotip-title">{label}</span>
          {children}
        </span>
      )}
    </span>
  );
}
