---
title: 在正确的空间里做颜色插值
description: 从一条灰色渐变出发，看看为什么线性光空间里的中点比预想的更亮。
published: 2026-12-10
category: 文章
tags: [渲染, 色彩空间]
---

把黑色和白色混合一半，如果直接平均 sRGB 编码后的通道值，会得到 `0.5`。如果在线性光空间里平均，再编码回 sRGB，则会得到约 `0.735`。两个结果对应的光强不同。

## 把计算和显示分开

做基于光强的插值时，可以先解码 sRGB，在线性光空间里计算，最后把结果编码回显示所需的格式。

```glsl
vec3 mixedLinear = mix(srgbToLinear(a), srgbToLinear(b), t);
vec3 displayColor = linearToSrgb(mixedLinear);
```

如果纹理采样和帧缓冲已经配置了硬件 sRGB 转换，对应的解码和编码可由管线完成。检查这两处配置，可以避免重复转换。
