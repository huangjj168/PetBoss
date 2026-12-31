# 监工小宠 · PetBoss（Windows 写实动态桌面宠物）

一款基于 **Tauri v2** 的轻量级 Windows 桌面宠物，默认内置 8 套写实动态小奶橘素材与真猫叫音效，支持一键导入自定义宠物皮肤包。

## 核心功能
- **角落自主动态活动**：可在左下角、右下角、底部整条或全屏自由散步、舔爪洗脸、打哈欠蜷缩打盹，非猫身区域自动鼠标穿透，完全不影响办公。
- **多任务敲屏 / 撞屏提醒**：支持同时添加多条定时提醒（仅一次 / 每天重复），到点自动走近敲玻璃或贴脸撞屏并附带真小奶猫叫声；检测到全屏看视频/演示时自动静音降级。
- **提肛跟练 + 办公隐蔽模式**：支持自定义次数与收放秒数、循环提醒与每日打卡，开启「办公隐蔽模式」后自动隐藏敏感字样并静音，按 `Esc` 一键隐藏。
- **Windows 桌面一键整理 + 撤销**：自动定位真实桌面（兼容 OneDrive 桌面），整理前弹窗预览并支持单文件加锁白名单，永久保护 `.lnk`/`.url` 快捷方式，随时一键撤销还原。
- **标准皮肤包热切换**：右键或托盘打开设置面板，点击「导入皮肤包（`.zip`）」即可秒换自家猫狗。

---

## 零折腾打包出 Windows `.exe`（推荐：GitHub 云端自动编译）

你不需要在自己电脑上安装 Rust 或 Visual Studio 编译环境：

1. 在 GitHub 上新建一个仓库（公开或私有均可），把本文件夹里的全部文件上传/推送上去。
2. 打开仓库的 **Actions** 页面，点击左侧 `Build Windows Installer (PetBoss)` → 点击右上角 **Run workflow**（或者在本地执行 `git tag v0.1.0 && git push origin v0.1.0`）。
3. 等待约 5 分钟，云端会自动编译出：
   - **Windows 一键安装包**（`PetBoss_0.1.0_x64-setup.exe`）
   - **免安装绿色版**（`PetBoss-Windows-Portable.zip`）
4. 直接下载发给自己或朋友双击运行即可。

> 提示：个人未购买代码签名证书的软件在 Windows 首次运行时可能会弹出 SmartScreen 提示，点击「更多信息」→「仍要运行」即可。

---

## 如果想在本地 Windows 电脑直接运行开发

提前安装 Node.js 20+、Rust（rustup）和 Visual Studio C++ Build Tools，然后在项目根目录执行：

```bash
npm install
npm run tauri dev    # 实时启动桌宠调试
npm run tauri build  # 本地生成 .exe 安装包
```

---

## 如何制作并分享自家宠物的皮肤包

1. 用自家猫/狗照片通过图生视频工具（推荐**纯绿幕背景 `#00FF00`**，零白边最干净）生成 8 段 5 秒固定机位视频，依次命名为：`idle.mp4`、`walk.mp4`、`knock.mp4`、`slam.mp4`、`kegel_squeeze.mp4`、`kegel_relax.mp4`、`groom.mp4`、`sleep.mp4`。
2. 运行配套脚本一键抠像并打包成标准皮肤包：

```bash
# 绿幕视频（推荐，最快最干净）
python tools/make_skin.py --input ./my_videos --name "我家布偶" --mode green

# 白底视频使用 AI 语义抠像（需 pip install rembg onnxruntime）
python tools/make_skin.py --input ./my_videos --name "我家布偶" --mode rembg
```

3. 打开「监工小宠 PetBoss」设置面板 → 点击 **导入皮肤包**，选中生成的 `我家布偶_skin.zip` 即可生效。
