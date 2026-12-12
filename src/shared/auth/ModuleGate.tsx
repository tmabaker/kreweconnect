import type { ReactNode } from "react";
import { Spinner } from "@fluentui/react-components";
import { detectUserTenantContext } from "../../services/tenantService";
import type { ModuleKey } from "../../services/moduleService";
import { useModuleAccess } from "../hooks/useModuleAccess";
import { NotProvisionedNotice } from "../components/NotProvisionedNotice";

/**
 * Route guard for a Krewe Suite module. NOIT staff pass. A client sees the
 * module when it is provisioned for them, and otherwise the "not provisioned"
 * notice with a request button. Defense in depth only: each module's API
 * still refuses a caller it has not admitted.
 */
export function ModuleGate({ module, children }: { module: ModuleKey; children: ReactNode }) {
  const { isMspAdmin } = detectUserTenantContext();
  const { access, failed } = useModuleAccess();
  if (isMspAdmin) return <>{children}</>;
  if (failed) return <NotProvisionedNotice module={module} />;
  if (!access) return <Spinner label="Checking access" />;
  if (access.isMspAdmin || access.provisioned[module] !== false) return <>{children}</>;
  return <NotProvisionedNotice module={module} />;
}
