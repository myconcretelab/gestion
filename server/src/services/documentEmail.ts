import { buildContractOptionEmail } from "@contrats/shared";
import {
  renderEmailPresentation,
  type EmailBranding,
} from "./emailPresentation.js";
import {
  resolveEmailPresentation,
  organizationEmailVariables,
  type EmailGite,
} from "./emailBranding.js";
import fs from "fs/promises";
import { env } from "../config/env.js";
import {
  readDocumentEmailTemplateSettings,
  type DocumentEmailTemplate,
} from "./documentEmailTemplateSettings.js";
import { sendSmtpMail } from "./mailer.js";
import { buildGiteNameWithPreposition } from "../utils/giteName.js";

type DocumentGite = EmailGite;

type BaseDocumentEmail = {
  locataire_nom: string;
  locataire_email?: string | null;
  gite?: DocumentGite | null;
};

export type ContractEmailDocument = BaseDocumentEmail & {
  id?: string;
  numero_contrat: string;
  date_debut: string | Date;
  heure_arrivee: string;
  date_fin: string | Date;
  heure_depart: string;
  nb_nuits: number;
  arrhes_montant: number;
  arrhes_date_limite: string | Date;
  booking_option?: "pending" | "confirmed";
  guest_url?: string;
  guest_card_payment?: boolean;
  is_reminder?: boolean;
  contract_received?: boolean;
  statut_paiement_solde?: "non_regle" | "regle";
  statut_paiement_arrhes?: "non_recu" | "recu";
  date_paiement_arrhes?: string | Date | null;
  mode_paiement_arrhes?: string | null;
  solde_montant: number;
};

export type InvoiceEmailDocument = BaseDocumentEmail & {
  id?: string;
  numero_facture: string;
};

export class DocumentEmailError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "DocumentEmailError";
    this.statusCode = statusCode;
  }
}

type BuiltEmailMessage = {
  subject: string;
  text: string;
  html: string;
};

export type DocumentEmailDeliveryMode = "attachment" | "download_link";

type CustomEmailContent = {
  recipient?: string | null;
  subject?: string | null;
  body?: string | null;
};

const isIsoDateOnly = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value.trim());

const parseDateValue = (value: string | Date) => {
  if (value instanceof Date) return value;
  const trimmedValue = String(value ?? "").trim();
  return new Date(
    isIsoDateOnly(trimmedValue) ? `${trimmedValue}T00:00:00Z` : trimmedValue,
  );
};

const formatLongDate = (value: string | Date) => {
  const date = parseDateValue(value);
  if (Number.isNaN(date.getTime())) return String(value);

  return date.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
};

const formatTime = (value: string) => {
  const trimmedValue = String(value ?? "").trim();
  const match = trimmedValue.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return trimmedValue || value;

  const hour = String(Number(match[1]));
  const minutes = match[2];
  return minutes === "00" ? `${hour}h` : `${hour}h${minutes}`;
};

const formatEuroText = (value: number | string) => {
  const numericValue = Number(value ?? 0);
  if (!Number.isFinite(numericValue)) return String(value);

  const formatted = new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: Number.isInteger(numericValue) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(numericValue);

  return `${formatted}€`;
};

const formatStayDuration = (value: number) =>
  `${value} ${value > 1 ? "nuits" : "nuit"}`;

const formatGiteAddress = (gite?: DocumentGite | null) =>
  [gite?.adresse_ligne1, gite?.adresse_ligne2]
    .map((part) => String(part ?? "").trim())
    .filter(Boolean)
    .join(", ");

const formatOwnerPhone = (value: unknown) => {
  if (Array.isArray(value)) {
    return value
      .map((phone) => String(phone ?? "").trim())
      .filter(Boolean)
      .join(" / ");
  }
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed
        .map((phone) => String(phone ?? "").trim())
        .filter(Boolean)
        .join(" / ");
    }
  } catch {
    return trimmed;
  }
  return trimmed;
};

const formatArrhesPaymentMethod = (value: string) => {
  const trimmedValue = String(value ?? "").trim();
  if (!trimmedValue) return "";
  if (/^par\s+/i.test(trimmedValue)) return trimmedValue;
  if (/^[A-Z0-9\s]+$/.test(trimmedValue)) return `par ${trimmedValue}`;
  return `par ${trimmedValue.charAt(0).toLowerCase()}${trimmedValue.slice(1)}`;
};

