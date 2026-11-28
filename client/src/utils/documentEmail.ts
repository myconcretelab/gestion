import { buildContractOptionEmail, buildBookingRequestOptionsTemplateValues } from "@contrats/shared";
import type { BookingRequest, ContratOptions } from "./types";
import { buildGiteNameWithPreposition } from "./giteName";

type BuildMailtoHrefParams = {
  recipient?: string | null;
  subject: string;
  body?: string;
};

type BuildDocumentMailtoHrefBaseParams = {
  recipient?: string | null;
  documentNumber: string;
  documentUrl: string;
  locataireNom: string;
  giteNom?: string | null;
  giteNameWithPreposition?: string | null;
  giteAddressLine1?: string | null;
  giteAddressLine2?: string | null;
  ownerPhoneNumbers?: string[] | null;
  deliveryMode?: DocumentEmailDeliveryMode;
};

type BuildContractMailtoHrefParams = BuildDocumentMailtoHrefBaseParams & {
  documentType: "contrat";
  dateDebut: string;
  heureArrivee: string;
  dateFin: string;
  heureDepart: string;
  nbNuits: number;
  arrhesMontant: number;
  arrhesDateLimite: string;
  bookingOption?: "pending" | "confirmed";
  isReminder?: boolean;
  contractReceived?: boolean;
  statutPaiementSolde?: "non_regle" | "regle";
  statutPaiementArrhes?: "non_recu" | "recu";
  datePaiementArrhes?: string | null;
  modePaiementArrhes?: string | null;
  soldeMontant: number;
};

type BuildInvoiceMailtoHrefParams = BuildDocumentMailtoHrefBaseParams & {
  documentType: "facture";
};

type BuildDocumentMailtoHrefParams =
  | BuildContractMailtoHrefParams
  | BuildInvoiceMailtoHrefParams;

export type BuildDocumentEmailDraftParams = BuildDocumentMailtoHrefParams;

export type DocumentEmailDeliveryMode = "attachment" | "download_link";

export type DocumentEmailDraft = {
  recipient?: string | null;
  subject: string;
  body: string;
};

export type DocumentEmailTemplate = {
  subject: string;
  bodyLines: string[];
  activities?: string[];
  guideUrl?: string;
  destinationUrl?: string;
};

export type DocumentEmailTemplateType =
  | BuildDocumentMailtoHrefParams["documentType"]
  | "bookingRequestApproved";

export type DocumentEmailTemplateSettings = Record<
  DocumentEmailTemplateType,
  DocumentEmailTemplate
>;

const resolveDeliveryMode = (
  value?: DocumentEmailDeliveryMode | null,
): DocumentEmailDeliveryMode =>
  value === "attachment" ? "attachment" : "download_link";

const formatGiteAddress = (line1?: string | null, line2?: string | null) =>
  [line1, line2]
    .map((part) => String(part ?? "").trim())
    .filter(Boolean)
    .join(", ");

const formatOwnerPhone = (phones?: string[] | null) =>
  (phones ?? []).map((phone) => String(phone ?? "").trim()).filter(Boolean).join(" / ");

const buildDeliveryTemplateValues = (
  documentType: BuildDocumentMailtoHrefParams["documentType"],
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

export type ContractDocumentEmailTextTemplate = {
  subject: string;
  body: string;
  activitiesList: string;
  guideUrl: string;
  destinationUrl: string;
};

export type InvoiceDocumentEmailTextTemplate = {
  subject: string;
  body: string;
};

export type DocumentEmailTextSettings = {
  contrat: ContractDocumentEmailTextTemplate;
  facture: InvoiceDocumentEmailTextTemplate;
  bookingRequestApproved: ContractDocumentEmailTextTemplate;
};

// Neutral fallback only. Normal flows load the authoritative templates from
// the server, where changes are stored as immutable versions.
const documentTemplates: DocumentEmailTemplateSettings = {
  contrat: { subject: "Contrat {{giteName}} {{documentNumber}}", bodyLines: ["{{greeting}}", "", "Suite à votre appel, veuillez trouver {{documentDeliveryIntroContract}} le contrat de location pour votre séjour de {{stayDuration}} {{giteReference}}, du {{dateDebutLong}}, à partir de {{heureArrivee}} au {{dateFinLong}}, {{heureDepart}}.", "", "{{documentDeliveryLabel}}", "{{documentDeliveryValue}}", "", "{{arrhesInstruction}}", "", "Bien cordialement"] },
  facture: { subject: "Facture {{giteName}} {{documentNumber}}", bodyLines: ["{{greeting}}", "", "{{documentDeliveryIntroSentence}}", "En espérant que vous avez passé un agréable séjour{{giteSentence}}", "{{documentDeliveryValue}}", "", "Bien cordialement"] },
  bookingRequestApproved: { subject: "Votre réservation est acceptée · {{giteName}}", bodyLines: ["{{greeting}}", "", "Votre séjour du {{dateEntreeLong}} au {{dateSortieLong}} est accepté.", "", "Bien cordialement"] },
};

const isIsoDateOnly = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value.trim());

