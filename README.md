# HELIOS RIFT（日冕裂隙）

一款电影级硬科幻 3D 轨道穿环网页小游戏，基于 **Vite + TypeScript + Three.js (`WebGPU` + 自动 `WebGL2` 回退)** 构建，包含 Blender 5.3.1 制作的带 PBR 贴图与发光通道的 GLB 模型资产、TSL 单通道选择性辉光渲染管线与 Web Audio 实时程序化音效。

## 特性亮点
- **Blender 定制硬科幻 3D 资产**（`public/models/`）：
  - `ship.glb`（13,824 三角面）：流线楔形科研突击艇，哑光陶瓷白装甲 + 深钛灰拉丝结构 + 暗橙警示条纹 + 离子引擎核心与翼尖航行灯发光通道。
  - `ring_module.glb`（11,300 三角面）：带破损外露管线、分层装甲挡板、太阳能帆板与冷蓝/暖琥珀指示灯的戴森环模块化残骸。
  - 完整建模与纹理生成脚本位于 `blender_scripts/`。
- **现代渲染管线**：
  - 使用 `three/webgpu` `WebGPURenderer`（自动回退 WebGL2）与 `THREE.RenderPipeline`。
  - 通过 TSL `mrt({ output, emissive })` 实现单通道**选择性辉光（Selective Bloom）**、`ACESFilmicToneMapping`、轻微暗角与胶片颗粒、`FXAA` 抗锯齿。
  - 气态巨行星分层云带程序化贴图、菲涅尔大气散射光晕、带行星解析阴影投射的冰晶星环与恒星日冕光晕。
- **零外部音频依赖**：Web Audio API 实时合成引擎低频嗡鸣、冲刺涡轮声、能源环和弦、引力弹弓与碰撞音效。
- **即开即玩**：纯静态打包，支持直接部署至 GitHub Pages / Vercel / Cloudflare Pages。

## 操作方式
- **转向**：移动鼠标 / 触摸拖拽，或 `WASD` / 方向键
- **离子冲刺**：按住 `Space` 或鼠标左键（消耗右侧弧形能量条）
- **静音切换**：点击右上角 `SFX` 按钮

## 本地开发与打包
```bash
npm install
npm run dev      # 启动本地开发服务器
npm run build    # TypeScript 检查并打包至 dist/
npm run preview  # 预览打包后的纯静态产物
```

## 部署到 GitHub Pages
仓库已包含 `.github/workflows/deploy.yml`。在 GitHub 仓库页面打开 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**，每次推送到 `main` 分支即会自动构建并发布线上可玩链接。
