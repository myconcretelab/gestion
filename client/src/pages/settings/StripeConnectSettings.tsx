import HelpPopover from "../shared/HelpPopover";
import helpDocumentation from "../shared/helpDocumentation";
import { useEffect, useState } from "react";
import { apiFetch } from "../../utils/api";
import { canCurrentUserManageIntegrations } from "../../utils/auth";

type Connection = {
  available: boolean;
  mode: "test" | "live" | null;
  accountId: string | null;
  connected: boolean;
  paymentsEnabled: boolean;
  detailsSubmitted: boolean;
};

export default function StripeConnectSettings() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = () =>
    apiFetch<Connection>("/settings/stripe-connect").then(setConnection);
  useEffect(() => {
    void load().catch((reason) =>
      setError(
        reason instanceof Error
          ? reason.message
          : "Statut Stripe indisponible.",
      ),
    );
    const result = new URLSearchParams(location.search).get("stripe");
    if (result === "connected") setNotice("Compte Stripe connecté.");
    if (result === "cancelled") setNotice("Connexion Stripe annulée.");
    if (result === "invalid")
      setError(
        "La connexion Stripe a expiré ou n’a pas pu être vérifiée. Réessayez.",
      );
    if (result === "already-connected")
      setError("Ce compte Stripe est déjà associé à un autre espace.");
    if (result === "pending-payments")
      setError("Des paiements sont encore en cours sur le compte actuel.");
  }, []);
  const act = async (action: "start" | "disconnect") => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (action === "start") {
        const { url } = await apiFetch<{ url: string }>(
          "/settings/stripe-connect/start",
          { method: "POST", json: {} },
        );
        if (new URL(url).origin !== "https://connect.stripe.com")
          throw new Error("Adresse Stripe invalide.");
        location.assign(url);
      } else {
        await apiFetch("/settings/stripe-connect/disconnect", {
          method: "POST",
          json: {},
        });
        await load();
        setNotice("Compte Stripe déconnecté.");
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Opération Stripe impossible.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card settings-card">
      <h3>
        Compte Stripe pour vos réservations
        <HelpPopover
          label="Compte Stripe pour les réservations"
          documentationHref={helpDocumentation("docs/stripe-connect.md")}
        >
          Les paiements par carte des voyageurs arrivent sur le compte Stripe que vous
          connectez.
        </HelpPopover>
      </h3>
      {connection?.mode === "test" ? (
        <p className="note">Mode test : aucun paiement réel.</p>
      ) : null}
      {!connection ? (
        <p>Chargement…</p>
      ) : connection.connected ? (
        <>
          <p role="status">
            Compte connecté : <strong>{connection.accountId}</strong> ·{" "}
            {connection.paymentsEnabled
              ? "Paiements activés"
              : connection.detailsSubmitted
                ? "Activation des paiements en attente chez Stripe"
                : "Informations Stripe à compléter"}
          </p>
          {canCurrentUserManageIntegrations() ? (
            <div className="actions">
              <button
                type="button"
                className="secondary"
                disabled={busy || !connection.available}
                onClick={() => void act("start")}
              >
                Changer de compte
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy || !connection.available}
                onClick={() => void act("disconnect")}
              >
                Déconnecter Stripe
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <p>Aucun compte Stripe associé à cet espace.</p>
          {canCurrentUserManageIntegrations() && connection.available ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void act("start")}
            >
              Connecter mon compte Stripe
            </button>
          ) : null}
          {!connection.available ? (
            <p className="field-hint">
              La connexion Stripe doit être configurée par l’administrateur du
              SaaS.
            </p>
          ) : null}
        </>
      )}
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
    </div>
  );
}