const parseDateValue = (value: string) => {
  const trimmedValue = value.trim();
  return new Date(
    isIsoDateOnly(trimmedValue) ? `${trimmedValue}T00:00:00Z` : trimmedValue,
  );
};

const formatLongDate = (value: string) => {
  const date = parseDateValue(value);
  if (Number.isNaN(date.getTime())) return value;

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

const buildTravellersSummary = (params: {
  nbAdultes: number;
  nbEnfants: number;
}) => {
  const parts = [`${params.nbAdultes} adulte(s)`];
  if (params.nbEnfants > 0) parts.push(`${params.nbEnfants} enfant(s)`);
  return parts.join(", ");
};

const buildBeddingReminder = (options?: ContratOptions | null) => {
  if (options?.draps?.enabled) {
    return "";
  }
  return "Petit rappel : les draps ne sont pas inclus, pensez donc à les prévoir si besoin.";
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
  datePaiementArrhes?: string | null;
  modePaiementArrhes?: string | null;
}) => {
  if (params.statutPaiementSolde === "regle") return `Votre séjour est déjà réglé en totalité. Aucun solde de location ne sera à régler à votre arrivée. Merci de nous retourner le contrat signé avant le ${params.arrhesDateLimiteLong}.`;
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

const renderTemplateLine = (line: string, values: Record<string, string>) =>
  line.replace(/{{(\w+)}}/g, (_, key: string) => values[key] ?? "");

const renderSubjectTemplate = (
  template: DocumentEmailTemplate,
  values: Record<string, string>,
) => renderTemplateLine(template.subject, values).replace(/\s+/g, " ").trim();

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const linkifyHtml = (value: string) =>
  escapeHtml(value).replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" target="_blank" rel="noreferrer noopener">$1</a>',
  );

