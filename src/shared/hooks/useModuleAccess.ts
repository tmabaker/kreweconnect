import { useCallback, useEffect, useState } from "react";
import { fetchModuleAccess, type ModuleAccess } from "../../services/moduleService";

/** The caller's module access; null while loading or when it could not be read. */
export function useModuleAccess(): { access: ModuleAccess | null; failed: boolean; refresh: () => void } {
  const [access, setAccess] = useState<ModuleAccess | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    fetchModuleAccess(tick > 0).then(
      (a) => live && (setAccess(a), setFailed(false)),
      () => live && setFailed(true)
    );
    return () => {
      live = false;
    };
  }, [tick]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { access, failed, refresh };
}
