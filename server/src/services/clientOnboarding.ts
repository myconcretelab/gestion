import { z } from "zod";
import { touristTaxSettingsSchema } from "@contrats/shared";
import { systemPrisma } from "../db/prisma.js";
import { EMPTY_ORGANIZATION, organizationProfileSchema } from "./installationConfig.js";
import { fromJsonString } from "../utils/jsonFields.js";
import { generateIcalExportToken } from "../utils/reservationOrigin.js";

const ONBOARDING_KEY = "client-onboarding";

const lodgingSchema = z.object({
  name: z.string().trim().max(160),
  address: z.string().trim().max(240),
  capacity: z.number().int().min(1).max(100),
  contractPrefix: z.string().trim().max(12),
  touristTaxStatus: z.enum(["pending", "applicable", "not_applicable"]).default("pending"),
  touristTaxSettings: touristTaxSettingsSchema.nullable().default(null),
});

export const clientOnboardingDraftSchema = z.object({
  step: z.number().int().min(0).max(5),
  organization: organizationProfileSchema,
  gites: z.array(lodgingSchema).min(1).max(10),
});

const completeSchema = clientOnboardingDraftSchema.superRefine((value, context) => {
  for (const key of ["tradeName", "legalName", "addressLine1", "postalCode", "city", "email"] as const) {
    if (!value.organization[key].trim()) context.addIssue({ code: "custom", path: ["organization", key], message: "Ce champ est requis." });
  }
  value.gites.forEach((gite, index) => {
    if (!gite.name) context.addIssue({ code: "custom", path: ["gites", index, "name"], message: "Le nom du gîte est requis." });
    if (!gite.address) context.addIssue({ code: "custom", path: ["gites", index, "address"], message: "L’adresse du gîte est requise." });
    if (!/^[A-Za-z0-9_-]{2,12}$/.test(gite.contractPrefix)) context.addIssue({ code: "custom", path: ["gites", index, "contractPrefix"], message: "Utilisez 2 à 12 lettres ou chiffres." });
    if (gite.touristTaxStatus === "pending") context.addIssue({ code: "custom", path: ["gites", index, "touristTaxStatus"], message: "Précisez si la taxe de séjour s’applique." });
    if (gite.touristTaxStatus === "applicable") {
      if (!gite.touristTaxSettings) context.addIssue({ code: "custom", path: ["gites", index, "touristTaxSettings"], message: "Configurez le barème de taxe de séjour." });
      else if (!gite.touristTaxSettings.authority.trim() || (gite.touristTaxSettings.classified && gite.touristTaxSettings.fixed_rate <= 0))
        context.addIssue({ code: "custom", path: ["gites", index, "touristTaxSettings"], message: "Indiquez la collectivité et un tarif positif pour un hébergement classé." });
    }
  });
});

const conflict = (message: string) => Object.assign(new Error(message), { status: 409, code: "ONBOARDING_CONFLICT" });
const missing = () => Object.assign(new Error("Ce parcours d’accueil n’est pas disponible pour ce compte."), { status: 404, code: "NOT_FOUND" });

export const isClientOnboardingPending = async (organizationId: string) => {
  const row = await systemPrisma.organizationRuntimeSetting.findUnique({
    where: { organization_id_key: { organization_id: organizationId, key: ONBOARDING_KEY } },
    select: { value_json: true },
  });
  return fromJsonString<{ status?: string }>(row?.value_json, {}).status === "pending";
};

