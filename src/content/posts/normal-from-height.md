---
title: 从高度场估算表面法线
description: 用相邻采样点的高度变化求局部斜率，再把斜率转换为法线。
published: 2026-12-08
category: 文章
tags: [着色器, 高度场]
---

对沿 Y 轴起伏的表面，可以把高度写作 `h(x, z)`。分别沿 X 轴和 Z 轴采样左右两侧的高度，就能用中心差分近似两个方向上的斜率。

## 使用中心差分

这里的 `s` 是相邻采样点到当前位置的距离，`heightAt` 返回同一坐标空间内的高度。

```glsl
float dx = (heightAt(x + s, z) - heightAt(x - s, z)) / (2.0 * s);
float dz = (heightAt(x, z + s) - heightAt(x, z - s)) / (2.0 * s);
vec3 normal = normalize(vec3(-dx, 1.0, -dz));
```

减小采样间距会保留更多局部细节。若高度来自纹理，间距也要考虑纹素大小和高度单位，避免得到与网格尺度不一致的斜率。
