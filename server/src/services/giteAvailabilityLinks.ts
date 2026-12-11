import type { Prisma } from "@prisma/client";
import type { TenantTransactionClient } from "../db/prisma.js";
import { getOrganizationId } from "../modules/organizations/context.js";

export const giteAvailabilityLinkSelect = {
  availability_links_as_first: { select: { second_gite_id: true } },
  availability_links_as_second: { select: { first_gite_id: true } },
} satisfies Prisma.GiteSelect;

type GiteAvailabilityLinks = Prisma.GiteGetPayload<{ select: typeof giteAvailabilityLinkSelect }>;

export const readLinkedGiteIds = (gite: Partial<GiteAvailabilityLinks>) => [
  ...(gite.availability_links_as_first ?? []).map((link) => link.second_gite_id),
  ...(gite.availability_links_as_second ?? []).map((link) => link.first_gite_id),
].sort();

export const linkedGiteWhere = (giteId: string): Prisma.GiteWhereInput => ({
  OR: [
    { availability_links_as_first: { some: { second_gite_id: giteId } } },
    { availability_links_as_second: { some: { first_gite_id: giteId } } },
  ],
});

export const blockingGiteWhere = (giteId: string) => ({
  OR: [{ gite_id: giteId }, { gite: { is: linkedGiteWhere(giteId) } }],
});

export const loadLinkedGiteIds = async (giteId: string, db: Pick<TenantTransactionClient, "gite">) => {
  const links = await db.gite.findUnique({ where: { id: giteId }, select: giteAvailabilityLinkSelect });
  return links ? readLinkedGiteIds(links) : [];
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
