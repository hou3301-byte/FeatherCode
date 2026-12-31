import hljs from "highlight.js/lib/core";
import typescript from "highlight.js/lib/languages/typescript";
import javascript from "highlight.js/lib/languages/javascript";
import rust from "highlight.js/lib/languages/rust";
import python from "highlight.js/lib/languages/python";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import css from "highlight.js/lib/languages/css";
import scss from "highlight.js/lib/languages/scss";
import less from "highlight.js/lib/languages/less";
import xml from "highlight.js/lib/languages/xml";
import sql from "highlight.js/lib/languages/sql";
import yaml from "highlight.js/lib/languages/yaml";
import ini from "highlight.js/lib/languages/ini";
import properties from "highlight.js/lib/languages/properties";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import makefile from "highlight.js/lib/languages/makefile";
import nginx from "highlight.js/lib/languages/nginx";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import kotlin from "highlight.js/lib/languages/kotlin";
import swift from "highlight.js/lib/languages/swift";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import php from "highlight.js/lib/languages/php";
import ruby from "highlight.js/lib/languages/ruby";
import lua from "highlight.js/lib/languages/lua";
import graphql from "highlight.js/lib/languages/graphql";
import diff from "highlight.js/lib/languages/diff";
import markdown from "highlight.js/lib/languages/markdown";

let registered = false;

function ensureLanguagesRegistered() {
  if (registered) return;
  registered = true;

  hljs.registerLanguage("typescript", typescript);
  hljs.registerAliases(["ts", "tsx", "mts", "cts"], { languageName: "typescript" });

  hljs.registerLanguage("javascript", javascript);
  hljs.registerAliases(["js", "jsx", "mjs", "cjs"], { languageName: "javascript" });

  hljs.registerLanguage("rust", rust);
  hljs.registerAliases(["rs"], { languageName: "rust" });

  hljs.registerLanguage("python", python);
  hljs.registerAliases(["py", "pyi", "pyw"], { languageName: "python" });

  hljs.registerLanguage("bash", bash);
  hljs.registerAliases(["sh", "shell", "zsh", "fish", "env"], { languageName: "bash" });

  hljs.registerLanguage("json", json);
  hljs.registerAliases(["jsonc", "json5", "jsonl"], { languageName: "json" });

  hljs.registerLanguage("css", css);
  hljs.registerLanguage("scss", scss);
  hljs.registerAliases(["sass"], { languageName: "scss" });
  hljs.registerLanguage("less", less);

  hljs.registerLanguage("xml", xml);
  hljs.registerAliases(["html", "htm", "xhtml", "svg", "plist", "xaml", "vue", "svelte"], {
    languageName: "xml",
  });

  hljs.registerLanguage("sql", sql);

  hljs.registerLanguage("yaml", yaml);
  hljs.registerAliases(["yml"], { languageName: "yaml" });

  hljs.registerLanguage("ini", ini);
  hljs.registerAliases(["toml", "cfg", "conf", "config", "editorconfig"], { languageName: "ini" });

  hljs.registerLanguage("properties", properties);
  hljs.registerLanguage("dockerfile", dockerfile);
  hljs.registerAliases(["docker"], { languageName: "dockerfile" });

  hljs.registerLanguage("makefile", makefile);
  hljs.registerAliases(["make", "mk"], { languageName: "makefile" });

  hljs.registerLanguage("nginx", nginx);

  hljs.registerLanguage("go", go);
  hljs.registerAliases(["golang"], { languageName: "go" });

  hljs.registerLanguage("java", java);
  hljs.registerLanguage("kotlin", kotlin);
  hljs.registerAliases(["kt", "kts"], { languageName: "kotlin" });

  hljs.registerLanguage("swift", swift);

  hljs.registerLanguage("c", c);
  hljs.registerAliases(["h"], { languageName: "c" });

  hljs.registerLanguage("cpp", cpp);
  hljs.registerAliases(["cc", "cxx", "hpp", "hh", "c++"], { languageName: "cpp" });

  hljs.registerLanguage("csharp", csharp);
  hljs.registerAliases(["cs"], { languageName: "csharp" });

  hljs.registerLanguage("php", php);
  hljs.registerLanguage("ruby", ruby);
  hljs.registerAliases(["rb"], { languageName: "ruby" });

  hljs.registerLanguage("lua", lua);
  hljs.registerLanguage("graphql", graphql);
  hljs.registerAliases(["gql"], { languageName: "graphql" });

  hljs.registerLanguage("diff", diff);
  hljs.registerAliases(["patch"], { languageName: "diff" });

  hljs.registerLanguage("markdown", markdown);
  hljs.registerAliases(["md", "mdx"], { languageName: "markdown" });
}

