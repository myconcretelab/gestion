import { buildApiUrl } from "./api";

export const getIcalExportUrl = (feed: { id: string; ical_export_token: string | null }) =>
  buildApiUrl(
    `/gites/${feed.id}/calendar.ics?token=${encodeURIComponent(feed.ical_export_token ?? "")}`,
  );
