// ============================================================================
// Resource — Person
// ============================================================================

export interface PersonWorkHistoryEntry {
  title?: string;
  location?: string;
  company?: { id?: string; name?: string };
  dates?: { from?: string; to?: string };
}

export interface ResourcePerson {
  id: string;
  userId: string;
  taskId: string | null;
  url: string;
  title: string;
  name: string | null;
  avatarUrl: string | null;
  location: string | null;
  summary: string | null;
  highlights: string[] | null;
  workHistory: PersonWorkHistoryEntry[] | null;
  source: string;
  sourceQuery: string;
  createdAt: number;
  updatedAt: number;
}

export interface CreateResourcePersonInput {
  url: string;
  title: string;
  name?: string;
  avatarUrl?: string;
  location?: string;
  summary?: string;
  highlights?: string[];
  workHistory?: PersonWorkHistoryEntry[];
  source: string;
  sourceQuery: string;
}

// ============================================================================
// Resource — Company
// ============================================================================

export interface CompanyHeadquarters {
  address?: string;
  city?: string;
  postalCode?: string;
  country?: string;
}

export interface CompanyFinancials {
  revenueAnnual?: number;
  fundingTotal?: number;
  fundingLatestRound?: {
    name?: string;
    date?: string;
    amount?: number;
  };
}

export interface ResourceCompany {
  id: string;
  userId: string;
  taskId: string | null;
  url: string;
  title: string;
  name: string | null;
  logoUrl: string | null;
  description: string | null;
  foundedYear: number | null;
  summary: string | null;
  highlights: string[] | null;
  workforce: number | null;
  headquarters: CompanyHeadquarters | null;
  financials: CompanyFinancials | null;
  webTrafficMonthly: number | null;
  source: string;
  sourceQuery: string;
  createdAt: number;
  updatedAt: number;
}

export interface CreateResourceCompanyInput {
  url: string;
  title: string;
  name?: string;
  logoUrl?: string;
  description?: string;
  foundedYear?: number;
  summary?: string;
  highlights?: string[];
  workforce?: number;
  headquarters?: CompanyHeadquarters;
  financials?: CompanyFinancials;
  webTrafficMonthly?: number;
  source: string;
  sourceQuery: string;
}
