import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import HelpPopover from "./shared/HelpPopover";
import helpDocumentation from "./shared/helpDocumentation";
import "./todayActionBar.css";

type Group = "tasks" | "cleaning";
type OpenPanel = { group: "tasks"; preview?: boolean }
  | { group: "cleaning"; actionId?: string; fromShortcut?: boolean };

export type TodayAction = {
  id: string;
  name: string;
  initials: string;
  label: string;
  detail?: string;
  badge?: string;
  tone?: "short" | "long" | "urgent" | "option";
  disabled?: boolean;
  opensDialog?: boolean;
  onSelect?: () => void;
  panel?: { summary: string; content: ReactNode };
};

const icons = {
  tasks: "M8 5h12M8 12h12M8 19h12M3 5l1 1 2-2M3 12l1 1 2-2M3 19l1 1 2-2",
  cleaning: "M12 2c0 6 3 10 10 10-7 0-10 4-10 10 0-6-3-10-10-10 7 0 10-4 10-10ZM19 3v4m-2-2h4",
  down: "m7 10 5 5 5-5",
  next: "m10 7 5 5-5 5",
  close: "m6 6 12 12M18 6 6 18",
  back: "m14 7-5 5 5 5",
} as const;

const Icon = ({ name }: { name: keyof typeof icons }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={icons[name]} />
  </svg>
);

const compactCount = (count: number) => count > 99 ? "99+" : String(count);

