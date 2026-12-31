import React from "react";

export interface FileTypeIconProps {
  /** 文件路径或文件名 */
  path: string;
  /** 是否为文件夹 */
  isDirectory?: boolean;
  /** 文件夹是否展开 */
  open?: boolean;
  /** 图标尺寸类，默认 h-4 w-4 */
  className?: string;
}

type IconSpec = {
  kind:
    | "badge"
    | "doc"
    | "json"
    | "config"
    | "html"
    | "css"
    | "shell"
    | "sql"
    | "image"
    | "svg"
    | "video"
    | "audio"
    | "archive"
    | "markdown"
    | "pdf"
    | "office"
    | "git"
    | "docker"
    | "xml"
    | "text"
    | "file"
    | "diff"
    | "lock"
    | "env"
    | "react";
  color: string;
  accent?: string;
  label?: string;
};

function getBasenameAndExt(input: string): { name: string; lower: string; ext: string } {
  const clean = input.trim().replace(/[\\/]+$/, "");
  const parts = clean.split(/[\\/]/);
  const name = parts[parts.length - 1] || clean;
  const lower = name.toLowerCase();
  if (lower.endsWith(".d.ts") || lower.endsWith(".d.mts") || lower.endsWith(".d.cts")) {
    return { name, lower, ext: "d.ts" };
  }
  const dot = lower.lastIndexOf(".");
  const ext = dot > 0 ? lower.slice(dot + 1) : "";
  return { name, lower, ext };
}

