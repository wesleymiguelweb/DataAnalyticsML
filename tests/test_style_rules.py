"""Regras de estilo do frontend (ADR 0022): cor só em token, nada abaixo de 12 px, CSS de tela em `@layer legacy`.

O primeiro teste vigia o código de verdade; os demais provam que cada regra consegue falhar (um detector que nunca
reprova não protege nada).
"""

from __future__ import annotations

from scripts import tailwind_progress as style


def rules(violations: list[style.Violation]) -> list[str]:
    return [v.rule for v in violations]


def test_the_source_tree_respects_the_style_rules() -> None:
    violations = style.collect_violations()
    assert not violations, "\n" + "\n".join(str(v) for v in violations[:40])


def test_r1_a_loose_color_in_screen_css_fails_but_tokens_and_comments_do_not() -> None:
    legacy = "@layer legacy { .a { color: #123456; } }"
    assert rules(style.css_violations("features/x/X.css", legacy)) == ["R1"]
    assert style.css_violations("design-system/tokens.css", ":root { --ds-x: #123456; }") == []
    assert style.css_violations("features/x/X.css", "@layer legacy { /* era #123456 */ .a { color: var(--ds-ink); } }") == []


def test_r1_r2_loose_color_and_rgba_in_a_screen_fail_but_the_chart_theme_may_hold_them() -> None:
    assert rules(style.ts_violations("features/x/X.tsx", "const c = { color: '#fff' }")) == ["R1"]
    assert rules(style.ts_violations("features/x/X.tsx", "const c = { color: 'rgba(0, 0, 0, .5)' }")) == ["R2"]
    assert style.ts_violations("lib/chartTheme.ts", "const c = '#ffffff'; const d = 'rgba(0,0,0,.5)'") == []
    # Entidade HTML e comentário não são cor.
    assert style.ts_violations("lib/format.ts", ".replaceAll(\"'\", '&#039;') // era #fff") == []


def test_r3_text_below_12px_fails_in_css_and_in_chart_options() -> None:
    assert rules(style.css_violations("features/x/X.css", "@layer legacy { .a { font-size: 11px; } }")) == ["R3"]
    assert rules(style.css_violations("features/x/X.css", "@layer legacy { .a { font-size: 0.7rem; } }")) == ["R3"]
    assert style.css_violations("features/x/X.css", "@layer legacy { .a { font-size: 12px; } .b { font-size: 0.75rem; } }") == []
    assert rules(style.ts_violations("features/x/X.tsx", "const o = { axisLabel: { fontSize: 11 } }")) == ["R3"]
    assert style.ts_violations("features/x/X.tsx", "const o = { axisLabel: { fontSize: 12 } }") == []


def test_r4_a_shadow_with_a_literal_color_fails_but_tokens_do_not() -> None:
    raw = "@layer legacy { .a { box-shadow: 0 1px 2px rgba(0, 0, 0, .1); } }"
    assert rules(style.css_violations("features/x/X.css", raw)) == ["R4"]
    ok = "@layer legacy { .a { box-shadow: var(--ds-shadow-1); } .b { box-shadow: none; } }"
    assert style.css_violations("features/x/X.css", ok) == []


def test_r5_screen_css_outside_the_legacy_layer_fails() -> None:
    assert rules(style.css_violations("features/x/X.css", ".a { color: var(--ds-ink); }")) == ["R5"]
    assert style.css_violations("features/x/X.css", "@layer legacy { .a { color: var(--ds-ink); } }") == []
    for exempt in style.LAYER_EXEMPT:
        assert "R5" not in rules(style.css_violations(exempt, ".a { color: var(--ds-ink); }"))


def test_line_numbers_survive_comment_stripping() -> None:
    css = "@layer legacy {\n  /* uma linha\n     de comentário */\n  .a { color: #123456; }\n}"
    [violation] = style.css_violations("features/x/X.css", css)
    assert (violation.rule, violation.line) == ("R1", 4)


def test_migration_report_counts_what_still_uses_legacy_classes() -> None:
    report = style.migration_report()
    assert report["legacy_css_files"] > 0 and report["components"] > 0
    assert report["components_with_legacy_classes"] + report["components_without_legacy_classes"] == report["components"]
    assert [item["legacy_uses"] for item in report["queue"]] == sorted((i["legacy_uses"] for i in report["queue"]), reverse=True)
