# CoTray 丝带图标配色对照

三版分别从[第八稿 B](s1-ribbon-v8.png)编辑，沿用正面视角、C 形丝带、指针和圆点。使用 imagegen 生成 1254 × 1254 透明 PNG。桌面定稿采用冰川蓝丝带和樱桃红圆点，macOS 菜单栏采用黑白 CT 字标。

## 项目资源

- [桌面定稿](s1-ribbon-porcelain-v11.png)沿用[第十稿](s1-ribbon-glacier-cherry-v10.png)的冰川蓝丝带和樱桃红圆点。底板由浅蓝改为瓷白，左上角保留一弧柔和高光。圆点是固定装饰，不表示未读通知或余额状态。
- [Icon Composer 工程](CoTray.icon)适配 macOS 轮廓。[CoTray.iconset](../../../apps/desktop/assets/CoTray.iconset) 包含 16、32、128、256 和 512 像素的标准与双倍分辨率 PNG。macOS 构建时生成 `.icns`，Windows 和 Linux 复用 512 像素的标准版。
- [CT 字标原图](s3-ct-glacier-v9.png)沿用 [S3 的字形](s3-ct-v2.png)。[tray.png](../../../apps/desktop/public/tray.png) 按 36 × 36 像素、144 dpi 导出。弹窗标题和其他平台的托盘保留彩色。
- macOS 菜单栏使用模板模式，只读取 CT 字标的透明度，由系统绘制黑白轮廓。Electrobun 2.0.8 的 `setImage` 会丢失模板属性。从「仅余额」恢复图标时，先隐藏托盘项，更新图像后重新显示，使系统重新应用模板。已有图标时只更新数值。

### macOS 导出和验收

将白底定稿缩放至 1024 × 1024 像素，作为工程内的 `Assets/B1.png`。在 Icon Composer 中将底色设为纯白，使用 macOS 的 Default 外观，以 1 倍导出 824 × 824 像素，居中放入 1024 × 1024 像素的透明画布，四边各留 100 像素。其余尺寸从这张母版等比缩小。

直接缩放原图打包时，系统会在白色底板外再加一层灰框。使用上述轮廓后，通过 `NSWorkspace` 读取开发包，确认图标只显示一层白色底板。解包核对了 10 种尺寸和透明通道。菜单栏 PNG 与应用包中的文件一致，`NSImage` 读取为 18 × 18 点。

### 第十一稿底板编辑记录

