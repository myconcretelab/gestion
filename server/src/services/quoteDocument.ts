import { calculateQuoteProposal, type QuoteDocument } from "@contrats/shared";
import { getInstallationConfig } from "./installationConfig.js";
import { renderTemplate } from "./template.js";

const escape = (value: string) => renderTemplate("{{value}}", { value });
const euros = (cents: number) =>
  new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(
    cents / 100,
  );
const date = (value: string) =>
  new Intl.DateTimeFormat("fr-FR").format(new Date(`${value}T00:00:00Z`));

export type QuoteIssuer = Pick<
  Awaited<ReturnType<typeof getInstallationConfig>>["organization"],
  | "tradeName"
  | "legalName"
  | "addressLine1"
  | "addressLine2"
  | "postalCode"
  | "city"
  | "email"
  | "phone"
  | "documentFooter"
  | "primaryColor"
>;

export const getQuoteIssuerSnapshot = async (): Promise<QuoteIssuer> => {
  const { organization } = await getInstallationConfig();
  return {
    tradeName: organization.tradeName,
    legalName: organization.legalName,
    addressLine1: organization.addressLine1,
    addressLine2: organization.addressLine2,
    postalCode: organization.postalCode,
    city: organization.city,
    email: organization.email,
    phone: organization.phone,
    documentFooter: organization.documentFooter,
    primaryColor: organization.primaryColor,
  };
};

