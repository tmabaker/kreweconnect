/**
 * Whether a client user was invited to KreweBenchmark, to decide if the menu
 * shows it. The API is the real gate; this only keeps an uninvited client's
 * menu free of a page they cannot open. Asked once per visit.
 */

import { useEffect, useState } from "react";
import { isDemoMode } from "../auth/demoMode";
import { fetchMyBenchmark } from "../../services/benchmarkService";

const useBackendApi = import.meta.env.VITE_USE_BACKEND_API === "true";
let pending: Promise<boolean> | null = null;

export function useBenchmarkInvited(isMspAdmin: boolean): boolean {
  const [invited, setInvited] = useState(isDemoMode);
  useEffect(() => {
    if (isMspAdmin || isDemoMode || !useBackendApi) return;
    if (!pending) {
      pending = fetchMyBenchmark()
        .then((me) => me.access === "invited")
        .catch(() => {
          pending = null;
          return false;
        });
    }
    let live = true;
    pending.then((v) => live && setInvited(v));
    return () => {
      live = false;
    };
  }, [isMspAdmin]);
  return invited;
}