ensureLanguagesRegistered();

export { hljs };

/** 根据文件路径或文件名推断 highlight.js 语言 ID */
export function detectLanguageFromPath(filePath: string): string | null {
  const clean = filePath.trim().replace(/[\\/]+$/, "");
  const name = (clean.split(/[\\/]/).pop() || clean).toLowerCase();

  // 特殊完整文件名
  if (name === "dockerfile" || name.startsWith("dockerfile.") || name === ".dockerignore") {
    return "dockerfile";
  }
  if (name === "makefile" || name === "justfile" || name === "gnumakefile") {
    return "makefile";
  }
  if (name === ".env" || name.startsWith(".env.")) {
    return "ini";
  }
  if (name === ".gitignore" || name === ".gitattributes" || name === ".editorconfig") {
    return "ini";
  }
  if (name === "nginx.conf" || name.endsWith(".nginx")) {
    return "nginx";
  }
  if (name === "cargo.toml" || name === "cargo.lock" || name === "pyproject.toml") {
    return "ini";
  }
  if (name === "package.json" || name === "tsconfig.json" || name.endsWith(".lock.json")) {
    return "json";
  }

  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  const ext = name.slice(dot + 1);

  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "typescript",
    mts: "typescript",
    cts: "typescript",
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    rs: "rust",
    py: "python",
    pyi: "python",
    pyw: "python",
    sh: "bash",
    bash: "bash",
    zsh: "bash",
    fish: "bash",
    json: "json",
    jsonc: "json",
    json5: "json",
    jsonl: "json",
    css: "css",
    scss: "scss",
    sass: "scss",
    less: "less",
    html: "xml",
    htm: "xml",
    xhtml: "xml",
    xml: "xml",
    svg: "xml",
    plist: "xml",
    xaml: "xml",
    vue: "xml",
    svelte: "xml",
    sql: "sql",
    prisma: "sql",
    yaml: "yaml",
    yml: "yaml",
    toml: "ini",
    ini: "ini",
    cfg: "ini",
    conf: "ini",
    config: "ini",
    env: "ini",
    properties: "properties",
    go: "go",
    java: "java",
    kt: "kotlin",
    kts: "kotlin",
    swift: "swift",
    c: "c",
    h: "c",
    cpp: "cpp",
    cc: "cpp",
    cxx: "cpp",
    hpp: "cpp",
    hh: "cpp",
    cs: "csharp",
    php: "php",
    rb: "ruby",
    lua: "lua",
    graphql: "graphql",
    gql: "graphql",
    diff: "diff",
    patch: "diff",
    md: "markdown",
    mdx: "markdown",
    markdown: "markdown",
  };

  return map[ext] ?? null;
}

const MAX_HIGHLIGHT_BYTES = 180_000;

/**
 * 安全执行语法高亮；超长文本直接返回 null 交由纯文本渲染以避免卡顿。
 */
export function highlightCode(code: string, language?: string | null): string | null {
  if (!code || code.length > MAX_HIGHLIGHT_BYTES) return null;
  const lang = language?.toLowerCase().trim();
  if (!lang || !hljs.getLanguage(lang)) return null;
  try {
    return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}

/** 直观的语言显示名 */
export function formatLanguageLabel(language: string | null): string {
  if (!language) return "纯文本";
  const labels: Record<string, string> = {
    typescript: "TypeScript",
    javascript: "JavaScript",
    rust: "Rust",
    python: "Python",
    bash: "Shell",
    json: "JSON",
    css: "CSS",
    scss: "SCSS",
    less: "Less",
    xml: "HTML / XML",
    sql: "SQL",
    yaml: "YAML",
    ini: "配置 / TOML",
    properties: "Properties",
    dockerfile: "Dockerfile",
    makefile: "Makefile",
    nginx: "Nginx",
    go: "Go",
    java: "Java",
    kotlin: "Kotlin",
    swift: "Swift",
    c: "C",
    cpp: "C++",
    csharp: "C#",
    php: "PHP",
    ruby: "Ruby",
    lua: "Lua",
    graphql: "GraphQL",
    diff: "Diff",
    markdown: "Markdown",
  };
  return labels[language] ?? language.toUpperCase();
}