export function resolveFileIconSpec(input: string): IconSpec {
  const { lower, ext } = getBasenameAndExt(input);

  // 特殊完整文件名优先
  if (lower === "dockerfile" || lower.startsWith("dockerfile.") || lower === ".dockerignore") {
    return { kind: "docker", color: "#2496ED", accent: "#60B5F5" };
  }
  if (lower.startsWith("docker-compose.") || lower === "compose.yaml" || lower === "compose.yml") {
    return { kind: "docker", color: "#0B74C4", accent: "#38BDF8" };
  }
  if (lower === ".gitignore" || lower === ".gitattributes" || lower === ".gitmodules" || lower === ".gitconfig") {
    return { kind: "git", color: "#F05032" };
  }
  if (lower === ".env" || lower.startsWith(".env.")) {
    return { kind: "env", color: "#D99B26", accent: "#F5C451" };
  }
  if (lower === "cargo.toml") {
    return { kind: "config", color: "#CE422B", accent: "#F07A65" };
  }
  if (lower === "cargo.lock" || lower === "pnpm-lock.yaml" || lower === "package-lock.json" || lower === "yarn.lock" || lower === "bun.lockb" || lower === "poetry.lock" || lower === "uv.lock" || ext === "lock") {
    return { kind: "lock", color: "#8B7E6A", accent: "#C4B59E" };
  }
  if (lower === "package.json" || lower === "tsconfig.json" || lower === "tauri.conf.json" || lower === "jsconfig.json") {
    return { kind: "json", color: "#E09B1F", accent: "#F3BF55" };
  }
  if (lower === "makefile" || lower === "cmakelists.txt" || lower === "justfile") {
    return { kind: "shell", color: "#6E7F91", accent: "#9FB3C8" };
  }
  if (lower === "license" || lower.startsWith("license.") || lower === "copying") {
    return { kind: "text", color: "#CA8A04" };
  }
  if (lower === "readme.md" || lower === "changelog.md" || lower === "agents.md") {
    return { kind: "markdown", color: "#3B82F6", accent: "#93C5FD" };
  }

  switch (ext) {
    // JS / TS / 前端框架
    case "ts":
    case "mts":
    case "cts":
    case "d.ts":
      return { kind: "badge", color: "#3178C6", label: "TS" };
    case "tsx":
      return { kind: "react", color: "#149ECA", accent: "#58C4DC" };
    case "jsx":
      return { kind: "react", color: "#D99B00", accent: "#F7DF1E" };
    case "js":
    case "mjs":
    case "cjs":
      return { kind: "badge", color: "#D4A017", label: "JS" };
    case "vue":
      return { kind: "badge", color: "#41B883", label: "V" };
    case "svelte":
      return { kind: "badge", color: "#FF3E00", label: "S" };
    case "astro":
      return { kind: "badge", color: "#BC52EE", label: "A" };

    // 后端与系统语言
    case "rs":
      return { kind: "badge", color: "#CE422B", label: "RS" };
    case "py":
    case "pyi":
    case "pyw":
    case "ipynb":
      return { kind: "badge", color: "#3776AB", accent: "#F5C438", label: "PY" };
    case "go":
      return { kind: "badge", color: "#00ADD8", label: "GO" };
    case "java":
      return { kind: "badge", color: "#D95D24", label: "JV" };
    case "kt":
    case "kts":
      return { kind: "badge", color: "#7F52FF", label: "KT" };
    case "swift":
      return { kind: "badge", color: "#F05138", label: "SW" };
    case "c":
      return { kind: "badge", color: "#5C6BC0", label: "C" };
    case "h":
    case "hpp":
    case "hh":
      return { kind: "badge", color: "#7E57C2", label: "H" };
    case "cpp":
    case "cc":
    case "cxx":
      return { kind: "badge", color: "#00599C", label: "C+" };
    case "cs":
      return { kind: "badge", color: "#68217A", label: "C#" };
    case "rb":
      return { kind: "badge", color: "#CC342D", label: "RB" };
    case "php":
      return { kind: "badge", color: "#777BB4", label: "PH" };
    case "dart":
      return { kind: "badge", color: "#0175C2", label: "DT" };
    case "lua":
      return { kind: "badge", color: "#2C2D72", label: "LU" };
    case "r":
      return { kind: "badge", color: "#276DC3", label: "R" };
    case "zig":
      return { kind: "badge", color: "#E68A1E", label: "ZG" };

    // Web 与样式
    case "html":
    case "htm":
    case "xhtml":
      return { kind: "html", color: "#E34F26", accent: "#F06529" };
    case "css":
      return { kind: "css", color: "#2965F1", accent: "#5A8BFF" };
    case "scss":
    case "sass":
      return { kind: "css", color: "#CD6799", accent: "#E08AB4" };
    case "less":
      return { kind: "css", color: "#1D365D", accent: "#4A6FA5" };

    // 数据与配置
    case "json":
    case "jsonc":
    case "json5":
    case "jsonl":
      return { kind: "json", color: "#E09B1F", accent: "#F3BF55" };
    case "yaml":
    case "yml":
      return { kind: "config", color: "#CB4B6A", accent: "#E57A93" };
    case "toml":
      return { kind: "config", color: "#9C5B34", accent: "#D08556" };
    case "ini":
    case "cfg":
    case "conf":
    case "config":
    case "properties":
    case "plist":
      return { kind: "config", color: "#64748B", accent: "#94A3B8" };
    case "env":
      return { kind: "env", color: "#D99B26", accent: "#F5C451" };
    case "xml":
    case "xaml":
    case "csproj":
    case "xcodeproj":
      return { kind: "xml", color: "#EA580C", accent: "#FB923C" };
    case "graphql":
    case "gql":
      return { kind: "badge", color: "#E10098", label: "GQ" };
    case "proto":
      return { kind: "badge", color: "#4285F4", label: "PB" };

    // Shell 与数据库
    case "sh":
    case "bash":
    case "zsh":
    case "fish":
    case "ps1":
    case "bat":
    case "cmd":
      return { kind: "shell", color: "#2E8B57", accent: "#52B788" };
    case "sql":
    case "db":
    case "sqlite":
    case "sqlite3":
    case "prisma":
      return { kind: "sql", color: "#6366F1", accent: "#818CF8" };
    case "diff":
    case "patch":
      return { kind: "diff", color: "#10B981", accent: "#EF4444" };

    // 文档与办公
    case "md":
    case "mdx":
    case "markdown":
      return { kind: "markdown", color: "#3B82F6", accent: "#60A5FA" };
    case "pdf":
      return { kind: "pdf", color: "#DC2626", accent: "#F87171", label: "PDF" };
    case "doc":
    case "docx":
    case "rtf":
    case "odt":
      return { kind: "office", color: "#2B579A", accent: "#5B87CA", label: "W" };
    case "xls":
    case "xlsx":
    case "ods":
    case "csv":
    case "tsv":
      return { kind: "office", color: "#217346", accent: "#43A86E", label: "X" };
    case "ppt":
    case "pptx":
    case "odp":
    case "key":
      return { kind: "office", color: "#D24726", accent: "#EC7355", label: "P" };
    case "txt":
    case "log":
      return { kind: "text", color: "#6B7A90" };

    // 媒体与归档
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "bmp":
    case "ico":
    case "heic":
    case "heif":
    case "avif":
    case "tiff":
      return { kind: "image", color: "#8B5CF6", accent: "#C4B5FD" };
    case "svg":
      return { kind: "svg", color: "#F59E0B", accent: "#FCD34D" };
    case "mp4":
    case "mov":
    case "webm":
    case "mkv":
    case "avi":
    case "m4v":
      return { kind: "video", color: "#E11D48", accent: "#FB7185" };
    case "mp3":
    case "wav":
    case "m4a":
    case "ogg":
    case "flac":
    case "aac":
      return { kind: "audio", color: "#C026D3", accent: "#E879F9" };
    case "zip":
    case "tar":
    case "gz":
    case "tgz":
    case "bz2":
    case "xz":
    case "7z":
    case "rar":
    case "dmg":
    case "pkg":
      return { kind: "archive", color: "#CA8A04", accent: "#EAB308" };

    default:
      return { kind: "file", color: "#8B95A5" };
  }
}