const buildArrhesInstruction = (params: {
  arrhesMontant: string;
  arrhesDateLimiteLong: string;
  soldeMontant: string;
  statutPaiementSolde?: "non_regle" | "regle";
  statutPaiementArrhes?: "non_recu" | "recu";
  datePaiementArrhes?: string | Date | null;
  modePaiementArrhes?: string | null;
}) => {
  if (params.statutPaiementSolde === "regle")
    return `Votre séjour est déjà réglé en totalité. Aucun solde de location ne sera à régler à votre arrivée. Merci de nous retourner le contrat signé avant le ${params.arrhesDateLimiteLong}.`;
  if (params.statutPaiementArrhes === "recu") {
    const dateText = params.datePaiementArrhes
      ? ` le ${formatLongDate(params.datePaiementArrhes)}`
      : "";
    const paymentMethod = formatArrhesPaymentMethod(
      params.modePaiementArrhes ?? "",
    );
    const modeText = paymentMethod
      ? params.datePaiementArrhes
        ? `, ${paymentMethod}.`
        : ` ${paymentMethod}.`
      : ".";

    return `Les arrhes de ${params.arrhesMontant} ont déjà été reçues${dateText}${modeText} Merci de nous retourner le contrat signé avant le ${params.arrhesDateLimiteLong}. Le solde de la location, soit ${params.soldeMontant}, sera à régler à votre arrivée.`;
  }

  return `Si vous souhaitez confirmer la réservation, merci de nous retourner le contrat signé et accompagné du règlement des arrhes de ${params.arrhesMontant} avant le ${params.arrhesDateLimiteLong}. Il est possible de faire un virement. Le RIB est en bas du contrat. Le solde de la location, soit ${params.soldeMontant}, sera à régler à votre arrivée.`;
};

const renderBodyLines = (
  bodyLines: string[],
  values: Record<string, string>,
) => {
  const renderedLines = bodyLines
    .map((line) => renderTemplateLine(line, values))
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim());
  const compactedLines: string[] = [];

  for (const line of renderedLines) {
    if (line === "" && compactedLines[compactedLines.length - 1] === "") {
      continue;
    }
    compactedLines.push(line);
  }

  while (compactedLines[0] === "") compactedLines.shift();
  while (compactedLines[compactedLines.length - 1] === "") compactedLines.pop();

  return compactedLines.join("\n");
};

const normalizeRecipient = (value: string | null | undefined) =>
  String(value ?? "").trim();

const resolveDeliveryMode = (
  value?: DocumentEmailDeliveryMode | null,
): DocumentEmailDeliveryMode =>
  value === "download_link" ? "download_link" : "attachment";

const buildDeliveryTemplateValues = (
  documentType: "contrat" | "facture",
  deliveryMode: DocumentEmailDeliveryMode,
  documentUrl: string,
) => {
  if (documentType === "contrat") {
    if (deliveryMode === "download_link") {
      return {
        documentDeliveryIntroContract: "ci-dessous le lien vers",
        documentDeliveryIntroSentence: "",
        documentDeliveryLabel: "Lien de téléchargement du contrat :",
        documentDeliveryValue: documentUrl,
      };
    }

    return {
      documentDeliveryIntroContract: "ci-joint",
      documentDeliveryIntroSentence: "",
      documentDeliveryLabel: "",
      documentDeliveryValue: "",
    };
  }

  if (deliveryMode === "download_link") {
    return {
      documentDeliveryIntroContract: "",
      documentDeliveryIntroSentence:
        "Je vous joins un lien de téléchargement vers votre facture.",
      documentDeliveryLabel: "Lien de téléchargement de la facture :",
      documentDeliveryValue: documentUrl,
    };
  }

  return {
    documentDeliveryIntroContract: "",
    documentDeliveryIntroSentence: "Je vous transmets votre facture.",
    documentDeliveryLabel: "",
    documentDeliveryValue: "",
  };
};

const buildGreeting = (locataireNom: string) => {
  const trimmedName = locataireNom.trim();
  return trimmedName ? `Bonjour ${trimmedName},` : "Bonjour,";
};

const getReplyTo = (giteEmail?: string | null) => {
  const candidates = [env.SMTP_REPLY_TO, giteEmail];
  for (const candidate of candidates) {
    const trimmed = String(candidate ?? "").trim();
    if (trimmed) return trimmed;
  }
  return undefined;
};

const renderTemplateLine = (line: string, values: Record<string, string>) =>
  line.replace(/{{(\w+)}}/g, (_, key: string) => values[key] ?? "");

const renderSubjectTemplate = (
  template: DocumentEmailTemplate,
  values: Record<string, string>,
) => renderTemplateLine(template.subject, values).replace(/\s+/g, " ").trim();

const normalizeCustomEmailContent = (
  message: CustomEmailContent | undefined,
  fallback: BuiltEmailMessage,
): BuiltEmailMessage => {
  const subject = String(message?.subject ?? "").trim() || fallback.subject;
  const text =
    String(message?.body ?? "")
      .replace(/\r\n/g, "\n")
      .trim() || fallback.text;
  return {
    subject,
    text,
    html: "",
  };
};

