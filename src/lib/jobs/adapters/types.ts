import type { ApplicationMethod } from "@/types/database";

export interface DiscoveredJobInput {
  source: string;
  source_job_id: string;
  title: string;
  company: string;
  company_website?: string | null;
  company_logo?: string | null;
  description: string;
  requirements?: string[];
  location: string;
  country?: string | null;
  is_remote: boolean;
  salary?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string | null;
  job_type: string;
  experience?: string | null;
  application_url: string;
  application_method: ApplicationMethod;
  posted_at?: string | null;
  raw_metadata?: Record<string, unknown>;
}

export interface DiscoverySearchQuery {
  keywords: string[];
  dreamCompanies: string[];
  locations: string[];
  remoteOnly?: boolean;
  limit: number;
}

export interface AdapterResult {
  source: string;
  jobs: DiscoveredJobInput[];
  error?: string;
}

export interface JobSourceAdapter {
  sourceKey: string;
  displayName: string;
  search(query: DiscoverySearchQuery): Promise<AdapterResult>;
}
