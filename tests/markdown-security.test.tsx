import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  extractFileHrefPath,
  isSafeHref,
  MarkdownMediaProvider,
  MarkdownRenderer,
  stabilizeStreamingMarkdown,
} from "@/components/MarkdownRenderer";

describe("Markdown 渲染与安全防护测试", () => {
  it("流式未闭合代码块应自动临时补齐围栏避免闪烁", () => {
    const partial = "示例：\n```ts\nconst x = 1;";
    expect(stabilizeStreamingMarkdown(partial, true)).toBe(`${partial}\n\`\`\``);
    expect(stabilizeStreamingMarkdown(partial, false)).toBe(partial);
  });

  it("应拦截 javascript: 危险协议链接，同时允许解析 file:// 中文文件路径", () => {
    expect(isSafeHref("javascript:alert(1)")).toBe(false);
    expect(isSafeHref("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeHref("https://openai.com")).toBe(true);
    expect(extractFileHrefPath("javascript:alert(1)")).toBeNull();
    expect(
      extractFileHrefPath(
        "file:///Users/devuser/docs/%E7%A4%BA%E4%BE%8B/%E6%96%87%E6%A1%A301.txt#L10-L20"
      )
    ).toBe("/Users/devuser/docs/示例/文档01.txt");
  });

  it("点击 file:// 中文文件链接应触发文件预览回调，且不误判 Git 分支名", () => {
    const onFileClick = vi.fn();
    const md =
      "已导出至 [示例报告_终稿！.txt](file:///Users/devuser/docs/示例/示例报告_终稿！.txt) 与 [项目笔记.md](项目笔记.md)，当前分支 `feat/demo-branch`，锁文件 `.git/index.lock`。";
    render(<MarkdownRenderer content={md} onFileClick={onFileClick} />);
    fireEvent.click(screen.getByRole("button", { name: /示例报告_终稿！\.txt/ }));
    expect(onFileClick).toHaveBeenCalledWith("/Users/devuser/docs/示例/示例报告_终稿！.txt");
    fireEvent.click(screen.getByRole("button", { name: /项目笔记\.md/ }));
    expect(onFileClick).toHaveBeenCalledWith("项目笔记.md");
    expect(screen.queryByRole("button", { name: /feat\/demo-branch/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /\.git\/index\.lock/ }));
    expect(onFileClick).toHaveBeenCalledWith(".git/index.lock");
  });

  it("默认禁止加载外部追踪图片，且不执行原始 script HTML", () => {
    const malicious = `正常段落\n\n![tracker](https://evil.example/pixel.png)\n\n<script>window.__xss=1</script>\n\n[危险链接](javascript:alert(1))`;
    const { container } = render(<MarkdownRenderer content={malicious} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText(/已阻止外部图片自动加载/)).toBeInTheDocument();
  });

  it("应支持 sandbox:/、file:/ 等常见文件协议链接点击，不再变灰不可点", () => {
    const onFileClick = vi.fn();
    const md = [
      "[下载完整文档包（含图片）](sandbox:/home/momo/docs/short_drama_docs.zip)",
      "[研发自测指南.md](file:/home/momo/.gemini/antigravity-cli/brain/id/研发自测指南.md)",
      "[接口与配置手册.md](artifact:///home/momo/docs/接口与配置手册.md)",
    ].join("\n\n");
    render(<MarkdownRenderer content={md} onFileClick={onFileClick} />);
    fireEvent.click(screen.getByRole("button", { name: /下载完整文档包/ }));
    expect(onFileClick).toHaveBeenCalledWith("/home/momo/docs/short_drama_docs.zip");
    fireEvent.click(screen.getByRole("button", { name: /研发自测指南\.md/ }));
    expect(onFileClick).toHaveBeenCalledWith(
      "/home/momo/.gemini/antigravity-cli/brain/id/研发自测指南.md"
    );
    fireEvent.click(screen.getByRole("button", { name: /接口与配置手册\.md/ }));
    expect(onFileClick).toHaveBeenCalledWith("/home/momo/docs/接口与配置手册.md");
  });

  it("在应用上下文中应直接展示工作区/产物本地图片与外链图片，且严格模式下可一键加载外链图片", async () => {
    const resolveLocalImage = vi.fn().mockResolvedValue("data:image/png;base64,iVBORw0KGgo=");
    const md =
      "![IM 冷启推广配置](/home/momo/docs/im_config.png)\n\n![在线图](https://img.example.com/a.png)";
    const { container } = render(
      <MarkdownMediaProvider value={{ resolveLocalImage, allowExternalImages: true }}>
        <MarkdownRenderer content={md} />
      </MarkdownMediaProvider>
    );
    await waitFor(() => {
      expect(resolveLocalImage).toHaveBeenCalledWith("/home/momo/docs/im_config.png");
      const imgs = container.querySelectorAll("img");
      expect(imgs).toHaveLength(2);
      expect(imgs[0].getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
      expect(imgs[1].getAttribute("src")).toBe("https://img.example.com/a.png");
      expect(imgs[1].getAttribute("referrerpolicy")).toBe("no-referrer");
    });

    // 严格模式（默认未开启自动加载外链图）点击「加载图片」后应立即展示
    const strict = render(<MarkdownRenderer content="![后台图](https://img.example.com/b.png)" />);
    expect(strict.container.querySelector("img")).toBeNull();
    fireEvent.click(strict.getByRole("button", { name: "加载图片" }));
    expect(strict.container.querySelector("img")?.getAttribute("src")).toBe(
      "https://img.example.com/b.png"
    );
  });

  it("应正确渲染 GFM 表格、重点 Callout 提示块与代码块复制按钮", () => {
    const md = `> [!IMPORTANT]\n> 关键结论需要高亮呈现\n\n| 指标 | 值 |\n| --- | --- |\n| 内存 | 120MB |\n\n\`\`\`ts\nconst ok = true;\n\`\`\``;
    render(<MarkdownRenderer content={md} />);
    expect(screen.getByText("重点")).toBeInTheDocument();
    expect(screen.getByText("关键结论需要高亮呈现")).toBeInTheDocument();
    expect(screen.getByText("120MB")).toBeInTheDocument();
    expect(screen.getByText("复制")).toBeInTheDocument();
  });
});

it("并排的普通图片链接显示大图，保留标题、文件名和工作区打开操作", async () => {
  const resolveLocalImage = vi.fn().mockResolvedValue("data:image/png;base64,iVBORw0KGgo=");
  const onFileClick = vi.fn();
  const {container} = render(
    <MarkdownMediaProvider value={{resolveLocalImage}}>
      <MarkdownRenderer baseDir="/project" onFileClick={onFileClick}
        content="[权限菜单](sandbox:/tmp/menu.png) · [深色主题](./dark.png) · [交付文件](notes.pdf)" />
    </MarkdownMediaProvider>
  );
  expect(container.querySelectorAll(".fc-file-gallery .fc-reply-file")).toHaveLength(3);
  expect(await screen.findByAltText("权限菜单")).toBeTruthy();
  expect(resolveLocalImage).toHaveBeenCalledWith("/tmp/menu.png");
  expect(resolveLocalImage).toHaveBeenCalledWith("/project/dark.png");
  expect(resolveLocalImage).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText("dark.png"));
  expect(onFileClick).toHaveBeenCalledWith("/project/dark.png");
  fireEvent.click(screen.getByAltText("权限菜单"));
  expect(screen.getByTitle("关闭 (Esc)")).toBeTruthy();
});
