"use client";

import { focusNextOnEnter } from "@/components/submitor/api";

interface Row { id: string; label: string; value: string; numeric: boolean }
interface Section { title: string; rows: Row[] }

/**
 * A bot template as a table. Sections that list the same names one after the
 * other (production's Production / Stock / Delivered, or the same bag kinds per
 * company) are laid side by side as columns, so a product is one row with one
 * box per section — what a person would draw on paper.
 */
export default function TableField({
  sections,
  cells,
  onCell,
}: {
  sections: Section[];
  cells: Record<string, string>;
  onCell: (rowId: string, value: string) => void;
}) {
  const groups = groupSections(sections);
  return (
    <div className="space-y-4">
      {groups.map((g, gi) =>
        g.kind === "matrix" ? (
          <Matrix key={gi} sections={g.sections} cells={cells} onCell={onCell} />
        ) : (
          <List key={gi} section={g.sections[0]} cells={cells} onCell={onCell} />
        )
      )}
    </div>
  );
}

type Group = { kind: "matrix" | "list"; sections: Section[] };

const sameRows = (a: Section, b: Section) =>
  a.rows.length > 1 && a.rows.length === b.rows.length && a.rows.every((r, i) => r.label === b.rows[i].label);

function groupSections(sections: Section[]): Group[] {
  const out: Group[] = [];
  let i = 0;
  // A heading-only section (e.g. "PP Bag count") just titles what follows.
  let pendingTitle = "";
  while (i < sections.length) {
    const s = sections[i];
    if (s.rows.length === 0) {
      pendingTitle = s.title;
      i++;
      continue;
    }
    let j = i + 1;
    while (j < sections.length && sameRows(s, sections[j])) j++;
    const run = sections.slice(i, j);
    const titled = pendingTitle && run.length > 0 ? run : run;
    if (pendingTitle) {
      out.push({ kind: "list", sections: [{ title: pendingTitle, rows: [] }] });
      pendingTitle = "";
    }
    out.push({ kind: run.length > 1 ? "matrix" : "list", sections: titled });
    i = j;
  }
  return out;
}

const cellClass =
  "w-full min-w-[4.5rem] rounded-lg border border-stone-200 bg-white px-2 py-2 text-right text-base tabular-nums outline-none focus:border-clay-500 focus:ring-2 focus:ring-clay-100";

function valueOf(row: Row, cells: Record<string, string>) {
  return cells[row.id] !== undefined ? cells[row.id] : row.value;
}

function total(rows: Row[], cells: Record<string, string>): number | null {
  let sum = 0;
  let any = false;
  for (const r of rows) {
    if (!r.numeric) continue;
    const n = Number(String(valueOf(r, cells)).replace(/,/g, ""));
    if (String(valueOf(r, cells)).trim() !== "" && isFinite(n)) {
      sum += n;
      any = true;
    }
  }
  return any ? Math.round(sum * 1000) / 1000 : null;
}

function List({ section, cells, onCell }: { section: Section; cells: Record<string, string>; onCell: (id: string, v: string) => void }) {
  if (section.rows.length === 0) {
    return <p className="pt-1 text-xs font-bold uppercase tracking-widest text-clay-800">{section.title}</p>;
  }
  const t = total(section.rows, cells);
  return (
    <div>
      {section.title && <p className="mb-1.5 text-xs font-bold uppercase tracking-widest text-clay-800">{section.title}</p>}
      <div className="divide-y divide-stone-100 rounded-xl border border-stone-100">
        {section.rows.map((r) => (
          <label key={r.id} className="flex items-center gap-3 px-3 py-1.5">
            <span className="min-w-0 flex-1 text-sm text-stone-700">{r.label}</span>
            <input
              className={`${cellClass} max-w-[9rem]`}
              inputMode={r.numeric ? "decimal" : "text"}
              enterKeyHint="next"
              value={valueOf(r, cells)}
              onChange={(e) => onCell(r.id, e.target.value)}
              onKeyDown={focusNextOnEnter}
              data-nav
            />
          </label>
        ))}
      </div>
      {t !== null && section.rows.length > 2 && (
        <p className="mt-1 text-right text-xs font-bold text-stone-500">ድምር · Total: {t.toLocaleString()}</p>
      )}
    </div>
  );
}

function Matrix({ sections, cells, onCell }: { sections: Section[]; cells: Record<string, string>; onCell: (id: string, v: string) => void }) {
  const labels = sections[0].rows.map((r) => r.label);
  return (
    <div className="-mx-1 overflow-x-auto">
      <table className="w-full border-separate border-spacing-x-1 border-spacing-y-1 text-sm">
        <thead>
          <tr>
            <th className="sticky left-0 bg-white text-left text-[10px] font-bold uppercase tracking-widest text-stone-400"></th>
            {sections.map((s, i) => (
              <th key={i} className="px-1 text-right text-[11px] font-bold text-clay-800">{s.title}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {labels.map((label, ri) => (
            <tr key={ri}>
              <td className="sticky left-0 whitespace-nowrap bg-white pr-2 text-stone-700">{label}</td>
              {sections.map((s, si) => {
                const r = s.rows[ri];
                return (
                  <td key={si}>
                    <input
                      className={cellClass}
                      inputMode={r.numeric ? "decimal" : "text"}
                      enterKeyHint="next"
                      value={valueOf(r, cells)}
                      onChange={(e) => onCell(r.id, e.target.value)}
                      onKeyDown={focusNextOnEnter}
                      aria-label={`${label} · ${s.title}`}
                      data-nav
                    />
                  </td>
                );
              })}
            </tr>
          ))}
          <tr>
            <td className="sticky left-0 bg-white pr-2 text-xs font-bold text-stone-500">ድምር · Total</td>
            {sections.map((s, si) => {
              const t = total(s.rows, cells);
              return (
                <td key={si} className="px-2 text-right text-xs font-bold tabular-nums text-stone-600">
                  {t === null ? "—" : t.toLocaleString()}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