export const getClientOnboardingState = async (organizationId: string) => {
  const [row, settings, subscription, override] = await Promise.all([
    systemPrisma.organizationRuntimeSetting.findUnique({ where: { organization_id_key: { organization_id: organizationId, key: ONBOARDING_KEY } } }),
    systemPrisma.organizationSettings.findUnique({ where: { organization_id: organizationId } }),
    systemPrisma.subscription.findUnique({ where: { organization_id: organizationId }, include: { plan: { include: { entitlements: { where: { feature_key: "active_properties" } } } } } }),
    systemPrisma.organizationEntitlementOverride.findFirst({
      where: { organization_id: organizationId, feature_key: "active_properties", OR: [{ expires_at: null }, { expires_at: { gt: new Date() } }] },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  if (!row || !settings) throw missing();
  const saved = fromJsonString<{ status?: string; draft?: unknown }>(row.value_json, {});
  const fallback = clientOnboardingDraftSchema.parse({
    step: 0,
    organization: fromJsonString(settings.profile_json, EMPTY_ORGANIZATION),
    gites: [{ name: "", address: "", capacity: 2, contractPrefix: "GIT" }],
  });
  const draft = clientOnboardingDraftSchema.safeParse(saved.draft);
  return { complete: saved.status === "complete", draft: draft.success ? draft.data : fallback, maxGites: subscription?.plan.entitlements[0]?.limit_type === "hard" ? override?.limit_value ?? subscription.plan.entitlements[0].limit_value : null };
};

export const saveClientOnboardingDraft = async (organizationId: string, input: unknown) => {
  const draft = clientOnboardingDraftSchema.parse(input);
  return systemPrisma.$transaction(async (tx) => {
    const row = await tx.organizationRuntimeSetting.findUnique({ where: { organization_id_key: { organization_id: organizationId, key: ONBOARDING_KEY } } });
    if (!row) throw missing();
    await tx.organizationRuntimeSetting.update({ where: { id: row.id }, data: { updatedAt: new Date() } });
    const current = await tx.organizationRuntimeSetting.findUniqueOrThrow({ where: { id: row.id } });
    if (fromJsonString<{ status?: string }>(current.value_json, {}).status !== "pending") throw conflict("Le parcours est déjà terminé.");
    await tx.organizationRuntimeSetting.update({ where: { id: row.id }, data: { value_json: JSON.stringify({ status: "pending", draft }) } });
    return { saved: true };
  });
};

export const completeClientOnboarding = async (organizationId: string, input: unknown, actorUserId: string) => {
  const draft = completeSchema.parse(input);
  const organization = draft.organization;
  return systemPrisma.$transaction(async (tx) => {
    // The row update serializes completion attempts before any gîte is created.
    const marker = await tx.organizationRuntimeSetting.findUnique({ where: { organization_id_key: { organization_id: organizationId, key: ONBOARDING_KEY } } });
    if (!marker) throw missing();
    await tx.organizationRuntimeSetting.update({ where: { id: marker.id }, data: { updatedAt: new Date() } });
    const current = await tx.organizationRuntimeSetting.findUniqueOrThrow({ where: { id: marker.id } });
    if (fromJsonString<{ status?: string }>(current.value_json, {}).status === "complete") return { complete: true, giteIds: [] as string[] };
    const [existingGites, subscription, override] = await Promise.all([
      tx.gite.count({ where: { organization_id: organizationId } }),
      tx.subscription.findUnique({
        where: { organization_id: organizationId },
        include: { plan: { include: { entitlements: { where: { feature_key: "active_properties" } } } } },
      }),
      tx.organizationEntitlementOverride.findFirst({
        where: { organization_id: organizationId, feature_key: "active_properties", OR: [{ expires_at: null }, { expires_at: { gt: new Date() } }] },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    const limit = subscription?.plan.entitlements[0];
    const maxProperties = override?.limit_value ?? limit?.limit_value;
    if (limit?.limit_type === "hard" && maxProperties !== null && maxProperties !== undefined && existingGites + draft.gites.length > maxProperties)
      throw conflict(`Ce forfait permet ${maxProperties} gîte(s) actif(s). Réduisez la liste ou changez de forfait.`);
    if (existingGites > 0) throw conflict("Des gîtes existent déjà pour ce compte. Actualisez le parcours avant de continuer.");
    await tx.organizationSettings.update({ where: { organization_id: organizationId }, data: {
      profile_json: JSON.stringify(organization), branding_json: JSON.stringify(organization), documents_json: JSON.stringify(organization),
      locale: organization.locale, currency: organization.currency, timezone: organization.timezone,
    } });
    await tx.organization.update({ where: { id: organizationId }, data: { name: organization.tradeName } });
    const ownerAddress = [organization.addressLine1, organization.addressLine2, `${organization.postalCode} ${organization.city}`.trim()].filter(Boolean).join(", ");
    const created = [];
    for (const [ordre, lodging] of draft.gites.entries()) {
      created.push(await tx.gite.create({ data: {
        organization_id: organizationId, ordre, nom: lodging.name, prefixe_contrat: lodging.contractPrefix.toUpperCase(),
        adresse_ligne1: lodging.address, capacite_max: lodging.capacity, nb_adultes_max: lodging.capacity,
        nb_adultes_habituel: lodging.capacity, proprietaires_noms: organization.legalName,
        proprietaires_adresse: ownerAddress, site_web: organization.website || null, email: organization.email,
        telephones: JSON.stringify(organization.phone ? [organization.phone] : []),
        taxe_sejour_par_personne_par_nuit: lodging.touristTaxStatus === "applicable" ? lodging.touristTaxSettings?.fixed_rate ?? 0 : 0,
        taxe_sejour_config: lodging.touristTaxStatus === "applicable" ? JSON.stringify(lodging.touristTaxSettings) : null,
        iban: organization.iban, bic: organization.bic || null,
        titulaire: organization.bankAccountHolder || organization.legalName, ical_export_token: generateIcalExportToken(),
      } }));
    }
    await tx.organizationRuntimeSetting.update({ where: { id: marker.id }, data: { value_json: JSON.stringify({ status: "complete" }) } });
    await tx.auditLog.create({ data: {
      organization_id: organizationId, user_id: actorUserId, action: "client.onboarding.completed",
      resource_type: "organization", resource_id: organizationId,
      metadata_json: JSON.stringify({ giteIds: created.map((gite) => gite.id) }),
    } });
    return { complete: true, giteIds: created.map((gite) => gite.id) };
  });
};