export const FileTypeIcon: React.FC<FileTypeIconProps> = React.memo(
  ({ path, isDirectory = false, open = false, className = "h-4 w-4 shrink-0" }) => {
    if (isDirectory) {
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          {open ? (
            <>
              <path
                d="M1.5 4.2A1.2 1.2 0 0 1 2.7 3h3.1l1.4 1.5h6.1a1.2 1.2 0 0 1 1.2 1.2V7H1.5V4.2Z"
                fill="#D99B26"
              />
              <path
                d="M1.2 6.8a.9.9 0 0 1 .9-.8h11.8a.9.9 0 0 1 .88 1.09l-1.15 5.2A1.2 1.2 0 0 1 12.46 13.2H3.04a1.2 1.2 0 0 1-1.17-.94L1.2 6.8Z"
                fill="#F0B941"
              />
            </>
          ) : (
            <>
              <path
                d="M1.5 4A1.3 1.3 0 0 1 2.8 2.7h3.25l1.35 1.45H13.2A1.3 1.3 0 0 1 14.5 5.45V6.6H1.5V4Z"
                fill="#C98A1B"
              />
              <rect x="1.5" y="4.8" width="13" height="8.4" rx="1.4" fill="#EBB43B" />
            </>
          )}
        </svg>
      );
    }

    const spec = resolveFileIconSpec(path);

    switch (spec.kind) {
      case "badge":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="1.5" y="1.5" width="13" height="13" rx="3" fill={spec.color} />
            {spec.accent && (
              <path d="M1.5 11.5h13v1a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-1Z" fill={spec.accent} />
            )}
            <text
              x="8"
              y={spec.accent ? "9.8" : "10.6"}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize={spec.label && spec.label.length === 1 ? "9" : "6.8"}
              fontWeight="800"
              fontFamily="-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif"
              letterSpacing="-0.03em"
            >
              {spec.label}
            </text>
          </svg>
        );

      case "react":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <circle cx="8" cy="8" r="1.45" fill={spec.color} />
            <ellipse cx="8" cy="8" rx="6.2" ry="2.45" stroke={spec.color} strokeWidth="1.2" />
            <ellipse
              cx="8"
              cy="8"
              rx="6.2"
              ry="2.45"
              stroke={spec.accent || spec.color}
              strokeWidth="1.2"
              transform="rotate(60 8 8)"
            />
            <ellipse
              cx="8"
              cy="8"
              rx="6.2"
              ry="2.45"
              stroke={spec.color}
              strokeWidth="1.2"
              transform="rotate(120 8 8)"
            />
          </svg>
        );

      case "json":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <path
              d="M5.6 2.5C4.2 2.5 3.6 3.2 3.6 4.5v2c0 .8-.5 1.3-1.3 1.5.8.2 1.3.7 1.3 1.5v2c0 1.3.6 2 2 2"
              stroke={spec.color}
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M10.4 2.5c1.4 0 2 .7 2 2v2c0 .8.5 1.3 1.3 1.5-.8.2-1.3.7-1.3 1.5v2c0 1.3-.6 2-2 2"
              stroke={spec.color}
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="6.7" cy="8" r="1" fill={spec.accent || spec.color} />
            <circle cx="9.3" cy="8" r="1" fill={spec.accent || spec.color} />
          </svg>
        );

      case "config":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <path
              d="M8 1.6l1.3 1.4 1.9-.3.5 1.8 1.8.8-.5 1.8.9 1.6-1.4 1.3.3 1.9-1.8.5-.8 1.8-1.8-.5L6.8 14.6l-1.3-1.4-1.9.3-.5-1.8-1.8-.8.5-1.8-.9-1.6 1.4-1.3-.3-1.9 1.8-.5.8-1.8 1.8.5L8 1.6Z"
              fill={spec.color}
              fillOpacity="0.16"
            />
            <circle cx="8" cy="8" r="5" stroke={spec.color} strokeWidth="1.4" />
            <circle cx="8" cy="8" r="2.1" fill={spec.color} />
            <path
              d="M8 1.8v1.8M8 12.4v1.8M1.8 8h1.8M12.4 8h1.8M3.6 3.6l1.3 1.3M11.1 11.1l1.3 1.3M12.4 3.6l-1.3 1.3M4.9 11.1l-1.3 1.3"
              stroke={spec.color}
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        );

      case "env":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="2" y="2.2" width="12" height="11.6" rx="2.4" fill={spec.color} fillOpacity="0.16" stroke={spec.color} strokeWidth="1.2" />
            <line x1="4.5" y1="6" x2="11.5" y2="6" stroke={spec.color} strokeWidth="1.35" strokeLinecap="round" />
            <circle cx="6.2" cy="6" r="1.3" fill={spec.color} />
            <line x1="4.5" y1="10" x2="11.5" y2="10" stroke={spec.color} strokeWidth="1.35" strokeLinecap="round" />
            <circle cx="9.8" cy="10" r="1.3" fill={spec.color} />
          </svg>
        );

      case "lock":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <path
              d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7"
              stroke={spec.color}
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <rect x="3" y="6.8" width="10" height="7" rx="1.8" fill={spec.color} />
            <circle cx="8" cy="10.1" r="1.15" fill="#FFFFFF" />
          </svg>
        );

      case "html":
      case "xml":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="1.5" y="2" width="13" height="12" rx="2.6" fill={spec.color} fillOpacity="0.13" />
            <path
              d="M5.4 5.2L2.6 8l2.8 2.8M10.6 5.2L13.4 8l-2.8 2.8M8.9 4.5l-1.8 7"
              stroke={spec.color}
              strokeWidth="1.55"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );

      case "css":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="1.5" y="2" width="13" height="12" rx="2.6" fill={spec.color} fillOpacity="0.13" />
            <path
              d="M6.4 3.8L4.9 12.2M11.1 3.8L9.6 12.2M3.6 6.2h9.2M3.2 9.8h9.2"
              stroke={spec.color}
              strokeWidth="1.45"
              strokeLinecap="round"
            />
          </svg>
        );

      case "shell":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="1.5" y="2.2" width="13" height="11.6" rx="2.4" fill={spec.color} />
            <path
              d="M4.6 5.6L7.3 8l-2.7 2.4M8.6 10.6h2.9"
              stroke="#FFFFFF"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );

      case "sql":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <ellipse cx="8" cy="4" rx="5" ry="2" fill={spec.color} />
            <path
              d="M3 4v8c0 1.1 2.24 2 5 2s5-.9 5-2V4"
              fill={spec.color}
              fillOpacity="0.22"
              stroke={spec.color}
              strokeWidth="1.35"
            />
            <path
              d="M3 8c0 1.1 2.24 2 5 2s5-.9 5-2"
              stroke={spec.color}
              strokeWidth="1.25"
            />
          </svg>
        );

      case "diff":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="2" y="1.8" width="12" height="12.4" rx="2.2" fill="#10B981" fillOpacity="0.14" stroke="#6B7280" strokeWidth="1.15" />
            <path d="M8 4.4v3.8M6.1 6.3h3.8" stroke="#10B981" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M5.6 11.2h4.8" stroke="#EF4444" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        );

      case "markdown":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="1.5" y="2.6" width="13" height="10.8" rx="2.2" fill={spec.color} />
            <path
              d="M3.6 10.6V5.6l1.95 2.45L7.5 5.6v5M11.3 5.5v4.8M9.7 8.8l1.6 1.75 1.6-1.75"
              stroke="#FFFFFF"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );

      case "pdf":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <path
              d="M3.2 1.8h6.4l3.2 3.2v8.4a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 13.4V3A1.2 1.2 0 0 1 3.2 1.8Z"
              fill={spec.color}
            />
            <path d="M9.6 1.8v2.6a.6.6 0 0 0 .6.6h2.6" fill="#FFFFFF" fillOpacity="0.35" />
            <text
              x="7.6"
              y="11.6"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="4.9"
              fontWeight="800"
              fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
            >
              PDF
            </text>
          </svg>
        );

      case "office":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <path
              d="M3.4 1.8h6.2l3 3v8.6a1.2 1.2 0 0 1-1.2 1.2h-8a1.2 1.2 0 0 1-1.2-1.2V3a1.2 1.2 0 0 1 1.2-1.2Z"
              fill={spec.color}
            />
            <path d="M9.6 1.8v2.4a.6.6 0 0 0 .6.6h2.4" fill="#FFFFFF" fillOpacity="0.32" />
            <text
              x="7.5"
              y="11.7"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="7.4"
              fontWeight="800"
              fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
            >
              {spec.label}
            </text>
          </svg>
        );

      case "image":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="1.6" y="2.2" width="12.8" height="11.6" rx="2.2" fill={spec.color} fillOpacity="0.16" stroke={spec.color} strokeWidth="1.25" />
            <circle cx="5.4" cy="5.8" r="1.35" fill="#F59E0B" />
            <path
              d="M2.6 12.2l3.4-3.7 2.4 2.4 2.1-2.6 3 3.9H2.6Z"
              fill={spec.color}
            />
          </svg>
        );

      case "svg":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="1.6" y="2" width="12.8" height="12" rx="2.2" fill={spec.color} fillOpacity="0.15" stroke={spec.color} strokeWidth="1.2" />
            <path d="M4.2 11.4c1.2-5.6 6.4-5.6 7.6 0" stroke={spec.color} strokeWidth="1.4" strokeLinecap="round" />
            <circle cx="4.2" cy="11.4" r="1.3" fill={spec.color} />
            <circle cx="11.8" cy="11.4" r="1.3" fill={spec.color} />
            <circle cx="8" cy="5.1" r="1.2" fill="#FFFFFF" stroke={spec.color} strokeWidth="1.2" />
          </svg>
        );

      case "video":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="1.5" y="2.6" width="13" height="10.8" rx="2.4" fill={spec.color} />
            <path d="M6.6 5.6l4.2 2.4-4.2 2.4V5.6Z" fill="#FFFFFF" />
          </svg>
        );

      case "audio":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="1.5" y="2" width="13" height="12" rx="2.6" fill={spec.color} fillOpacity="0.15" stroke={spec.color} strokeWidth="1.2" />
            <path
              d="M6.5 10.6V5.2l5-1v5.2"
              stroke={spec.color}
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="5.2" cy="10.8" r="1.4" fill={spec.color} />
            <circle cx="10.2" cy="9.6" r="1.4" fill={spec.color} />
          </svg>
        );

      case "archive":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="2" y="2.2" width="12" height="11.6" rx="2.2" fill={spec.color} fillOpacity="0.2" stroke={spec.color} strokeWidth="1.25" />
            <rect x="6.7" y="2.4" width="2.6" height="11.2" fill={spec.color} fillOpacity="0.25" />
            <path
              d="M7.2 4.3h1.6M7.2 6.3h1.6M7.2 8.3h1.6"
              stroke={spec.color}
              strokeWidth="1.35"
              strokeLinecap="round"
            />
            <rect x="6.6" y="9.8" width="2.8" height="2.4" rx="0.6" fill={spec.color} />
          </svg>
        );

      case "git":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <path
              d="M8.7 1.7l5.6 5.6a1 1 0 0 1 0 1.4l-5.6 5.6a1 1 0 0 1-1.4 0L1.7 8.7a1 1 0 0 1 0-1.4l5.6-5.6a1 1 0 0 1 1.4 0Z"
              fill={spec.color}
            />
            <circle cx="6.2" cy="6.2" r="1.15" fill="#FFFFFF" />
            <circle cx="6.2" cy="10.4" r="1.15" fill="#FFFFFF" />
            <circle cx="10.1" cy="8.1" r="1.15" fill="#FFFFFF" />
            <path d="M6.2 7.3v2M7.1 6.7l2.1 1" stroke="#FFFFFF" strokeWidth="1.1" strokeLinecap="round" />
          </svg>
        );

      case "docker":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <rect x="2" y="6.8" width="2.3" height="2" rx="0.3" fill={spec.color} />
            <rect x="4.8" y="6.8" width="2.3" height="2" rx="0.3" fill={spec.color} />
            <rect x="7.6" y="6.8" width="2.3" height="2" rx="0.3" fill={spec.color} />
            <rect x="4.8" y="4.3" width="2.3" height="2" rx="0.3" fill={spec.accent || spec.color} />
            <rect x="7.6" y="4.3" width="2.3" height="2" rx="0.3" fill={spec.accent || spec.color} />
            <path
              d="M1.4 9.5h10.8c.9 0 1.7-.35 2.2-1 .15.6-.1 2.2-1.6 3.5-1.4 1.2-3.4 1.6-5.5 1.6-3.7 0-5.8-1.6-5.9-4.1Z"
              fill={spec.color}
            />
          </svg>
        );

      case "text":
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <path
              d="M3.4 1.8h6.2l3 3v8.6a1.1 1.1 0 0 1-1.1 1.1H3.4a1.1 1.1 0 0 1-1.1-1.1V2.9a1.1 1.1 0 0 1 1.1-1.1Z"
              fill={spec.color}
              fillOpacity="0.14"
              stroke={spec.color}
              strokeWidth="1.2"
            />
            <path
              d="M4.8 6.4h6.4M4.8 8.9h6.4M4.8 11.4h4.2"
              stroke={spec.color}
              strokeWidth="1.25"
              strokeLinecap="round"
            />
          </svg>
        );

      default:
        return (
          <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
            <path
              d="M3.5 1.8h6l3 3v8.6a1.1 1.1 0 0 1-1.1 1.1H3.5a1.1 1.1 0 0 1-1.1-1.1V2.9a1.1 1.1 0 0 1 1.1-1.1Z"
              fill={spec.color}
              fillOpacity="0.14"
              stroke={spec.color}
              strokeWidth="1.2"
            />
            <path d="M9.5 1.8v2.5a.5.5 0 0 0 .5.5h2.5" stroke={spec.color} strokeWidth="1.15" />
          </svg>
        );
    }
  }
);
FileTypeIcon.displayName = "FileTypeIcon";