export const buildQuoteHtml = async (
  quote: QuoteDocument,
  number = "Aperçu",
  createdAt = new Date(),
  issuerSnapshot?: QuoteIssuer,
) => {
  const organization = issuerSnapshot ?? (await getQuoteIssuerSnapshot());
  const issuer = organization.tradeName || organization.legalName || "Devis";
  const proposalHtml = quote.proposals
    .map((proposal, index) => {
      const calculation = calculateQuoteProposal(proposal);
      const rows = [
        ...calculation.stays.flatMap((stay) => [
          `<tr><td><strong>${escape(stay.gite_name)}</strong><small>${date(stay.date_start)} → ${date(stay.date_end)} · ${stay.nights} nuit${stay.nights > 1 ? "s" : ""} · ${stay.adults} adulte${stay.adults > 1 ? "s" : ""}${stay.children ? ` · ${stay.children} enfant${stay.children > 1 ? "s" : ""}` : ""}</small>${stay.discount_cents ? `<small>Remise séjour : −${euros(stay.discount_cents)}</small>` : ""}</td><td>${stay.nights} × ${euros(Math.round(stay.base_cents / stay.nights))}</td><td>${euros(stay.base_cents - stay.discount_cents)}</td></tr>`,
          ...stay.options.map(
            (option) =>
              `<tr class="option"><td>↳ ${escape(option.label)}${option.offered ? " · offert" : ""}</td><td>${option.quantity} × ${euros(Math.round(option.total_cents / option.quantity))}</td><td>${euros(option.total_cents)}</td></tr>`,
          ),
        ]),
        ...calculation.items.map(
          (item) =>
            `<tr><td><strong>${escape(item.label)}</strong>${item.discount_cents ? `<small>Remise : −${euros(item.discount_cents)}</small>` : ""}</td><td>${item.quantity} ${escape(item.unit)} × ${euros(Math.round(item.base_cents / item.quantity))}</td><td>${euros(item.total_cents)}</td></tr>`,
        ),
      ].join("");
      return `<section class="proposal"><div class="proposal-heading"><span>Proposition ${index + 1}</span><h2>${escape(proposal.title)}</h2></div>${proposal.description ? `<p>${escape(proposal.description)}</p>` : ""}<table><thead><tr><th>Prestation</th><th>Quantité et prix</th><th>Montant</th></tr></thead><tbody>${rows}</tbody></table><div class="totals">${calculation.discount_cents ? `<div><span>Sous-total prestations</span><strong>${euros(calculation.subtotal_cents)}</strong></div><div><span>Remise sur la proposition</span><strong>−${euros(calculation.discount_cents)}</strong></div>` : ""}${calculation.tax_cents ? `<div><span>Taxe de séjour estimée</span><strong>${euros(calculation.tax_cents)}</strong></div>` : ""}<div class="grand"><span>Total proposé TTC</span><strong>${euros(calculation.total_cents)}</strong></div></div></section>`;
    })
    .join("");
  const issuerAddress = [
    organization.addressLine1,
    organization.addressLine2,
    `${organization.postalCode} ${organization.city}`.trim(),
  ]
    .filter(Boolean)
    .join(" · ");
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Devis ${escape(number)}</title><style>
  :root{--quote-primary:${organization.primaryColor}}@page{size:A4;margin:16mm 15mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#24342d;font-size:12px;line-height:1.45;margin:0}header{display:flex;justify-content:space-between;gap:24px;border-bottom:3px solid var(--quote-primary);padding-bottom:18px;margin-bottom:24px}header h1{font-size:30px;margin:0;color:var(--quote-primary)}header p{margin:4px 0}.issuer{text-align:right;max-width:48%}.meta{display:flex;justify-content:space-between;gap:20px;margin-bottom:22px}.meta>div{flex:1;background:#f4f8f5;border-radius:10px;padding:13px}.eyebrow{text-transform:uppercase;letter-spacing:.11em;font-size:9px;color:#577065;font-weight:700}.proposal{break-inside:avoid-page;border:1px solid #dce8df;border-radius:12px;padding:18px;margin:20px 0}.proposal-heading span{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.11em;color:#52745f}.proposal h2{margin:3px 0 8px;color:var(--quote-primary);font-size:19px}table{width:100%;border-collapse:collapse;margin-top:12px}th{text-align:left;color:#53645a;font-size:10px;text-transform:uppercase;border-bottom:1px solid #dce8df;padding:8px 4px}td{padding:9px 4px;border-bottom:1px solid #ecf1ed;vertical-align:top}td:last-child,th:last-child{text-align:right;white-space:nowrap}td:nth-child(2){white-space:nowrap;color:#52655a}small{display:block;color:#697a70;margin-top:3px}.option td{color:#596d61}.totals{margin:12px 0 0 auto;max-width:260px}.totals>div{display:flex;justify-content:space-between;gap:16px;padding:4px 0}.totals .grand{border-top:2px solid var(--quote-primary);font-size:15px;color:var(--quote-primary);padding-top:9px}.note{white-space:pre-wrap;margin:18px 0}.footer{border-top:1px solid #dce8df;margin-top:25px;padding-top:12px;color:#65756b;font-size:10px}
  </style></head><body><header><div><h1>Devis</h1><p>${escape(number)}</p><p>Établi le ${date(createdAt.toISOString().slice(0, 10))}</p>${quote.valid_until ? `<p>Valable jusqu’au ${date(quote.valid_until)}</p>` : ""}</div><div class="issuer"><strong>${escape(issuer)}</strong><p>${escape(issuerAddress)}</p><p>${escape(organization.email)}${organization.phone ? ` · ${escape(organization.phone)}` : ""}</p></div></header><div class="meta"><div><span class="eyebrow">Proposé à</span><p><strong>${escape(quote.customer_name)}</strong><br>${escape(quote.customer_address)}<br>${escape(quote.customer_email)}</p></div><div><span class="eyebrow">Choisissez votre proposition</span><p>Les propositions ci-dessous sont des alternatives. Un seul choix est à retenir.</p></div></div>${quote.introduction ? `<p class="note">${escape(quote.introduction)}</p>` : ""}${proposalHtml}${quote.conditions ? `<div class="note"><strong>Conditions</strong><p>${escape(quote.conditions)}</p></div>` : ""}<div class="footer">${escape(organization.documentFooter || issuer)}</div></body></html>`;
};
