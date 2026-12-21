# Identika Web

Статична веб-версія застосунку **Identika** — працює повністю у браузері (усі фото обробляються локально на пристрої користувача).

## Що всередині

- `index.html`, `styles.css` — адаптивний інтерфейс у світлій, темній і системній темах зі шрифтами **Manrope** та **Inter**.
- `js/engine/faceEngine.js` — виявлення обличчя й 478 контурних точок (**MediaPipe FaceLandmarker**), геометрія 5 зон обличчя та 128-d HOG-дескриптор.
- `js/engine/arcFaceEmbedder.js` — запуск квантованої моделі **ArcFace MobileNetV2 (512-d, UINT8)** через **LiteRT.js** (WebGPU з резервом на WASM без потреби у `SharedArrayBuffer` / COOP/COEP заголовках).
- `js/engine/cardExporter.js` — генерація горизонтальної картки `1600×900` (16:9), копіювання PNG у буфер обміну, завантаження та Web Share API.
- `assets/` — шрифти, емблема та модель `arcface_ms1m_quant.tflite` (13 МБ).

## Деплой

Жодного кроку збірки (`npm run build`) не потрібно — усе готово до миттєвої публікації.

### GitHub Pages
1. Завантажте репозиторій на GitHub.
2. У налаштуваннях репозиторію: **Settings → Pages → Source: GitHub Actions**.
3. Workflow `.github/workflows/deploy-pages.yml` автоматично опублікує теку `web/`.

*(Або просто завантажте вміст теки `web/` у корінь окремого репозиторію і виберіть **Deploy from a branch**.)*

### Cloudflare Pages
1. Підключіть репозиторій у **Cloudflare Pages**.
2. **Build command**: залиште порожнім.
3. **Build output directory**: `web`.
4. Або перетягніть теку `web/` через **Direct Upload** (файл `_headers` уже налаштований для кешування й коректних MIME-типів).

## Локальний запуск

```bash
cd web
python3 -m http.server 8080
```

Відкрийте `http://localhost:8080` у браузері.
