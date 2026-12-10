import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import HelpPopover from "./shared/HelpPopover";
import helpDocumentation from "./shared/helpDocumentation";
import "./todayActionBar.css";

type Group = "tasks" | "cleaning";

export type TodayAction = {
  id: string;
  name: string;
  initials: string;
  label: string;
  detail: string;
  badge?: string;
  tone?: "short" | "long" | "urgent" | "option";
  disabled?: boolean;
  opensDialog?: boolean;
  onSelect: () => void;
};

const icons = {
  tasks: "M8 5h12M8 12h12M8 19h12M3 5l1 1 2-2M3 12l1 1 2-2M3 19l1 1 2-2",
  cleaning: "M12 2c0 6 3 10 10 10-7 0-10 4-10 10 0-6-3-10-10-10 7 0 10-4 10-10ZM19 3v4m-2-2h4",
  down: "m7 10 5 5 5-5",
  next: "m10 7 5 5-5 5",
  close: "m6 6 12 12M18 6 6 18",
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
  const [open, setOpen] = useState<Group | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const panels = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const id = useId();

  useLayoutEffect(() => {
    const bar = root.current;
    const panel = panels.current;
    const anchor = trigger.current;
    if (!open || !bar || !panel || !anchor) return;

    const viewport = window.visualViewport;
    const position = () => {
      const margin = 12;
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportWidth = viewport?.width ?? document.documentElement.clientWidth;
      const minLeft = viewportLeft + margin;
      const right = viewportLeft + viewportWidth - margin;
      panel.style.maxWidth = `${Math.max(0, viewportWidth - 2 * margin)}px`;

      const { width } = panel.getBoundingClientRect();
      const button = anchor.getBoundingClientRect();
      const preferredLeft = button.left + width <= right ? button.left : button.right - width;
      const left = Math.max(minLeft, Math.min(preferredLeft, right - width));
      panel.style.left = `${left - bar.getBoundingClientRect().left}px`;
    };

    position();
    heading.current?.focus({ preventScroll: true });

    const observer = new ResizeObserver(position);
    observer.observe(bar);
    observer.observe(anchor);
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
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(null);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  const close = () => {
    setOpen(null);
    trigger.current?.focus({ preventScroll: true });
  };

  const groups = [
    { id: "tasks", name: "Tâches", count: taskCount, actions: tasks, maxShortcuts: 5, show: tasks.length > 0 },
    { id: "cleaning", name: "Ménages", count: cleaning.length, actions: cleaning, maxShortcuts: 3, show: tasks.length > 0 || cleaning.length > 0 || Boolean(undo) || open === "cleaning" },
  ] as const;
  const selected = groups.find((group) => group.id === open);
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
        close();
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
        <div className="today-action-bar__group" key={group.id}>
          <button
            type="button"
            className="today-action-bar__toggle"
            aria-label={`${group.name} (${group.count})`}
            aria-expanded={open === group.id}
            aria-controls={open === group.id ? id : undefined}
            onClick={(event) => {
              trigger.current = event.currentTarget;
              if (open === group.id) close();
              else setOpen(group.id);
            }}
          >
            <Icon name={group.id} />
            <span className="today-action-bar__group-name">{group.name}</span>
            <span className="today-action-bar__count" data-pending={group.count > 0}>{compactCount(group.count)}</span>
            <span className="today-action-bar__chevron"><Icon name="down" /></span>
          </button>
          {group.actions.length > 0 ? (
            <div className="today-action-bar__shortcuts">
              {group.actions.slice(0, group.maxShortcuts).map((action) => (
                <button
                  type="button"
                  className="today-action-bar__shortcut"
                  key={action.id}
                  aria-label={action.label}
                  aria-haspopup={action.opensDialog ? "dialog" : undefined}
                  title={action.label}
                  disabled={action.disabled}
                  data-tone={action.tone}
                  onClick={(event) => {
                    if (open) setOpen(null);
                    event.currentTarget.focus({ preventScroll: true });
                    action.onSelect();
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
        <div className="today-action-bar__panels" ref={panels} data-anchored={selected ? true : undefined}>
          {undo}
          {selected ? (
            <section id={id} className="today-action-bar__panel" aria-labelledby={`${id}-heading`}>
              <div className="today-action-bar__panel-header">
                <h2 id={`${id}-heading`} ref={heading} tabIndex={-1}>{selected.name}</h2>
                <HelpPopover
                  label={selected.name}
                  documentationHref={helpDocumentation("README.md", selected.id === "cleaning" ? "ménages" : "urgence-des-tâches-rapides")}
                >
                  {selected.id === "cleaning"
                    ? "Les ménages avec une arrivée aujourd’hui apparaissent en premier. L’heure affichée correspond à l’échéance du ménage."
                    : "Choisissez un gîte pour ouvrir sa liste de tâches ou en ajouter une."}
                </HelpPopover>
                <button type="button" className="today-action-bar__close" aria-label="Fermer la liste" onClick={close}><Icon name="close" /></button>
              </div>
              {selected.actions.length ? (
                <ul className="today-action-bar__list">
                  {selected.actions.map((action) => (
                    <li key={action.id}>
                      <button
                        type="button"
                        aria-label={action.label}
                        aria-haspopup={action.opensDialog ? "dialog" : undefined}
                        disabled={action.disabled}
                        onClick={() => {
                          close();
                          action.onSelect();
                        }}
                      >
                        <span className="today-action-bar__initials" data-tone={action.tone}>{action.initials}</span>
                        <span className="today-action-bar__description"><strong>{action.name}</strong><small>{action.detail}</small></span>
                        <Icon name="next" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="today-action-bar__empty">Aucun ménage à suivre.</p>}
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
