from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest

from backend.app.intelligence.contracts import AskRequest
from backend.app.intelligence.memory import MemoryStore
from backend.app.intelligence.react import detect_intent, run_agent
from backend.app.intelligence.tools import (
    ToolArgumentError,
    ToolContext,
    build_registry,
)


class MemoryDataStore:
    def __init__(
        self,
        orders: list[dict[str, Any]] | None = None,
        ads: list[dict[str, Any]] | None = None,
    ) -> None:
        self.orders = orders or []
        self.ads = ads or []

    def list_order_facts_for_analysis(
        self,
        workspace_id: str,
        *,
        dataset_type: str = "order_items",
        profile_id: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        limit: int = 50_000,
    ) -> list[dict[str, Any]]:
        return self.orders[:limit]

    def list_ads_metrics(
        self,
        *,
        workspace_id: str | None = None,
        profile_id: str | None = None,
        start_date: str | None = None,
        end_date: str | None = None,
    ) -> list[dict[str, Any]]:
        return list(self.ads)

    def data_fingerprint(self) -> str:
        return "test-fixture"


def _orders() -> list[dict[str, Any]]:
    return [
        {
            "payload": {
                "order_date": "2026-11-01",
                "line_amount": "100.00",
                "order_status": "paid",
                "listing_id": "MLB1",
                "currency": "BRL",
            }
        },
        {
            "payload": {
                "order_date": "2026-11-08",
                "line_amount": "140.00",
                "order_status": "paid",
                "listing_id": "MLB1",
                "currency": "BRL",
            }
        },
    ]


def _history_orders(days: int = 45) -> list[dict[str, Any]]:
    start = date(2026, 9, 1)
    rows: list[dict[str, Any]] = []
    for offset in range(days):
        rows.append(
            {
                "payload": {
                    "order_date": (start + timedelta(days=offset)).isoformat(),
                    "line_amount": "100.00",
                    "quantity": 2,
                    "order_status": "paid",
                    "listing_id": "MLB1",
                    "currency": "BRL",
                }
            }
        )
    return rows


def _ads() -> list[dict[str, Any]]:
    return [
        {
            "date": "2026-11-01",
            "ad_id": "MLB1",
            "metric_grain": "ad",
            "spend": "10.00",
            "attributed_revenue": "50.00",
            "impressions": 1000,
            "clicks": 20,
            "attributed_orders": 2,
            "currency": "BRL",
            "campaign_id": "C1",
        },
        {
            "date": "2026-11-08",
            "ad_id": "MLB1",
            "metric_grain": "ad",
            "spend": "12.00",
            "attributed_revenue": "60.00",
            "impressions": 1100,
            "clicks": 22,
            "attributed_orders": 2,
            "currency": "BRL",
            "campaign_id": "C1",
        },
    ]


def test_definition_uses_catalog_and_does_not_calculate() -> None:
    answer = run_agent(
        AskRequest(question="O que é ACOS?", workspace_id="ws_a", profile_id="p1"),
        store=MemoryDataStore(),
    )

    assert answer.status == "ok"
    assert answer.coverage == "not_applicable"
    tools = [item.tool for item in answer.evidence]
    assert "metric_definition" in tools
    assert "knowledge_search" in tools
    definition = next(item for item in answer.evidence if item.tool == "metric_definition")
    assert definition.data["metric_id"] == "acos"
    assert definition.data["unit"] == "percent"
    assert "ACOS" in answer.answer or "acos" in answer.answer
    assert "Previsão" not in answer.answer


def test_overview_uses_processed_facts_and_decimal_strings() -> None:
    answer = run_agent(
        AskRequest(question="Como estão as vendas e o Ads no período?", workspace_id="ws_a", profile_id="p1"),
        store=MemoryDataStore(orders=_orders(), ads=_ads()),
    )

    assert answer.status in {"ok", "partial"}
    cockpit = next(item for item in answer.evidence if item.tool == "cockpit_summary")
    assert cockpit.data["kpis"]["spend"] == "22.00"
    assert cockpit.data["kpis"]["attributed_revenue"] == "110.00"
    assert isinstance(cockpit.data["kpis"]["spend"], str)
    assert "22.00" in answer.answer
    assert "110.00" in answer.answer
    assert answer.coverage in {"partial_actual", "complete_actual"}


def test_empty_data_is_unavailable_and_never_zero() -> None:
    answer = run_agent(
        AskRequest(question="Resumo do negócio", workspace_id="ws_a", profile_id="p1"),
        store=MemoryDataStore(),
    )

    assert answer.status == "unavailable"
    assert answer.coverage == "unavailable"
    assert "Não há fatos" in answer.answer
    assert "zero" in answer.answer.lower()
    assert "0.00" not in answer.answer


def test_ads_without_costs_is_indeterminate_not_loss() -> None:
    answer = run_agent(
        AskRequest(
            question="Quais anúncios estão em prejuízo?",
            workspace_id="ws_a",
            profile_id="p1",
            role="diagnostico_ads",
        ),
        store=MemoryDataStore(orders=_orders(), ads=_ads()),
    )

    profit = next(item for item in answer.evidence if item.tool == "ads_profitability")
    assert profit.data["counts"]["indeterminate"] == 1
    assert profit.data["counts"]["loss"] == 0
    assert "indeterminado" in answer.answer
    assert "1 em prejuízo" not in answer.answer