export default function TodayActionBar({ tasks, taskCount, cleaning, movement, undo }: {
  tasks: TodayAction[];
  taskCount: number;
  cleaning: TodayAction[];
  movement?: {
    icon: ReactNode;
    typeLabel: string;
    gite: string;
    initials: string;
    time: string;
    dateLabel: string | null;
    shortDate: string | null;
    opensDialog: boolean;
    onSelect: () => void;
  };
  undo?: ReactNode;
}) {
  const [open, setOpen] = useState<OpenPanel | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const panels = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const groupButtons = useRef<Partial<Record<Group, HTMLButtonElement | null>>>({});
  const shortcut = useRef<HTMLButtonElement | null>(null);
  const previewCloseTimer = useRef<number>();
  const id = useId();

  const groups = [
    { id: "tasks", name: "Tâches", count: taskCount, actions: tasks, show: tasks.length > 0 },
    { id: "cleaning", name: "Ménages", count: cleaning.length, actions: cleaning, show: tasks.length > 0 || cleaning.length > 0 || Boolean(undo) || open?.group === "cleaning" },
  ] as const;
  const selected = groups.find((group) => group.id === open?.group);
  const detail = open?.group === "cleaning" ? cleaning.find((action) => action.id === open.actionId && action.panel) : undefined;
  const anchoredToShortcut = Boolean(detail && open?.group === "cleaning" && open.fromShortcut);
  const preview = open?.group === "tasks" && open.preview === true;

  const cancelPreviewClose = useCallback(() => window.clearTimeout(previewCloseTimer.current), []);
  useEffect(() => cancelPreviewClose, [cancelPreviewClose]);

  const previewTasks = (event: ReactPointerEvent) => {
    if (event.pointerType !== "mouse") return;
    cancelPreviewClose();
    setOpen((current) => current ?? { group: "tasks", preview: true });
  };

  const leavePreview = (event: ReactPointerEvent) => {
    if (event.pointerType !== "mouse" || !preview) return;
    cancelPreviewClose();
    previewCloseTimer.current = window.setTimeout(() => {
      if (panels.current?.contains(document.activeElement)) return;
      setOpen((current) => current?.group === "tasks" && current.preview ? null : current);
    }, 200);
  };

  useLayoutEffect(() => {
    const bar = root.current;
    const panel = panels.current;
    if (!open || !bar || !panel) return;
    const groupButton = groupButtons.current[open.group];
    if (!groupButton) return;

    const viewport = window.visualViewport;
    const position = () => {
      const margin = 12;
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportWidth = viewport?.width ?? document.documentElement.clientWidth;
      const minLeft = viewportLeft + margin;
      const right = viewportLeft + viewportWidth - margin;
      panel.style.maxWidth = `${Math.max(0, viewportWidth - 2 * margin)}px`;

      const { width } = panel.getBoundingClientRect();
      const anchor = anchoredToShortcut && shortcut.current?.getClientRects().length ? shortcut.current : groupButton;
      const button = anchor.getBoundingClientRect();
      const preferredLeft = button.left + width <= right ? button.left : button.right - width;
      const left = Math.max(minLeft, Math.min(preferredLeft, right - width));
      panel.style.left = `${left - bar.getBoundingClientRect().left}px`;
    };

    position();
    if (!preview) heading.current?.focus({ preventScroll: true });

    const observer = new ResizeObserver(position);
    observer.observe(bar);
    observer.observe(groupButton);
    if (anchoredToShortcut && shortcut.current) observer.observe(shortcut.current);
    for (const group of bar.querySelectorAll(".today-action-bar__group")) observer.observe(group);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      panel.style.removeProperty("left");
      panel.style.removeProperty("max-width");
    };
  }, [open, anchoredToShortcut, detail?.id, preview]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(null);
    };
    const dismissPreview = (event: KeyboardEvent) => {
      if (event.key === "Escape" && preview) setOpen(null);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", dismissPreview);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", dismissPreview);
    };
  }, [open, preview]);

  const close = () => {
    setOpen(null);
    const anchor = anchoredToShortcut && shortcut.current?.getClientRects().length
      ? shortcut.current
      : open && groupButtons.current[open.group];
    anchor?.focus({ preventScroll: true });
  };

  const backToList = () => {
    setOpen({ group: "cleaning" });
  };

  if (!movement && !groups.some((group) => group.show)) return null;

  return (
    <div
      className="today-action-bar"
      data-movement={movement ? true : undefined}
      ref={root}
      role="group"
      aria-label="Actions du jour"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(null);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        if (detail && !anchoredToShortcut) backToList();
        else close();
      }}
    >
      {movement ? (
        <button
          type="button"
          className="today-action-bar__movement"
          aria-label={`Prochain mouvement · ${movement.typeLabel} · ${movement.gite} · ${movement.dateLabel ? `${movement.dateLabel} à ` : ""}${movement.time}. Ouvrir la réservation`}
          aria-haspopup={movement.opensDialog ? "dialog" : undefined}
          title={`${movement.typeLabel} · ${movement.gite} · ${movement.dateLabel ? `${movement.dateLabel} à ` : ""}${movement.time}`}
          onClick={(event) => {
            setOpen(null);
            event.currentTarget.focus({ preventScroll: true });
            movement.onSelect();
          }}
        >
          <span className="today-action-bar__movement-icon">{movement.icon}</span>
          <span className="today-action-bar__movement-type">{movement.typeLabel}</span>
          <strong className="today-action-bar__movement-name">{movement.gite}</strong>
          <strong className="today-action-bar__movement-initials">{movement.initials}</strong>
          <span className="today-action-bar__movement-time">
            {movement.shortDate ? <span>{movement.shortDate} · </span> : null}
            {movement.time}
          </span>
        </button>
      ) : null}
      {groups.filter((group) => group.show).map((group) => (
        <div className="today-action-bar__group" key={group.id}
          onPointerEnter={group.id === "tasks" ? previewTasks : undefined}
          onPointerLeave={group.id === "tasks" ? leavePreview : undefined}>
          <button
            ref={(element) => { groupButtons.current[group.id] = element; }}
            type="button"
            className="today-action-bar__toggle"
            aria-label={`${group.name} (${group.count})`}
            aria-expanded={open?.group === group.id && !anchoredToShortcut}
            aria-controls={open?.group === group.id && !anchoredToShortcut ? id : undefined}
            onClick={() => {
              if (open?.group === group.id && !anchoredToShortcut && !preview) close();
              else setOpen({ group: group.id });
            }}
          >
            <Icon name={group.id} />
            <span className="today-action-bar__group-name">{group.name}</span>
            <span className="today-action-bar__count" data-pending={group.count > 0}>{compactCount(group.count)}</span>
            <span className="today-action-bar__chevron"><Icon name="down" /></span>
          </button>
          {group.id === "cleaning" && group.actions.length > 0 ? (
            <div className="today-action-bar__shortcuts">
              {group.actions.slice(0, 3).map((action) => (
                <button
                  type="button"
                  className="today-action-bar__shortcut"
                  key={action.id}
                  aria-label={action.label}
                  aria-haspopup={action.opensDialog ? "dialog" : undefined}
                  aria-expanded={action.panel ? anchoredToShortcut && selected?.id === group.id && detail?.id === action.id : undefined}
                  aria-controls={action.panel && anchoredToShortcut && selected?.id === group.id && detail?.id === action.id ? id : undefined}
                  title={action.label}
                  disabled={action.disabled}
                  data-tone={action.tone}
                  onClick={(event) => {
                    if (action.panel) {
                      shortcut.current = event.currentTarget;
                      if (anchoredToShortcut && detail?.id === action.id) close();
                      else setOpen({ group: "cleaning", actionId: action.id, fromShortcut: true });
                    } else {
                      setOpen(null);
                      event.currentTarget.focus({ preventScroll: true });
                      action.onSelect?.();
                    }
                  }}
                >
                  {action.initials}
                  {action.badge ? <span className="today-action-bar__badge">{action.badge}</span> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ))}
      {undo || selected ? (
        <div className="today-action-bar__panels" ref={panels} data-anchored={selected ? true : undefined}
          onPointerEnter={preview ? cancelPreviewClose : undefined}
          onPointerLeave={preview ? leavePreview : undefined}>
          {!detail ? undo : null}
          {selected ? (
            <section id={id} className="today-action-bar__panel" aria-labelledby={`${id}-heading`}>
              <div className="today-action-bar__panel-header">
                {detail?.panel ? (
                  <button type="button" className="today-action-bar__back" aria-label="Retour aux ménages" onClick={backToList}><Icon name="back" /></button>
                ) : null}
                <h2 id={`${id}-heading`} ref={heading} tabIndex={-1}>{detail?.name ?? selected.name}</h2>
                {!detail ? (
                  <HelpPopover
                    label={selected.name}
                    documentationHref={helpDocumentation("README.md", selected.id === "cleaning" ? "ménages" : "urgence-des-tâches-rapides")}
                  >
                    {selected.id === "cleaning"
                      ? "Les ménages avec une arrivée aujourd’hui apparaissent en premier. L’heure affichée correspond à l’échéance du ménage."
                      : "Survolez Tâches pour consulter les compteurs. Cliquez pour garder la liste ouverte, puis choisissez un gîte pour gérer ses tâches."}
                  </HelpPopover>
                ) : null}
                <button type="button" className="today-action-bar__close" aria-label={detail ? "Fermer les actions du ménage" : "Fermer la liste"} onClick={close}><Icon name="close" /></button>
              </div>
              {detail?.panel ? (
                <div className="today-action-bar__detail" key={detail.id}>
                  <p className="today-action-bar__detail-summary">{detail.panel.summary}</p>
                  {detail.panel.content}
                </div>
              ) : selected.actions.length ? (
                <ul className="today-action-bar__list">
                  {selected.actions.map((action) => (
                    <li key={action.id}>
                      <button
                        type="button"
                        aria-label={action.label}
                        aria-haspopup={action.opensDialog ? "dialog" : undefined}
                        disabled={action.disabled}
                        onClick={() => {
                          if (action.panel) setOpen({ group: "cleaning", actionId: action.id });
                          else {
                            close();
                            action.onSelect?.();
                          }
                        }}
                      >
                        <span className="today-action-bar__initials" data-tone={action.tone}>{action.initials}</span>
                        <span className="today-action-bar__description">
                          <strong>{action.name}</strong>
                          {action.detail ? <small>{action.detail}</small> : null}
                        </span>
                        {selected.id === "tasks" && action.badge ? (
                          <span className="today-action-bar__count today-action-bar__task-count" data-pending={action.badge !== "0"} aria-hidden="true">{action.badge}</span>
                        ) : null}
                        <Icon name="next" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="today-action-bar__empty">Aucun ménage à suivre.</p>}
            </section>
          ) : null}
          {detail ? undo : null}
        </div>
      ) : null}
    </div>
  );
}
