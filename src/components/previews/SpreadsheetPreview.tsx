import React, { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";

interface SpreadsheetPreviewProps {
  /** xlsx 模式的 base64 内容 */
  dataBase64?: string | null;
  /** csv / tsv 模式的纯文本内容 */
  csvText?: string | null;
  delimiter?: "," | "\t";
  onFallbackOpen?: () => void;
}

interface SheetData {
  name: string;
  rows: string[][];
  truncated?: boolean;
}

const MAX_ROWS = 400;
const MAX_COLS = 40;

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseDelimitedText(text: string, delimiter: "," | "\t"): SheetData {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((c) => c !== "") || rows.length > 0) {
        rows.push(row.slice(0, MAX_COLS));
      }
      row = [];
      if (rows.length >= MAX_ROWS) {
        return { name: delimiter === "\t" ? "TSV" : "CSV", rows, truncated: true };
      }
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row.slice(0, MAX_COLS));
  }
  return { name: delimiter === "\t" ? "TSV" : "CSV", rows };
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, "").toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, "application/xml");
}

function resolveTarget(baseDir: string, target: string): string {
  const clean = target.replace(/\\/g, "/");
  if (clean.startsWith("/")) return clean.replace(/^\/+/, "");
  const parts = baseDir.split("/").filter(Boolean);
  for (const seg of clean.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

export const SpreadsheetPreview: React.FC<SpreadsheetPreviewProps> = ({
  dataBase64,
  csvText,
  delimiter = ",",
  onFallbackOpen,
}) => {
  const [xlsxSheets, setXlsxSheets] = useState<SheetData[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [loading, setLoading] = useState(Boolean(dataBase64));
  const [error, setError] = useState<string | null>(null);

  const csvSheet = useMemo(
    () => (csvText !== null && csvText !== undefined ? parseDelimitedText(csvText, delimiter) : null),
    [csvText, delimiter]
  );

  useEffect(() => {
    if (!dataBase64) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveSheetIdx(0);

    void import("jszip")
      .then(async (mod) => {
        const JSZip = mod.default ?? mod;
        const zip = await JSZip.loadAsync(base64ToUint8Array(dataBase64));

        // 1. 解析共享字符串表
        const sharedStrings: string[] = [];
        const ssFile = zip.file("xl/sharedStrings.xml");
        if (ssFile) {
          const ssDoc = parseXml(await ssFile.async("string"));
          const siList = Array.from(ssDoc.getElementsByTagName("*")).filter(
            (n) => n.localName === "si"
          );
          for (const si of siList) {
            const text = Array.from(si.getElementsByTagName("*"))
              .filter((n) => n.localName === "t")
              .map((n) => n.textContent ?? "")
              .join("");
            sharedStrings.push(text);
          }
        }

        // 2. 解析 workbook 与关系映射
        const wbFile = zip.file("xl/workbook.xml");
        const relMap = new Map<string, string>();
        const relsFile = zip.file("xl/_rels/workbook.xml.rels");
        if (relsFile) {
          const rDoc = parseXml(await relsFile.async("string"));
          for (const el of Array.from(rDoc.getElementsByTagName("*"))) {
            if (el.localName === "Relationship") {
              const id = el.getAttribute("Id");
              const target = el.getAttribute("Target");
              if (id && target) {
                relMap.set(id, resolveTarget("xl", target));
              }
            }
          }
        }

        const sheetTargets: Array<{ name: string; path: string }> = [];
        if (wbFile) {
          const wbDoc = parseXml(await wbFile.async("string"));
          for (const el of Array.from(wbDoc.getElementsByTagName("*"))) {
            if (el.localName === "sheet") {
              const name = el.getAttribute("name") || `Sheet ${sheetTargets.length + 1}`;
              const rid =
                el.getAttribute("r:id") ||
                el.getAttributeNS(
                  "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
                  "id"
                );
              const path = rid ? relMap.get(rid) : undefined;
              if (path && zip.file(path)) {
                sheetTargets.push({ name, path });
              }
            }
          }
        }

        if (sheetTargets.length === 0) {
          const fallback = Object.keys(zip.files)
            .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
            .sort();
          for (let i = 0; i < fallback.length; i += 1) {
            sheetTargets.push({ name: `Sheet ${i + 1}`, path: fallback[i] });
          }
        }

        const parsed: SheetData[] = [];
        for (const st of sheetTargets) {
          const sf = zip.file(st.path);
          if (!sf) continue;
          const doc = parseXml(await sf.async("string"));
          const rowNodes = Array.from(doc.getElementsByTagName("*")).filter(
            (n) => n.localName === "row"
          );
          const rows: string[][] = [];
          const truncated = rowNodes.length > MAX_ROWS;
          for (let ri = 0; ri < Math.min(rowNodes.length, MAX_ROWS); ri += 1) {
            const cells: string[] = [];
            for (const c of Array.from(rowNodes[ri].children)) {
              if (c.localName !== "c") continue;
              const ref = c.getAttribute("r") || "";
              const colIdx = ref ? colRefToIndex(ref) : cells.length;
              if (colIdx >= MAX_COLS) continue;
              const t = c.getAttribute("t");
              let val = "";
              if (t === "inlineStr") {
                val = Array.from(c.getElementsByTagName("*"))
                  .filter((n) => n.localName === "t")
                  .map((n) => n.textContent ?? "")
                  .join("");
              } else {
                const vEl = Array.from(c.children).find((n) => n.localName === "v");
                const raw = vEl?.textContent ?? "";
                if (t === "s") {
                  val = sharedStrings[Number(raw)] ?? raw;
                } else if (t === "b") {
                  val = raw === "1" ? "TRUE" : "FALSE";
                } else {
                  val = raw;
                }
              }
              while (cells.length < colIdx) cells.push("");
              cells[colIdx] = val;
            }
            rows.push(cells);
          }
          parsed.push({ name: st.name, rows, truncated });
        }

        if (!cancelled) setXlsxSheets(parsed);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Excel 表格解析失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dataBase64]);

  const sheets = csvSheet ? [csvSheet] : xlsxSheets;
  const activeSheet = sheets[activeSheetIdx] ?? sheets[0];

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted">
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
        <span>正在解析表格…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted">
        <div className="text-danger">表格预览失败：{error}</div>
        {onFallbackOpen && (
          <button
            type="button"
            onClick={onFallbackOpen}
            className="rounded-xl bg-accent px-3.5 py-1.5 font-medium text-accent-fg hover:bg-accent-hover"
          >
            用系统应用打开
          </button>
        )}
      </div>
    );
  }

  if (!activeSheet || activeSheet.rows.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-subtle">
        工作表为空
      </div>
    );
  }

  const colCount = activeSheet.rows.reduce((max, r) => Math.max(max, r.length), 0);
  const headerRow = activeSheet.rows[0] ?? [];
  const bodyRows = activeSheet.rows.slice(1);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {sheets.length > 1 && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-surface-elevated/50 px-2.5 py-1.5">
          {sheets.map((s, i) => (
            <button
              key={s.name}
              type="button"
              onClick={() => setActiveSheetIdx(i)}
              className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] transition-colors ${
                i === activeSheetIdx
                  ? "bg-surface font-medium text-foreground shadow-2xs ring-1 ring-border"
                  : "text-muted hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-max min-w-full border-collapse text-[11.5px] leading-snug">
          <thead className="sticky top-0 z-10 bg-surface-elevated">
            <tr>
              <th className="w-9 border-r border-b border-border px-2 py-1.5 text-center font-mono text-[10px] font-normal text-subtle">
                #
              </th>
              {Array.from({ length: colCount }, (_, ci) => (
                <th
                  key={ci}
                  className="max-w-[260px] truncate border-r border-b border-border px-2.5 py-1.5 text-left font-semibold text-foreground"
                  title={headerRow[ci] ?? ""}
                >
                  {headerRow[ci] ?? ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bodyRows.map((row, ri) => (
              <tr key={ri} className={ri % 2 === 1 ? "bg-surface-elevated/30" : ""}>
                <td className="border-r border-b border-border/70 px-2 py-1 text-center font-mono text-[10px] tabular-nums text-subtle">
                  {ri + 2}
                </td>
                {Array.from({ length: colCount }, (_, ci) => (
                  <td
                    key={ci}
                    className="max-w-[260px] truncate border-r border-b border-border/70 px-2.5 py-1 text-foreground"
                    title={row[ci] ?? ""}
                  >
                    {row[ci] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {activeSheet.truncated && (
          <div className="p-3 text-center text-[11px] text-warning">
            表格数据较多，当前预览前 {MAX_ROWS} 行、{MAX_COLS} 列，可点击「系统打开」查看完整内容。
          </div>
        )}
      </div>
    </div>
  );
};
