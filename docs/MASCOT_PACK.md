# 桌宠包与许可

公开版本不预装桌宠美术，包括 Cindy 模板与 Petdex 包。全新配置没有桌宠时，主面板正常打开，桌宠窗口保持隐藏；导入后显示所选资源。不会以自制形象替代。

此前下载的 50 个 Petdex 包未能确认再分发许可，已退出公开分发。拥有者的本机副本可继续作为用户资源使用；本仓库不授予这些资源使用或再分发权。

## 选择和本机导入

齿轮 →「外观与桌宠」，或在桌宠上右键打开选择器。按名称搜索，选择立即生效并保存。悬停的换肤按钮可轮换皮肤；导入取消、读取错误与重试不应丢失原选择。

用户目录为 `<userData>/mascots/`，具体 userData 见 [部署说明](DEPLOYMENT.md)。不要把私人资源复制回 `desktop/assets/mascots/`。

静态资源支持 PNG、SVG、WebP、GIF；文件名作为 id。可用 `manifest.json` 指定默认值和标签：

```json
{"default":"my-pet","labels":{"my-pet":"我的宠物"}}
```

已选资源缺失时，按用户默认 → 首个可用本机项回退；没有任何可用资源时保持无桌宠，不显示失效图片，也不会自动联网下载。

## 动画包

选择「导入 Codex 宠物」中的 `pet.json` 或所在目录，资源复制到本机用户目录。只读取图片与动画元数据，不执行包内程序。目录示例：

```text
mascots/my-pet/
  pet.json
  spritesheet.png
```

```json
{
  "id": "my-pet",
  "displayName": "My Pet",
  "spriteVersionNumber": 1,
  "spritesheetPath": "spritesheet.png",
  "frameWidth": 192,
  "frameHeight": 208,
  "columns": 8,
  "rows": 9,
  "states": {
    "idle": {"row": 0, "frames": 6, "durationMs": 160}
  }
}
```

默认是 8 列 × 9 行；v2 为 8×11。行对应 idle、running-right、running-left、waving、jumping、failed、waiting、running、review。有效帧数依次为 6/8/8/4/5/8/6/6/6，可通过 `states` 显式覆盖，避免播放透明占位帧；额外两行目前不参与状态机。

路径不能越出包目录，缺失图片或损坏 JSON 的包被忽略。目录符号链接不被扫描为包。确认自己拥有导入和使用权，公开再分发需单独审核许可。

## 验收

```sh
npm run e2e:desktop:appearance
npm run e2e:desktop:mascots
```

前者验证无资源空态、本机导入、搜索、切换、错误恢复和重启保留；后者用生成的合成精灵图验证帧推进与状态，不依赖私人美术文件。
