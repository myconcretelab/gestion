import { partialInputSchema } from "../utils/validation.js";
import { planningOrganizationSchema, stripIcalToVerifyMarker } from "@contrats/shared";
import { readPlanningOrganization, validatePlanningOrganization, syncPlanningTemplates, applyPlanningCleaningAssignments } from "../services/planningOrganizations.js";
import { loadPlanningInterventions, planningPublicPath, planningAudienceIsValid, planningDocumentHtml } from "../services/planningInterventions.js";
import { generatePlanningPdf, generatePlanningPagePdf } from "../services/pdfService.js";
import { Router, type Request } from "express";
import { addDays, differenceInCalendarDays, endOfDay } from "date-fns";
import { z } from "zod";
import prisma from "../db/prisma.js";
import { getOrganizationId } from "../services/organizationContext.js";
import { env } from "../config/env.js";
import { encodeJsonField, fromJsonString } from "../utils/jsonFields.js";
import {
  buildPlanningRelayShortCode,
  generatePlanningRelayNonce,
  hashPlanningRelayShortCode,
  isPlanningRelayShortCode,
  parsePlanningRelayToken,
  verifyPlanningRelayToken,
} from "../services/planningRelayShare.js";
import {
  checkRequestThrottle,
  clearRequestThrottleFailures,
  PLANNING_RELAY_THROTTLE_CONFIG,
  recordRequestThrottleFailure,
  sendThrottleResponse,
} from "../services/requestThrottle.js";
import {
  getMessageChannelAvailability,
  listMessageChannels,
  sendMessage,
} from "../services/messageChannels/index.js";
import {
  PLANNING_RELAY_SMS_DEFAULT_PROGRAMME_TEMPLATE,
  PLANNING_RELAY_SMS_DEFAULT_TEMPLATE,
  normalizePlanningRelaySmsSendDay,
  normalizePlanningRelaySmsConfigs,
  normalizePlanningRelaySmsTime,
  resolvePlanningRelayRecipientDelivery,
  previewPlanningRelayConfigSms,
  sendPlanningRelayConfigTestSms,
  sendPlanningRelayProgramTestSms,
} from "../services/planningRelaySms.js";
import { readTelegramNotificationConfig } from "../services/telegramNotifications.js";
import { applyLegacyCleaningAssignment, canManageCleaning, parisWallTime } from "../services/cleaningTasks.js";
import { getAuthenticatedAppUser } from "../services/serverAuth.js";
import { isValidWorkDate } from "../utils/intervenantHours.js";
import {
  mergePlanningRelayProgrammeTemplates,
  readPlanningRelayProgrammeTemplates,
  writePlanningRelayProgrammeTemplates,
} from "../services/planningRelayProgrammeTemplateSettings.js";

const MAX_DAYS = 31;
const privateRouter = Router();
privateRouter.use(async (req, res, next) => {
  try {
    if (!canManageCleaning(await getAuthenticatedAppUser(req))) {
      return res.status(403).json({ error: "Gestion des plannings réservée aux gestionnaires." });
    }
    return next();
  } catch (error) { return next(error); }
});

const summarizeSmsResults = (
  results: Awaited<ReturnType<typeof sendMessage>>[],
) => {
  const deliveries = results.flatMap((result) => result.deliveries);
  const metadata = deliveries.map((delivery) => delivery.metadata ?? {});
  return {
    provider: deliveries[0]?.provider ?? "ovh",
    recipient: deliveries[0]?.recipient,
    credits: metadata.reduce(
      (sum, item) => sum + Number(item.totalCreditsRemoved ?? 0),
      0,
    ),
    ids: metadata.flatMap((item) =>
      Array.isArray(item.ids) ? item.ids : [],
    ),
    invalid_receivers: metadata.flatMap((item) =>
      Array.isArray(item.invalidReceivers) ? item.invalidReceivers : [],
    ),
    valid_receivers: metadata.flatMap((item) =>
      Array.isArray(item.validReceivers) ? item.validReceivers : [],
    ),
  };
};
const publicRouter = Router();

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const nullableIsoDateSchema = z.preprocess(
  (value) => value === "" || value === undefined ? null : value,
  isoDateSchema.nullable(),
);

const payloadSchema = z.object({
  organization_config: planningOrganizationSchema.nullable().optional(),
  label: z.string().trim().min(1).max(120),
  from: isoDateSchema,
  to: isoDateSchema,
  gite_ids: z.array(z.string().trim().min(1)).min(1).max(50),
  show_timeline: z.boolean(),
  show_comments: z.boolean(),
  show_phones: z.boolean(),
  show_options: z.boolean(),
  show_intervention_prices: z.boolean(),
  gite_prices: z.record(
    z.string().trim().min(1).max(180),
    z.coerce.number().min(0).max(100_000),
  ).optional(),
  arrivals_only: z.boolean(),
  stay_nights: z.number().int().min(1).max(365).nullable().optional(),
  expires_at: nullableIsoDateSchema.optional(),
});

const programmeTemplateSchema = z.object({
  id: z.string().trim().min(1).max(80),
  key: z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/),
  template: z.string().trim().min(1).max(500),
});

const programmeTemplatesSchema = z.array(programmeTemplateSchema).min(1).max(10).refine(
  (items) => new Set(items.map((item) => item.key)).size === items.length,
  "Chaque bloc répété doit avoir un nom unique.",
);

const smsConfigSchema = z.object({
  id: z.string().trim().min(1).max(80),
  channel: z.enum(["sms", "telegram"]).default("sms"),
  recipient_channels: z.record(
    z.string().trim().min(1),
    z.enum(["sms", "telegram"]),
  ).optional(),
  worker_id: z.string().trim().min(1).optional(),
  worker_ids: z.array(z.string().trim().min(1)).min(1).max(20).optional(),
  enabled: z.boolean(),
  send_time: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/),
  send_day: z.enum(["previous_day", "same_day"]),
  template: z.string().trim().min(1).max(1000),
  programme_template: z.string().trim().min(1).max(500).optional(),
  programme_templates: programmeTemplatesSchema.optional(),
  last_sent_for_date: isoDateSchema.nullable().optional(),
  last_attempt_for_date: isoDateSchema.nullable().optional(),
}).transform((config, context) => {
  const workerIds = [...new Set([...(config.worker_ids ?? []), config.worker_id].filter((id): id is string => Boolean(id)))];
  if (workerIds.length === 0) {
    context.addIssue({ code: "custom", message: "Choisissez au moins un intervenant.", path: ["worker_ids"] });
    return z.NEVER;
  }
  return {
    ...config,
    worker_id: workerIds[0],
    worker_ids: workerIds,
    recipient_channels: Object.fromEntries(
      workerIds.map((workerId) => [
        workerId,
        config.recipient_channels?.[workerId] ?? config.channel,
      ]),
    ),
  };
});

