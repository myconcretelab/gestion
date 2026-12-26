import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../utils/api";

export default function PumpImportReservationCount({
  importId,
  count,
}: {
  importId: string;
  count: number | null;
}) {
  const [detail, setDetail] = useState<{ count: number | null }>();
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const load = async () => {
    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    try {
      const sessionId = importId.replace(/^pump-refresh:/, "");
      const value = await apiFetch<{ count: number | null }>(
        `/settings/import-log/pump/${encodeURIComponent(sessionId)}/count`,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) setDetail(value);
    } catch {
      if (!controller.signal.aborted) setStatus("error");
    }
  };

  const knownCount = count ?? detail?.count;
  if (knownCount != null) {
    return (
      <span aria-live="polite">
        {knownCount} {knownCount === 1 ? "séjour extrait" : "séjours extraits"}
      </span>
    );
  }
  if (detail)
    return <span aria-live="polite">Nombre de séjours indisponible.</span>;
  return (
    <>
      <button
        type="button"
        className="table-action"
        onClick={() => void load()}
        disabled={status === "loading"}
      >
        {status === "loading"
          ? "Chargement du nombre…"
          : "Afficher le nombre de séjours"}
      </button>
      {status === "error" && (
        <small role="alert">Le nombre de séjours n’a pas pu être chargé.</small>
      )}
    </>
  );
}
