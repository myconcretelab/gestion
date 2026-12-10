import HelpPopover from "../shared/HelpPopover";
import helpDocumentation from "../shared/helpDocumentation";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { type TouristTaxReapplyPreview } from "@contrats/shared";
import { apiFetch } from "../../utils/api";
import { canCurrentUserWritePage } from "../../utils/auth";
import { formatEuro } from "../../utils/format";
import "./touristTaxCollection.css";

const collectorLabel = (collector: string, platform: string) =>
  collector === "host"
    ? "Gestionnaire"
    : collector === "platform"
      ? platform || "Plateforme"
      : collector === "not_applicable"
        ? "Non applicable"
        : "À préciser";
export default function TouristTaxCollectionSettings() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [from, setFrom] = useState(() => `${new Date().getFullYear()}-01-01`);
  const [to, setTo] = useState(() => `${new Date().getFullYear()}-12-31`);
  const [giteId, setGiteId] = useState("");
  const [gites, setGites] = useState<Array<{ id: string; nom: string }>>([]);
  const [overrideManual, setOverrideManual] = useState(false);
  const [preview, setPreview] = useState<TouristTaxReapplyPreview | null>(null);
  const canReapply =
    canCurrentUserWritePage("settings") &&
    canCurrentUserWritePage("reservations");
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<Array<{ id: string; nom: string }>>("/gites", {
      signal: controller.signal,
    })
      .then(setGites)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Opération impossible.",
      );
    } finally {
      setBusy(false);
    }
  };
  const scope = {
    from,
    to,
    ...(giteId ? { gite_id: giteId } : {}),
    override_manual: overrideManual,
  };
  return (
    <section
      className="settings-cluster tourist-tax-collection"
      aria-labelledby="settings-title-tourist-tax"
    >
      <div className="settings-cluster__header">
        <div>
          <div className="settings-cluster__eyebrow">Hébergements</div>
          <h1
            id="settings-title-tourist-tax"
            className="settings-cluster__title"
          >
            Taxe de séjour
            <HelpPopover
              label="Taxe de séjour"
              documentationHref={helpDocumentation(
                "docs/tourist-tax.md",
                "séjours-et-documents",
              )}
            >
              Préremplissez la collecte selon l’origine de chaque réservation.
            </HelpPopover>
          </h1>
        </div>
      </div>
      <div className="card settings-card">
        <h3>Les barèmes restent propres à chaque gîte</h3>
        <p>
          Classement, tarif, pourcentage, taxes additionnelles, collectivité
          bénéficiaire et date d’application se règlent dans la fiche du gîte,
          rubrique « Fiscalité & banque ».
        </p>
        <Link to="/gites">Ouvrir les gîtes →</Link>
      </div>
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="note" role="status">
          {notice}
        </p>
      )}
      <section className="card settings-card">
        <h3>Collecte selon l’origine</h3>
        <Link to="/parametres/canaux-reservation">
          Ouvrir les canaux de réservation
        </Link>
      </section>
      <section className="card settings-card">
        <h3>Appliquer aux réservations existantes</h3>
        <p>
          Choisissez les dates d’arrivée. L’aperçu reprend le barème actuel de
          chaque gîte et les règles enregistrées pour chaque canal. Les
          réservations liées à un contrat, une facture ou un paiement en cours
          sont exclues.
        </p>
        <div className="tax-collection-scope">
          <label className="field">
            Arrivée à partir du
            <input
              type="date"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
                setPreview(null);
              }}
            />
          </label>
          <label className="field">
            Jusqu’au
            <input
              type="date"
              value={to}
              onChange={(event) => {
                setTo(event.target.value);
                setPreview(null);
              }}
            />
          </label>
          <label className="field">
            Gîte
            <select
              value={giteId}
              onChange={(event) => {
                setGiteId(event.target.value);
                setPreview(null);
              }}
            >
              <option value="">Tous les gîtes</option>
              {gites.map((gite) => (
                <option key={gite.id} value={gite.id}>
                  {gite.nom}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="checkbox-inline">
          <input
            type="checkbox"
            checked={overrideManual}
            disabled={busy || !canReapply}
            onChange={(event) => {
              setOverrideManual(event.target.checked);
              setPreview(null);
            }}
          />
          Remplacer aussi les choix de collecte et de prix personnalisés sur les
          séjours
        </label>
        <div className="actions">
          <button
            type="button"
            className="secondary"
            disabled={busy || !canReapply || !from || !to}
            onClick={() =>
              void run(async () =>
                setPreview(
                  await apiFetch<TouristTaxReapplyPreview>(
                    "/settings/tourist-tax-collection/preview",
                    { method: "POST", json: scope },
                  ),
                ),
              )
            }
          >
            Prévisualiser les changements
          </button>
        </div>
        {preview && (
          <>
            <p role="status">
              <strong>{preview.eligible} séjour(s) à mettre à jour</strong> ·{" "}
              {preview.excluded} sans modification
            </p>
            <div className="tax-collection-table-wrap">
              <table className="tax-collection-table">
                <thead>
                  <tr>
                    <th>Séjour</th>
                    <th>Collecteur avant → après</th>
                    <th>Taxe avant → après</th>
                    <th>Hébergement hors taxe avant → après</th>
                    <th>Total du séjour avant → après</th>
                    <th>Résultat</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.guest}</strong>
                        <br />
                        {row.gite} · {row.start.split("-").reverse().join("/")}
                        <br />
                        {row.source}
                      </td>
                      <td>
                        {collectorLabel(
                          row.before.collector,
                          row.before.platform,
                        )}{" "}
                        →{" "}
                        {collectorLabel(
                          row.after.collector,
                          row.after.platform,
                        )}
                      </td>
                      <td>
                        {row.before.tax === null
                          ? "—"
                          : formatEuro(row.before.tax)}{" "}
                        →{" "}
                        {row.after.tax === null
                          ? "—"
                          : formatEuro(row.after.tax)}
                      </td>
                      <td>
                        {formatEuro(row.before.accommodation)} →{" "}
                        {formatEuro(row.after.accommodation)}
                      </td>
                      <td>
                        {formatEuro(row.before.total)} →{" "}
                        {formatEuro(row.after.total)}
                      </td>
                      <td>{row.reason ?? "À mettre à jour"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              className="primary"
              disabled={busy || !canReapply || !preview.eligible}
              onClick={() =>
                void run(async () => {
                  const result = await apiFetch<{ updated: number }>(
                    "/settings/tourist-tax-collection/apply",
                    {
                      method: "POST",
                      json: { ...scope, fingerprint: preview.fingerprint },
                    },
                  );
                  setPreview(null);
                  setNotice(
                    `${result.updated} séjour(s) mis à jour. Les rapports refléteront ces changements au prochain calcul.`,
                  );
                })
              }
            >
              Appliquer aux {preview.eligible} séjour(s)
            </button>
          </>
        )}
      </section>
    </section>
  );
}