export const buildContractEmailMessage = (
  contract: ContractEmailDocument,
  options?: {
    documentUrl?: string | null;
    customMessage?: CustomEmailContent;
    deliveryMode?: DocumentEmailDeliveryMode | null;
    branding?: EmailBranding;
  },
): BuiltEmailMessage => {
  const template = readDocumentEmailTemplateSettings().contrat;
  const giteName = String(contract.gite?.nom ?? "").trim();
  const giteNameWithPreposition = buildGiteNameWithPreposition(contract.gite);
  const deliveryMode = resolveDeliveryMode(
    options?.deliveryMode ?? "download_link",
  );
  const documentUrl = String(options?.documentUrl ?? "").trim();
  const templateValues: Record<string, string> = {
    ...organizationEmailVariables(options?.branding),
    greeting: buildGreeting(contract.locataire_nom),
    documentUrl,
    giteName,
    giteNameWithPreposition,
    giteAddress: formatGiteAddress(contract.gite),
    ownerPhone: formatOwnerPhone(contract.gite?.telephones),
    documentNumber: contract.numero_contrat.trim(),
    locataireNom: contract.locataire_nom.trim(),
    giteReference: giteName ? `au ${giteName}` : "dans notre gîte",
    stayDuration: formatStayDuration(contract.nb_nuits),
    dateDebutLong: formatLongDate(contract.date_debut),
    heureArrivee: formatTime(contract.heure_arrivee),
    dateFinLong: formatLongDate(contract.date_fin),
    heureDepart: formatTime(contract.heure_depart),
    arrhesMontant: formatEuroText(contract.arrhes_montant),
    arrhesDateLimiteLong: formatLongDate(contract.arrhes_date_limite),
    soldeMontant: formatEuroText(
      contract.statut_paiement_solde === "regle" ? 0 : contract.solde_montant,
    ),
    arrhesInstruction: buildArrhesInstruction({
      arrhesMontant: formatEuroText(contract.arrhes_montant),
      arrhesDateLimiteLong: formatLongDate(contract.arrhes_date_limite),
      soldeMontant: formatEuroText(
        contract.statut_paiement_solde === "regle" ? 0 : contract.solde_montant,
      ),
      statutPaiementSolde: contract.statut_paiement_solde,
      statutPaiementArrhes: contract.statut_paiement_arrhes,
      datePaiementArrhes: contract.date_paiement_arrhes,
      modePaiementArrhes: contract.mode_paiement_arrhes,
    }),
    activitiesList: (template.activities ?? []).join("\n\n"),
    guideUrl: template.guideUrl ?? "",
    destinationUrl: template.destinationUrl ?? "",
    ...buildDeliveryTemplateValues("contrat", deliveryMode, documentUrl),
  };
  const optionMessage = contract.booking_option ? buildContractOptionEmail({
    confirmed: contract.booking_option === "confirmed",
    reminder: Boolean(contract.is_reminder),
    greeting: templateValues.greeting,
    giteName,
    arrival: templateValues.dateDebutLong,
    departure: templateValues.dateFinLong,
    deadline: templateValues.arrhesDateLimiteLong,
    contractReceived: contract.contract_received,
    arrhesDue: contract.arrhes_montant > 0 && contract.statut_paiement_arrhes !== "recu" ? templateValues.arrhesMontant : undefined,
    documentUrl: templateValues.documentDeliveryValue,
  }) : null;
  const fallback = {
    subject: optionMessage?.subject ?? renderSubjectTemplate(template, templateValues),
    text: optionMessage?.text ?? renderBodyLines(template.bodyLines, templateValues),
    html: "",
  };

  const message = normalizeCustomEmailContent(options?.customMessage, fallback);
  const linkLabel = "Voir ma réservation";
  const text = contract.guest_url && !message.text.includes(contract.guest_url)
    ? [
        message.text,
        linkLabel + "\n" + contract.guest_url,
        ...(contract.guest_card_payment ? ["Payer les arrhes par carte\n" + contract.guest_url + "#arrhes"] : []),
      ].join("\n\n")
    : message.text;
  return {
    ...message,
    text,
    html: renderEmailPresentation({
      subject: message.subject,
      text,
      branding: options?.branding || { name: giteName || "Votre séjour" },
      label: "Votre contrat de location",
      action: contract.guest_url ? { label: linkLabel, url: contract.guest_url } : undefined,
      facts: [
        { label: "Gîte", value: giteName },
        { label: "Arrivée", value: formatLongDate(contract.date_debut) },
        { label: "Départ", value: formatLongDate(contract.date_fin) },
      ],
    }),
  };
};