Edit just the background material of the supplied CoTray macOS desktop icon. This exact approved icon is the edit target, NOT inspiration. Make the rounded-square backing tile clean, luminous NEUTRAL WHITE, softly polished porcelain enamel with a very subtle glossy highlight. Remove the current icy blue cast on the backing everywhere, especially through the open center, lower right and bottom edge. The main face must read freshly pure white (#FCFCFC to #FFFFFF, R=G=B), with very subtle neutral pearl modeling mainly along the perimeter. Give the white tile a single clearly perceptible but understated soft studio softbox reflection, a tapered curved sliver of specular white along the upper LEFT corner rolling onto the top and left edge, fading gently like fine glossy white ceramic. Just enough soft neutral shading beside this highlight to read it in small sizes. No border, second rim, sparkles, stars, stripe, flare or hard glare across the emblem. Keep short delicate contact shadows under the raised elements, minimal color spill. No blue wash. No visible side faces or thickness, completely straight-on.
LOCK ALL THE OTHER ART absolutely: unchanged exact luminous glacial blue and deep cobalt silk C ribbon and its folded left twist, subtle lights, navy pointer, same cherry red dot with a tiny gap, same outlines, details, brightness, location and proportions. Do not change the red dot or the foreground artwork. No extra components or text. One icon on the same square canvas at identical scale, framing, padding and position. Preserve the white rounded square body, full opacity INSIDE the tile, perfectly transparent alpha OUTSIDE its rounded corners.

### 第十稿圆点编辑记录

Perform one microscopic local color edit of the supplied finished macOS app icon, preserving the original exactly. The input is the exact edit target. The ONLY area to be edited is the small isolated cyan-blue spherical dot centered 79.6% from left, 36.8% from top, directly beyond the tip of the dark needle on the right (at x 998, y 461 in 1254 square; diameter 77 px). Replace ONLY that blue pigment with rich, vivid cherry red (#EB2939). Keep this exact same small circular bead, same size and same position, same restrained glossy highlight on the upper left, slightly darker crimson lower edge, and its short soft neutral contact shadow. Pure red, no orange or pink. Keep a small visible gap to the tip. The red is limited to this single dot.
Do not draw anything else. Preserve the image pixel for pixel outside the dot. No other red anywhere. Preserve the same glacier sky blue and deep cobalt C-shaped folded ribbon, its silk, highlights, shadows, the dark navy pointer and round hub, the pale cool-white face, the exact original frontal view, rounded square silhouette, and original padding. Return one centered full icon. Use identical scale, square canvas and framing, same true transparent alpha outside the rounded tile. No text, no badge or numeral, no other changes.

## B1 冰川蓝

[查看原图](s1-ribbon-glacier-v9.png)

上半段轻亮，下半段深蓝。左侧折面在小尺寸下保持清晰，圆点和指针在 32 像素下靠得较近。

Precise color edit of the supplied CoTray macOS app icon. The input is the exact edit target. Change ONLY the palette.
Glacier palette. Re-dye the upper silk ribbon in crisp luminous glacial sky blue (#55BCFF) with soft ice highlights, turning into saturated true azure around the fold, flowing to a deeper sapphire blue (#0755C3) along the lower stroke. Shadow at the twist is inky navy. Keep the same beautiful light and movement in the ribbon. The pointer is midnight ink (#112644). Make the lone dot vivid azure. The tile is snowy pearl white with only a whisper of icy blue bounce light. A fresh, light, contemporary optical blue gradient. No warm accent, no cyan-green, no orange.
Preserve the exact C silhouette, silky material, subtle fabric texture, twist on the left, tapered hand pointing up-right, the single dot with a small gap to the tip, subtle short contact shadows, and porcelain tile. Preserve all proportions and the perfectly head-on angle, no sides visible. Remove absolutely all purple, lavender, pink, green and magenta, including reflected colors. One image of the same single icon. No text or added details. Same 1:1 frame, scale, transparent padding and clean true alpha outside the rounded-square tile.

### S3 菜单栏编辑记录

Create ONE production transparent macOS menu-bar monogram for CoTray by EDITING the first image. Use image 2 ONLY as the palette and folded ribbon material reference. Image 1 is the exact approved S3 CT letter geometry. Preserve this monogram: a bold uppercase C on the left that sweeps into a horizontal tray under a bold uppercase T on the right, diagonal gap between top arms, a single separate circular dot inside the counter of C. Keep that shared baseline/tray and the open negative space below the T stem. It must instantly read CT at just 18 pt. Do not redesign it into a gauge.
Apply the B1 glacier-blue identity from image 2, with a decisive luminous sky-blue upper portion of the C turning to a rich saturated royal cobalt-blue lower sweep, like ONE silk ribbon folded once midway down the left curve. One crisp angular darker blue reveal at that turn, no fine texture. T is bold clean strong medium azure-blue shading to royal blue. Replace the orange dot with a saturated electric blue dot, perfectly round and optically centered in the open area, around the same weight as the T stem. Make the color change from image 1 obvious. Limit to blue hues, keep high contrast against white and dark graphite alike. No pale or near-black strokes. Maintain optical simplicity: reduce the ribbon to two or three broad clean tonal planes and one very restrained smooth gradient. Front-on, precise sharp contours and broad unbroken shapes. Keep the diagonal transparent seam between C and T as a clean cut about 5% of the whole mark width. Leave a clear transparent gap about 6% of mark width from the bottom of the T to the tray. No contact.
Square canvas, the single CT symbol centered both axes at ~91% canvas width with equal top/bottom padding, retain the wide proportions of image 1. Return true transparent alpha outside AND inside all the letters. No white background, no white tile, no backing shape, no shadows outside shapes, no glow, no outline, no mockup, no writing except the monogram. No dial or needle from image 2. No orange, purple, pink, teal or green.

## B2 钛银红点

[查看原图](s1-ribbon-titanium-v9.png)

整条丝带由银灰过渡到石墨黑，唯一的亮色是红点。红点在小尺寸下可能让人联想到通知提醒。

Neutral titanium palette with ONE tiny red accent. Recolor the upper ribbon to satin titanium silver with a graphite gradient and narrow platinum highlights. The single twist is dark gunmetal. The lower ribbon is rich graphite charcoal with a gently luminous gunmetal crest, still soft silk. Keep enough gray pigment in the upper ribbon to distinguish it against the white tile. Deep near-black pointer, white ceramic tile with neutral light gray shadows. Only the tiny dot at the tip is brightly colored, a pure lacquer signal red (#EA2824). No color casts, no rust, orange or blue. Clean modern industrial design.

## B3 石墨琥珀

[查看原图](s1-ribbon-amber-v9.png)

石墨底板衬出金色丝带和浅色指针。暗色背景中底板边缘较弱，亮色主体仍可辨认。

Dark edition. Recolor the entire white rounded tile to deep graphite-black satin ceramic #191A1E with a softly defined edge in charcoal. Dye the ribbon an exquisite luminous honey amber silk, with a pale champagne-gold upper sweep #FFE6A6, a darker amber turn, and a rich golden yellow lower sweep #E5A12C. Very soft fabric gleam. Change the hand to luminous warm ivory for excellent contrast. The small circular bead becomes bright warm sunflower gold. Dark graphite tile and amber silk form a single elegant high-contrast palette. No blue, no neon glow, no sparkles.
