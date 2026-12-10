# TechArt Lab

基于 Astro 的中文技术美术博客。首页展示最新文章，实验室提供可以交互的图形学示例。

## 本地开发

推荐使用 Node.js 24 LTS。

```sh
npm ci
npm run dev
```

访问终端显示的本地地址，默认是 `http://localhost:4321`。

```sh
npm run check
npm run build
npm run preview
```

静态构建产物位于 `dist/`。

## 写文章

在 `src/content/posts/` 添加 `.md` 或 `.mdx` 文件。文件名决定文章地址，例如 `linear-light.md` 对应 `/posts/linear-light/`。在 frontmatter 填写 `title`、`description`、`published`、`category` 和 `tags`。类别使用「文章」或「实验」，内容会出现在对应列表中。

MDX 可以直接导入 `src/components/` 下的 Astro 组件。交互示例见 `src/content/posts/wave-field.mdx`。