const patchSchema = partialInputSchema(payloadSchema).extend({
  expected_updated_at: z.string().datetime().optional(),
  is_active: z.boolean().optional(),
  sms_enabled: z.boolean().optional(),
  sms_recipient: z.preprocess(
    (value) => value === "" || value === undefined ? null : value,
    z.string().trim().min(6).max(32).nullable(),
  ).optional(),
  sms_worker_id: z.preprocess(
    (value) => value === "" || value === undefined ? null : value,
    z.string().trim().min(1).nullable(),
  ).optional(),
  sms_send_time: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/).optional(),
  sms_send_day: z.enum(["previous_day", "same_day"]).optional(),
  sms_configs: z.array(smsConfigSchema).max(1, "Une période ne peut avoir qu'une seule configuration d'envoi.").optional(),
});
const smsSchema = z.object({
  recipient: z.string().trim().min(6).max(32),
});
const smsTestSchema = z.object({
  recipient: z.preprocess(
    (value) => value === "" || value === undefined ? undefined : value,
    z.string().trim().min(6).max(32).optional(),
  ),
  worker_id: z.preprocess(
    (value) => value === "" || value === undefined ? undefined : value,
    z.string().trim().min(1).optional(),
  ),
  config: smsConfigSchema.optional(),
});

const defaultProgrammeTemplates = () => [{
  id: "programme-gite",
  key: "programme_gite",
  template: PLANNING_RELAY_SMS_DEFAULT_PROGRAMME_TEMPLATE,
}];

const getSharedProgrammeTemplates = async () => {
  const stored = readPlanningRelayProgrammeTemplates();
  const periods = await prisma.planningRelayPeriod.findMany({ orderBy: { createdAt: "asc" } });
  const inherited = periods.flatMap((period) =>
    normalizePlanningRelaySmsConfigs(period.sms_configs, period)
      .flatMap((config) => config.programme_templates ?? [])
  );
  const merged = mergePlanningRelayProgrammeTemplates(stored, inherited, defaultProgrammeTemplates());
  if (
    stored &&
    stored.length === merged.length &&
    stored.every((item, index) => item.id === merged[index].id && item.key === merged[index].key && item.template === merged[index].template)
  ) return stored;
  return writePlanningRelayProgrammeTemplates(merged);
};

const syncSmsTemplateVariableReferences = (
  template: string,
  previousTemplates: { id: string; key: string }[],
  nextTemplates: { id: string; key: string }[],
) => {
  let nextTemplate = template;
  for (const previous of previousTemplates) {
    const replacement = nextTemplates.find((item) => item.id === previous.id);
    if (!replacement) {
      nextTemplate = nextTemplate.replace(new RegExp(`{{\\s*${previous.key}\\s*}}`, "gi"), "");
    } else if (replacement.key !== previous.key) {
      nextTemplate = nextTemplate.replace(
        new RegExp(`{{\\s*${previous.key}\\s*}}`, "gi"),
        `{{${replacement.key}}}`,
      );
    }
  }
  return nextTemplate;
};
const workerPayloadSchema = z.object({
  nom: z.string().trim().min(1).max(120),
  telephone: z.string().trim().min(1).max(32),
  email: z.preprocess(
    (value) => value === "" || value === undefined ? null : value,
    z.string().trim().email().max(180).nullable(),
  ).optional(),
  adresse: z.preprocess(
    (value) => value === "" || value === undefined ? null : value,
    z.string().trim().max(500).nullable(),
  ).optional(),
  message_channel_addresses: z.record(
    z.string().trim().min(1).max(40),
    z.string().trim().max(180),
  ).optional(),
  is_active: z.boolean().optional(),
});
const assignmentPayloadSchema = z.object({
  date: isoDateSchema,
  gite_id: z.string().trim().min(1),
  worker_id: z.preprocess(
    (value) => value === "" || value === undefined ? null : value,
    z.string().trim().min(1).nullable(),
  ),
});

const parseIsoDate = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  const result = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(result.getTime()) ||
    result.getUTCFullYear() !== year ||
    result.getUTCMonth() !== month - 1 ||
    result.getUTCDate() !== day
  ) {
    throw new Error("Date invalide.");
  }
  return result;
};

const toIsoDate = (value: Date) => value.toISOString().slice(0, 10);

const validatePeriod = (from: string, to: string, maxDays = MAX_DAYS) => {
  const start = parseIsoDate(from);
  const end = parseIsoDate(to);
  const dayCount = differenceInCalendarDays(end, start) + 1;
  if (dayCount < 1 || dayCount > maxDays) {
    throw new Error(`La période doit contenir entre 1 et ${maxDays} jours.`);
  }
  return { start, end };
};

const normalizeGiteIds = (value: unknown) => [
  ...new Set(fromJsonString<unknown[]>(value, []).filter((id): id is string => typeof id === "string" && Boolean(id))),
];

const normalizeGitePrices = (value: unknown) => Object.fromEntries(
  Object.entries(fromJsonString<Record<string, unknown>>(value, {}))
    .map(([key, price]) => [key, Number(price)] as const)
    .filter(([key, price]) =>
      Boolean(key.trim()) && Number.isFinite(price) && price >= 0 && price <= 100_000
    )
    .map(([key, price]) => [key, Math.round(price * 100) / 100]),
);

const serializeWorker = (worker: any) => ({
  id: worker.id,
  user_id: worker.app_user?.id ?? null,
  nom: worker.app_user?.display_name ?? worker.nom,
  telephone: worker.app_user?.telephone ?? worker.telephone,
  email: worker.app_user?.email ?? worker.email ?? null,
  adresse: worker.app_user?.adresse ?? worker.adresse ?? null,
  message_channel_addresses: {
    ...fromJsonString<Record<string, string>>(
      worker.message_channel_addresses,
      {},
    ),
    sms: worker.app_user?.telephone ?? worker.telephone,
    ...(worker.app_user?.telegram_chat_id ? { telegram: worker.app_user.telegram_chat_id } : {}),
  },
  is_active: Boolean(worker.is_active),
  created_at: worker.createdAt.toISOString(),
  updated_at: worker.updatedAt.toISOString(),
});

const serializeAssignment = (assignment: any) => ({
  id: assignment.id,
  period_id: assignment.period_id,
  date: assignment.date,
  gite_id: assignment.gite_id,
  worker_id: assignment.worker_id,
  worker: assignment.worker ? serializeWorker(assignment.worker) : null,
  created_at: assignment.createdAt.toISOString(),
  updated_at: assignment.updatedAt.toISOString(),
});

const serializeAssignments = (period: any) =>
  Array.isArray(period.assignments) ? period.assignments.map(serializeAssignment) : [];

