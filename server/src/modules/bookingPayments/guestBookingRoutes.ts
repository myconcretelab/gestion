import path from "node:path";
import { Router, urlencoded, type Request, type Response } from "express";
import prisma, { systemPrisma } from "../../db/prisma.js";
import { runWithOrganization } from "../organizations/context.js";
import { enforceRequestRateLimit, PUBLIC_API_THROTTLE_CONFIG, sendThrottleResponse } from "../../services/requestThrottle.js";
import { hydrateBookingRequest } from "../../services/booked.js";
import { BOOKING_ARRHES_REFUND_DAYS, acceptGuestBooking, bookingTermsUrl, guestBookingUrl, guestDepositReceived } from "./guestBooking.js";
import { bookingPaymentsEnabled, bookingStripePlatformConfig } from "./provider.js";
import { refreshPayment, startGuestDepositCheckout } from "./service.js";

export const guestBookingRouter = Router();
const parseForm = urlencoded({ extended: false, limit: "4kb", parameterLimit: 5 });

const escape = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const stayDay = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" });
const deadline = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" });
const page = (heading: string, content: string) => `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(heading)}</title><style>
body{margin:0;background:#f5f5f0;color:#24302c;font:16px/1.6 system-ui,sans-serif}
main{max-width:38rem;margin:5vh auto;padding:clamp(1rem,5vw,2.25rem);background:white;border:1px solid #dfe4db;border-radius:1rem}
h1,h2{line-height:1.2}h1{font-size:2rem}h2{font-size:1.15rem;margin-top:1.6rem}
dl{display:grid;grid-template-columns:1fr 2fr;gap:.45rem 1rem}dd{margin:0}dt{font-weight:600}
a{color:#405237}button,.action{display:inline-block;background:#405237;color:white;border:0;border-radius:.5rem;padding:.65rem 1rem;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.meta{padding:.75rem 1rem;background:#eef2e9;border-radius:.5rem}label{display:block;margin-bottom:.75rem}
@media(max-width:44rem){main{margin:1rem}}
</style></head><body><main><h1>${escape(heading)}</h1>${content}</main></body></html>`;

