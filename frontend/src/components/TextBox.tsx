import type { TextBlock } from "../types";

const STYLE: Record<string, string> = {
  info: "border-brand/30 bg-brand-soft text-ink",
  warn: "border-warn/30 bg-warn-soft text-ink",
  alto: "border-bad/30 bg-bad-soft text-ink",
  ok: "border-good/30 bg-good-soft text-ink",
};

export default function TextBox({ b }: { b: TextBlock }) {
  return (
    <div className={`rounded-lg border px-4 py-3 text-sm leading-relaxed ${STYLE[b.tone] ?? STYLE.info}`}>
      {b.title && <div className="mb-1 font-semibold">{b.title}</div>}
      {b.body}
    </div>
  );
}
