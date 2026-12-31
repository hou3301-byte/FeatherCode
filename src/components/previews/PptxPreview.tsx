import React, { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, StickyNote } from "lucide-react";
import { ImageLightbox } from "@/components/ImageLightbox";

interface PptxPreviewProps {
  dataBase64: string;
  onFallbackOpen?: () => void;
}

interface SlideElement {
  kind: "text" | "image" | "table";
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  bgColor?: string;
  paragraphs?: Array<{
    align: "left" | "center" | "right";
    runs: Array<{ text: string; bold?: boolean; italic?: boolean; color?: string; fontSizePx?: number }>;
  }>;
  imgSrc?: string;
  rows?: string[][];
}

interface ParsedSlide {
  index: number;
  bgColor: string;
  elements: SlideElement[];
  notes: string;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, "application/xml");
}

function firstByLocalName(root: Element | Document, name: string): Element | null {
  const all = root.getElementsByTagName("*");
  for (let i = 0; i < all.length; i += 1) {
    if (all[i].localName === name) return all[i];
  }
  return null;
}

function directChildrenByLocalName(parent: Element, name: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.children.length; i += 1) {
    if (parent.children[i].localName === name) out.push(parent.children[i]);
  }
  return out;
}

function readSrgbHex(node: Element | null | undefined): string | undefined {
  if (!node) return undefined;
  const srgb = firstByLocalName(node, "srgbClr");
  const val = srgb?.getAttribute("val");
  if (val && /^[0-9a-fA-F]{6}$/.test(val)) return `#${val}`;
  return undefined;
}

function resolveZipTarget(baseDir: string, target: string): string {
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

function guessImageMime(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "svg") return "image/svg+xml";
  if (ext === "bmp") return "image/bmp";
  return "image/png";
}

function readXfrm(container: Element, slideW: number, slideH: number): {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
} | null {
  const xfrm = firstByLocalName(container, "xfrm");
  if (!xfrm) return null;
  const off = firstByLocalName(xfrm, "off");
  const ext = firstByLocalName(xfrm, "ext");
  if (!off || !ext) return null;
  const x = Number(off.getAttribute("x") ?? 0);
  const y = Number(off.getAttribute("y") ?? 0);
  const cx = Number(ext.getAttribute("cx") ?? 0);
  const cy = Number(ext.getAttribute("cy") ?? 0);
  if (!cx || !cy) return null;
  return {
    leftPct: Math.max(0, Math.min(98, (x / slideW) * 100)),
    topPct: Math.max(0, Math.min(98, (y / slideH) * 100)),
    widthPct: Math.max(2, Math.min(100, (cx / slideW) * 100)),
    heightPct: Math.max(2, Math.min(100, (cy / slideH) * 100)),
  };
}

