/**
 * Painel de detalhes de um anúncio (MLB) com todas as métricas:
 * Ads (ACOS, ROAS, CTR, CPC, CVR), Orgânico e Margem (DRE simplificada).
 */
import React from "react";
import type { AdDetailKPIs } from "../../types/ads";
import { KpiCard } from "../ui/KpiCard";
import { fmtBRL, coverageLabel, coverageColor } from "../../utils/formatters";

interface AdDetailPanelProps {
  detail: AdDetailKPIs;
  onClose: () => void;
}

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="mb-6">
    <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">{title}</h3>
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">{children}</div>
  </div>
);

export const AdDetailPanel: React.FC<AdDetailPanelProps> = ({ detail, onClose }) => {
  const listingTypeLabel = (t: string | null) =>
    t === "premium" ? "Premium" : t === "classico" ? "Clássico" : t ?? "—";

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-end" onClick={onClose}>
      <div
        className="w-full max-w-3xl h-full bg-white shadow-2xl overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 bg-white border-b px-6 py-4 flex items-start justify-between z-10">
          <div>
            <h2 className="font-bold text-lg text-gray-900 leading-tight">
              {detail.listing_title ?? detail.listing_id}
            </h2>
            <div className="flex items-center gap-2 mt-1 text-xs text-gray-500">
              <span className="font-mono bg-gray-100 px-1.5 py-0.5 rounded">{detail.listing_id}</span>
              {detail.sku && <span className="bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded">{detail.sku}</span>}
              <span className="bg-gray-100 px-1.5 py-0.5 rounded">{listingTypeLabel(detail.listing_type)}</span>
              {detail.campaign_name && (
                <span className="bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded">📢 {detail.campaign_name}</span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className={`text-xs font-medium ${coverageColor(detail.coverage_status)}`}>
              {coverageLabel(detail.coverage_status)}
            </span>
            <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-xl leading-none">×</button>
          </div>
        </div>

        <div className="px-6 py-4">
          {/* Cobertura */}
          {detail.coverage_detail && (
            <div className="mb-4 px-3 py-2 bg-yellow-50 border border-yellow-200 rounded-lg text-xs text-yellow-800">
              ⚠️ {detail.coverage_detail}
            </div>
          )}

          {/* Métricas de Ads */}
          <Section title="📢 Publicidade (Ads)">
            <KpiCard label="Gasto Ads" value={detail.ads_spend} format="brl" status={detail.ads_spend ? "complete_actual" : "unavailable"} />
            <KpiCard label="Receita Atribuída" value={detail.ads_attributed_revenue} format="brl" />
            <KpiCard label="ACOS" value={detail.acos_percent} format="pct" highlight={!!detail.acos_percent} />
            <KpiCard label="ROAS" value={detail.roas_multiple} format="multiple" />
            <KpiCard label="CTR" value={detail.ctr_percent} format="pct" subtitle="Cliques / Impressões" />
            <KpiCard label="CPC" value={detail.cpc} format="brl" subtitle="Custo por Clique" />
            <KpiCard label="Conversão Ads" value={detail.cvr_percent} format="pct" subtitle="Pedidos / Cliques" />
            <KpiCard label="Impressões Ads" value={detail.ads_impressions !== null ? String(detail.ads_impressions) : null} format="int" />
            <KpiCard label="Cliques Ads" value={detail.ads_clicks !== null ? String(detail.ads_clicks) : null} format="int" />
            <KpiCard label="Pedidos Ads" value={detail.ads_attributed_orders !== null ? String(detail.ads_attributed_orders) : null} format="int" />
          </Section>

          {/* Métricas orgânicas */}
          <Section title="🌿 Orgânico">
            <KpiCard label="Receita Orgânica" value={detail.organic_revenue} format="brl" />
            <KpiCard label="Pedidos Orgânicos" value={detail.organic_orders !== null ? String(detail.organic_orders) : null} format="int" />
            <KpiCard label="Impressões Orgânicas" value={detail.organic_impressions !== null ? String(detail.organic_impressions) : null} format="int" />
            <KpiCard label="Cliques Orgânicos" value={detail.organic_clicks !== null ? String(detail.organic_clicks) : null} format="int" />
          </Section>

          {/* DRE Simplificada */}
          <Section title="💰 Encargos e Rentabilidade">
            <KpiCard label="COGS (Custo Produto)" value={detail.cogs} format="brl" />
            <KpiCard label="Tarifa ML" value={detail.sale_fee} format="brl" />
            <KpiCard label="Frete Vendedor" value={detail.seller_shipping} format="brl" />
            <KpiCard label="Embalagem" value={detail.packaging} format="brl" />
            <KpiCard label="Impostos" value={detail.taxes} format="brl" />
            <KpiCard label="Cancelamentos" value={detail.cancellations} format="brl" />
            <KpiCard label="Devoluções" value={detail.returns} format="brl" />
          </Section>

          {/* Indicadores de Rentabilidade */}
          <div className="mb-6">
            <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">📊 Indicadores de Rentabilidade</h3>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <KpiCard
                label="Margem de Contribuição"
                value={detail.contribution_margin}
                format="brl"
                highlight
                status={detail.coverage_status}
              />
              <KpiCard
                label="Margem %"
                value={detail.contribution_margin_pct}
                format="pct"
                highlight
              />
              <KpiCard
                label="TACOS"
                value={detail.tacos_percent}
                format="pct"
                subtitle="Gasto Ads / Receita Orgânica Total"
              />
              <KpiCard
                label="Break-Even ACOS"
                value={detail.break_even_acos}
                format="pct"
                subtitle="Margem / Receita Atribuída"
              />
            </div>
          </div>

          {/* Waterfall Visual Simplificado */}
          {detail.organic_revenue && detail.cogs && (
            <div className="mb-6">
              <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">📉 Decomposição da Receita</h3>
              <WaterfallSimple detail={detail} />
            </div>
          )}

          {/* Rodapé */}
          <div className="mt-4 pt-4 border-t text-xs text-gray-400">
            Período: {detail.period_start ?? "—"} a {detail.period_end ?? "—"} · Moeda: {detail.currency}
          </div>
        </div>
      </div>
    </div>
  );
};

/** Waterfall simples como barras de progresso sobrepostas */
const WaterfallSimple: React.FC<{ detail: AdDetailKPIs }> = ({ detail }) => {
  const toNum = (v: string | null | undefined) => (v ? parseFloat(v) : 0);
  const revenue = toNum(detail.organic_revenue) + toNum(detail.ads_attributed_revenue);
  if (revenue <= 0) return null;
  const pct = (v: number) => Math.min(100, Math.max(0, (v / revenue) * 100));

  const steps = [
    { label: "Receita Total", value: revenue, color: "bg-blue-500" },
    { label: "− COGS", value: toNum(detail.cogs), color: "bg-red-400" },
    { label: "− Tarifa ML", value: toNum(detail.sale_fee), color: "bg-orange-400" },
    { label: "− Frete Vendedor", value: toNum(detail.seller_shipping), color: "bg-yellow-400" },
    { label: "− Impostos", value: toNum(detail.taxes), color: "bg-purple-400" },
    { label: "− Gasto Ads", value: toNum(detail.ads_spend), color: "bg-pink-400" },
  ];

  return (
    <div className="space-y-2">
      {steps.map((step) => (
        <div key={step.label} className="flex items-center gap-3 text-xs">
          <span className="w-32 text-right text-gray-600 shrink-0">{step.label}</span>
          <div className="flex-1 bg-gray-100 rounded-full h-4 overflow-hidden">
            <div
              className={`h-4 rounded-full ${step.color}`}
              style={{ width: `${pct(step.value)}%` }}
            />
          </div>
          <span className="w-20 text-right font-mono text-gray-700">
            {fmtBRL(String(step.value.toFixed(2)))}
          </span>
        </div>
      ))}
    </div>
  );
};
