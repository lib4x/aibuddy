import type { Model } from "@zapvol/common";

export interface AdminModel extends Model {
  gatewayModelId: string;
  enabled: boolean;
  sortOrder: number;
}
