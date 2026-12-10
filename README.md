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

在 `src/content/posts/` 添加 `.md` 或 `.mdx` 文件。文件名决定文章地址，例如 `ultra-wide-pixel-clouds.mdx` 对应 `/posts/ultra-wide-pixel-clouds/`。在 frontmatter 填写 `title`、`description`、`published`、`category` 和 `tags`。为带有交互实验的文章设置 `hasDemo: true`，也可让它出现在实验室。

MDX 可以直接导入 `src/components/` 下的 Astro 组件。像素云实验使用 WebGL 2，渲染代码在 `src/lib/pixel-cloud.ts` 和 `src/shaders/pixel-cloud/`，源场景资源位于 `public/pixel-cloud/`，其中包含 Photon Shaders 纹理与许可。

Unity 源项目为 [TA-Unity](https://github.com/66six11/TA-Unity)。文章中的实现分别对应仓库里的 [像素云河谷](https://github.com/66six11/TA-Unity/tree/614e45a63cfced9f5882078a3d3d64b82d99513d/Assets/PixelCloudLandscape)、[网格云](https://github.com/66six11/TA-Unity/tree/614e45a63cfced9f5882078a3d3d64b82d99513d/Assets/MeshCloud) 和 [大世界网格云](https://github.com/66six11/TA-Unity/tree/614e45a63cfced9f5882078a3d3d64b82d99513d/Assets/LargeWorldMeshCloudLab)。
