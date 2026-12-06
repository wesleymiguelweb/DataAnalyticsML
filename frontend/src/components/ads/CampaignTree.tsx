/**
 * Árvore de campanhas → grupos → anúncios com KPIs em linha.
 * Expandível por nível. Clique em um anúncio abre o AdDetailPanel.
 */
import React, { useState } from "react";
import type { CampaignTreeNode, AdGroupNode, AdNode } from "../../types/ads";
import { fmtBRL, fmtPct, acosColor } from "../../utils/formatters";

interface CampaignTreeProps {
  campaigns: CampaignTreeNode[];
  onSelectAd: (listingId: string) => void;
}

const AdRow: React.FC<{ ad: AdNode; onSelect: () => void }> = ({ ad, onSelect }) => (
  <tr
    className="hover:bg-indigo-50 cursor-pointer transition-colors"
    onClick={onSelect}
  >
    <td className="pl-16 py-2 pr-3 text-sm text-gray-700 max-w-xs truncate">
      <span className="inline-flex items-center gap-1.5">
        <span className="text-gray-400 text-xs">📌</span>
        {ad.listing_title ?? ad.listing_id ?? ad.ad_id ?? "—"}
      </span>
    </td>
    <td className="py-2 px-3 text-xs font-mono text-gray-500">{ad.sku ?? "—"}</td>
    <td className="py-2 px-3 text-xs">
      <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${
        ad.listing_type === "premium" ? "bg-purple-100 text-purple-700" : "bg-gray-100 text-gray-600"
      }`}>
        {ad.listing_type ?? "—"}
      </span>
    </td>
    <td className="py-2 px-3 text-sm text-right font-mono">{fmtBRL(ad.spend)}</td>
    <td className="py-2 px-3 text-sm text-right font-mono">{fmtBRL(ad.attributed_revenue)}</td>
    <td className={`py-2 px-3 text-sm text-right font-mono font-semibold ${acosColor(ad.acos_percent)}`}>
      {fmtPct(ad.acos_percent)}
    </td>
    <td className="py-2 px-3 text-center">
      <button className="text-xs text-indigo-600 hover:underline">Ver detalhes →</button>
    </td>
  </tr>
);

const GroupRow: React.FC<{ group: AdGroupNode; onSelectAd: (id: string) => void }> = ({
  group,
  onSelectAd,
}) => {
  const [expanded, setExpanded] = useState(true);
  return (
    <>
      <tr
        className="bg-gray-50 hover:bg-gray-100 cursor-pointer select-none"
        onClick={() => setExpanded((e) => !e)}
      >
        <td className="pl-8 py-2 pr-3 text-sm font-medium text-gray-700" colSpan={2}>
          <span className="inline-flex items-center gap-2">
            <span className="text-gray-400">{expanded ? "▾" : "▸"}</span>
            {group.group_name ?? group.group_id ?? "Sem grupo"}
            <span className="text-xs text-gray-400">({group.ad_count} anúncios)</span>
          </span>
        </td>
        <td className="py-2 px-3" />
        <td className="py-2 px-3 text-sm text-right font-mono">{fmtBRL(group.spend)}</td>
        <td className="py-2 px-3 text-sm text-right font-mono">{fmtBRL(group.attributed_revenue)}</td>
        <td className={`py-2 px-3 text-sm text-right font-mono font-semibold ${acosColor(group.acos_percent)}`}>
          {fmtPct(group.acos_percent)}
        </td>
        <td />
      </tr>
      {expanded &&
        group.ads.map((ad, i) => (
          <AdRow
            key={ad.listing_id ?? ad.ad_id ?? i}
            ad={ad}
            onSelect={() => {
              const id = ad.listing_id ?? ad.ad_id;
              if (id) onSelectAd(id);
            }}
          />
        ))}
    </>
  );
};

const CampaignRow: React.FC<{ campaign: CampaignTreeNode; onSelectAd: (id: string) => void }> = ({
  campaign,
  onSelectAd,
}) => {
  const [expanded, setExpanded] = useState(true);
  return (
    <>
      <tr
        className="bg-indigo-50 hover:bg-indigo-100 cursor-pointer select-none"
        onClick={() => setExpanded((e) => !e)}
      >
        <td className="pl-4 py-3 pr-3 font-semibold text-indigo-900" colSpan={2}>
          <span className="inline-flex items-center gap-2">
            <span className="text-indigo-400">{expanded ? "▾" : "▸"}</span>
            📢 {campaign.campaign_name ?? campaign.campaign_id ?? "Sem campanha"}
            <span className="text-xs text-indigo-400 font-normal">({campaign.group_count} grupos)</span>
          </span>
        </td>
        <td className="py-3 px-3" />
        <td className="py-3 px-3 text-sm text-right font-mono font-semibold text-indigo-800">
          {fmtBRL(campaign.spend)}
        </td>
        <td className="py-3 px-3 text-sm text-right font-mono text-indigo-800">
          {fmtBRL(campaign.attributed_revenue)}
        </td>
        <td className={`py-3 px-3 text-sm text-right font-mono font-bold ${acosColor(campaign.acos_percent)}`}>
          {fmtPct(campaign.acos_percent)}
        </td>
        <td />
      </tr>
      {expanded &&
        campaign.groups.map((group, i) => (
          <GroupRow
            key={group.group_id ?? i}
            group={group}
            onSelectAd={onSelectAd}
          />
        ))}
    </>
  );
};

const TABLE_HEADERS = [
  { label: "Anúncio / Campanha", className: "text-left pl-4 w-64" },
  { label: "SKU", className: "text-left" },
  { label: "Tipo", className: "text-left" },
  { label: "Gasto", className: "text-right" },
  { label: "Receita Atribuída", className: "text-right" },
  { label: "ACOS", className: "text-right" },
  { label: "", className: "" },
];

export const CampaignTree: React.FC<CampaignTreeProps> = ({ campaigns, onSelectAd }) => {
  if (!campaigns || campaigns.length === 0) {
    return (
      <div className="text-center py-16 text-gray-400">
        <p className="text-4xl mb-3">📂</p>
        <p className="text-sm">Nenhuma campanha encontrada.</p>
        <p className="text-xs mt-1">Importe um arquivo de Ads para começar.</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 shadow-sm">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="bg-gray-50 border-b border-gray-200">
            {TABLE_HEADERS.map((h, i) => (
              <th key={i} className={`py-2.5 px-3 text-xs font-semibold text-gray-500 uppercase tracking-wide ${h.className}`}>
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {campaigns.map((campaign, i) => (
            <CampaignRow
              key={campaign.campaign_id ?? i}
              campaign={campaign}
              onSelectAd={onSelectAd}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
};
