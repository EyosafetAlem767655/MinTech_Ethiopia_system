"use client";

import { useState } from "react";
import { focusNextOnEnter } from "@/components/submitor/api";

/** The monthly Production Hours sheet as a grid: one row per production line, "hours / days" per cell. */
export default function HoursField({
  kinds,
  lines,
  answers,
  onChange,
}: {
  kinds: { key: string; label: string }[];
  lines: number[];
  answers: Record<string, string | number>;
  onChange: (key: string, value: string) => void;
}) {
  const [extra, setExtra] = useState<number[]>([]);
  const all = [...new Set([...lines, ...extra])].sort((a, b) => a - b);
  return (
    <div className="space-y-2">
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full border-separate border-spacing-1 text-sm">
          <thead>
            <tr>
              <th className="text-left text-[10px] font-bold uppercase text-stone-400">Line</th>
              {kinds.map((k) => (
                <th key={k.key} className="whitespace-nowrap px-1 text-left text-[11px] font-bold text-clay-800">{k.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {all.map((line) => (
              <tr key={line}>
                <td className="pr-1 font-bold text-stone-700">{line}</td>
                {kinds.map((k) => {
                  const key = `ph:${line}:${k.key}`;
                  return (
                    <td key={k.key}>
                      <input
                        className="w-32 rounded-lg border border-stone-200 px-2 py-2 text-sm tabular-nums outline-none focus:border-clay-500"
                        placeholder="270:00 / 22.5"
                        value={answers[key] === undefined ? "" : String(answers[key])}
                        onChange={(e) => onChange(key, e.target.value)}
                        onKeyDown={focusNextOnEnter}
                        data-nav
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" onClick={() => setExtra((x) => [...x, Math.max(...all) + 1])} className="rounded-xl border border-clay-200 px-3 py-1.5 text-xs font-bold text-clay-800">
        ➕ መስመር · Add line
      </button>
    </div>
  );
}
