import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  quoteDocumentSchema,
  quoteReadySchema,
  calculateQuoteProposal,
  type QuoteDocument,
} from "@contrats/shared";
import prisma from "../db/prisma.js";
import { encodeJsonField, fromJsonString } from "../utils/jsonFields.js";
import { getQuoteIssuerSnapshot, type QuoteIssuer } from "./quoteDocument.js";

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });
const statusSchema = z.object({
  status: z.enum(["sent", "accepted", "declined"]),
  selected_proposal_id: z.string().nullable().optional(),
});
const catalogSchema = z.object({
  label: z.string().trim().min(1).max(200),
  unit: z.string().trim().min(1).max(40),
  unit_price: z.number().finite().min(0).max(10_000_000),
  active: z.boolean().default(true),
});
type DevisRow = NonNullable<Awaited<ReturnType<typeof prisma.devis.findFirst>>>;

const hydrate = (row: DevisRow) => {
  const content = fromJsonString<QuoteDocument>(
    row.content_json,
    {} as QuoteDocument,
  );
  return {
    ...row,
    content_json: undefined,
    issuer_snapshot_json: undefined,
    content,
    proposals_summary:
      content.proposals?.map((proposal) => ({
        id: proposal.id,
        title: proposal.title,
        total_cents: calculateQuoteProposal(proposal).total_cents,
      })) ?? [],
  };
};

export const normalizeQuote = async (raw: unknown) => {
  const document = quoteDocumentSchema.parse(raw);
  const ids = [
    ...new Set(
      document.proposals.flatMap((proposal) =>
        proposal.stays.map((stay) => stay.gite_id),
      ),
    ),
  ];
  const gites = await prisma.gite.findMany({
    where: { id: { in: ids } },
    select: { id: true, nom: true, capacite_max: true },
  });
  const byId = new Map(gites.map((gite) => [gite.id, gite]));
  if (gites.length !== ids.length)
    throw httpError(400, "Un gîte du devis est introuvable.");
  return {
    ...document,
    proposals: document.proposals.map((proposal) => ({
      ...proposal,
      stays: proposal.stays.map((stay) => {
        const gite = byId.get(stay.gite_id)!;
        if (stay.adults + stay.children > gite.capacite_max)
          throw httpError(400, `Capacité dépassée pour ${gite.nom}.`);
        return { ...stay, gite_name: gite.nom };
      }),
    })),
  };
};

const getRow = async (id: string) => {
  const row = await prisma.devis.findFirst({ where: { id } });
  if (!row) throw httpError(404, "Devis introuvable.");
  return row;
};

export const listQuotes = async () =>
  (await prisma.devis.findMany({ orderBy: { updated_at: "desc" } })).map(
    hydrate,
  );
export const getQuote = async (id: string) => hydrate(await getRow(id));
export const createQuote = async (raw: unknown) => {
  const content = await normalizeQuote(raw);
  const issuer = await getQuoteIssuerSnapshot();
  const numero_devis = `DEV-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
  return hydrate(
    await prisma.devis.create({
      data: {
        numero_devis,
        content_json: encodeJsonField(content),
        issuer_snapshot_json: encodeJsonField(issuer),
      },
    }),
  );
};
export const updateQuote = async (id: string, raw: unknown) => {
  const row = await getRow(id);
  if (row.status !== "draft")
    throw httpError(
      409,
      "Ce devis a déjà été envoyé. Dupliquez-le pour créer une nouvelle version.",
    );
  const content = await normalizeQuote(raw);
  return hydrate(
    await prisma.devis.update({
      where: { id },
      data: { content_json: encodeJsonField(content) },
    }),
  );
};
export const duplicateQuote = async (id: string) => {
  const row = await getRow(id);
  const content = fromJsonString<unknown>(row.content_json, {});
  const numero_devis = `DEV-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
  const issuer = await getQuoteIssuerSnapshot();
  return hydrate(
    await prisma.devis.create({
      data: {
        numero_devis,
        content_json: encodeJsonField(content ?? {}),
        issuer_snapshot_json: encodeJsonField(issuer),
      },
    }),
  );
};
export const changeQuoteStatus = async (id: string, raw: unknown) => {
  const input = statusSchema.parse(raw);
  const row = await getRow(id);
  const allowed: Record<string, string[]> = {
    draft: ["sent"],
    sent: ["accepted", "declined"],
    accepted: [],
    declined: [],
  };
  if (!allowed[row.status]?.includes(input.status))
    throw httpError(409, "Transition de statut impossible.");
  const content = fromJsonString<QuoteDocument>(
    row.content_json,
    {} as QuoteDocument,
  );
  quoteReadySchema.parse(content);
  const selected =
    input.status === "accepted" ? input.selected_proposal_id : null;
  if (
    input.status === "accepted" &&
    !content.proposals.some((proposal) => proposal.id === selected)
  )
    throw httpError(400, "Choisissez la proposition acceptée.");
  return hydrate(
    await prisma.devis.update({
      where: { id },
      data: { status: input.status, selected_proposal_id: selected },
    }),
  );
};
export const getQuoteForPdf = async (id: string) => {
  const row = await getRow(id);
  const content = fromJsonString<QuoteDocument>(
    row.content_json,
    {} as QuoteDocument,
  );
  quoteReadySchema.parse(content);
  const storedIssuer = fromJsonString<Partial<QuoteIssuer>>(
    row.issuer_snapshot_json,
    {},
  );
  return {
    content,
    number: row.numero_devis,
    createdAt: row.created_at,
    issuer: storedIssuer.primaryColor
      ? (storedIssuer as QuoteIssuer)
      : await getQuoteIssuerSnapshot(),
  };
};

export const getQuoteContractPrefill = async (id: string, stayId: string) => {
  const row = await getRow(id);
  if (row.status !== "accepted" || !row.selected_proposal_id) {
    throw httpError(409, "Choisissez d’abord une proposition acceptée.");
  }
  const content = fromJsonString<QuoteDocument>(
    row.content_json,
    {} as QuoteDocument,
  );
  const proposal = content.proposals.find(
    (item) => item.id === row.selected_proposal_id,
  );
  const stay = proposal?.stays.find((item) => item.id === stayId);
  if (!proposal || !stay)
    throw httpError(404, "Séjour introuvable dans la proposition acceptée.");
  return {
    number: row.numero_devis,
    customer_name: content.customer_name,
    customer_address: content.customer_address,
    customer_phone: content.customer_phone,
    customer_email: content.customer_email,
    stay,
    stay_total_cents: calculateQuoteProposal({
      ...proposal,
      stays: [stay],
      items: [],
      discount: { mode: "amount", value: 0 },
    }).total_cents,
    proposal_discount: proposal.discount,
    has_other_lines: proposal.items.length > 0 || proposal.stays.length > 1,
  };
};
export const listCatalog = () =>
  prisma.catalogItem.findMany({
    orderBy: [{ active: "desc" }, { label: "asc" }],
  });
export const createCatalogItem = (raw: unknown) =>
  prisma.catalogItem.create({ data: catalogSchema.parse(raw) });
export const updateCatalogItem = async (id: string, raw: unknown) => {
  const data = catalogSchema.parse(raw);
  const existing = await prisma.catalogItem.findFirst({ where: { id } });
  if (!existing) throw httpError(404, "Article introuvable.");
  return prisma.catalogItem.update({ where: { id }, data });
};
