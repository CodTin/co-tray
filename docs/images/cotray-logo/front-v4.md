# CoTray 桌面图标第四稿

[正面拟物版 PNG](s1-gauge-v4.png) · [第三稿构图](s1-gauge-v3.png) · [第二稿材质参考](s1-gauge-v2.png)

仪表正对视线，蓝色表盘和暖橙底座保留在同一正面轮廓内。表镜左上角有一处反光，外壳为瓷白色，指针绕拉丝银色轴心转动。菜单栏沿用 [S3 第二稿](s3-ct-v2.png)。

## 设计自检

- 原图为 1254 × 1254 透明 PNG。取画布高度 36% 至 48% 范围的水平截线，蓝色表盘到外壳的左右边距中位数约为 77 和 78 像素。
- 在 64、48 和 32 像素的预览中，表镜反光避开了白色刻度。32 像素下仍可辨认指针方向，金属细纹和绿色指示灯较难分辨。

## 早期接入记录

桌面端曾采用本稿和 [S3 第二稿](s3-ct-v2.png)。当时的桌面图标包含 16、32、128、256 和 512 像素的标准与双倍分辨率 PNG。菜单栏及弹窗使用 36 × 36 像素、144 dpi 的蓝橙色 CT 字标。当前版本见 [B1 冰川蓝](ribbon-palettes-v9.md)。

macOS 开发包通过启动测试。系统可读取应用图标，解包后核对了全部 10 份图像。菜单栏切到「仅余额」后隐藏图标，切回「仅图标」后恢复。Windows 和 Linux 已配置桌面图标，未在对应系统验证。

## 编辑记录

使用 imagegen，按顺序传入第三稿和第二稿，并启用透明背景。

Use case: precise-object-edit, one CoTray macOS app icon on a transparent square canvas.
IMAGE 1 (blue dial, orange lower band) is the edit target and the sole reference for the icon's shape, color palette, proportions, scale and perspective. IMAGE 2 (shiny meter with BLUE tray) is a MATERIAL SAMPLE ONLY for the enamel, glass and brushed silver. Do not copy image 2's perspective, outer shape or blue tray.
Edit image 1's surface finish only. Render its exact straight-on design as a beautiful, subtly tactile physical instrument, halfway between a clean graphic symbol and a gently skeuomorphic macOS app icon. The viewer looks straight into the center of the front face. Perfectly head-on orthographic FRONT elevation, as if the gauge is mounted flush to the screen, camera centered precisely on the horizontal and vertical axes. Exactly zero yaw, zero pitch, zero roll. This is essential. Do not show any side, top or bottom plane under any circumstances, no perspective, no camera looking down, no receding edges. Left and right margins of the dial inside the white casing must be identical. One continuous symmetrical soft-square exterior contour. A perfectly level, perfectly straight seam across the warm orange base, flush with the white front above, no wrapping sides, no separate tray lip, no ledge and no top surface.
Inside this locked geometry, apply refined, believable front-surface light response. Smooth satin porcelain-white enamel with narrow luminous edge highlights; a subtle, consistently spaced inset bevel around the azure blue window. Slightly convex clear instrument glass with one soft translucent reflection near the top left corner kept away from the markings. Keep the saturated bright blue dial beneath the glass. White arc with exactly the same seven white round-tipped marks. The crisp orange-red needle points up-right at precisely the original angle and sits just slightly proud of the dial with a tiny soft contact shadow. A beautiful circular brushed silver metal pivot with fine concentric machining catches the light. Keep the single tiny mint green LED in the center of the white strip. The full-width lower fifth of the face stays bright golden tangerine orange as in image 1, now with a delicate satin anodized finish, subtle brushed grain and a fine edge highlight. No heavy relief or dramatic contrast. All material effects stay inside the original front silhouette. Use a broad diffused frontal light for balanced left and right edges.
Preserve image 1's centered size and clean transparent padding all around. Only one isolated icon. No digits, words, logos, new markings, extra tile, scenery, or surrounding shadow. No changes to the front-facing composition. Smooth clean alpha outside the outline, true transparency.