const withGuest = (handler: (code: string, req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive", "Referrer-Policy": "same-origin" });
    if (req.path.endsWith("/pay")) {
      res.set("Content-Security-Policy", "default-src 'none'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'");
    }
    const throttle = await enforceRequestRateLimit(req, res, PUBLIC_API_THROTTLE_CONFIG);
    if (throttle.blocked) return sendThrottleResponse(res, throttle);
    const code = String(req.params.code ?? "");
    try {
      if (req.method === "POST" && req.get("origin") !== new URL(guestBookingUrl(code)).origin) {
        return res.status(403).send(page("Action refusée", "<p>Ouvrez directement le lien de votre séjour.</p>"));
      }
      const account = /^[A-Za-z0-9_-]{43}$/.test(code)
        ? await systemPrisma.bookingRequest.findUnique({ where: { guest_code: code }, select: { organization_id: true } })
        : null;
      if (!account) return res.status(404).send(page("Séjour introuvable", "<p>Vérifiez le lien reçu par e-mail.</p>"));
      return await runWithOrganization({ organizationId: account.organization_id, source: "public-token" }, () => handler(code, req, res));
    } catch (error) {
      const known = error instanceof Error && "statusCode" in error && Number(error.statusCode) < 500;
      if (!known) console.error("[guest-booking] Page ou action indisponible", error instanceof Error ? error.name : "");
      const message = known ? error.message : "Le suivi de votre séjour est momentanément indisponible.";
      return res.status(known ? Number(error.statusCode) : 503)
        .send(page("Votre réservation", `<p>${escape(message)}</p><a href="${escape(guestBookingUrl(code))}">Revenir au séjour</a>`));
    }
  };

const loadGuest = (code: string) => prisma.bookingRequest.findUniqueOrThrow({
  where: { guest_code: code },
  include: { gite: true, payment: true, contract: true },
});

guestBookingRouter.get("/:code", withGuest(async (code, _req, res) => {
  let request = await loadGuest(code);
  if (request.payment?.status === "pending") {
    try {
      await refreshPayment(request.payment.id);
      request = await loadGuest(code);
    } catch {
      // The visible status remains pending until Stripe can be checked.
    }
  }
  const quote = hydrateBookingRequest(request).pricing_snapshot;
  const confirmed = request.status === "approved" && Boolean(request.approved_reservation_id);
  const active = ["pending", "option"].includes(request.status) && request.hold_expires_at > new Date();
  const status = confirmed ? "Réservation confirmée" : active ? "Dates en option" : "Option clôturée";
  const amount = request.contract_required
    ? Math.round(Number(request.contract?.arrhes_montant ?? quote.arrhes_theoriques) * 100)
    : request.required_deposit_cents;
  const paid = request.contract?.statut_paiement_arrhes === "recu" || guestDepositReceived(request) ||
    (request.payment?.status === "paid" && request.payment.paid_amount_cents >= amount && !request.payment.refunded_amount_cents);
  const base = guestBookingUrl(code);
  const refundDeadline = new Date(request.date_entree.getTime() - BOOKING_ARRHES_REFUND_DAYS * 86_400_000);
  const conditions = request.guest_terms_version ? `
    <h2>Conditions de réservation</h2>
    <p>Si des arrhes sont versées, elles sont remboursées si vous annulez au plus tard le <strong>${stayDay.format(refundDeadline)}</strong> (${BOOKING_ARRHES_REFUND_DAYS} jours avant l’arrivée). Passé ce délai, elles sont conservées.</p>
    <p><a href="${escape(bookingTermsUrl(request.guest_terms_version))}" target="_blank" rel="noopener">Lire les conditions complètes</a></p>
    ${request.guest_terms_accepted_at ? '<p>Conditions acceptées.</p>' : active ? `
      <form method="post" action="${escape(base)}/accept">
        <input type="hidden" name="version" value="${escape(request.guest_terms_version)}">
        <label><input type="checkbox" name="accepted" value="yes" required> J’accepte les conditions de réservation.</label>
        <button>Valider les conditions</button>
      </form>` : ""}` : "";
  const contract = request.contract_required ? `
    <h2>Contrat de location</h2>
    ${confirmed ? "<p>Contrat signé reçu.</p>" : "<p>La réception de votre contrat signé confirme votre séjour.</p>"}
    ${request.contract?.pdf_sent_path ? `<p><a class="action" href="${escape(base)}/contrat">Télécharger le contrat</a></p>` : "<p>Le contrat vous sera transmis par e-mail.</p>"}
    ${!confirmed && request.contract?.pdf_sent_path ? "<p>Retournez votre exemplaire signé en réponse à l’e-mail d’envoi du contrat.</p>" : ""}` : "";
  const cardAvailable = amount >= 50 && !paid && (active || confirmed) &&
    (!request.contract_required || Boolean(request.contract?.pdf_sent_path)) &&
    (!request.payment || ["pending", "expired"].includes(request.payment.status)) && await bookingPaymentsEnabled();
  const testMode = cardAvailable && bookingStripePlatformConfig()?.mode === "test";
  const payment = amount > 0 && (active || confirmed || paid) ? `
    <h2 id="arrhes">Arrhes</h2>
    <p>${euro.format(amount / 100)} · ${paid ? "Reçues" : "À régler"}</p>
    ${!paid && (active || confirmed) ? `
      <p>Vous pouvez payer par chèque ou virement. Pour un virement, indiquez votre nom et la date d’arrivée.${request.gite.iban?.trim() ? `<br>IBAN ${escape(request.gite.iban)}<br>Titulaire ${escape(request.gite.titulaire)}` : ""}</p>
      ${testMode ? "<p>Mode test Stripe · aucun paiement réel.</p>" : ""}
      ${cardAvailable ? `<form method="post" action="${escape(base)}/pay"><button>Payer les arrhes par carte</button></form>` : ""}` : ""}
    ${paid && !active && !confirmed ? "<p>Contactez le propriétaire pour le suivi du versement.</p>" : ""}` : "";
  const formattedTotal = request.contract
    ? Number(request.contract.solde_montant) + Number(request.contract.arrhes_montant)
    : quote.total_global;
  return res.type("html").send(page(request.gite.nom, `
    <p class="meta"><strong>${status}</strong>${active ? ` jusqu’au ${escape(deadline.format(request.hold_expires_at))}` : ""}</p>
    <dl><dt>Arrivée</dt><dd>${stayDay.format(request.date_entree)}</dd><dt>Départ</dt><dd>${stayDay.format(request.date_sortie)}</dd>
    <dt>Voyageurs</dt><dd>${request.nb_adultes + request.nb_enfants_2_17}</dd>
    <dt>Total du séjour</dt><dd>${euro.format(formattedTotal)}</dd></dl>
    ${conditions}${contract}${payment}
    ${request.gite.email ? `<p><a href="mailto:${escape(request.gite.email)}">Contacter le propriétaire</a></p>` : ""}
  `));
}));

guestBookingRouter.post("/:code/accept", parseForm, withGuest(async (code, req, res) => {
  if (req.body?.accepted !== "yes" || typeof req.body.version !== "string") {
    return res.status(400).send(page("Conditions de réservation", "<p>Cochez la case pour valider les conditions.</p>"));
  }
  await acceptGuestBooking(await loadGuest(code), req.body.version);
  return res.redirect(303, guestBookingUrl(code));
}));

guestBookingRouter.post("/:code/pay", parseForm, withGuest(async (code, _req, res) => {
  const checkout = await startGuestDepositCheckout(await loadGuest(code));
  return res.redirect(303, checkout.checkout_url);
}));

guestBookingRouter.get("/:code/contrat", withGuest(async (code, _req, res) => {
  const { contract } = await loadGuest(code);
  if (!contract?.pdf_sent_path) return res.status(404).send(page("Contrat indisponible", "<p>Le contrat sera envoyé par e-mail.</p>"));
  return res.download(path.resolve(contract.pdf_sent_path), `${contract.numero_contrat}.pdf`);
}));
