import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import "./HelpPopover.css";

export default function HelpPopover({
  label,
  children,
  documentationHref,
}: {
  label: string;
  children: ReactNode;
  documentationHref?: string;
}) {
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  return (
    <span
      ref={root}
      className="help-popover"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="help-popover__trigger"
        aria-label={`Aide · ${label}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        <span aria-hidden="true">?</span>
      </button>
      {open ? (
        <span
          id={id}
          role="region"
          aria-label={label}
          className="help-popover__content"
        >
          <span role="status">{children}</span>
          {documentationHref ? (
            <a href={documentationHref} target="_blank" rel="noreferrer">
              Lire la documentation ↗
            </a>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
