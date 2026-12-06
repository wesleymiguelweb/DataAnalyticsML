/**
 * Cliente HTTP tipado para o módulo de Ads por planilha.
 * Todas as respostas usam DecimalString — nunca converta para Number no cliente.
 */
import type {
  AdsImportResponse,
  AdDetailKPIs,
  CampaignTreeResponse,
  AdsFilterParams,
} from "../types/ads";

const BASE = import.meta.env.VITE_API_URL ?? "http://localhost:8000";
const PREFIX = `${BASE}/api/v1/ads-spreadsheet`;

async function _fetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, credentials: "include" });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.detail ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export async function importAds(
  file: File,
  workspaceId = "ws_principal",
  profileId = "loja_oficial",
  sheetName?: string
): Promise<AdsImportResponse> {
  const form = new FormData();
  form.append("file", file);
  form.append("workspace_id", workspaceId);
  form.append("profile_id", profileId);
  if (sheetName) form.append("sheet_name", sheetName);
  return _fetch<AdsImportResponse>(`${PREFIX}/import/ads`, {
    method: "POST",
    body: form,
  });
}

export async function importOrganic(
  file: File,
  workspaceId = "ws_principal",
  profileId = "loja_oficial",
  sheetName?: string
): Promise<AdsImportResponse> {
  const form = new FormData();
  form.append("file", file);
  form.append("workspace_id", workspaceId);
  form.append("profile_id", profileId);
  if (sheetName) form.append("sheet_name", sheetName);
  return _fetch<AdsImportResponse>(`${PREFIX}/import/organic`, {
    method: "POST",
    body: form,
  });
}

export async function fetchCampaigns(filters: Partial<AdsFilterParams>): Promise<CampaignTreeResponse> {
  const params = new URLSearchParams();
  if (filters.workspace_id) params.set("workspace_id", filters.workspace_id);
  if (filters.profile_id) params.set("profile_id", filters.profile_id);
  if (filters.period_start) params.set("period_start", filters.period_start);
  if (filters.period_end) params.set("period_end", filters.period_end);
  if (filters.currency) params.set("currency", filters.currency);
  return _fetch<CampaignTreeResponse>(`${PREFIX}/campaigns?${params}`);
}

export async function fetchAdDetail(
  listingId: string,
  filters: Partial<AdsFilterParams>
): Promise<AdDetailKPIs> {
  const params = new URLSearchParams();
  if (filters.workspace_id) params.set("workspace_id", filters.workspace_id);
  if (filters.profile_id) params.set("profile_id", filters.profile_id);
  if (filters.period_start) params.set("period_start", filters.period_start);
  if (filters.period_end) params.set("period_end", filters.period_end);
  return _fetch<AdDetailKPIs>(`${PREFIX}/ad-detail/${encodeURIComponent(listingId)}?${params}`);
}

export function adsTemplateUrl(): string {
  return `${PREFIX}/templates/ads`;
}

export function organicTemplateUrl(): string {
  return `${PREFIX}/templates/organic`;
}