def test_role_allowlist_prevents_forecast_for_quality_role() -> None:
    answer = run_agent(
        AskRequest(
            question="Previsão de vendas para 7 dias",
            workspace_id="ws_a",
            profile_id="p1",
            role="qualidade_dados",
        ),
        store=MemoryDataStore(orders=_orders(), ads=_ads()),
    )

    tools = [item.tool for item in answer.evidence]
    assert "forecast" not in tools
    assert all(item.tool in {"data_coverage", "knowledge_search", "metric_definition"} for item in answer.evidence)
    assert "não pode executar previsão" in answer.answer


def test_forecast_role_returns_model_and_uncertainty() -> None:
    answer = run_agent(
        AskRequest(
            question="Previsão de vendas para 7 dias",
            workspace_id="ws_a",
            profile_id="p1",
            role="previsao",
        ),
        store=MemoryDataStore(orders=_history_orders(60), ads=_ads()),
    )

    tools = [item.tool for item in answer.evidence]
    assert "forecast" in tools
    forecast = next(item for item in answer.evidence if item.tool == "forecast")
    assert forecast.data["model"]["label"]
    assert "incerteza" in answer.answer.lower() or "não é garantia" in answer.answer.lower()


def test_forecast_without_history_is_unavailable() -> None:
    answer = run_agent(
        AskRequest(
            question="Previsão de vendas para 7 dias",
            workspace_id="ws_a",
            profile_id="p1",
            role="previsao",
        ),
        store=MemoryDataStore(orders=_orders(), ads=_ads()),
    )

    forecast = next(item for item in answer.evidence if item.tool == "forecast")
    assert forecast.status == "unavailable"
    assert "dias observados" in answer.answer.lower()
    assert forecast.data["status"] == "insufficient_history"


def test_memory_is_append_only_and_workspace_scoped(tmp_path) -> None:
    memory = MemoryStore(tmp_path)
    first = run_agent(
        AskRequest(question="Resumo do negócio", workspace_id="ws_a", profile_id="p1"),
        store=MemoryDataStore(orders=_orders(), ads=_ads()),
        memory=memory,
    )
    second = run_agent(
        AskRequest(question="Resumo do negócio", workspace_id="ws_a", profile_id="p1"),
        store=MemoryDataStore(orders=_orders(), ads=_ads()),
        memory=memory,
    )
    other = run_agent(
        AskRequest(question="Resumo do negócio", workspace_id="ws_b", profile_id="p1"),
        store=MemoryDataStore(orders=_orders(), ads=_ads()),
        memory=memory,
    )

    assert first.memory_ref and second.memory_ref and other.memory_ref
    events = (tmp_path / "ws_a" / "p1" / "events.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(events) == 2
    recalled_a = memory.recall(workspace_id="ws_a", profile_id="p1", query="resumo")
    recalled_b = memory.recall(workspace_id="ws_b", profile_id="p1", query="resumo")
    assert {item["run_id"] for item in recalled_a} == {first.run_id, second.run_id}
    assert [item["run_id"] for item in recalled_b] == [other.run_id]
    assert (tmp_path / "ws_a" / "p1" / "runs" / f"{first.run_id}.md").exists()


def test_memory_rejects_path_traversal(tmp_path) -> None:
    memory = MemoryStore(tmp_path)
    with pytest.raises(ValueError):
        memory.append(
            run_id="run1",
            workspace_id="../fora",
            profile_id="p1",
            question="q",
            answer="a",
            role="analista",
            status="ok",
            coverage="partial_actual",
            evidence_tools=[],
            evidence_ids=[],
        )


def test_tool_argument_allowlist_rejects_sql() -> None:
    registry = build_registry()
    context = ToolContext(
        store=MemoryDataStore(orders=_orders(), ads=_ads()),
        workspace_id="ws_a",
        profile_id="p1",
    )
    with pytest.raises(ToolArgumentError):
        registry["cockpit_summary"].handler(context, {"sql": "select * from orders"})


def test_intent_detection_is_explicit() -> None:
    assert detect_intent("O que é TACOS?") == "definition"
    assert detect_intent("Qual a cobertura dos dados?") == "coverage"
    assert detect_intent("Previsão de receita para 10 dias") == "forecast"
    assert detect_intent("Por que o ACOS subiu?") == "ads"
    assert detect_intent("Resumo do período") == "overview"


def test_api_exposes_skills_route() -> None:
    from fastapi.testclient import TestClient

    from backend.app.main import app

    response = TestClient(app).get("/api/v1/intelligence/skills")
    assert response.status_code == 200
    skill_ids = {item["skill_id"] for item in response.json()["skills"]}
    assert skill_ids == {"ads_diagnosis", "cockpit_review", "data_quality", "forecast_review"}
