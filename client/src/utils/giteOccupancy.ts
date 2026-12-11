type GiteComposition = {
  id: string;
  component_gite_ids?: string[];
};

export const isVirtualGite = (gite: GiteComposition) => Boolean(gite.component_gite_ids?.length);

export const groupStaysByOccupiedGite = <T,>(
  gites: GiteComposition[],
  stays: T[],
  getGiteId: (stay: T) => string | null | undefined,
) => {
  const gitesById = new Map(gites.map((gite) => [gite.id, gite]));
  const staysByRoom = new Map<string, T[]>();

  for (const stay of stays) {
    const giteId = getGiteId(stay);
    const gite = giteId ? gitesById.get(giteId) : undefined;
    if (!gite) continue;

    const roomIds = gite.component_gite_ids?.length ? gite.component_gite_ids : [gite.id];
    for (const roomId of roomIds) {
      const roomStays = staysByRoom.get(roomId) ?? [];
      roomStays.push(stay);
      staysByRoom.set(roomId, roomStays);
    }
  }

  return staysByRoom;
};

const DAY_MS = 86_400_000;

export const getOccupiedNights = (
  stays: Iterable<{ start: number; end: number }>,
  periodStart: number,
  periodEnd: number,
) => {
  const occupied = new Set<number>();
  for (const { start, end } of stays) {
    for (let day = Math.max(start, periodStart); day < Math.min(end, periodEnd); day += DAY_MS) {
      occupied.add(day);
    }
  }
  return occupied;
};
