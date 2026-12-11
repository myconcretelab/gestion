import type { Prisma } from "@prisma/client";
import type { TenantTransactionClient } from "../db/prisma.js";
import { getOrganizationId } from "../modules/organizations/context.js";

export const giteAvailabilityLinkSelect = {
  availability_links_as_first: { select: { second_gite_id: true } },
  availability_links_as_second: { select: { first_gite_id: true } },
} satisfies Prisma.GiteSelect;

export const giteCompositionSelect = {
  virtual_components: { select: { component_gite_id: true } },
} satisfies Prisma.GiteSelect;

type GiteComposition = Prisma.GiteGetPayload<{ select: typeof giteCompositionSelect }>;

export const readComponentGiteIds = (gite: Partial<GiteComposition>) =>
  (gite.virtual_components ?? []).map((component) => component.component_gite_id).sort();

export const serializeGiteComposition = <T extends Partial<GiteComposition>>({
  virtual_components,
  ...gite
}: T) => ({
  ...gite,
  component_gite_ids: readComponentGiteIds({ virtual_components }),
});

type GiteAvailabilityLinks = Prisma.GiteGetPayload<{ select: typeof giteAvailabilityLinkSelect }>;

export const readLinkedGiteIds = (gite: Partial<GiteAvailabilityLinks>) => [
  ...(gite.availability_links_as_first ?? []).map((link) => link.second_gite_id),
  ...(gite.availability_links_as_second ?? []).map((link) => link.first_gite_id),
].sort();

export const linkedGiteWhere = (giteId: string): Prisma.GiteWhereInput => ({
  OR: [
    { availability_links_as_first: { some: { second_gite_id: giteId } } },
    { availability_links_as_second: { some: { first_gite_id: giteId } } },
    { virtual_components: { some: { component_gite_id: giteId } } },
    { parent_compositions: { some: { virtual_gite_id: giteId } } },
    { virtual_components: { some: {
      component_gite: { parent_compositions: { some: { virtual_gite_id: giteId } } },
    } } },
  ],
});

export const blockingGiteWhere = (giteId: string) => ({
  OR: [{ gite_id: giteId }, { gite: { is: linkedGiteWhere(giteId) } }],
});

export const loadBookingGiteIds = async (tx: TenantTransactionClient, id: string) => {
  const gites = await tx.gite.findMany({
    where: { id: { not: id }, ...linkedGiteWhere(id) },
    select: { id: true },
  });
  return gites.map((gite) => gite.id);
};

// Availability is reciprocal and extends to offers sharing a room.
export const buildAvailabilityLinksByGite = (
  gites: (Partial<GiteAvailabilityLinks & GiteComposition> & { id: string })[],
) => {
  const links = new Map(gites.map((gite) => [gite.id, new Set(readLinkedGiteIds(gite))]));
  const parentsByRoom = new Map<string, string[]>();

  for (const gite of gites) {
    for (const roomId of readComponentGiteIds(gite)) {
      links.get(gite.id)?.add(roomId);
      links.get(roomId)?.add(gite.id);
      const parents = parentsByRoom.get(roomId) ?? [];
      parents.push(gite.id);
      parentsByRoom.set(roomId, parents);
    }
  }

  for (const parents of parentsByRoom.values()) {
    for (const parent of parents) {
      for (const other of parents) {
        if (other !== parent) links.get(parent)?.add(other);
      }
    }
  }

  return links;
};

// An update takes a row lock on PostgreSQL and starts a write on SQLite.
export const lockGiteRows = async (tx: TenantTransactionClient, ids: string[]) => {
  for (const id of [...new Set(ids)].sort()) {
    await tx.gite.update({ where: { id }, data: { updatedAt: new Date() }, select: { id: true } });
  }
};

export const replaceGiteAvailabilityLinks = async (
  tx: TenantTransactionClient,
  giteId: string,
  previousIds: string[],
  nextIds: string[],
) => {
  const removed = previousIds.filter((id) => !nextIds.includes(id));
  const added = nextIds.filter((id) => !previousIds.includes(id));

  if (removed.length) {
    await tx.giteAvailabilityLink.deleteMany({
      where: {
        OR: [
          { first_gite_id: giteId, second_gite_id: { in: removed } },
          { second_gite_id: giteId, first_gite_id: { in: removed } },
        ],
      },
    });
  }
  if (added.length) {
    await tx.giteAvailabilityLink.createMany({
      data: added.map((id) => {
        const [first_gite_id, second_gite_id] = [giteId, id].sort();
        return { organization_id: getOrganizationId(), first_gite_id, second_gite_id };
      }),
    });
  }
};

export const invalidGiteComposition = (message: string, statusCode = 400) =>
  Object.assign(new Error(message), { statusCode });

export const replaceGiteComposition = async (
  tx: TenantTransactionClient,
  virtualGiteId: string,
  previousIds: string[],
  nextIds: string[],
) => {
  if (nextIds.includes(virtualGiteId)) {
    throw invalidGiteComposition("Un hébergement ne peut pas faire partie de sa propre composition.");
  }
  if (nextIds.length) {
    const [parent, physicalCount] = await Promise.all([
      tx.giteComposition.findFirst({ where: { component_gite_id: virtualGiteId }, select: { virtual_gite_id: true } }),
      tx.gite.count({ where: { id: { in: nextIds }, virtual_components: { none: {} } } }),
    ]);
    if (parent) {
      throw invalidGiteComposition("Cet hébergement fait déjà partie d’un hébergement virtuel.");
    }
    if (physicalCount !== nextIds.length) {
      throw invalidGiteComposition("La composition doit contenir uniquement des hébergements physiques existants.");
    }
  }

  const removed = previousIds.filter((id) => !nextIds.includes(id));
  const added = nextIds.filter((id) => !previousIds.includes(id));
  if (removed.length) {
    await tx.giteComposition.deleteMany({
      where: { virtual_gite_id: virtualGiteId, component_gite_id: { in: removed } },
    });
  }
  if (added.length) {
    await tx.giteComposition.createMany({
      data: added.map((component_gite_id) => ({
        organization_id: getOrganizationId(), virtual_gite_id: virtualGiteId, component_gite_id,
      })),
    });
  }
};
