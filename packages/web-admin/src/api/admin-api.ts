import { createRequest } from "@aibuddy/app/api/request";

import { createAdminModule } from "./admin";
import { createRbacModule } from "./rbac";

/**
 * Build the web-only admin + rbac API clients over app's request infra. web injects
 * the result into the app service bag at bootstrap; desktop never calls this (no
 * admin surface), which is what keeps the admin API implementations out of desktop.
 */
export function createAdminApiClient(baseURL = "") {
  const request = createRequest(baseURL);
  return {
    admin: createAdminModule(request),
    rbac: createRbacModule(request),
  };
}