const sanitizePublicOptions = (value: unknown) => {
  const options = fromJsonString<Record<string, any>>(value, {});
  return {
    ...(options.draps ? { draps: { enabled: Boolean(options.draps.enabled), nb_lits: Number(options.draps.nb_lits) || 0 } } : {}),
    ...(options.linge_toilette ? { linge_toilette: { enabled: Boolean(options.linge_toilette.enabled), nb_personnes: Number(options.linge_toilette.nb_personnes) || 0 } } : {}),
    ...(options.menage ? { menage: { enabled: Boolean(options.menage.enabled) } } : {}),
    ...(options.depart_tardif ? { depart_tardif: { enabled: Boolean(options.depart_tardif.enabled) } } : {}),
  };
};

const assertGitesExist = async (giteIds: string[]) => {
  const count = await prisma.gite.count({ where: { id: { in: giteIds } } });
  if (count !== new Set(giteIds).size) throw new Error("Un ou plusieurs gîtes sont introuvables.");
};

const createShareIdentity = async (excludeId?: string) => {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const nonce = generatePlanningRelayNonce();
    const code = buildPlanningRelayShortCode(nonce);
    const publicCodeHash = hashPlanningRelayShortCode(code);
    const collision = await prisma.planningRelayPeriod.findUnique({ where: { public_code_hash: publicCodeHash } });
    if (!collision || collision.id === excludeId) return { nonce, publicCodeHash };
  }
  throw new Error("Impossible de générer un lien public unique.");
};

const ensureShortCode = async (period: any) => {
  if (period.public_code_hash) return period;
  let nonce = period.share_nonce;
  let publicCodeHash = hashPlanningRelayShortCode(buildPlanningRelayShortCode(nonce));
  const collision = await prisma.planningRelayPeriod.findUnique({ where: { public_code_hash: publicCodeHash } });
  if (collision && collision.id !== period.id) {
    const identity = await createShareIdentity(period.id);
    nonce = identity.nonce;
    publicCodeHash = identity.publicCodeHash;
  }
  return prisma.planningRelayPeriod.update({
    where: { id: period.id },
    data: { share_nonce: nonce, public_code_hash: publicCodeHash },
  });
};

const serializePeriod = (period: any) => {
  const code = buildPlanningRelayShortCode(period.share_nonce);
  return {
    organization_config: readPlanningOrganization(period.organization_config),
    id: period.id,
    label: period.label,
    from: toIsoDate(period.date_debut),
    to: toIsoDate(period.date_fin),
    gite_ids: normalizeGiteIds(period.gite_ids),
    show_timeline: period.show_timeline,
    show_comments: period.show_comments,
    show_phones: period.show_phones,
    show_options: period.show_options,
    show_intervention_prices: period.show_intervention_prices,
    gite_prices: normalizeGitePrices(period.gite_prices),
    arrivals_only: period.arrivals_only,
    stay_nights: period.stay_nights ?? null,
    is_active: period.is_active,
    expires_at: period.expires_at?.toISOString() ?? null,
    last_accessed_at: period.last_accessed_at?.toISOString() ?? null,
    sms_enabled: Boolean(period.sms_enabled),
    sms_recipient: period.sms_recipient ?? null,
    sms_worker_id: period.sms_worker_id ?? null,
    sms_worker: period.sms_worker ? serializeWorker(period.sms_worker) : null,
    sms_send_time: normalizePlanningRelaySmsTime(period.sms_send_time),
    sms_send_day: normalizePlanningRelaySmsSendDay(period.sms_send_day),
    sms_last_sent_for_date: period.sms_last_sent_for_date ?? null,
    sms_last_attempt_for_date: period.sms_last_attempt_for_date ?? null,
    sms_configs: normalizePlanningRelaySmsConfigs(period.sms_configs, period),
    assignments: serializeAssignments(period),
    created_at: period.createdAt.toISOString(),
    updated_at: period.updatedAt.toISOString(),
    public_path: planningPublicPath(period),
  };
};

const periodWithAssignmentsInclude = {
  sms_worker: true,
  assignments: {
    include: { worker: true },
    orderBy: [{ date: "asc" as const }, { gite_id: "asc" as const }],
  },
};

const getPeriodWithAssignments = (id: string) =>
  prisma.planningRelayPeriod.findUnique({
    where: { id },
    include: periodWithAssignmentsInclude,
  });

const getRequestOrigin = (req: Request) => {
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const host = forwardedHost || req.get("host");
  const protocol = forwardedProto || req.protocol;
  if (host) return `${protocol}://${host}`;
  return env.CLIENT_ORIGIN;
};

const buildPlanningRelayMessage = (label: string, publicUrl: string) =>
  `Planning des ménages ${label}: ${publicUrl}`;

const buildCreateData = (
  payload: z.infer<typeof payloadSchema>,
  identity: { nonce: string; publicCodeHash: string },
) => {
  const { start, end } = validatePeriod(payload.from, payload.to, payload.organization_config ? 366 : MAX_DAYS);
  return {
    organization_config: payload.organization_config ? JSON.stringify(payload.organization_config) : null,
    label: payload.label,
    date_debut: start,
    date_fin: end,
    gite_ids: encodeJsonField([...new Set(payload.gite_ids)]),
    show_timeline: payload.show_timeline,
    show_comments: payload.show_comments,
    show_phones: payload.show_phones,
    show_options: payload.show_options,
    show_intervention_prices: payload.show_intervention_prices,
    gite_prices: encodeJsonField(payload.gite_prices ?? {}),
    arrivals_only: payload.arrivals_only,
    stay_nights: payload.stay_nights ?? null,
    share_nonce: identity.nonce,
    public_code_hash: identity.publicCodeHash,
    expires_at: payload.expires_at ? endOfDay(parseIsoDate(payload.expires_at)) : payload.organization_config ? null : endOfDay(addDays(end, 7)),
  };
};

privateRouter.get("/", async (_req, res, next) => {
  try {
    const periods = await prisma.planningRelayPeriod.findMany({
      orderBy: [{ date_debut: "asc" }, { createdAt: "asc" }],
      include: periodWithAssignmentsInclude,
    });
    const periodsWithCodes = await Promise.all(periods.map(ensureShortCode));
    return res.json(periodsWithCodes.map(serializePeriod));
  } catch (error) {
    return next(error);
  }
});

const reminderAttemptFields = {
  id: true,
  recipient_name: true,
  channel: true,
  target_date: true,
  attempt_number: true,
  attempted_at: true,
  status: true,
  error: true,
} as const;
const reminderHistoryLimit = 25;
const reminderHistoryCursor = z.string().min(1).max(100).optional();
const reminderHistoryDate = z.string().refine(isValidWorkDate, "Date invalide.").optional();
const reminderJournalQuery = z.object({
  cursor: reminderHistoryCursor,
  planning: z.string().min(1).max(100).optional(),
  channel: z.enum(["sms", "telegram", "unknown"]).optional(),
  status: z.enum(["sent", "failed", "uncertain"]).optional(),
  from: reminderHistoryDate,
  to: reminderHistoryDate,
}).refine(({ from, to }) => !from || !to || from <= to, "La période est invalide.");