export const buildInvoiceEmailMessage = (
  invoice: InvoiceEmailDocument,
  options?: {
    documentUrl?: string | null;
    customMessage?: CustomEmailContent;
    deliveryMode?: DocumentEmailDeliveryMode | null;
    branding?: EmailBranding;
  },
): BuiltEmailMessage => {
  const template = readDocumentEmailTemplateSettings().facture;
  const giteName = String(invoice.gite?.nom ?? "").trim();
  const giteNameWithPreposition = buildGiteNameWithPreposition(invoice.gite);
  const deliveryMode = resolveDeliveryMode(
    options?.deliveryMode ?? "download_link",
  );
  const documentUrl = String(options?.documentUrl ?? "").trim();
  const templateValues: Record<string, string> = {
    ...organizationEmailVariables(options?.branding),
    greeting: buildGreeting(invoice.locataire_nom),
    documentUrl,
    giteName,
    giteNameWithPreposition,
    giteAddress: formatGiteAddress(invoice.gite),
    ownerPhone: formatOwnerPhone(invoice.gite?.telephones),
    documentNumber: invoice.numero_facture.trim(),
    locataireNom: invoice.locataire_nom.trim(),
    giteSentence: giteName ? ` au ${giteName}.` : ".",
    ...buildDeliveryTemplateValues("facture", deliveryMode, documentUrl),
  };
  const subject = renderSubjectTemplate(template, templateValues);

  const fallback = {
    subject,
    text: renderBodyLines(template.bodyLines, templateValues),
    html: "",
  };

  const message = normalizeCustomEmailContent(options?.customMessage, fallback);
  return {
    ...message,
    html: renderEmailPresentation({
      subject: message.subject,
      text: message.text,
      branding: options?.branding || { name: giteName || "Votre séjour" },
      label: "Votre facture",
      facts: [{ label: "Facture", value: invoice.numero_facture }],
    }),
  };
};

const ensureAttachmentReadable = async (attachmentPath: string) => {
  try {
    await fs.access(attachmentPath);
  } catch {
    throw new DocumentEmailError(500, "Le PDF à joindre est introuvable.");
  }
};

export const sendContractEmail = async (
  contract: ContractEmailDocument,
  attachmentPath: string,
  options?: {
    documentUrl?: string | null;
    customMessage?: CustomEmailContent;
    deliveryMode?: DocumentEmailDeliveryMode | null;
    branding?: EmailBranding;
  },
) => {
  const recipient = normalizeRecipient(
    options?.customMessage?.recipient ?? contract.locataire_email,
  );
  if (!recipient) {
    throw new DocumentEmailError(
      400,
      "Aucune adresse email n'est renseignée pour ce contrat.",
    );
  }

  const deliveryMode = resolveDeliveryMode(options?.deliveryMode);
  if (deliveryMode === "attachment") {
    await ensureAttachmentReadable(attachmentPath);
  }
  const presentation = await resolveEmailPresentation(contract.gite);
  const message = buildContractEmailMessage(
    { ...contract, gite: presentation.gite },
    {
      ...options,
      branding: presentation.branding,
      deliveryMode,
    },
  );
  return sendSmtpMail({
    to: recipient,
    subject: message.subject,
    text: message.text,
    html: message.html,
    replyTo: getReplyTo(contract.gite?.email),
    attachments:
      deliveryMode === "attachment"
        ? [
            {
              filename: `${contract.numero_contrat}.pdf`,
              path: attachmentPath,
              contentType: "application/pdf",
            },
          ]
        : undefined,
  });
};

export const sendInvoiceEmail = async (
  invoice: InvoiceEmailDocument,
  attachmentPath: string,
  options?: {
    documentUrl?: string | null;
    customMessage?: CustomEmailContent;
    deliveryMode?: DocumentEmailDeliveryMode | null;
    branding?: EmailBranding;
  },
) => {
  const recipient = normalizeRecipient(
    options?.customMessage?.recipient ?? invoice.locataire_email,
  );
  if (!recipient) {
    throw new DocumentEmailError(
      400,
      "Aucune adresse email n'est renseignée pour cette facture.",
    );
  }

  const deliveryMode = resolveDeliveryMode(options?.deliveryMode);
  if (deliveryMode === "attachment") {
    await ensureAttachmentReadable(attachmentPath);
  }
  const presentation = await resolveEmailPresentation(invoice.gite);
  const message = buildInvoiceEmailMessage(
    { ...invoice, gite: presentation.gite },
    {
      ...options,
      branding: presentation.branding,
      deliveryMode,
    },
  );
  return sendSmtpMail({
    to: recipient,
    subject: message.subject,
    text: message.text,
    html: message.html,
    replyTo: getReplyTo(invoice.gite?.email),
    attachments:
      deliveryMode === "attachment"
        ? [
            {
              filename: `${invoice.numero_facture}.pdf`,
              path: attachmentPath,
              contentType: "application/pdf",
            },
          ]
        : undefined,
  });
};
