import crypto from "node:crypto";
import { z } from "zod";
import { systemPrisma } from "../../db/prisma.js";
import { APP_PAGE_IDS } from "../../services/appUsers.js";
import { DEFAULT_MODULES, MODULE_KEYS, organizationProfileSchema } from "../../services/installationConfig.js";
import { hashPassword } from "../../services/serverAuth.js";

const loginSchema = z.string().trim().min(3).max(180).transform((value) => value.toLocaleLowerCase("fr"));
const personSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100).default(""),
  loginId: loginSchema,
  email: z.string().trim().email().max(180).transform((value) => value.toLocaleLowerCase("fr")),
  password: z.string().min(12).max(512),
});

export const newClientSchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  planCode: z.string().trim().min(1),
  trialDays: z.number().int().min(0).max(90).default(14),
  owner: personSchema,
});

export const newClientUserSchema = personSchema.extend({
  role: z.enum(["owner", "member"]).default("member"),
});

const conflict = (message: string) => Object.assign(new Error(message), { status: 409, code: "CONFLICT" });
const missing = (message: string) => Object.assign(new Error(message), { status: 404, code: "NOT_FOUND" });
const invalid = (message: string) => Object.assign(new Error(message), { status: 400, code: "INVALID_INPUT" });
const displayName = (person: { firstName: string; lastName: string }) => [person.firstName, person.lastName].filter(Boolean).join(" ");

const assertUnusedIdentity = async (loginId: string, email: string) => {
  const [users, profiles] = await Promise.all([
    systemPrisma.user.findMany({ select: { login_id: true, email: true } }),
    systemPrisma.appUser.findMany({ select: { login_id: true, email: true } }),
  ]);
  const normalized = (value: string | null) => value?.trim().toLocaleLowerCase("fr");
  if ([...users, ...profiles].some((user) => normalized(user.login_id) === loginId || normalized(user.email) === email))
    throw conflict("Cet identifiant ou cet e-mail est déjà utilisé.");
};

const identityData = async (person: z.infer<typeof personSchema>, organizationId: string, role: "owner" | "member") => {
  const hash = await hashPassword(person.password);
  const userId = crypto.randomUUID();
  const profileId = crypto.randomUUID();
  const owner = role === "owner";
  const permissions = { roles: owner ? ["owner"] : [], pageAccess: owner ? APP_PAGE_IDS : APP_PAGE_IDS.filter((page) => page !== "settings"), canWrite: owner, canViewAmounts: owner };
  const passwordUpdatedAt = new Date();
  return {
    userId, profileId,
    user: { id: userId, login_id: person.loginId, email: person.email, password_hash: hash.passwordHash, password_salt: hash.passwordSalt, password_updated_at: passwordUpdatedAt },
    membership: { user_id: userId, organization_id: organizationId, role: owner ? "owner" : "custom", status: "active", permissions: JSON.stringify(permissions), accepted_at: passwordUpdatedAt },
    profile: {
      id: profileId, organization_id: organizationId, user_id: userId,
      display_name: displayName(person), first_name: person.firstName, last_name: person.lastName,
      roles: JSON.stringify(permissions.roles), status: owner ? "owner" : "custom",
      page_access: JSON.stringify(permissions.pageAccess), can_write: owner, can_view_amounts: owner,
      is_owner: owner, is_active: true, login_id: person.loginId, email: person.email,
      password_hash: hash.passwordHash, password_salt: hash.passwordSalt, password_updated_at: passwordUpdatedAt,
    },
  };
};

const translateUniqueError = (error: unknown): never => {
  if ((error as { code?: string }).code === "P2002") throw conflict("Ce nom, cet identifiant ou cet e-mail est déjà utilisé.");
  throw error;
};

