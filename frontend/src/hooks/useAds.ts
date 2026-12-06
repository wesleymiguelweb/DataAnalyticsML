/**
 * Hook centralizado para dados de Ads (campanhas + drill-down por anúncio).
 * Usa fetch nativo com cache simples via useRef para evitar requisições duplicadas.
 */
import { useState, useCallback, useRef } from "react";
import { fetchCampaigns, fetchAdDetail } from "../api/adsClient";
import type { CampaignTreeResponse, AdDetailKPIs, AdsFilterParams } from "../types/ads";

export interface UseAdsState {
  campaigns: CampaignTreeResponse | null;
  adDetail: AdDetailKPIs | null;
  loading: boolean;
  error: string | null;
  loadCampaigns: (filters: Partial<AdsFilterParams>) => Promise<void>;
  loadAdDetail: (listingId: string, filters: Partial<AdsFilterParams>) => Promise<void>;
  clearDetail: () => void;
}

export function useAds(): UseAdsState {
  const [campaigns, setCampaigns] = useState<CampaignTreeResponse | null>(null);
  const [adDetail, setAdDetail] = useState<AdDetailKPIs | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadCampaigns = useCallback(async (filters: Partial<AdsFilterParams>) => {
    if (abortRef.current) abortRef.current.abort();
    abortRef.current = new AbortController();
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCampaigns(filters);
      setCampaigns(data);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError((err as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAdDetail = useCallback(
    async (listingId: string, filters: Partial<AdsFilterParams>) => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchAdDetail(listingId, filters);
        setAdDetail(data);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const clearDetail = useCallback(() => setAdDetail(null), []);

  return { campaigns, adDetail, loading, error, loadCampaigns, loadAdDetail, clearDetail };
}
