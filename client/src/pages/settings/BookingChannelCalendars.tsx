import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { bookingChannelMatchKey, type BookingChannel } from "@contrats/shared";
import { apiFetch } from "../../utils/api";
import { canCurrentUserWritePage } from "../../utils/auth";
import { getIcalExportUrl } from "../../utils/ical";
import type { IcalSource } from "../../utils/types";
import HelpPopover from "../shared/HelpPopover";

type ExportFeed = { id: string; nom: string; ical_export_token: string | null };
type IcalDraft = Pick<
  IcalSource,
  | "gite_id"
  | "type"
  | "url"
  | "include_summary"
  | "exclude_summary"
  | "is_active"
> & { id?: string };
const sourcesEndpoint = "/settings/ical-sources";

export default function BookingChannelCalendars({
  channel,
}: {
  channel: BookingChannel;
}) {
  const [calendar, setCalendar] = useState<{
    sources: IcalSource[];
    feeds: ExportFeed[];
  } | null>(null);
  const [draft, setDraft] = useState<IcalDraft | null>(null);
  const [outgoing, setOutgoing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const writable = canCurrentUserWritePage("settings");

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    Promise.all([
      apiFetch<IcalSource[]>(sourcesEndpoint, { signal }),
      apiFetch<ExportFeed[]>("/settings/ical-exports", { signal }),
    ])
      .then(([sources, feeds]) => setCalendar({ sources, feeds }))
      .catch((reason) => {
        if (!signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, []);

  const save = async () => {
    if (!draft || busy) return;
    const { id, ...values } = draft;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const source = await apiFetch<IcalSource>(
        id ? `${sourcesEndpoint}/${encodeURIComponent(id)}` : sourcesEndpoint,
        {
          method: id ? "PUT" : "POST",
          json: { ...values, url: values.url.trim() },
        },
      );
      setCalendar(
        (current) =>
          current && {
            ...current,
            sources: id
              ? current.sources.map((item) => (item.id === id ? source : item))
              : [...current.sources, source],
          },
      );
      setDraft(null);
      setNotice("Lien iCal entrant enregistré.");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Enregistrement impossible.",
      );
    } finally {
      setBusy(false);
    }
  };
  const openIncoming = (giteId: string, source?: IcalSource) => {
    setError("");
    setNotice("");
    setDraft(
      source
        ? {
            id: source.id,
            gite_id: source.gite_id,
            type: source.type,
            url: source.url,
            include_summary: source.include_summary,
            exclude_summary: source.exclude_summary,
            is_active: source.is_active,
          }
        : {
            gite_id: giteId,
            type: channel.key,
            url: "",
            is_active: true,
            include_summary: null,
            exclude_summary: null,
          },
    );
  };

  return (
    <section
      className="card settings-card booking-channels__calendars"
      aria-label="Calendriers iCal par gîte"
    >
      <h3>
        Calendriers iCal par gîte
        <HelpPopover label="Calendriers iCal">
          Ajoutez le lien donné par la plateforme pour recevoir ses
          réservations. Copiez le lien sortant dans la plateforme pour partager
          les disponibilités du gîte. Ce lien du gîte peut être utilisé sur
          plusieurs plateformes.
        </HelpPopover>
      </h3>
      {error ? (
        <p className="note" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="note note--success" role="status">
          {notice}
        </p>
      ) : null}
      {!calendar ? (
        error ? null : (
          <p role="status">Chargement des calendriers…</p>
        )
      ) : null}
      {calendar?.feeds.length === 0 ? <p>Aucun gîte disponible.</p> : null}
      {calendar?.feeds.length ? (
        <>
          <div className="booking-channels__calendar-head" aria-hidden="true">
            <span>Gîte</span>
            <span>Importer depuis {channel.label}</span>
            <span>Partager vers {channel.label}</span>
          </div>
          {calendar.feeds.map((feed) => {
            const sources = calendar.sources.filter(
              (source) =>
                source.gite_id === feed.id &&
                bookingChannelMatchKey(source.type) ===
                  bookingChannelMatchKey(channel.key),
            );
            const url = feed.ical_export_token ? getIcalExportUrl(feed) : null;
            return (
              <section
                key={feed.id}
                className="booking-channels__calendar-row"
                aria-label={feed.nom}
              >
                <h4>{feed.nom}</h4>
                <div className="booking-channels__calendar-cell">
                  <strong className="booking-channels__mobile-label">
                    Depuis {channel.label}
                  </strong>
                  {sources.map((source, index) => (
                    <div
                      className="booking-channels__calendar-actions"
                      key={source.id}
                    >
                      <span>{source.is_active ? "Import actif" : "En pause"}</span>
                      <button
                        className="secondary"
                        type="button"
                        disabled={busy}
                        onClick={() => openIncoming(feed.id, source)}
                      >
                        Voir le lien entrant
                        {sources.length > 1 ? ` ${index + 1}` : ""}
                      </button>
                    </div>
                  ))}
                  {!sources.length ? <span>À configurer</span> : null}
                  {writable ? (
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => openIncoming(feed.id)}
                    >
                      Ajouter un lien entrant
                    </button>
                  ) : null}
                </div>
                <div className="booking-channels__calendar-cell">
                  <strong className="booking-channels__mobile-label">
                    Vers {channel.label}
                  </strong>
                  {url ? (
                    <>
                      <span>Lien du gîte</span>
                      <button
                        className="secondary"
                        type="button"
                        aria-expanded={outgoing === feed.id}
                        onClick={() =>
                          setOutgoing(outgoing === feed.id ? null : feed.id)
                        }
                      >
                        {outgoing === feed.id
                          ? "Masquer le lien sortant"
                          : "Voir le lien sortant"}
                      </button>
                      {outgoing === feed.id ? (
                        <>
                          <input
                            aria-label={`Lien sortant de ${feed.nom}`}
                            type="url"
                            readOnly
                            value={url}
                            onFocus={(event) => event.currentTarget.select()}
                          />
                          <button
                            className="secondary"
                            type="button"
                            onClick={async () => {
                              setError("");
                              setNotice("");
                              try {
                                await navigator.clipboard.writeText(url);
                                setNotice("Lien iCal sortant copié.");
                              } catch {
                                setError(
                                  "Copie indisponible. Sélectionnez le lien pour le copier.",
                                );
                              }
                            }}
                          >
                            Copier le lien
                          </button>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <Link to="/parametres/ical-exports">
                      Configurer l’export du gîte
                    </Link>
                  )}
                </div>
                {draft?.gite_id === feed.id ? (
                  <form
                    className="booking-channels__form booking-channels__ical-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void save();
                    }}
                  >
                    <h4>Lien iCal entrant</h4>
                    <label className="field">
                      Lien fourni par {channel.label}
                      <input
                        type="url"
                        required
                        value={draft.url}
                        readOnly={!writable}
                        disabled={busy}
                        onChange={(event) =>
                          setDraft({ ...draft, url: event.target.value })
                        }
                      />
                    </label>
                    <div className="booking-channels__fields">
                      <label className="field">
                        Inclure si le résumé contient
                        <input
                          value={draft.include_summary ?? ""}
                          readOnly={!writable}
                          disabled={busy}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              include_summary: event.target.value,
                            })
                          }
                        />
                      </label>
                      <label className="field">
                        Exclure si le résumé contient
                        <input
                          value={draft.exclude_summary ?? ""}
                          readOnly={!writable}
                          disabled={busy}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              exclude_summary: event.target.value,
                            })
                          }
                        />
                      </label>
                    </div>
                    <label className="checkbox-inline">
                      <input
                        type="checkbox"
                        checked={draft.is_active}
                        disabled={!writable || busy}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            is_active: event.target.checked,
                          })
                        }
                      />
                      Activer l’import
                    </label>
                    <div className="actions">
                      {writable ? (
                        <button
                          className="primary"
                          type="submit"
                          disabled={busy}
                        >
                          Enregistrer le lien
                        </button>
                      ) : null}
                      <button
                        className="secondary"
                        type="button"
                        disabled={busy}
                        onClick={() => setDraft(null)}
                      >
                        Fermer
                      </button>
                    </div>
                  </form>
                ) : null}
              </section>
            );
          })}
        </>
      ) : null}
    </section>
  );
}
