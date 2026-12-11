import { useEffect, useState } from "react";
import type { ReportReminder, ReportRemindersResponse } from "@contrats/shared";
import { apiFetch, isAbortError } from "../../../utils/api";

const monthFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
});

export function useReportReminders({ enabled = true, currentTimeMs, refreshKey, year }: {
  enabled?: boolean;
  currentTimeMs: number;
  refreshKey?: unknown;
  year?: number;
}) {
  const currentMonth = monthFormatter.format(currentTimeMs);
  const targetYear = year ?? Number(currentMonth.slice(0, 4));
  const [result, setResult] = useState<{ year: number; data: ReportRemindersResponse | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let controller: AbortController | undefined;
    let timer: number | undefined;

    const load = async () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      try {
        const data = await apiFetch<ReportRemindersResponse>(
          `/reports/reminders?year=${targetYear}`,
          { signal: request.signal },
        );
        if (!request.signal.aborted) setResult({ year: targetYear, data });
      } catch (error) {
        if (!request.signal.aborted && !isAbortError(error)) setResult({ year: targetYear, data: null });
      }
    };

    const scheduleLoad = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 250);
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") scheduleLoad();
    };

    scheduleLoad();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearTimeout(timer);
      controller?.abort();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [enabled, targetYear, currentMonth, refreshKey, attempt]);

  const current = enabled && result?.year === targetYear ? result : null;
  return {
    data: current?.data ?? null,
    error: current?.data === null,
    retry: () => setAttempt((value) => value + 1),
  };
}

export function reportReminderHref(item: ReportReminder) {
  return `/rapports/${encodeURIComponent(item.reportId)}?periode=${item.month}`;
}

export function reportReminderStatus(item: ReportReminder) {
  if (item.stale) return "À actualiser";
  switch (item.status) {
    case "changed": return "Écart à examiner";
    case "review": return `${item.reviewCount} à vérifier`;
    case "ready": return "Prêt à déclarer";
    case "prepare": return "À préparer";
  }
}