export const renderEmailBodyHtml = (body: string) => {
  const lines = String(body ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");
  const paragraphs: string[] = [];
  let currentBlock: string[] = [];

  const flushBlock = () => {
    if (currentBlock.length === 0) return;
    paragraphs.push(
      `<p>${currentBlock.map((line) => linkifyHtml(line)).join("<br />")}</p>`,
    );
    currentBlock = [];
  };

  for (const line of lines) {
    if (line === "") {
      flushBlock();
      continue;
    }
    currentBlock.push(line);
  }

  flushBlock();
  return paragraphs.join("");
};

export const buildMailtoHref = ({
  recipient,
  subject,
  body,
}: BuildMailtoHrefParams) => {
  const to = String(recipient ?? "").trim();
  if (!to) return null;

  const trimmedSubject = subject.trim();
  const trimmedBody = String(body ?? "").trim();
  const queryParts: string[] = [];

  if (trimmedSubject)
    queryParts.push(`subject=${encodeURIComponent(trimmedSubject)}`);
  if (trimmedBody) queryParts.push(`body=${encodeURIComponent(trimmedBody)}`);

  const query = queryParts.join("&");
  return `mailto:${encodeURIComponent(to)}${query ? `?${query}` : ""}`;
};

export const buildDocumentMailtoHref = (
  params: BuildDocumentMailtoHrefParams,
  templateSettings?: Partial<DocumentEmailTemplateSettings>,
) => {
  const {
    recipient,
    documentType,
    documentNumber,
    documentUrl,
    locataireNom,
    giteNom,
  } = params;
  const template = {
    ...documentTemplates[documentType],
    ...(templateSettings?.[documentType] ?? {}),
  };
  const deliveryMode = resolveDeliveryMode(params.deliveryMode);
  const safeDocumentNumber = documentNumber.trim();
  const safeGiteNom = String(giteNom ?? "").trim();
  const safeGiteNameWithPreposition = buildGiteNameWithPreposition({
    nom: safeGiteNom,
    nom_avec_preposition: params.giteNameWithPreposition,
  });
  const safeLocataireNom = locataireNom.trim();
  const greeting = safeLocataireNom
    ? `Bonjour ${safeLocataireNom},`
    : "Bonjour,";
  const templateValues: Record<string, string> = {
    greeting,
    documentUrl: documentUrl.trim(),
    giteName: safeGiteNom,
    giteNameWithPreposition: safeGiteNameWithPreposition,
    giteAddress: formatGiteAddress(params.giteAddressLine1, params.giteAddressLine2),
    ownerPhone: formatOwnerPhone(params.ownerPhoneNumbers),
    documentNumber: safeDocumentNumber,
    locataireNom: safeLocataireNom,
    giteSentence: safeGiteNom ? ` au ${safeGiteNom}.` : ".",
    ...buildDeliveryTemplateValues(documentType, deliveryMode, documentUrl.trim()),
  };

  if (documentType === "contrat") {
    const activitiesList = (template.activities ?? []).join("\n\n");
    Object.assign(templateValues, {
      arrhesInstruction: buildArrhesInstruction({
        arrhesMontant: formatEuroText(params.arrhesMontant),
        arrhesDateLimiteLong: formatLongDate(params.arrhesDateLimite),
        soldeMontant: formatEuroText(params.statutPaiementSolde === "regle" ? 0 : params.soldeMontant),
        statutPaiementSolde: params.statutPaiementSolde,
        statutPaiementArrhes: params.statutPaiementArrhes,
        datePaiementArrhes: params.datePaiementArrhes,
        modePaiementArrhes: params.modePaiementArrhes,
      }),
      stayDuration: formatStayDuration(params.nbNuits),
      giteReference: safeGiteNom ? `au ${safeGiteNom}` : "dans notre gîte",
      dateDebutLong: formatLongDate(params.dateDebut),
      heureArrivee: formatTime(params.heureArrivee),
      dateFinLong: formatLongDate(params.dateFin),
      heureDepart: formatTime(params.heureDepart),
      arrhesMontant: formatEuroText(params.arrhesMontant),
      arrhesDateLimiteLong: formatLongDate(params.arrhesDateLimite),
      soldeMontant: formatEuroText(params.statutPaiementSolde === "regle" ? 0 : params.soldeMontant),
      activitiesList,
      guideUrl: template.guideUrl ?? "",
      destinationUrl: template.destinationUrl ?? "",
    });
  }
  const optionMessage = documentType === "contrat" && params.bookingOption ? buildContractOptionEmail({
    confirmed: params.bookingOption === "confirmed",
    reminder: Boolean(params.isReminder),
    greeting,
    giteName: safeGiteNom,
    arrival: templateValues.dateDebutLong,
    departure: templateValues.dateFinLong,
    deadline: templateValues.arrhesDateLimiteLong,
    contractReceived: params.contractReceived,
    arrhesDue: params.arrhesMontant > 0 && params.statutPaiementArrhes !== "recu" ? templateValues.arrhesMontant : undefined,
    documentUrl: templateValues.documentDeliveryValue,
  }) : null;
  const subject = optionMessage?.subject ?? renderSubjectTemplate(template, templateValues);
  const body = optionMessage?.text ?? renderBodyLines(template.bodyLines, templateValues);

  return buildMailtoHref({ recipient, subject, body });
};

export const buildDocumentEmailDraft = (
  params: BuildDocumentEmailDraftParams,
  templateSettings?: Partial<DocumentEmailTemplateSettings>,
): DocumentEmailDraft => {
  const href = buildDocumentMailtoHref(params, templateSettings);
  const [, rawQuery = ""] = String(href ?? "mailto:").split("?");
  const searchParams = new URLSearchParams(rawQuery);

  return {
    recipient: params.recipient,
    subject: searchParams.get("subject") ?? "",
    body: searchParams.get("body") ?? "",
  };
};

export const buildBookingRequestApprovedEmailDraft = (
  request: BookingRequest,
  templateSettings?: Partial<DocumentEmailTemplateSettings>,
): DocumentEmailDraft => {
  const template = {
    ...documentTemplates.bookingRequestApproved,
    ...(templateSettings?.bookingRequestApproved ?? {}),
  };
  const giteName = String(request.gite?.nom ?? "").trim();
  const giteNameWithPreposition = buildGiteNameWithPreposition(request.gite);
  const templateValues: Record<string, string> = {
    greeting: request.hote_nom.trim()
      ? `Bonjour ${request.hote_nom.trim()},`
      : "Bonjour,",
    clientName: request.hote_nom.trim(),
    stayPaymentInstruction: "Ce montant sera à régler sur place.",
    giteName,
    giteNameWithPreposition,
    giteAddress: formatGiteAddress(request.gite?.adresse_ligne1, request.gite?.adresse_ligne2),
    ownerPhone: formatOwnerPhone(request.gite?.telephones),
    giteReference: giteName ? `au ${giteName}` : "dans notre gîte",
    stayDuration: formatStayDuration(request.nb_nuits),
    dateEntree: String(request.date_entree ?? "").slice(0, 10),
    dateSortie: String(request.date_sortie ?? "").slice(0, 10),
    dateEntreeLong: formatLongDate(String(request.date_entree ?? "")),
    dateSortieLong: formatLongDate(String(request.date_sortie ?? "")),
    travellersSummary: buildTravellersSummary({
      nbAdultes: request.nb_adultes,
      nbEnfants: request.nb_enfants_2_17,
    }),
    nbAdultes: String(request.nb_adultes),
    nbEnfants: String(request.nb_enfants_2_17),
    montantHebergement: formatEuroText(
      request.pricing_snapshot.tourist_tax_result?.accommodation_amount ?? request.pricing_snapshot.montant_hebergement,
    ),
    totalOptions: formatEuroText(request.pricing_snapshot.total_options),
    taxeSejour: formatEuroText(request.pricing_snapshot.taxe_sejour),
    totalGlobal: formatEuroText(request.pricing_snapshot.total_global),
    beddingReminder: buildBeddingReminder(request.options),
    ...buildBookingRequestOptionsTemplateValues(request),
    activitiesList: (template.activities ?? []).join("\n\n"),
    guideUrl: template.guideUrl ?? "",
    destinationUrl: template.destinationUrl ?? "",
  };

  return {
    recipient: request.email ?? "",
    subject: renderSubjectTemplate(template, templateValues),
    body: renderBodyLines(template.bodyLines, templateValues),
  };
};

export const buildDocumentEmailTemplateSettings = (
  textSettings: DocumentEmailTextSettings,
): DocumentEmailTemplateSettings => ({
  contrat: {
    ...documentTemplates.contrat,
    subject: textSettings.contrat.subject,
    bodyLines: textSettings.contrat.body.replace(/\r\n/g, "\n").split("\n"),
    activities: textSettings.contrat.activitiesList
      .replace(/\r\n/g, "\n")
      .split(/\n\s*\n/)
      .map((item) => item.trim())
      .filter(Boolean),
    guideUrl: textSettings.contrat.guideUrl.trim(),
    destinationUrl: textSettings.contrat.destinationUrl.trim(),
  },
  facture: {
    ...documentTemplates.facture,
    subject: textSettings.facture.subject,
    bodyLines: textSettings.facture.body.replace(/\r\n/g, "\n").split("\n"),
  },
  bookingRequestApproved: {
    ...documentTemplates.bookingRequestApproved,
    subject: textSettings.bookingRequestApproved.subject,
    bodyLines: textSettings.bookingRequestApproved.body
      .replace(/\r\n/g, "\n")
      .split("\n"),
    activities: textSettings.bookingRequestApproved.activitiesList
      .replace(/\r\n/g, "\n")
      .split(/\n\s*\n/)
      .map((item) => item.trim())
      .filter(Boolean),
    guideUrl: textSettings.bookingRequestApproved.guideUrl,
    destinationUrl: textSettings.bookingRequestApproved.destinationUrl,
  },
});
