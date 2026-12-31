import type { ComposerAttachment } from "@/types/codex";

export const MAX_IMAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const DIRECT_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i;

export function isImagePath(filePath: string): boolean {
  return IMAGE_EXT_RE.test(filePath.trim());
}

export function isImageFile(file: Pick<File, "type" | "name">): boolean {
  if (file.type && file.type.toLowerCase().startsWith("image/")) {
    return true;
  }
  return IMAGE_EXT_RE.test(file.name || "");
}

function inferImageMimeFromName(name: string): string | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".bmp")) return "image/bmp";
  if (lower.endsWith(".tif") || lower.endsWith(".tiff")) return "image/tiff";
  return null;
}

function extensionForMime(mime: string): string {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "png";
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("读取图片数据失败"));
      }
    };
    reader.onerror = () => reject(new Error("读取图片数据失败"));
    reader.readAsDataURL(blob);
  });
}

function convertImageDataUrlToPng(dataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx || canvas.width === 0 || canvas.height === 0) {
          reject(new Error("无法转换该图片格式，请改用 PNG、JPEG、WebP 或 GIF"));
          return;
        }
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL("image/png");
        if (!pngUrl.startsWith("data:image/png;base64,")) {
          reject(new Error("无法转换该图片格式，请改用 PNG、JPEG、WebP 或 GIF"));
          return;
        }
        resolve(pngUrl);
      } catch {
        reject(new Error("无法转换该图片格式，请改用 PNG、JPEG、WebP 或 GIF"));
      }
    };
    img.onerror = () =>
      reject(new Error("不支持该图片格式，请改用 PNG、JPEG、WebP 或 GIF"));
    img.src = dataUrl;
  });
}

function normalizeDataUrlMime(dataUrl: string, targetMime: string): string {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return dataUrl;
  const payload = dataUrl.slice(commaIdx + 1);
  return `data:${targetMime};base64,${payload}`;
}

export async function fileToImageAttachment(
  file: File,
  fallbackBaseName = "剪贴板图片"
): Promise<ComposerAttachment> {
  const label = file.name?.trim() || fallbackBaseName;
  if (file.size > MAX_IMAGE_ATTACHMENT_BYTES) {
    throw new Error(`图片「${label}」超过 10 MB 上限`);
  }

  let mime = (file.type || "").toLowerCase();
  if (!mime || mime === "application/octet-stream") {
    mime = inferImageMimeFromName(file.name || "") ?? "image/png";
  }

  let dataUrl = await readBlobAsDataUrl(file);
  if (DIRECT_IMAGE_MIMES.has(mime)) {
    if (!dataUrl.startsWith(`data:${mime};base64,`)) {
      dataUrl = normalizeDataUrlMime(dataUrl, mime);
    }
  } else {
    dataUrl = await convertImageDataUrlToPng(dataUrl);
    mime = "image/png";
  }

  const name = file.name?.trim() || `${fallbackBaseName}.${extensionForMime(mime)}`;
  const id = `inline-img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    type: "image",
    path: id,
    name,
    dataUrl,
    mimeType: mime,
    sizeBytes: file.size,
  };
}

export function extractClipboardImages(clipboardData: DataTransfer | null): {
  files: File[];
  shouldPreventDefaultText: boolean;
} {
  if (!clipboardData) {
    return { files: [], shouldPreventDefaultText: false };
  }

  const files: File[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (file: File | null) => {
    if (!file || !isImageFile(file)) return;
    const key = `${file.name}:${file.size}:${file.type}:${file.lastModified}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    files.push(file);
  };

  if (clipboardData.items && clipboardData.items.length > 0) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === "file") {
        pushUnique(item.getAsFile());
      }
    }
  }
  if (files.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
    for (const file of Array.from(clipboardData.files)) {
      pushUnique(file);
    }
  }

  if (files.length === 0) {
    return { files: [], shouldPreventDefaultText: false };
  }

  const plainText = (clipboardData.getData("text/plain") || "").trim();
  if (!plainText) {
    return { files, shouldPreventDefaultText: true };
  }

  // macOS Finder 复制图片文件时，剪贴板常会同时附带文件名作为 text/plain
  const fileNames = new Set(files.map((f) => f.name.trim()).filter(Boolean));
  const lines = plainText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const isOnlyFileNames =
    lines.length > 0 && lines.every((line) => fileNames.has(line));

  return { files, shouldPreventDefaultText: isOnlyFileNames };
}
