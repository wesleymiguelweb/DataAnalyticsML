"""Diário semanal de ajustes: append-only, escopo por workspace/perfil e semana ISO."""

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app

client = TestClient(app)


def _append(store: LocalStore, note: str, campaign: str | None = None) -> dict:
    return store.append_weekly_note(
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        week_start="2026-11-30",
        week_end="2026-12-06",
        campaign=campaign,
        note=note,
        author="local",
    )


def test_weekly_notes_are_append_only_and_scoped(tmp_path) -> None:
    store = LocalStore(tmp_path / "weekly.db")
    store.initialize()

    first = _append(store, "Subi o ROAS objetivo da campanha A.", "Campanha A")
    second = _append(store, "Pausei o anúncio com ACOS acima do teto.", "Campanha A")

    notes = store.list_weekly_notes(
        "ws_principal", "loja_oficial", week_start="2026-11-30"
    )
    assert [item["note"] for item in notes] == [second["note"], first["note"]]
    assert all(item["week_end"] == "2026-12-06" for item in notes)
    assert notes[0]["campaign"] == "Campanha A"
    assert notes[0]["author"] == "local"

    # Outra semana, outro perfil ou outro workspace não herdam a nota.
    assert (
        store.list_weekly_notes(
            "ws_principal", "loja_oficial", week_start="2026-12-07"
        )
        == []
    )
    assert store.list_weekly_notes("ws_principal", "outro_perfil") == []
    assert store.list_weekly_notes("ws_outro", "loja_oficial") == []


def test_weekly_notes_api_normalizes_the_week_and_validates(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = LocalStore(tmp_path / "weekly-api.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)

    params = {"workspace_id": "ws_principal", "profile_id": "loja_oficial"}
    created = client.post(
        "/api/v1/analytics/weekly-notes",
        params=params,
        json={
            "week_start": "2026-12-03",
            "campaign": "Campanha A",
            "note": "  Reduzi a verba em 20%.  ",
        },
    )
    assert created.status_code == 201
    body = created.json()
    assert body["week_start"] == "2026-11-30"
    assert body["week_end"] == "2026-12-06"
    assert body["note"] == "Reduzi a verba em 20%."
    assert body["campaign"] == "Campanha A"
    assert body["author"] == "local"

    client.post(
        "/api/v1/analytics/weekly-notes",
        params=params,
        json={"week_start": "2026-11-30", "note": "Ajustei o preço do kit."},
    )

    listed = client.get(
        "/api/v1/analytics/weekly-notes",
        params={**params, "week_start": "2026-12-04"},
    )
    assert listed.status_code == 200
    payload = listed.json()
    assert payload["week_start"] == "2026-11-30"
    assert payload["count"] == 2
    assert payload["notes"][0]["campaign"] is None
    assert payload["scope_note"].startswith("As notas registram")

    empty_week = client.get(
        "/api/v1/analytics/weekly-notes",
        params={**params, "week_start": "2026-12-07"},
    )
    assert empty_week.json()["count"] == 0

    blank = client.post(
        "/api/v1/analytics/weekly-notes",
        params=params,
        json={"week_start": "2026-11-30", "note": "   "},
    )
    assert blank.status_code == 422
    missing = client.post(
        "/api/v1/analytics/weekly-notes",
        params=params,
        json={"week_start": "2026-11-30"},
    )
    assert missing.status_code == 422


def test_weekly_notes_default_to_current_week(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = LocalStore(tmp_path / "weekly-default.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)

    response = client.get(
        "/api/v1/analytics/weekly-notes",
        params={"workspace_id": "ws_principal", "profile_id": "loja_oficial"},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["week_start"] <= payload["week_end"]
    assert payload["count"] == 0
    assert payload["notes"] == []