privateRouter.get("/reminder-history", async (req, res, next) => {
  try {
    const { cursor, planning, channel, status, from, to } = reminderJournalQuery.parse(req.query);
    const where = {
      status: status ?? { not: "empty" },
      ...(planning ? { period_id: planning } : {}),
      ...(channel ? { channel: channel === "unknown" ? null : channel } : {}),
      attempted_at: {
        ...(from ? { gte: parisWallTime(from, "00:00") } : {}),
        ...(to ? { lt: new Date(parisWallTime(to, "23:59").getTime() + 60_000) } : {}),
      },
    };
    if (cursor && !await prisma.planningRelayReminderAttempt.findFirst({ where: { ...where, id: cursor }, select: { id: true } })) {
      return res.status(400).json({ error: "La page d’historique est introuvable." });
    }
    const [rows, plannings] = await Promise.all([
      prisma.planningRelayReminderAttempt.findMany({
        where,
        orderBy: [{ attempted_at: "desc" }, { id: "desc" }],
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        take: reminderHistoryLimit + 1,
        select: { ...reminderAttemptFields, period: { select: { id: true, label: true, organization_config: true } } },
      }),
      cursor ? undefined : prisma.planningRelayPeriod.findMany({
        where: { reminder_attempts: { some: { status: { not: "empty" } } } },
        orderBy: [{ label: "asc" }, { id: "asc" }],
        select: { id: true, label: true },
      }),
    ]);
    return res.json({
      attempts: rows.slice(0, reminderHistoryLimit).map(({ period, ...attempt }) => ({
        ...attempt,
        period: { id: period.id, label: period.label, organized: Boolean(readPlanningOrganization(period.organization_config)) },
      })),
      next_cursor: rows.length > reminderHistoryLimit ? rows[reminderHistoryLimit - 1].id : null,
      plannings,
    });
  } catch (error) {
    return next(error);
  }
});

privateRouter.get("/:id/reminder-history", async (req, res, next) => {
  try {
    const cursor = reminderHistoryCursor.parse(req.query.cursor);
    const period = await prisma.planningRelayPeriod.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    });
    if (!period) return res.status(404).json({ error: "Planning introuvable." });
    const where = { period_id: period.id, status: { not: "empty" } };
    if (cursor && !await prisma.planningRelayReminderAttempt.findFirst({ where: { ...where, id: cursor }, select: { id: true } })) {
      return res.status(400).json({ error: "La page d’historique est introuvable." });
    }
    const limit = reminderHistoryLimit;
    const rows = await prisma.planningRelayReminderAttempt.findMany({
      where,
      orderBy: [{ attempted_at: "desc" }, { id: "desc" }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: limit + 1,
      select: reminderAttemptFields,
    });
    return res.json({
      attempts: rows.slice(0, limit),
      next_cursor: rows.length > limit ? rows[limit - 1].id : null,
    });
  } catch (error) {
    return next(error);
  }
});

privateRouter.post("/", async (req, res, next) => {
  try {
    const payload = payloadSchema.parse(req.body);
    await assertGitesExist(payload.gite_ids);
    if (payload.organization_config) await validatePlanningOrganization(payload.organization_config, payload.gite_ids, payload.from, payload.to);
    const identity = await createShareIdentity();
    const period = await prisma.planningRelayPeriod.create({
      data: { ...buildCreateData(payload, identity), public_origin: getRequestOrigin(req) },
    });
    await syncPlanningTemplates(period);
    return res.status(201).json(serializePeriod({ ...period, assignments: [] }));
  } catch (error) {
    return next(error);
  }
});

privateRouter.post("/organization-preview", async (req, res, next) => {
  try {
    const payload = payloadSchema.parse(req.body);
    const config = planningOrganizationSchema.parse(payload.organization_config);
    const { start, end } = validatePeriod(payload.from, payload.to, 366);
    await assertGitesExist(payload.gite_ids);
    await validatePlanningOrganization(config, payload.gite_ids, payload.from, payload.to, typeof req.body.id === "string" ? req.body.id : undefined);
    const [reservations, tasks, gites] = await Promise.all([
      prisma.reservation.findMany({ where: { gite_id: { in: payload.gite_ids }, OR: [
        { date_entree: { gte: addDays(start, -30), lte: addDays(end, 30) } },
        { date_sortie: { gte: addDays(start, -30), lte: addDays(end, 30) } },
      ] } }),
      prisma.cleaningTask.findMany({ where: { gite_id: { in: payload.gite_ids }, starts_at: { gte: start, lte: endOfDay(end) } } }),
      prisma.gite.findMany({ where: { id: { in: payload.gite_ids } }, select: { id: true, nom: true } }),
    ]);
    const examples: string[] = [];
    let count = 0; let assignments = 0; let conflicts = 0;
    for (const mission of config.missions) {
      if (mission.kind === "cleaning") {
        count += tasks.length;
        assignments += tasks.filter((task) => task.status === "planned" && task.assignment_source !== "manual").length;
        conflicts += tasks.filter((task) => task.assignment_source === "manual").length;
        for (const task of tasks.slice(0, 3)) examples.push(`${task.starts_at.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })} · ${gites.find((gite) => gite.id === task.gite_id)?.nom} · ménage`);
      } else for (const reservation of reservations) {
        const event = mission.trigger === "arrival" ? reservation.date_entree : reservation.date_sortie;
        const day = addDays(event, mission.starts_offset_days);
        if (day < start || day > end || (mission.minimum_nights && reservation.nb_nuits < mission.minimum_nights)) continue;
        count += 1;
        if (examples.length < 6) examples.push(`${toIsoDate(day)} · ${gites.find((gite) => gite.id === reservation.gite_id)?.nom} · ${mission.title}`);
      }
    }
    return res.json({ count, assignments, conflicts, examples: examples.slice(0, 6) });
  } catch (error) { next(error); }
});
privateRouter.get("/:id/audience-link", async (req, res, next) => {
  try {
    const period = await getPeriodWithAssignments(req.params.id);
    if (!period) return res.status(404).json({ error: "Planning introuvable." });
    const worker = typeof req.query.worker === "string" && req.query.worker ? req.query.worker : undefined;
    return res.json({ public_path: planningPublicPath(period, worker) });
  } catch (error) { next(error); }
});

