# 余晖公路 · AFTERLIGHT

在浏览器里玩的 3D 街机赛车游戏：地中海落日下的海岸公路，有分岔路、车流、对手、漂移、氮气、跳台和车库升级。用 Three.js 和 Phaser 制作。

**[点这里直接玩](https://quick-sequoia-8ql1kj6.tmp.now)**

## 操作

| 按键 | 作用 |
| --- | --- |
| W / S | 油门 / 刹车 |
| A / D | 转向 |
| 空格 | 手刹（漂移） |
| Shift | 氮气 |
| R | 脱困 |
| Esc | 暂停 |

## 在自己电脑上运行

需要 [Node.js](https://nodejs.org/)。

```sh
npm install
npm run dev
```

然后打开 http://127.0.0.1:5173 。`npm run build` 生成发布用的 `dist/`，`node --test "tests/*.test.mjs"` 运行测试。

## 文件夹

- `src/`：游戏代码（`game` 玩法、`world` 道路和场景、`render` 画面、`car` 车辆和物理、`audio` 声音、`ui` 界面）
- `public/assets/`：模型、贴图、声音
- `tests/`：自动测试

## 素材来源

- 贴图和环境光：[Poly Haven](https://polyhaven.com/)，CC0，见 [清单](public/assets/polyhaven/SOURCES.md)
- 音效：Kenney、Freesound、Stunt Rally 3、SuperTuxKart，许可为 CC0、CC BY 3.0 和 CC BY 4.0，逐条署名见 [清单](public/assets/sfx/SOURCES.md)
- 中文解说：用 [ElevenLabs](https://elevenlabs.io/) 生成，只随本游戏使用
