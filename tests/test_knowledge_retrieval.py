from fastapi.testclient import TestClient

from backend.app.analytics.knowledge_service import retrieve_knowledge, saved_run_documents
from backend.app.main import app


def _client() -> TestClient:
    return TestClient(app)


def test_knowledge_query_retrieves_metric_definition_with_catalog_citation() -> None:
    response = _client().post(
        "/api/v1/analytics/knowledge/query",
        json={"question": "Como interpretar ACOS e ROAS e suas fórmulas?"},
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "grounded"
    assert result["retrieval_method"] == "bm25_catalog"
    assert result["sources"]
    source_ids = {source["source_id"] for source in result["sources"]}
    assert {"metric:acos", "metric:roas"}.issubset(source_ids)
    acos_source = next(source for source in result["sources"] if source["source_id"] == "metric:acos")
    assert acos_source["source_path"].startswith("metrics/metric_catalog.yml#")
    assert "ratio_of_sums" in acos_source["excerpt"]
    assert "não calcula" in result["answer"]


def test_knowledge_query_returns_insufficient_context_for_unknown_topic() -> None:
    response = _client().post(
        "/api/v1/analytics/knowledge/query",
        json={"question": "Como calcular o índice lunar de sazonalidade?"},
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "insufficient_context"
    assert result["sources"] == []
    assert "Não encontrei definição suficiente" in result["answer"]


def test_knowledge_query_rejects_empty_or_oversized_questions() -> None:
    too_short = _client().post("/api/v1/analytics/knowledge/query", json={"question": "  "})
    too_long = _client().post(
        "/api/v1/analytics/knowledge/query",
        json={"question": "x" * 501},
    )

    assert too_short.status_code == 422
    assert too_long.status_code == 422


def test_retrieval_covers_contracts_not_only_catalogs() -> None:
    result = retrieve_knowledge("Como o plano de verba por marca prova o ROAS pelo histórico semanal?", top_k=5)

    assert result["status"] == "grounded"
    contract_sources = [s for s in result["sources"] if s["source_id"].startswith("contract:brand_plan")]
    assert contract_sources
    assert contract_sources[0]["source_path"].startswith("docs/contracts/brand_plan.md#")


def test_saved_runs_enter_context_only_in_their_own_scope() -> None:
    runs = [
        {
            "run_id": "run-dez", "workspace_id": "ws_principal", "profile_id": "perfil_principal",
            "question": "Qual foi a conclusão sobre desperdício de orçamento em dezembro?",
            "answer": "Em dezembro predominou a perda por posição, não por orçamento; conclusões anteriores mantidas.",
        },
        {
            "run_id": "run-alheia", "workspace_id": "outro_ws", "profile_id": "perfil_principal",
            "question": "Qual foi a conclusão sobre desperdício de orçamento em dezembro?",
            "answer": "Texto de outro workspace que nunca pode ser recuperado aqui em dezembro.",
        },
        {
            "run_id": "run-sem-escopo",
            "question": "Qual foi a conclusão sobre desperdício de orçamento em dezembro?",
            "answer": "Execução sem workspace declarado também fica fora do corpus em dezembro.",
        },
    ]
    docs = saved_run_documents(runs, workspace_id="ws_principal", profile_id="perfil_principal")
    assert [d.source_id for d in docs] == ["analysis_run:run-dez"]

    result = retrieve_knowledge(
        "Qual foi a conclusão sobre desperdício de orçamento em dezembro anterior?", top_k=5, extra_documents=docs)
    assert result["status"] == "grounded"
    assert any(s["source_id"] == "analysis_run:run-dez" for s in result["sources"])
