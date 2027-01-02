import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FileTypeIcon, resolveFileIconSpec } from "@/components/FileTypeIcon";
import { CodePreview } from "@/components/CodePreview";
import { ImageLightbox } from "@/components/ImageLightbox";
import { RichFilePreview } from "@/components/RichFilePreview";
import { detectLanguageFromPath, highlightCode } from "@/utils/codeHighlight";

describe("FileTypeIcon", () => {
  it("maps distinct file types and special filenames to distinct colored icons", () => {
    expect(resolveFileIconSpec("src/app/App.tsx").kind).toBe("react");
    expect(resolveFileIconSpec("src/app/App.tsx").color).toBe("#149ECA");
    expect(resolveFileIconSpec("src/utils/helper.ts").label).toBe("TS");
    expect(resolveFileIconSpec("src-tauri/src/main.rs").label).toBe("RS");
    expect(resolveFileIconSpec("config/settings.json").kind).toBe("json");
    expect(resolveFileIconSpec("Cargo.toml").kind).toBe("config");
    expect(resolveFileIconSpec(".env.local").kind).toBe("env");
    expect(resolveFileIconSpec("Dockerfile").kind).toBe("docker");
    expect(resolveFileIconSpec("slides/deck.pptx").label).toBe("P");
    expect(resolveFileIconSpec("docs/spec.docx").label).toBe("W");
    expect(resolveFileIconSpec("data/report.xlsx").label).toBe("X");
    expect(resolveFileIconSpec("docs/manual.pdf").kind).toBe("pdf");
    expect(resolveFileIconSpec("assets/logo.png").kind).toBe("image");
    expect(resolveFileIconSpec("web/index.html").kind).toBe("html");
    expect(resolveFileIconSpec("README.md").kind).toBe("markdown");
  });

  it("renders open and closed colored folders cleanly", () => {
    const { container, rerender } = render(<FileTypeIcon path="src" isDirectory open={false} />);
    expect(container.querySelector("svg rect")).not.toBeNull();
    rerender(<FileTypeIcon path="src" isDirectory open />);
    expect(container.querySelector("svg rect")).toBeNull();
  });
});

describe("codeHighlight & CodePreview", () => {
  it("detects languages for code, json, yaml, toml, env, html and css", () => {
    expect(detectLanguageFromPath("src/index.ts")).toBe("typescript");
    expect(detectLanguageFromPath("package.json")).toBe("json");
    expect(detectLanguageFromPath("Cargo.toml")).toBe("ini");
    expect(detectLanguageFromPath(".env.production")).toBe("ini");
    expect(detectLanguageFromPath("docker-compose.yml")).toBe("yaml");
    expect(detectLanguageFromPath("index.html")).toBe("xml");
    expect(detectLanguageFromPath("styles.css")).toBe("css");
    expect(detectLanguageFromPath("Dockerfile")).toBe("dockerfile");
    expect(detectLanguageFromPath("query.sql")).toBe("sql");
    expect(detectLanguageFromPath("README.txt")).toBeNull();
  });

  it("highlights json and typescript tokens into hljs spans", () => {
    const jsonHtml = highlightCode('{"name": "FeatherCode", "count": 42}', "json");
    expect(jsonHtml).toContain("hljs-attr");
    expect(jsonHtml).toContain("hljs-string");
    expect(jsonHtml).toContain("hljs-number");

    const { container } = render(
      <CodePreview code={"const x = 1;\nconsole.log(x);"} filePath="demo.ts" />
    );
    expect(container.querySelector(".hljs-keyword")).not.toBeNull();
    expect(container.textContent).toContain("1");
    expect(container.textContent).toContain("2");
  });
});

describe("RichFilePreview & ImageLightbox", () => {
  it("renders clickable image preview that opens zoomable lightbox", () => {
    const tinyPng =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    render(
      <RichFilePreview
        file={{
          path: "/tmp/shot.png",
          fileKind: "image",
          mimeType: "image/png",
          content: "",
          dataBase64: tinyPng,
          sizeBytes: 68,
          truncated: false,
        }}
        onOpenFile={() => {}}
      />
    );
    const openBtn = screen.getByTitle("点击放大查看图片");
    fireEvent.click(openBtn);
    expect(screen.getByRole("dialog", { name: "shot.png" })).toBeInTheDocument();
    expect(screen.getByText("100%")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("放大 (+)"));
    expect(screen.getByText("125%")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("supports html sandbox preview via srcDoc fallback and source toggle", () => {
    render(
      <RichFilePreview
        file={{
          path: "/tmp/page.html",
          fileKind: "text",
          mimeType: "text/html",
          content: "<h1>Hello Preview</h1>",
          sizeBytes: 22,
          truncated: false,
        }}
        onOpenFile={() => {}}
      />
    );
    const iframe = screen.getByTitle("page.html");
    expect(iframe.tagName).toBe("IFRAME");
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(iframe.getAttribute("srcdoc")).toContain("<h1>Hello Preview</h1>");
    expect(iframe.getAttribute("srcdoc")).toContain("charset");

    fireEvent.click(screen.getByTitle("手机宽度预览 (390px)"));
    expect(iframe.className).toContain("w-[390px]");

    fireEvent.click(screen.getByRole("button", { name: "源码" }));
    expect(document.querySelector(".hljs-name")).not.toBeNull();
  });

  it("renders inline file links compactly, standalone file links as cards, and web links with codex accent", () => {
    const { container } = render(
      <MarkdownRenderer
        content={"查看 [状态与事实账本.md](file:///tmp/状态与事实账本.md) 或访问 [官网](https://example.com)\n\n[报告.pdf](file:///tmp/报告.pdf)"}
        onFileClick={() => {}}
      />
    );
    const inlineBtn = screen.getByRole("button", { name: /状态与事实账本\.md/ });
    expect(inlineBtn.className).toContain("fc-source-link");
    expect(inlineBtn.closest(".fc-reply-file")).toBeNull();
    expect(inlineBtn.querySelector("svg")).not.toBeNull();

    const standaloneBtn = screen.getByRole("button", { name: /报告\.pdf/ });
    expect(standaloneBtn.closest(".fc-reply-file")).not.toBeNull();

    const webLink = container.querySelector("a");
    expect(webLink).not.toBeNull();
    expect(webLink?.className).toContain("text-codex");
  });

  it("renders csv as table with raw toggle", () => {
    render(
      <RichFilePreview
        file={{
          path: "/tmp/data.csv",
          fileKind: "text",
          mimeType: "text/csv",
          content: "Name,Score\nAlice,95\nBob,88",
          sizeBytes: 25,
          truncated: false,
        }}
        onOpenFile={() => {}}
      />
    );
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("95")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "源码" }));
    expect(screen.getByText(/Name,Score/)).toBeInTheDocument();
  });

  it("closes ImageLightbox on Escape key", () => {
    let closed = false;
    render(
      <ImageLightbox
        open
        src="data:image/png;base64,abc"
        alt="test.png"
        onClose={() => {
          closed = true;
        }}
      />
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(closed).toBe(true);
  });
});