privateRouter.get("/:id/interventions", async (req, res, next) => {
  try {
    const period = await getPeriodWithAssignments(req.params.id);
    if (!period) return res.status(404).json({ error: "Planning introuvable." });
    const worker = typeof req.query.worker === "string" && req.query.worker ? req.query.worker : undefined;
    return res.json({ interventions: await loadPlanningInterventions(period, worker), period: serializePeriod(period) });
  } catch (error) { next(error); }
});
privateRouter.get("/:id/pdf", async (req, res, next) => {
  try {
    const period = await getPeriodWithAssignments(req.params.id);
    if (!period || !readPlanningOrganization(period.organization_config)) return res.status(404).json({ error: "Planning introuvable." });
    const worker = typeof req.query.worker === "string" && req.query.worker ? req.query.worker : undefined;
    if (!worker && period.is_active && (!period.expires_at || period.expires_at.getTime() >= Date.now())) {
      const pageUrl = new URL(planningPublicPath(period), env.APP_PUBLIC_URL);
      pageUrl.searchParams.set("print_all", "1");
      const buffer = await generatePlanningPagePdf(pageUrl.toString());
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'attachment; filename="planning.pdf"');
      return res.send(buffer);
    }
    const rows = await loadPlanningInterventions(period, worker);
    const url = new URL(planningPublicPath(period, worker), getRequestOrigin(req)).toString();
    const html = planningDocumentHtml(period.label, toIsoDate(period.date_debut), toIsoDate(period.date_fin), rows, url, period.show_intervention_prices, period.show_timeline);
    const buffer = await generatePlanningPdf(html);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'attachment; filename="planning.pdf"');
    return res.send(buffer);
  } catch (error) { next(error); }
});

privateRouter.get("/workers", async (_req, res, next) => {
  try {
    const workers = await prisma.planningRelayWorker.findMany({
      orderBy: [{ is_active: "desc" }, { nom: "asc" }, { createdAt: "asc" }],
      include: { app_user: true },
    });
    return res.json(workers.map(serializeWorker));
  } catch (error) {
    return next(error);
  }
});

privateRouter.post("/workers", async (req, res, next) => {
  try {
    const payload = workerPayloadSchema.parse(req.body ?? {});
    const worker = await prisma.planningRelayWorker.create({
      data: {
        nom: payload.nom,
        telephone: payload.telephone,
        email: payload.email ?? null,
        adresse: payload.adresse ?? null,
        message_channel_addresses: encodeJsonField(
          payload.message_channel_addresses ?? {},
        ),
        is_active: payload.is_active ?? true,
      },
    });
    return res.status(201).json(serializeWorker(worker));
  } catch (error) {
    return next(error);
  }
});

privateRouter.patch("/workers/:id", async (req, res, next) => {
  try {
    const payload = partialInputSchema(workerPayloadSchema).parse(req.body ?? {});
    const current = await prisma.planningRelayWorker.findUnique({ where: { id: req.params.id }, include: { app_user: true } });
    if (!current) return res.status(404).json({ error: "Intervenant introuvable." });
    const worker = await prisma.planningRelayWorker.update({
      where: { id: current.id },
      data: {
        ...(payload.nom !== undefined ? { nom: payload.nom } : {}),
        ...(payload.telephone !== undefined ? { telephone: payload.telephone } : {}),
        ...(payload.email !== undefined ? { email: payload.email } : {}),
        ...(payload.adresse !== undefined ? { adresse: payload.adresse } : {}),
        ...(payload.message_channel_addresses !== undefined
          ? {
              message_channel_addresses: encodeJsonField(
                payload.message_channel_addresses,
              ),
            }
          : {}),
        ...(payload.is_active !== undefined ? { is_active: payload.is_active } : {}),
      },
    });
    return res.json(serializeWorker({ ...worker, app_user: current.app_user }));
  } catch (error) {
    return next(error);
  }
});

