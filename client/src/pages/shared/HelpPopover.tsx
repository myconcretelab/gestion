import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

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
  const content = useRef<HTMLSpanElement>(null);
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

  useLayoutEffect(() => {
    const panel = content.current;
    const button = trigger.current;
    if (!open || !panel || !button) return;

    const viewport = window.visualViewport;
    const position = () => {
      const anchor = button.getBoundingClientRect();
      const bounds = {
        left: (viewport?.offsetLeft ?? 0) + 8,
        top: (viewport?.offsetTop ?? 0) + 8,
        right:
          (viewport?.offsetLeft ?? 0) +
          (viewport?.width ?? window.innerWidth) -
          8,
        bottom:
          (viewport?.offsetTop ?? 0) +
          (viewport?.height ?? window.innerHeight) -
          8,
      };
      const below = bounds.bottom - anchor.bottom - 6;
      const above = anchor.top - bounds.top - 6;

      panel.style.maxWidth = `${bounds.right - bounds.left}px`;
      const placeBelow = panel.scrollHeight <= below || below >= above;
      panel.style.maxHeight = `${Math.max(0, placeBelow ? below : above)}px`;
      const { width, height } = panel.getBoundingClientRect();
      panel.style.left = `${Math.max(bounds.left, Math.min(anchor.left, bounds.right - width))}px`;
      panel.style.top = `${placeBelow ? anchor.bottom + 6 : anchor.top - height - 6}px`;
    };

    // The top layer keeps the panel above drawers and scrollable forms.
    panel.setAttribute("popover", "manual");
    panel.showPopover?.();
    position();

    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      panel.hidePopover?.();
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
    };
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
          ref={content}
          id={id}
          role="region"
          aria-label={label}
          className="help-popover__content"
        >
          <span role="status">{children}</span>
          {documentationHref ? (
            <a href={documentationHref} target="_blank" rel="noreferrer" tabIndex={0}>
              Lire la documentation ↗
            </a>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
