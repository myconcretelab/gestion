import { useEffect } from "react";
import { useLocation } from "react-router-dom";

export function useScrollToHash(prefix: string, ready: boolean) {
  const { hash } = useLocation();
  useEffect(() => {
    if (!ready || !hash.startsWith(`#${prefix}`)) return;
    const target = document.getElementById(hash.slice(1));
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [hash, prefix, ready]);
}
