import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { backupsRouter } from "./admin.backups.js";
import { integrationsRouter, settingsRouter } from "./admin.integrations.js";
import { mailerRouter } from "./admin.mailer.js";
import { overview } from "./admin.overview.js";
import { reports, reportsSchema } from "./admin.reports.js";
import { rolesRouter } from "./admin.roles.js";
import { securityRouter } from "./admin.security.js";
import { staffRouter } from "./admin.staff.js";

const dashboardRouter = Router();
dashboardRouter.use(authenticate, authorize("SYSTEM_ADMIN"));
dashboardRouter.get("/overview", overview);
dashboardRouter.get("/reports", validate(reportsSchema), reports);

/**
 * System administration, mounted under /api/admin. Each router guards itself;
 * staff and mail are shared with Administration.
 */
export const adminMounts = [
  ["/admin/staff", staffRouter],
  ["/admin/mail", mailerRouter],
  ["/admin/security", securityRouter],
  ["/admin/roles", rolesRouter],
  ["/admin/settings", settingsRouter],
  ["/admin/integrations", integrationsRouter],
  ["/admin/backups", backupsRouter],
  ["/admin", dashboardRouter],
] as const satisfies ReadonlyArray<readonly [string, Router]>;