privateRouter.delete("/workers/:id", async (req, res, next) => {
  try {
    const worker = await prisma.planningRelayWorker.findUnique({ where: { id: req.params.id } });
    if (!worker) return res.status(404).json({ error: "Intervenant introuvable." });
    const periods = await prisma.planningRelayPeriod.findMany();
    const periodsUsingWorker = periods.flatMap((period) => {
      const configs = normalizePlanningRelaySmsConfigs(period.sms_configs, period);
      if (!configs.some((config) => config.worker_ids.includes(worker.id))) return [];
      return [{
        period,
        configs: configs.flatMap((config) => {
          const workerIds = config.worker_ids.filter((id) => id !== worker.id);
          return workerIds.length > 0
            ? [{
                ...config,
                worker_id: workerIds[0],
                worker_ids: workerIds,
                recipient_channels: Object.fromEntries(
                  Object.entries(config.recipient_channels)
                    .filter(([workerId]) => workerId !== worker.id),
                ),
              }]
            : [];
        }),
      }];
    });
    await prisma.$transaction([
      ...periodsUsingWorker.map(({ period, configs }) => prisma.planningRelayPeriod.update({
        where: { id: period.id },
        data: { sms_configs: encodeJsonField(configs) },
      })),
      prisma.planningRelayWorker.delete({ where: { id: worker.id } }),
    ]);
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

privateRouter.get("/sms/status", (_req, res) => {
  const availability = getMessageChannelAvailability("sms");
  res.json({
    configured: availability.available,
    missing: availability.missing,
  });
});

privateRouter.get("/message-channels/status", (_req, res) => {
  const telegramConfig = readTelegramNotificationConfig();
  res.json({
    channels: listMessageChannels().map((channel) => ({
      ...channel,
      ...getMessageChannelAvailability(
        channel.id,
        channel.id === "telegram"
          ? { ...telegramConfig, has_explicit_recipients: true }
          : undefined,
      ),
    })),
  });
});

privateRouter.get("/programme-templates", async (_req, res, next) => {
  try {
    return res.json({ programme_templates: await getSharedProgrammeTemplates() });
  } catch (error) {
    return next(error);
  }
});

privateRouter.put("/programme-templates", async (req, res, next) => {
  try {
    const programmeTemplates = programmeTemplatesSchema.parse(req.body?.programme_templates);
    const periods = await prisma.planningRelayPeriod.findMany();
    const updates = periods.flatMap((period) => {
      const configs = normalizePlanningRelaySmsConfigs(period.sms_configs, period);
      if (configs.length === 0) return [];
      const nextConfigs = configs.map((config) => ({
        ...config,
        template: syncSmsTemplateVariableReferences(
          config.template,
          config.programme_templates ?? defaultProgrammeTemplates(),
          programmeTemplates,
        ),
        programme_template: programmeTemplates[0].template,
        programme_templates: programmeTemplates,
      }));
      return [prisma.planningRelayPeriod.update({
        where: { id: period.id },
        data: { sms_configs: encodeJsonField(nextConfigs) },
      })];
    });
    if (updates.length > 0) await prisma.$transaction(updates);
    const saved = writePlanningRelayProgrammeTemplates(programmeTemplates);
    return res.json({ programme_templates: saved });
  } catch (error) {
    return next(error);
  }
});

privateRouter.patch("/:id", async (req, res, next) => {
  try {
    const payload = patchSchema.parse(req.body);
    const current = await prisma.planningRelayPeriod.findUnique({ where: { id: req.params.id } });
    if (!current) return res.status(404).json({ error: "Période introuvable." });

    const from = payload.from ?? toIsoDate(current.date_debut);
    const to = payload.to ?? toIsoDate(current.date_fin);
    if (payload.expected_updated_at && current.updatedAt.toISOString() !== payload.expected_updated_at) return res.status(409).json({ error: "Cette organisation a été modifiée. Rechargez-la avant d’enregistrer." });
    const organization = payload.organization_config === undefined ? readPlanningOrganization(current.organization_config) : payload.organization_config;
    const { start, end } = validatePeriod(from, to, organization ? 366 : MAX_DAYS);
    const giteIds = payload.gite_ids ?? normalizeGiteIds(current.gite_ids);
    await assertGitesExist(giteIds);
    if (organization) await validatePlanningOrganization(organization, giteIds, from, to, current.id);
    const smsWorker = payload.sms_worker_id
      ? await prisma.planningRelayWorker.findUnique({ where: { id: payload.sms_worker_id } })
      : null;
    if (payload.sms_worker_id && !smsWorker) return res.status(404).json({ error: "Intervenant SMS introuvable." });
    if (payload.sms_configs) {
      const workerIds = [...new Set(payload.sms_configs.flatMap((config) => config.worker_ids))];
      const configuredWorkers = await prisma.planningRelayWorker.findMany({
        where: { id: { in: workerIds } },
        include: { app_user: { select: { telephone: true, telegram_chat_id: true } } },
      });
      if (configuredWorkers.length !== workerIds.length) {
        return res.status(404).json({ error: "Un intervenant est introuvable." });
      }
      for (const config of payload.sms_configs) {
        const workerWithoutAddress = configuredWorkers.find(
          (worker) =>
            config.worker_ids.includes(worker.id) &&
            config.enabled && !resolvePlanningRelayRecipientDelivery(config, worker).recipient,
        );
        if (workerWithoutAddress) {
          const { channel } = resolvePlanningRelayRecipientDelivery(
            config,
            workerWithoutAddress,
          );
          return res.status(400).json({
            error: `Adresse ${channel === "telegram" ? "Telegram" : "SMS"} manquante pour ${workerWithoutAddress.nom}.`,
          });
        }
      }
    }

    const period = await prisma.planningRelayPeriod.update({
      where: { id: current.id, ...(payload.expected_updated_at ? { updatedAt: new Date(payload.expected_updated_at) } : {}) },
      data: {
        ...(payload.organization_config !== undefined ? { organization_config: payload.organization_config ? JSON.stringify(payload.organization_config) : null } : {}),
        public_origin: getRequestOrigin(req),
        ...(payload.label !== undefined ? { label: payload.label } : {}),
        date_debut: start,
        date_fin: end,
        ...((payload.from !== undefined || payload.to !== undefined) && payload.expires_at === undefined && !organization
          ? { expires_at: endOfDay(addDays(end, 7)) }
          : {}),
        gite_ids: encodeJsonField([...new Set(giteIds)]),
        ...(payload.show_timeline !== undefined ? { show_timeline: payload.show_timeline } : {}),
        ...(payload.show_comments !== undefined ? { show_comments: payload.show_comments } : {}),
        ...(payload.show_phones !== undefined ? { show_phones: payload.show_phones } : {}),
        ...(payload.show_options !== undefined ? { show_options: payload.show_options } : {}),
        ...(payload.show_intervention_prices !== undefined
          ? { show_intervention_prices: payload.show_intervention_prices }
          : {}),
        ...(payload.gite_prices !== undefined
          ? { gite_prices: encodeJsonField(payload.gite_prices) }
          : {}),
        ...(payload.arrivals_only !== undefined ? { arrivals_only: payload.arrivals_only } : {}),
        ...(payload.stay_nights !== undefined ? { stay_nights: payload.stay_nights } : {}),
        ...(payload.is_active !== undefined ? { is_active: payload.is_active } : {}),
        ...(payload.sms_enabled !== undefined ? { sms_enabled: payload.sms_enabled } : {}),
        ...(payload.sms_recipient !== undefined ? { sms_recipient: payload.sms_recipient } : {}),
        ...(payload.sms_worker_id !== undefined
          ? {
              sms_worker_id: smsWorker?.id ?? null,
              sms_recipient: smsWorker?.telephone ?? null,
            }
          : {}),
        ...(payload.sms_send_time !== undefined
          ? { sms_send_time: normalizePlanningRelaySmsTime(payload.sms_send_time) }
          : {}),
        ...(payload.sms_send_day !== undefined
          ? { sms_send_day: normalizePlanningRelaySmsSendDay(payload.sms_send_day) }
          : {}),
        ...(payload.sms_configs !== undefined
          ? { sms_configs: encodeJsonField(payload.sms_configs.map((config) => ({
              ...config,
              delivery_state: normalizePlanningRelaySmsConfigs(current.sms_configs, current).find((item) => item.id === config.id)?.delivery_state,
              template: config.template || PLANNING_RELAY_SMS_DEFAULT_TEMPLATE,
              programme_template: config.programme_template || PLANNING_RELAY_SMS_DEFAULT_PROGRAMME_TEMPLATE,
              programme_templates: config.programme_templates,
            }))) }
          : {}),
        ...(payload.expires_at !== undefined
          ? { expires_at: payload.expires_at ? endOfDay(parseIsoDate(payload.expires_at)) : null }
          : {}),
      },
      include: periodWithAssignmentsInclude,
    });
    await syncPlanningTemplates(period);
    return res.json(serializePeriod(period));
  } catch (error) {
    return next(error);
  }
});

privateRouter.patch("/:id/assignments", async (req, res, next) => {
  try {
    const payload = assignmentPayloadSchema.parse(req.body ?? {});
    const current = await getPeriodWithAssignments(req.params.id);
    if (!current) return res.status(404).json({ error: "Période introuvable." });

    const { start, end } = validatePeriod(toIsoDate(current.date_debut), toIsoDate(current.date_fin));
    const assignmentDate = parseIsoDate(payload.date);
    if (assignmentDate < start || assignmentDate > end) {
      return res.status(400).json({ error: "La date n'appartient pas à cette période." });
    }

    const giteIds = normalizeGiteIds(current.gite_ids);
    if (!giteIds.includes(payload.gite_id)) {
      return res.status(400).json({ error: "Ce gîte n'appartient pas à cette période." });
    }

    const existing = await prisma.planningRelayAssignment.findUnique({
      where: {
        organization_id_period_id_date_gite_id: {
          organization_id: getOrganizationId(),
          period_id: current.id,
          date: payload.date,
          gite_id: payload.gite_id,
        },
      },
    });

    if (!payload.worker_id) {
      if (existing) await prisma.planningRelayAssignment.delete({ where: { id: existing.id } });
    } else {
      const worker = await prisma.planningRelayWorker.findUnique({ where: { id: payload.worker_id } });
      if (!worker) return res.status(404).json({ error: "Intervenant introuvable." });
      if (existing) {
        await prisma.planningRelayAssignment.update({
          where: { id: existing.id },
          data: { worker_id: worker.id },
        });
      } else {
        await prisma.planningRelayAssignment.create({
          data: {
            period_id: current.id,
            date: payload.date,
            gite_id: payload.gite_id,
            worker_id: worker.id,
          },
        });
      }
    }

    await applyLegacyCleaningAssignment(payload.gite_id, payload.date, payload.worker_id);

    const updated = await getPeriodWithAssignments(current.id);
    return res.json(serializeAssignments(updated));
  } catch (error) {
    return next(error);
  }
});

privateRouter.post("/:id/rotate-link", async (req, res, next) => {
  try {
    const current = await prisma.planningRelayPeriod.findUnique({ where: { id: req.params.id } });
    if (!current) return res.status(404).json({ error: "Période introuvable." });
    const identity = await createShareIdentity(current.id);
    const period = await prisma.planningRelayPeriod.update({
      where: { id: current.id },
      data: {
        share_nonce: identity.nonce,
        public_code_hash: identity.publicCodeHash,
        public_origin: getRequestOrigin(req),
        is_active: true,
        ...(current.expires_at && current.expires_at.getTime() < Date.now()
          ? { expires_at: endOfDay(addDays(new Date(), 7)) }
          : {}),
      },
      include: periodWithAssignmentsInclude,
    });
    return res.json(serializePeriod(period));
  } catch (error) {
    return next(error);
  }
});

privateRouter.post("/:id/send-test-sms", async (req, res, next) => {
  try {
    const payload = smsTestSchema.parse(req.body ?? {});
    const current = await prisma.planningRelayPeriod.findUnique({
      where: { id: req.params.id },
      include: { sms_worker: true },
    });
    if (!current) return res.status(404).json({ error: "Période introuvable." });
    const requestOrigin = getRequestOrigin(req);
    if (current.public_origin !== requestOrigin) {
      await prisma.planningRelayPeriod.update({
        where: { id: current.id },
        data: { public_origin: requestOrigin },
      });
    }
    if (payload.config) {
      const workers = await prisma.planningRelayWorker.findMany({
        where: { id: { in: payload.config.worker_ids } },
        include: { app_user: { select: { telephone: true, telegram_chat_id: true } } },
      });
      if (workers.length !== payload.config.worker_ids.length) return res.status(404).json({ error: "Un intervenant est introuvable." });
      const workerWithoutAddress = workers.find(
        (worker) =>
          !resolvePlanningRelayRecipientDelivery(
            payload.config!,
            worker,
          ).recipient,
      );
      if (workerWithoutAddress) {
        const { channel } = resolvePlanningRelayRecipientDelivery(
          payload.config,
          workerWithoutAddress,
        );
        return res.status(400).json({
          error: `Adresse ${channel === "telegram" ? "Telegram" : "SMS"} manquante pour ${workerWithoutAddress.nom}.`,
        });
      }
      const result = await sendPlanningRelayConfigTestSms(current, {
        ...payload.config,
        template: payload.config.template || PLANNING_RELAY_SMS_DEFAULT_TEMPLATE,
        programme_template: payload.config.programme_template || PLANNING_RELAY_SMS_DEFAULT_PROGRAMME_TEMPLATE,
        programme_templates: payload.config.programme_templates,
        last_sent_for_date: payload.config.last_sent_for_date ?? null,
        last_attempt_for_date: payload.config.last_attempt_for_date ?? null,
      }, workers, undefined, requestOrigin);
      if (!result.sent) {
        return res.status(409).json({ error: "Aucune intervention n’est prévue sur cette période." });
      }
      const summary = summarizeSmsResults(result.results);
      return res.json({
        ok: true,
        ...summary,
        recipient: summary.recipient ?? workers[0].telephone,
        target_date: result.targetIsoDate,
        message: result.messages[0] ?? "",
      });
    }
    const worker = payload.worker_id
      ? await prisma.planningRelayWorker.findUnique({ where: { id: payload.worker_id } })
      : current.sms_worker;
    if (payload.worker_id && !worker) return res.status(404).json({ error: "Intervenant SMS introuvable." });
    const recipient = worker?.telephone ?? payload.recipient ?? current.sms_recipient;
    if (!recipient?.trim()) {
      return res.status(400).json({ error: "Choisissez un intervenant avec téléphone avant d'envoyer un test." });
    }

    const result = await sendPlanningRelayProgramTestSms({ ...current, sms_recipient: recipient });
    if (!result.sent) {
      return res.status(409).json({ error: "Aucune intervention à venir à envoyer pour cette période." });
    }

    const summary = summarizeSmsResults(result.results);
    return res.json({
      ok: true,
      ...summary,
      recipient: summary.recipient ?? recipient,
      target_date: result.targetIsoDate,
      message: result.messages[0] ?? "",
    });
  } catch (error) {
    return next(error);
  }
});

privateRouter.post("/:id/preview-sms", async (req, res, next) => {
  try {
    const config = smsConfigSchema.parse(req.body?.config);
    const current = await prisma.planningRelayPeriod.findUnique({ where: { id: req.params.id } });
    if (!current) return res.status(404).json({ error: "Période introuvable." });
    const requestOrigin = getRequestOrigin(req);
    if (current.public_origin !== requestOrigin) {
      await prisma.planningRelayPeriod.update({
        where: { id: current.id },
        data: { public_origin: requestOrigin },
      });
    }
    const worker = await prisma.planningRelayWorker.findUnique({
      where: { id: config.worker_ids[0] },
      include: { app_user: { select: { telephone: true, telegram_chat_id: true } } },
    });
    if (!worker) return res.status(404).json({ error: "Intervenant SMS introuvable." });
    const preview = await previewPlanningRelayConfigSms(current, {
      ...config,
      programme_template: config.programme_template || PLANNING_RELAY_SMS_DEFAULT_PROGRAMME_TEMPLATE,
      programme_templates: config.programme_templates,
      last_sent_for_date: config.last_sent_for_date ?? null,
      last_attempt_for_date: config.last_attempt_for_date ?? null,
    }, worker, requestOrigin);
    return res.json(preview
      ? { message: preview.message, target_date: preview.targetIsoDate }
      : { message: null, target_date: null });
  } catch (error) {
    return next(error);
  }
});

privateRouter.post("/:id/send-sms", async (req, res, next) => {
  try {
    const payload = smsSchema.parse(req.body);
    const current = await prisma.planningRelayPeriod.findUnique({ where: { id: req.params.id } });
    if (!current) return res.status(404).json({ error: "Période introuvable." });

    const period = await ensureShortCode(current);
    const serialized = serializePeriod(period);
    const isExpired = Boolean(period.expires_at && period.expires_at.getTime() < Date.now());
    if (!period.is_active || isExpired) {
      return res.status(409).json({ error: "Le lien public doit être actif pour envoyer le SMS." });
    }

    const publicUrl = new URL(serialized.public_path, getRequestOrigin(req)).toString();
    const result = await sendMessage("sms", {
      recipients: [payload.recipient],
      message: buildPlanningRelayMessage(period.label, publicUrl),
    });
    const delivery = result.deliveries[0];
    const metadata = delivery?.metadata ?? {};

    return res.json({
      ok: true,
      provider: delivery?.provider ?? result.channel,
      recipient: delivery?.recipient ?? payload.recipient,
      credits: metadata.totalCreditsRemoved ?? null,
      ids: metadata.ids ?? [],
      invalid_receivers: metadata.invalidReceivers ?? [],
      valid_receivers: metadata.validReceivers ?? [],
    });
  } catch (error) {
    return next(error);
  }
});

privateRouter.delete("/:id", async (req, res, next) => {
  try {
    const period = await prisma.planningRelayPeriod.findUnique({ where: { id: req.params.id } });
    if (!period) return res.status(404).json({ error: "Planning introuvable." });
    await prisma.$transaction(async (tx) => {
      const templates = await tx.actionTemplate.findMany({ where: { planning_period_id: period.id }, select: { id: true } });
      await tx.actionTask.deleteMany({ where: { template_id: { in: templates.map((row) => row.id) }, status: "planned", source_type: "automatic", starts_at: { gte: new Date() } } });
      await tx.actionTemplate.updateMany({ where: { planning_period_id: period.id }, data: { enabled: false } });
      await tx.planningRelayPeriod.delete({ where: { id: period.id } });
    });
    await applyPlanningCleaningAssignments(toIsoDate(period.date_debut), toIsoDate(period.date_fin));
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

publicRouter.get("/:token", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("Referrer-Policy", "no-referrer");
    const throttleState = await checkRequestThrottle(req, res, PLANNING_RELAY_THROTTLE_CONFIG);
    if (throttleState.blocked) return sendThrottleResponse(res, throttleState);

    const identifier = req.params.token;
    let period: any = null;
    let identifierIsValid = false;

    if (isPlanningRelayShortCode(identifier)) {
      period = await prisma.planningRelayPeriod.findUnique({
        where: { public_code_hash: hashPlanningRelayShortCode(identifier) },
        include: periodWithAssignmentsInclude,
      });
      identifierIsValid = Boolean(period && buildPlanningRelayShortCode(period.share_nonce) === identifier);
    } else {
      const parsedToken = parsePlanningRelayToken(identifier);
      if (parsedToken) {
        period = await prisma.planningRelayPeriod.findUnique({
          where: { id: parsedToken.id },
          include: periodWithAssignmentsInclude,
        });
        identifierIsValid = Boolean(period && verifyPlanningRelayToken(identifier, period.share_nonce));
      }
    }

    if (!identifierIsValid) {
      const failureState = await recordRequestThrottleFailure(req, res, PLANNING_RELAY_THROTTLE_CONFIG);
      if (failureState.blocked) return sendThrottleResponse(res, failureState);
      return res.status(404).json({ error: "Planning introuvable." });
    }

    await clearRequestThrottleFailures(req, res, PLANNING_RELAY_THROTTLE_CONFIG);
    if (!period.is_active || (period.expires_at && period.expires_at.getTime() < Date.now())) {
      return res.status(404).json({ error: "Ce planning n’est plus disponible." });
    }

    const organization = readPlanningOrganization(period.organization_config);
    if (organization) {
      const audience = typeof req.query.audience === "string" ? req.query.audience : "all";
      if (organization.audience === "individual" && !planningAudienceIsValid(period.share_nonce, audience, req.query.key))
        return res.status(404).json({ error: "Ce lien de planning n’est pas valide." });
      if (audience !== "all") {
        const interventions = await loadPlanningInterventions(period, audience);
        return res.json({ period: { label: period.label, from: toIsoDate(period.date_debut), to: toIsoDate(period.date_fin),
          show_timeline: period.show_timeline, show_options: period.show_options, show_comments: period.show_comments,
          show_phones: period.show_phones, show_intervention_prices: period.show_intervention_prices,
          expires_at: period.expires_at?.toISOString() ?? null }, interventions, reservations: [], gites: [], assignments: [], generated_at: new Date().toISOString() });
      }
      await loadPlanningInterventions(period);
    }
    const giteIds = normalizeGiteIds(period.gite_ids);
    const periodEndExclusive = addDays(period.date_fin, 1);
    const [gites, reservations] = await Promise.all([
      prisma.gite.findMany({
        where: { id: { in: giteIds } },
        select: {
          id: true,
          nom: true,
          prefixe_contrat: true,
          ordre: true,
          heure_arrivee_defaut: true,
          heure_depart_defaut: true,
        },
        orderBy: [{ ordre: "asc" }, { nom: "asc" }],
      }),
      prisma.reservation.findMany({
        where: {
          gite_id: { in: giteIds },
          date_entree: { lt: periodEndExclusive },
          date_sortie: { gte: period.date_debut },
          ...(period.stay_nights ? { nb_nuits: { gte: period.stay_nights } } : {}),
        },
        select: {
          id: true,
          gite_id: true,
          hote_nom: true,
          telephone: true,
          date_entree: true,
          date_sortie: true,
          nb_nuits: true,
          commentaire: true,
          options: true,
          gite: {
            select: {
              id: true,
              nom: true,
              prefixe_contrat: true,
              ordre: true,
              heure_arrivee_defaut: true,
              heure_depart_defaut: true,
            },
          },
        },
        orderBy: [{ date_entree: "asc" }, { createdAt: "asc" }],
      }),
      prisma.planningRelayPeriod.update({
        where: { id: period.id },
        data: { last_accessed_at: new Date() },
      }),
    ]);

    const configuredPrices = normalizeGitePrices(period.gite_prices);
    const showOperationPrices = period.show_intervention_prices &&
      (!organization || Object.keys(configuredPrices).length > 0);
    return res.json({
      period: {
        label: period.label,
        from: toIsoDate(period.date_debut),
        to: toIsoDate(period.date_fin),
        show_timeline: period.show_timeline,
        show_comments: period.show_comments,
        show_phones: period.show_phones,
        show_options: period.show_options,
        show_intervention_prices: showOperationPrices,
        gite_prices: showOperationPrices
          ? configuredPrices
          : {},
        arrivals_only: period.arrivals_only,
        stay_nights: period.stay_nights ?? null,
        expires_at: period.expires_at?.toISOString() ?? null,
      },
      assignments: serializeAssignments(period),
      document_events: organization?.document_events,
      gites,
      reservations: reservations.map((reservation) => ({
        ...reservation,
        telephone: period.show_phones ? reservation.telephone : null,
        commentaire: period.show_comments ? stripIcalToVerifyMarker(reservation.commentaire) || null : null,
        options: period.show_options ? sanitizePublicOptions(reservation.options) : {},
      })),
      generated_at: new Date().toISOString(),
    });
  } catch (error) {
    return next(error);
  }
});

export { privateRouter as planningRelayPeriodsRouter, publicRouter as publicPlanningRelayRouter };
