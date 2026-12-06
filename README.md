# Silike Android（WebUI 折中方案）

把 silike 的完整前端（`run.silike.app`）装进 Android WebView，通过内嵌本地 HTTP 服务提供
`crossOriginIsolated` 环境，让 WASM 运行时、OPFS、SharedArrayBuffer 正常工作；同时通过
JS Bridge 叠加「桌面自定义」功能。

> 本工程只包含壳工程、前端资源与桌面自定义层；156MB 的系统镜像按体积原因不打包进 APK，
> 放在外部目录按需读取。

---

## 一、原理

```
┌─────────────────────────────────────────────────┐
│  WebView                                        │
│   ├─ silike 前端 (index.html / silike.js / ...)  │
│   ├─ NEO WASM 运行时 (2.2MB)                     │
│   └─ desktop.js（桌面自定义）                     │
│          ↕ JS Bridge (SilikeDesktop)             │
├─────────────────────────────────────────────────┤
│  WebAssetServer (NanoHTTPD, 127.0.0.1:随机端口)  │
│   ├─ assets/web/*          → 前端/运行时          │
│   ├─ /sdcard/.../root-image/* → 镜像分片           │
│   └─ 全部响应带 COOP/COEP 头 → crossOriginIsolated │
└─────────────────────────────────────────────────┘
```

**为什么要用本地 HTTP 服务而不是 `file://`？**
silike 用 `SharedArrayBuffer` 和多线程 WASM，浏览器只在跨源隔离
（`Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp`）下
才开放这些能力。`file://` 拿不到跨源隔离，所以必须走 HTTP。

---

## 二、目录结构

```
silike_android/
├── app/src/main/
│   ├── java/com/silike/android/
│   │   ├── MainActivity.java          # WebView 宿主、文件选择、生命周期
│   │   ├── WebAssetServer.java        # 本地 HTTP 服务 + COOP/COEP 头
│   │   ├── DesktopBridge.java         # JS Bridge（桌面自定义 API）
│   │   └── DesktopPrefs.java          # SharedPreferences 持久化
│   ├── assets/web/                    # silike 完整前端 + 运行时
│   │   ├── index.html                 # 已注入 desktop.js
│   │   ├── desktop.js                 # 桌面自定义层（本工程新增）
│   │   ├── silike.js / home.js / ...  # silike 原始前端
│   │   ├── prepared.json
│   │   ├── root-image/*.parts.json
│   │   └── runtime/<hash>/            # silike-runtime.js/.wasm/image_fetch.js
│   └── AndroidManifest.xml
├── build.gradle / settings.gradle
└── README.md
```

镜像分片（39 个 `.part.gz`，约 56MB）放在：
```
/sdcard/Download/DSH-Go/silike/root-image/
```
（`WebAssetServer` 会把 `/root-image/xxx` 请求映射到这个目录）

---

## 三、编译

在装有 Android Studio / JDK 17 / Android SDK 35 的电脑上：

```bash
# 用 Android Studio 打开 silike_android 目录，点 Run
# 或命令行：
cd silike_android
./gradlew assembleDebug
```

输出：`app/build/outputs/apk/debug/app-debug.apk`

---

## 四、桌面自定义功能

网页右下角齿轮按钮打开设置面板：

| 功能 | 说明 |
|---|---|
| 壁纸 | 内置 6 种渐变主题 + 自定义图片文件 |
| 主题 | dark / light / ocean，通过 CSS 变量覆盖 |
| 标签大小 | small / normal / large |
| 每行图标数 | 滑块 2–6 |
| 图标排序 | 长按 App 图标 → 上移/下移 |
| 隐藏 App | 长按图标 → 隐藏/显示 |
| 重置 | 恢复默认并刷新 |

所有设置通过 `DesktopBridge` 存进 `SharedPreferences`，重启保留。

JS 侧 API（`window.SilikeDesktop`）：
`getSettings / getWallpaper / setWallpaper / getTheme / setTheme /
getDensity / setDensity / getLabelSize / setLabelSize /
getOrder / setOrder / getHidden / setHidden / pickWallpaper / reset`

---

## 五、已知限制（重要）

1. **WebView 跨源隔离**：需要较新的 Android System WebView（Chrome 96+）。
   若 `crossOriginIsolated` 为 false，silike 会在启动页报错。
2. **OPFS 同步句柄**：`createSyncAccessHandle` 在 WebWorker 中使用，Android WebView 支持
   取决于版本；部分旧 WebView 可能不支持。
3. **镜像外置**：156MB 镜像不放 APK，必须先把 39 个分片放到外部目录。
   本工程已在本机复制好，换设备时需重新准备。
4. **性能**：这是 WebView 方案，跑的是 WASM JIT，比 NDK 原生方案慢。GPU/音频/网络在
   浏览器版 silike 里尚未完全实现（官网说明）。
5. **IPA 来源**：silike 只运行未加密 IPA（自编译、开源或已解密的自有应用）。

---

## 六、镜像分片准备脚本

如果换设备，用 `prepare_image.py` 从 `run.silike.app` 重新下载 39 个分片：

```bash
python3 prepare_image.py   # 下载到 /sdcard/Download/DSH-Go/silike/root-image/
```

（脚本见工程根目录，内含 SHA256 校验，与 silike 官方清单一致）