export const PptxPreview: React.FC<PptxPreviewProps> = ({ dataBase64, onFallbackOpen }) => {
  const [slides, setSlides] = useState<ParsedSlide[]>([]);
  const [aspectRatio, setAspectRatio] = useState(16 / 9);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showNotes, setShowNotes] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const objectUrls: string[] = [];

    setLoading(true);
    setError(null);
    setCurrentIndex(0);

    void import("jszip")
      .then(async (mod) => {
        const JSZip = mod.default ?? mod;
        const zip = await JSZip.loadAsync(base64ToUint8Array(dataBase64));

        // 1. 解析 presentation.xml 获取画布尺寸与真实页序
        const presFile = zip.file("ppt/presentation.xml");
        let slideW = 12192000; // 默认 16:9 EMU
        let slideH = 6858000;
        const slidePaths: string[] = [];

        if (presFile) {
          const presDoc = parseXml(await presFile.async("string"));
          const sldSz = firstByLocalName(presDoc, "sldSz");
          if (sldSz) {
            const cx = Number(sldSz.getAttribute("cx") ?? 0);
            const cy = Number(sldSz.getAttribute("cy") ?? 0);
            if (cx > 0 && cy > 0) {
              slideW = cx;
              slideH = cy;
            }
          }

          const relsFile = zip.file("ppt/_rels/presentation.xml.rels");
          const relMap = new Map<string, string>();
          if (relsFile) {
            const relsDoc = parseXml(await relsFile.async("string"));
            const relNodes = relsDoc.getElementsByTagName("*");
            for (let i = 0; i < relNodes.length; i += 1) {
              const el = relNodes[i];
              if (el.localName === "Relationship") {
                const id = el.getAttribute("Id");
                const target = el.getAttribute("Target");
                if (id && target) {
                  relMap.set(id, resolveZipTarget("ppt", target));
                }
              }
            }
          }

          const sldIds = presDoc.getElementsByTagName("*");
          for (let i = 0; i < sldIds.length; i += 1) {
            if (sldIds[i].localName === "sldId") {
              const rid =
                sldIds[i].getAttribute("r:id") ||
                sldIds[i].getAttributeNS(
                  "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
                  "id"
                );
              const resolved = rid ? relMap.get(rid) : undefined;
              if (resolved && zip.file(resolved)) {
                slidePaths.push(resolved);
              }
            }
          }
        }

        // 回退：直接按 slideN.xml 排序
        if (slidePaths.length === 0) {
          const matched = Object.keys(zip.files)
            .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
            .sort((a, b) => {
              const na = Number(/slide(\d+)/i.exec(a)?.[1] ?? 0);
              const nb = Number(/slide(\d+)/i.exec(b)?.[1] ?? 0);
              return na - nb;
            });
          slidePaths.push(...matched);
        }

        if (slidePaths.length === 0) {
          throw new Error("未在 PPTX 中找到幻灯片内容");
        }

        const parsedSlides: ParsedSlide[] = [];

        for (let idx = 0; idx < slidePaths.length; idx += 1) {
          const sPath = slidePaths[idx];
          const sFile = zip.file(sPath);
          if (!sFile) continue;

          const sDoc = parseXml(await sFile.async("string"));
          const sDir = sPath.slice(0, sPath.lastIndexOf("/"));
          const sName = sPath.slice(sPath.lastIndexOf("/") + 1);
          const relsPath = `${sDir}/_rels/${sName}.rels`;

          const mediaMap = new Map<string, string>();
          let notesPath: string | null = null;
          const relsFile = zip.file(relsPath);
          if (relsFile) {
            const rDoc = parseXml(await relsFile.async("string"));
            const nodes = rDoc.getElementsByTagName("*");
            for (let i = 0; i < nodes.length; i += 1) {
              const el = nodes[i];
              if (el.localName !== "Relationship") continue;
              const id = el.getAttribute("Id");
              const target = el.getAttribute("Target") || "";
              const type = el.getAttribute("Type") || "";
              if (!id || !target) continue;
              const full = resolveZipTarget(sDir, target);
              if (type.includes("notesSlide")) {
                notesPath = full;
              } else if (type.includes("image") || /^ppt\/media\//i.test(full)) {
                const imgFile = zip.file(full);
                if (imgFile) {
                  const blob = await imgFile.async("blob");
                  const typedBlob = blob.type ? blob : new Blob([blob], { type: guessImageMime(full) });
                  const url = URL.createObjectURL(typedBlob);
                  objectUrls.push(url);
                  mediaMap.set(id, url);
                }
              }
            }
          }

          // 背景色
          const bgEl = firstByLocalName(sDoc, "bg");
          const bgColor = readSrgbHex(bgEl) || "#FFFFFF";

          const elements: SlideElement[] = [];
          const spTree = firstByLocalName(sDoc, "spTree");
          if (spTree) {
            for (const child of Array.from(spTree.children)) {
              if (child.localName === "sp") {
                const box = readXfrm(child, slideW, slideH);
                const spPr = directChildrenByLocalName(child, "spPr")[0];
                const solidFill = spPr ? directChildrenByLocalName(spPr, "solidFill")[0] : null;
                const fillHex = readSrgbHex(solidFill);
                const txBody = directChildrenByLocalName(child, "txBody")[0];
                const paragraphs: NonNullable<SlideElement["paragraphs"]> = [];
                if (txBody) {
                  for (const pEl of directChildrenByLocalName(txBody, "p")) {
                    const pPr = directChildrenByLocalName(pEl, "pPr")[0];
                    const algn = pPr?.getAttribute("algn");
                    const align =
                      algn === "ctr" ? "center" : algn === "r" ? "right" : "left";
                    const runs: NonNullable<SlideElement["paragraphs"]>[number]["runs"] = [];
                    for (const rEl of directChildrenByLocalName(pEl, "r")) {
                      const tEl = directChildrenByLocalName(rEl, "t")[0];
                      const text = tEl?.textContent ?? "";
                      if (!text) continue;
                      const rPr = directChildrenByLocalName(rEl, "rPr")[0];
                      const sz = Number(rPr?.getAttribute("sz") ?? 0);
                      runs.push({
                        text,
                        bold: rPr?.getAttribute("b") === "1",
                        italic: rPr?.getAttribute("i") === "1",
                        color: readSrgbHex(rPr ? directChildrenByLocalName(rPr, "solidFill")[0] : null),
                        fontSizePx: sz > 0 ? Math.max(8, Math.min(48, Math.round(sz / 100))) : undefined,
                      });
                    }
                    if (runs.length > 0) {
                      paragraphs.push({ align, runs });
                    }
                  }
                }
                if (box && (paragraphs.length > 0 || fillHex)) {
                  elements.push({
                    kind: "text",
                    ...box,
                    bgColor: fillHex,
                    paragraphs,
                  });
                }
              } else if (child.localName === "pic") {
                const box = readXfrm(child, slideW, slideH);
                const blip = firstByLocalName(child, "blip");
                const rid =
                  blip?.getAttribute("r:embed") ||
                  blip?.getAttributeNS(
                    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
                    "embed"
                  );
                const imgSrc = rid ? mediaMap.get(rid) : undefined;
                if (box && imgSrc) {
                  elements.push({ kind: "image", ...box, imgSrc });
                }
              } else if (child.localName === "graphicFrame") {
                const box = readXfrm(child, slideW, slideH);
                const tbl = firstByLocalName(child, "tbl");
                if (box && tbl) {
                  const rows: string[][] = [];
                  for (const tr of directChildrenByLocalName(tbl, "tr")) {
                    const cells: string[] = [];
                    for (const tc of directChildrenByLocalName(tr, "tc")) {
                      const texts = Array.from(tc.getElementsByTagName("*"))
                        .filter((n) => n.localName === "t")
                        .map((n) => n.textContent ?? "")
                        .join("");
                      cells.push(texts);
                    }
                    if (cells.length > 0) rows.push(cells);
                  }
                  if (rows.length > 0) {
                    elements.push({ kind: "table", ...box, rows });
                  }
                }
              }
            }
          }

          // 演讲者备注
          let notes = "";
          if (notesPath) {
            const nf = zip.file(notesPath);
            if (nf) {
              const nd = parseXml(await nf.async("string"));
              notes = Array.from(nd.getElementsByTagName("*"))
                .filter((n) => n.localName === "t")
                .map((n) => n.textContent ?? "")
                .join(" ")
                .trim();
            }
          }

          parsedSlides.push({ index: idx + 1, bgColor, elements, notes });
        }

        if (cancelled) return;
        setAspectRatio(slideW / slideH);
        setSlides(parsedSlides);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "PPTX 解析失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      for (const u of objectUrls) URL.revokeObjectURL(u);
    };
  }, [dataBase64]);

  useEffect(() => {
    if (slides.length <= 1) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowLeft") setCurrentIndex((i) => Math.max(0, i - 1));
      if (e.key === "ArrowRight") setCurrentIndex((i) => Math.min(slides.length - 1, i + 1));
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [slides.length]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted">
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
        <span>正在解析 PPT 演示文稿…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted">
        <div className="text-danger">PPT 预览失败：{error}</div>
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

  const slide = slides[currentIndex];
  if (!slide) return null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-elevated/45">
      {/* 控制栏 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-surface px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={currentIndex <= 0}
            onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
            className="rounded-md p-1 text-muted hover:bg-surface-hover hover:text-foreground disabled:opacity-40"
            title="上一页 (←)"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[54px] text-center font-mono tabular-nums text-foreground">
            {currentIndex + 1} / {slides.length}
          </span>
          <button
            type="button"
            disabled={currentIndex >= slides.length - 1}
            onClick={() => setCurrentIndex((i) => Math.min(slides.length - 1, i + 1))}
            className="rounded-md p-1 text-muted hover:bg-surface-hover hover:text-foreground disabled:opacity-40"
            title="下一页 (→)"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {slide.notes && (
            <button
              type="button"
              onClick={() => setShowNotes((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                showNotes
                  ? "border-accent/40 bg-accent-subtle text-accent"
                  : "border-border bg-surface text-muted hover:text-foreground"
              }`}
            >
              <StickyNote className="h-3 w-3" />
              <span>备注</span>
            </button>
          )}
          <span className="text-subtle">← / → 切页</span>
        </div>
      </div>

      {/* 幻灯片画布 */}
      <div className="min-h-0 flex-1 overflow-auto p-3">
        <div
          className="relative mx-auto w-full overflow-hidden rounded-xl border border-border/80 shadow-sm"
          style={{
            aspectRatio: String(aspectRatio),
            backgroundColor: slide.bgColor,
            containerType: "inline-size",
          }}
        >
          {slide.elements.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-neutral-400">
              （本页无可提取的文本或图片元素）
            </div>
          ) : (
            slide.elements.map((el, i) => {
              const style: React.CSSProperties = {
                position: "absolute",
                left: `${el.leftPct}%`,
                top: `${el.topPct}%`,
                width: `${el.widthPct}%`,
                height: `${el.heightPct}%`,
              };
              if (el.kind === "image" && el.imgSrc) {
                return (
                  <img
                    key={i}
                    src={el.imgSrc}
                    alt={`幻灯片图片 ${i + 1}`}
                    onClick={() => setLightboxImg(el.imgSrc || null)}
                    style={style}
                    className="cursor-zoom-in object-contain"
                  />
                );
              }
              if (el.kind === "table" && el.rows) {
                return (
                  <div key={i} style={style} className="overflow-auto">
                    <table className="w-full border-collapse text-[1.9cqw] text-neutral-800">
                      <tbody>
                        {el.rows.map((row, ri) => (
                          <tr key={ri} className={ri === 0 ? "bg-neutral-100 font-semibold" : ""}>
                            {row.map((cell, ci) => (
                              <td
                                key={ci}
                                className="border border-neutral-300 px-1.5 py-0.5 align-top"
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              }
              return (
                <div
                  key={i}
                  style={{
                    ...style,
                    backgroundColor: el.bgColor,
                  }}
                  className="overflow-hidden px-[0.8cqw] py-[0.4cqw] leading-[1.3] text-neutral-900"
                >
                  {(el.paragraphs ?? []).map((p, pi) => (
                    <div
                      key={pi}
                      style={{ textAlign: p.align }}
                      className="break-words text-[2.2cqw]"
                    >
                      {p.runs.map((r, ri) => (
                        <span
                          key={ri}
                          style={{
                            fontWeight: r.bold ? 700 : 400,
                            fontStyle: r.italic ? "italic" : "normal",
                            color: r.color,
                            fontSize: r.fontSizePx
                              ? `clamp(8px, ${(r.fontSizePx / 960) * 100}cqw, 28px)`
                              : undefined,
                          }}
                        >
                          {r.text}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              );
            })
          )}
        </div>

        {/* 备注 */}
        {showNotes && slide.notes && (
          <div className="mt-3 rounded-xl border border-border bg-surface p-3 text-xs leading-relaxed text-muted">
            <div className="mb-1 text-[10.5px] font-semibold text-subtle">演讲者备注</div>
            {slide.notes}
          </div>
        )}

        {/* 页码快速跳转 */}
        {slides.length > 1 && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-1">
            {slides.map((s, idx) => (
              <button
                key={s.index}
                type="button"
                onClick={() => setCurrentIndex(idx)}
                className={`min-w-[24px] rounded-md px-1.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                  idx === currentIndex
                    ? "bg-accent font-medium text-accent-fg"
                    : "bg-surface text-muted hover:bg-surface-hover hover:text-foreground"
                }`}
              >
                {s.index}
              </button>
            ))}
          </div>
        )}
      </div>

      {lightboxImg && (
        <ImageLightbox
          open
          src={lightboxImg}
          alt={`第 ${slide.index} 页图片`}
          onClose={() => setLightboxImg(null)}
        />
      )}
    </div>
  );
};
