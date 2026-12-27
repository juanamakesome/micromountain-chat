"use client";

import { Plus, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { parseCsv, serializeCsv } from "@/lib/csv";
import { useTheme } from "./ThemeProvider";

function colLetter(idx: number): string {
  let n = idx;
  let out = "";
  while (n >= 0) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function SpreadsheetEditor({
  value,
  onChange,
  readOnly = false,
}: {
  value: string;
  onChange: (nextCsv: string) => void;
  readOnly?: boolean;
}) {
  const { isRosey } = useTheme();

  const rows = useMemo(() => {
    const parsed = parseCsv(value);
    if (parsed.length === 0) {
      return [
        ["Column A", "Column B", "Column C"],
        ["", "", ""],
        ["", "", ""],
      ];
    }
    return parsed;
  }, [value]);

  const colCount = rows[0]?.length || 1;

  const updateCell = (rIdx: number, cIdx: number, nextVal: string) => {
    if (readOnly) return;
    const next = rows.map((r, ri) =>
      ri === rIdx ? r.map((c, ci) => (ci === cIdx ? nextVal : c)) : r
    );
    onChange(serializeCsv(next));
  };

  const addRow = () => {
    if (readOnly) return;
    const next = [...rows, Array<string>(colCount).fill("")];
    onChange(serializeCsv(next));
  };

  const deleteRow = (rIdx: number) => {
    if (readOnly || rows.length <= 1) return;
    const next = rows.filter((_, i) => i !== rIdx);
    onChange(serializeCsv(next));
  };

  const addColumn = () => {
    if (readOnly) return;
    const next = rows.map((r, ri) => [
      ...r,
      ri === 0 ? `Column ${colLetter(colCount)}` : "",
    ]);
    onChange(serializeCsv(next));
  };

  const deleteColumn = (cIdx: number) => {
    if (readOnly || colCount <= 1) return;
    const next = rows.map((r) => r.filter((_, ci) => ci !== cIdx));
    onChange(serializeCsv(next));
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-cab-edge/80 bg-cab/60 px-3 py-1.5">
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-ink hover:border-alpine/60 hover:text-alpine"
          >
            <Plus className="h-3 w-3" />
            Row
          </button>
          <button
            type="button"
            onClick={addColumn}
            className="inline-flex items-center gap-1 rounded-md border border-cab-edge bg-lcd px-2 py-1 font-mono text-[11px] text-ink hover:border-alpine/60 hover:text-alpine"
          >
            <Plus className="h-3 w-3" />
            Column
          </button>
          <span className="ml-auto font-mono text-[10px] text-muted">
            {rows.length} {rows.length === 1 ? "row" : "rows"} · {colCount}{" "}
            {colCount === 1 ? "col" : "cols"}
          </span>
        </div>
      )}

      <div className="flex-1 overflow-auto bg-lcd/60">
        <table className="w-max min-w-full border-collapse text-xs">
          <thead>
            <tr
              className={
                isRosey
                  ? "sticky top-0 z-10 bg-[#f6e6ea] text-[#5e4450]"
                  : "sticky top-0 z-10 bg-cab text-muted"
              }
            >
              <th className="w-10 border-b border-r border-cab-edge px-2 py-1.5 text-center font-mono text-[10px]">
                #
              </th>
              {Array.from({ length: colCount }).map((_, cIdx) => (
                <th
                  key={cIdx}
                  className="group min-w-[125px] border-b border-r border-cab-edge px-2 py-1 font-mono text-[10px] font-medium"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span>{colLetter(cIdx)}</span>
                    {!readOnly && colCount > 1 && (
                      <button
                        type="button"
                        onClick={() => deleteColumn(cIdx)}
                        title={`Delete column ${colLetter(cIdx)}`}
                        className="rounded p-0.5 text-muted/60 opacity-0 transition hover:text-danger group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rIdx) => {
              const isHeaderRow = rIdx === 0;
              return (
                <tr
                  key={rIdx}
                  className={
                    isHeaderRow
                      ? isRosey
                        ? "bg-[#faf0ea] font-semibold"
                        : "bg-cab-hi/80 font-semibold"
                      : rIdx % 2 === 0
                        ? "bg-lcd/30"
                        : "bg-transparent"
                  }
                >
                  <td className="group border-b border-r border-cab-edge/80 px-1.5 py-1 text-center font-mono text-[10px] text-muted">
                    <div className="flex items-center justify-center gap-0.5">
                      <span>{rIdx + 1}</span>
                      {!readOnly && rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => deleteRow(rIdx)}
                          title={`Delete row ${rIdx + 1}`}
                          className="rounded p-0.5 text-muted/60 opacity-0 transition hover:text-danger group-hover:opacity-100"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  </td>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className="border-b border-r border-cab-edge/70 p-0 focus-within:ring-1 focus-within:ring-inset focus-within:ring-alpine"
                    >
                      <input
                        type="text"
                        readOnly={readOnly}
                        value={cell}
                        onChange={(e) => updateCell(rIdx, cIdx, e.target.value)}
                        className={`w-full bg-transparent px-2.5 py-1.5 text-xs text-ink focus:outline-none ${
                          isHeaderRow ? "font-semibold" : ""
                        }`}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