export const createPlatformClient = async (input: z.infer<typeof newClientSchema>, actorUserId: string) => {
  const payload = newClientSchema.parse(input);
  const plan = await systemPrisma.plan.findUnique({ where: { code: payload.planCode }, include: { entitlements: true } });
  if (!plan || plan.status !== "active" || plan.code === "legacy_unlimited") throw invalid("Choisissez un forfait actif.");
  await assertUnusedIdentity(payload.owner.loginId, payload.owner.email);
  const organizationId = crypto.randomUUID();
  const identity = await identityData(payload.owner, organizationId, "owner");
  const modules = { ...DEFAULT_MODULES };
  for (const key of MODULE_KEYS) modules[key] = plan.entitlements.some((item) => item.feature_key === `module.${key}` && item.value_boolean === true);
  const profile = organizationProfileSchema.parse({ tradeName: payload.name, legalName: payload.name, publicDisplayName: payload.name, email: payload.owner.email });
  const now = new Date();
  try {
    await systemPrisma.$transaction(async (tx) => {
      await tx.organization.create({ data: { id: organizationId, slug: payload.slug, name: payload.name } });
      await tx.organizationSettings.create({ data: {
        organization_id: organizationId, profile_json: JSON.stringify(profile), modules_json: JSON.stringify(modules),
        branding_json: JSON.stringify(profile), documents_json: JSON.stringify(profile), setup_completed: true,
      } });
      await tx.organizationRuntimeSetting.create({ data: {
        organization_id: organizationId, key: "client-onboarding", value_json: JSON.stringify({ status: "pending" }),
      } });
      await tx.user.create({ data: identity.user });
      await tx.membership.create({ data: identity.membership });
      await tx.appUser.create({ data: identity.profile });
      await tx.subscription.create({ data: {
        organization_id: organizationId, plan_id: plan.id, status: payload.trialDays ? "trialing" : "active",
        ...(payload.trialDays ? { trial_start: now, trial_end: new Date(now.getTime() + payload.trialDays * 86_400_000) } : {}),
      } });
      await tx.auditLog.create({ data: {
        organization_id: organizationId, user_id: actorUserId, action: "platform.organization.created",
        resource_type: "organization", resource_id: organizationId,
        metadata_json: JSON.stringify({ planCode: plan.code, ownerUserId: identity.userId }),
      } });
    });
  } catch (error) { translateUniqueError(error); }
  return { organizationId, ownerUserId: identity.userId, ownerProfileId: identity.profileId };
};

export const createPlatformClientUser = async (organizationId: string, input: z.infer<typeof newClientUserSchema>, actorUserId: string) => {
  const payload = newClientUserSchema.parse(input);
  const organization = await systemPrisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } });
  if (!organization) throw missing("Client introuvable.");
  await assertUnusedIdentity(payload.loginId, payload.email);
  const identity = await identityData(payload, organizationId, payload.role);
  try {
    await systemPrisma.$transaction(async (tx) => {
      await tx.user.create({ data: identity.user });
      await tx.membership.create({ data: identity.membership });
      await tx.appUser.create({ data: identity.profile });
      await tx.auditLog.create({ data: {
        organization_id: organizationId, user_id: actorUserId, action: "platform.user.created",
        resource_type: "app_user", resource_id: identity.profileId,
        metadata_json: JSON.stringify({ role: payload.role }),
      } });
    });
  } catch (error) { translateUniqueError(error); }
  return { userId: identity.userId, profileId: identity.profileId };
};

export const updatePlatformClient = async (organizationId: string, input: Pick<z.infer<typeof newClientSchema>, "name" | "slug">, actorUserId: string) => {
  const { name, slug } = newClientSchema.pick({ name: true, slug: true }).parse(input);
  const existing = await systemPrisma.organization.findUnique({ where: { id: organizationId } });
  if (!existing) throw missing("Client introuvable.");
  try {
    return await systemPrisma.$transaction(async (tx) => {
      const updated = await tx.organization.update({ where: { id: organizationId }, data: { name, slug } });
      await tx.auditLog.create({ data: {
        organization_id: organizationId, user_id: actorUserId, action: "platform.organization.updated",
        resource_type: "organization", resource_id: organizationId,
        metadata_json: JSON.stringify({ previousName: existing.name, previousSlug: existing.slug, name, slug }),
      } });
      return { id: updated.id, name: updated.name, slug: updated.slug };
    });
  } catch (error) { translateUniqueError(error); }
};

export const setPlatformClientUserActive = async (organizationId: string, profileId: string, active: boolean, actorUserId: string) => {
  return systemPrisma.$transaction(async (tx) => {
    // Lock the organization row so concurrent requests cannot deactivate its last two owners.
    await tx.organization.update({ where: { id: organizationId }, data: { updatedAt: new Date() } });
    const profile = await tx.appUser.findFirst({ where: { id: profileId, organization_id: organizationId }, select: { id: true, user_id: true, is_owner: true, is_active: true } });
    if (!profile || !profile.user_id) throw missing("Utilisateur introuvable pour ce client.");
    if (profile.is_active === active) return { profileId, active };
    if (!active && profile.is_owner) {
      const activeOwners = await tx.appUser.count({ where: { organization_id: organizationId, is_owner: true, is_active: true } });
      if (activeOwners <= 1) throw conflict("Le dernier propriétaire actif ne peut pas être désactivé.");
    }
    await tx.appUser.update({ where: { id: profileId }, data: { is_active: active, auth_version: { increment: 1 } } });
    await tx.membership.update({ where: { user_id_organization_id: { user_id: profile.user_id, organization_id: organizationId } }, data: { status: active ? "active" : "disabled" } });
    if (!active) await tx.authSession.updateMany({ where: { user_id: profileId, revoked_at: null }, data: { revoked_at: new Date() } });
    await tx.auditLog.create({ data: {
      organization_id: organizationId, user_id: actorUserId, action: active ? "platform.user.activated" : "platform.user.deactivated",
      resource_type: "app_user", resource_id: profileId, metadata_json: "{}",
    } });
    return { profileId, active };
  });
};
