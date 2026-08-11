/**
 * Resource Repository — persists search results (people & companies).
 *
 * Upserts by (userId, url) so the same resource is never duplicated.
 */

import type {
  CreateResourceCompanyInput,
  CreateResourcePersonInput,
  ResourceCompany,
  ResourcePerson,
} from "@aibuddy/common";

export interface ResourceRepository {
  // -- Person --
  upsertPerson(userId: string, taskId: string | null, data: CreateResourcePersonInput): Promise<ResourcePerson>;
  upsertPersonBatch(
    userId: string,
    taskId: string | null,
    data: CreateResourcePersonInput[],
  ): Promise<ResourcePerson[]>;

  // -- Company --
  upsertCompany(userId: string, taskId: string | null, data: CreateResourceCompanyInput): Promise<ResourceCompany>;
  upsertCompanyBatch(
    userId: string,
    taskId: string | null,
    data: CreateResourceCompanyInput[],
  ): Promise<ResourceCompany[]>;
}
