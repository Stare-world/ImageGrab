# 图提取 · ImageGrab

一个基于 **Chrome Manifest V3** 的电商图片提取下载插件：在淘宝 / 京东 / 拼多多商家版的商品详情页，
一键扫描全部商品图，在画廊页集中预览、勾选，批量下载为 PNG。

## 功能

- **一键提取**：扫描 `<img>` 的 src / srcset / data-src / data-lazyload，以及内联背景图
- **智能过滤**：自动剔除图标、logo、1×1 占位图、小于 100×100 的图
- **原图还原**：把 `xxx_50x50.jpg` 这类 CDN 缩略图还原成原图
- **集中预览**：新标签页网格展示，显示尺寸，默认全选，支持全选 / 反选 / 清空
- **统一 PNG**：jpg / webp 一律转 PNG 再下载，文件名 `商品图_001.png` 自动编号
- **本地处理**：图片不上传任何服务器，全部在浏览器内完成

## 安装

1. 下载 `docs/downloads/imagegrab.zip` 并解压
2. 打开 `chrome://extensions`
3. 右上角开启「开发者模式」
4. 点「加载已解压的扩展程序」，选择解压后的文件夹（里面要有 `manifest.json`）

## 使用

1. 打开淘宝 / 京东 / 拼多多商家版的**商品详情页**
2. 点右下角「获取图片」
3. 在画廊页勾选需要的图片，点「下载选中」，得到 PNG

## 目录

```
extension/   Chrome 扩展（MV3）
  manifest.json   配置、权限、content_scripts
  content.js      悬浮按钮 + 图片扫描
  background.js   接收结果、写 storage、打开画廊
  gallery.*       画廊页与下载
  icons/          图标
docs/        官方宣传页 + 插件下载包（GitHub Pages 发布目录）
```

## 技术要点

- MV3 的 service worker 没有 DOM，也不能用 `URL.createObjectURL`，
  所以 **PNG 转换与下载放在画廊页**做，background 只负责转发与存储。
- 跨域图片先在扩展页面 `fetch` 成 blob，再 `createImageBitmap` 画到 canvas，
  避免 canvas 被污染。
- 扫描时只遍历 `img` 与少量图墙容器，不对全页 `getComputedStyle`，避免卡顿。

## 已知限制

- 仅支持 Chromium 内核（Chrome 110+），不支持 Firefox
- 依赖目标平台页面结构，平台改版可能导致提取失败
- 图片版权归原平台与商家，仅供个人学习与素材整理使用
