import { createPortal } from "react-dom";
import { useEffect, useId, useRef, type ReactNode } from "react";

type ReservationDetailsDrawerProps = {
  open: boolean;
  className?: string;
  variant?: "drawer" | "dialog";
  title: string;
  eyebrow?: string;
  summary?: string[];
  headerAside?: ReactNode;
  headerDetails?: ReactNode;
  navigation?: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
};

const APP_SCROLL_LOCK_CLASS = "app-scroll-locked";
let openDrawers = 0;
let previousBodyOverflow = "";

const isTopDrawer = (panel: HTMLElement | null) => {
  const drawers = document.querySelectorAll(".reservation-details-drawer");
  return panel === drawers.item(drawers.length - 1);
};

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path
      d="m6 6 12 12M18 6 6 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

const ReservationDetailsDrawer = ({
  open,
  className,
  variant = "drawer",
  title,
  eyebrow = "Réservation",
  summary = [],
  headerAside,
  headerDetails,
  navigation,
  footer,
  busy = false,
  onClose,
  children,
}: ReservationDetailsDrawerProps) => {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const closeState = useRef({ busy, onClose });
  useEffect(() => { closeState.current = { busy, onClose }; }, [busy, onClose]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      const first = panel?.querySelector<HTMLElement>(
        "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])",
      );
      first?.focus();
    });
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !isTopDrawer(panelRef.current)) return;
      const elements = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
        ) ?? [],
      ).filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0);
      const first = elements[0],
        last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", trapFocus);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", trapFocus);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    if (openDrawers++ === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.classList.add(APP_SCROLL_LOCK_CLASS);
      document.documentElement.classList.add(APP_SCROLL_LOCK_CLASS);
      document.body.style.overflow = "hidden";
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !closeState.current.busy && isTopDrawer(panelRef.current)) {
        event.preventDefault();
        closeState.current.onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (--openDrawers === 0) {
        document.body.classList.remove(APP_SCROLL_LOCK_CLASS);
        document.documentElement.classList.remove(APP_SCROLL_LOCK_CLASS);
        document.body.style.overflow = previousBodyOverflow;
      }
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className={`contract-return-drawer-backdrop reservation-details-drawer-backdrop${variant === "dialog" ? " reservation-details-drawer-backdrop--centered" : ""}`}
      role="presentation"
      onClick={() => !busy && onClose()}
    >
      <section
        ref={panelRef}
        className={`contract-return-drawer reservation-details-drawer${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="contract-return-drawer__header reservation-details-drawer__header">
          <div className="reservation-details-drawer__header-copy">
            {eyebrow ? <p className="contract-return-drawer__eyebrow">{eyebrow}</p> : null}
            <h2 id={titleId}>{title}</h2>
            {summary.length ? (
              <div className="contract-return-drawer__summary">
                {summary.map((item) => (
                  <span key={item}>{item}</span>
                ))}
              </div>
            ) : null}
            {headerDetails}
          </div>
          <div className="reservation-details-drawer__header-side">
            {headerAside}
            <button
              type="button"
              className="contract-return-drawer__close"
              onClick={onClose}
              disabled={busy}
              aria-label="Fermer"
            >
              <CloseIcon />
            </button>
          </div>
        </div>

        {navigation}

        <div className="contract-return-drawer__body reservation-details-drawer__body">
          {children}
        </div>

        {footer ? (
          <div className="contract-return-drawer__footer reservation-details-drawer__footer">
            {footer}
          </div>
        ) : null}
      </section>
    </div>,
    document.body,
  );
};

export default ReservationDetailsDrawer;
