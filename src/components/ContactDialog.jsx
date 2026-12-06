import { useEffect, useId, useRef, useState } from "react";
import "../contact-dialog.css";

export const CONTACT_EMAIL = "jamie@covenza.xyz";
export const X_URL = "https://x.com/CovenzaProtocol";

/**
 * The contact dialog (December 2026), shared by the partner home ("Talk to
 * us") and the demo ("Request demo access").
 *
 * A button that opens a box in the middle of the screen, over a dimmed page,
 * with the address to copy, the email-app link for those who have one, and
 * X. No form and no backend. A plain mailto: link was tried first and does
 * nothing on a computer with no email app set up, the usual case for anyone
 * on webmail.
 *
 * It behaves as a proper dialog: focus moves into it, Tab stays inside it,
 * Escape, the close button or a click on the dimmed page closes it, focus
 * returns to the button that opened it, and the page behind does not scroll.
 *
 * buttonClassName: how the opening button looks where it is used.
 * subject: the email subject line, when the visitor uses "Email us".
 */
export function ContactButton({
  label = "Talk to us",
  buttonClassName = "",
  kicker = "Partnership enquiries",
  title = "Talk to Covenza",
  text = "For banks, brokers and fintechs interested in offering Covenza's lending products.",
  subject = "",
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const buttonRef = useRef(null);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const titleId = useId();
  const mailto = `mailto:${CONTACT_EMAIL}${subject ? `?subject=${encodeURIComponent(subject)}` : ""}`;

  useEffect(() => {
    if (!open) return;
    const opener = buttonRef.current;
    document.body.classList.add("no-scroll");
    closeRef.current?.focus();

    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll("a[href], button:not([disabled])");
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.classList.remove("no-scroll");
      opener?.focus();
    };
  }, [open]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(CONTACT_EMAIL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable: the address is on screen to select by hand */
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={buttonClassName}
        style={{ font: "inherit", fontWeight: 600, cursor: "pointer" }}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {open && (
        <div className="cv-modal-backdrop" onClick={() => setOpen(false)}>
          <div
            ref={dialogRef}
            className="cv-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              ref={closeRef}
              type="button"
              className="cv-modal-close"
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
            <div className="cv-modal-mark" aria-hidden="true">&#9670;</div>
            <div className="cv-modal-kicker">{kicker}</div>
            <h2 id={titleId} className="cv-modal-title">{title}</h2>
            <p className="cv-modal-text">{text}</p>
            <div className="cv-modal-email">{CONTACT_EMAIL}</div>
            <div className="cv-modal-actions">
              <button type="button" className="cv-modal-btn cv-modal-btn-primary" onClick={copy}>
                {copied ? "Copied" : "Copy email"}
              </button>
              <a href={mailto} className="cv-modal-btn">Email us</a>
            </div>
            <div className="cv-modal-foot">
              Prefer X?{" "}
              <a href={X_URL} target="_blank" rel="noopener noreferrer">@CovenzaProtocol</a>
            </div>
            <span className="cv-sr" aria-live="polite">{copied ? "Email address copied" : ""}</span>
          </div>
        </div>
      )}
    </>
  );
}
