import type { Model } from "@aibuddy/common";

export interface AdminModel extends Model {
  gatewayModelId: string;
  enabled: boolean;
  sortOrder: number;
}
