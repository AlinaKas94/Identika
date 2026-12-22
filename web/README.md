# Identika Web

Статична веб-версія застосунку **Identika** — працює повністю у браузері (усі фото обробляються локально на пристрої користувача).

## Що всередині

- `index.html`, `styles.css` — адаптивний інтерфейс у світлій, темній і системній темах зі шрифтами **Manrope** та **Inter**, порівняння накладкою (**«Шторка» / «Прозорість»**) по кліку на кружечок із `%`.
- `sw.js` — Service Worker з окремим кешем оболонки застосунку та постійним кешем моделей/WASM для швидкого запуску й офлайн-роботи.
- `js/engine/faceEngine.js` — виявлення облич (**MediaPipe FaceLandmarker + Full-Range BlazeFace** із фільтром хибних спрацьовувань), 478 контурних точок, геометрія 5 зон, 128-d HOG-дескриптор і перевірка якості/ракурсу фото.
- `js/engine/arcFaceEmbedder.js` — запуск моделі **EdgeFace-S (`edgeface_s_gamma_05.onnx`, 512-d, FP32)** через **ONNX Runtime Web** із подвійним проходом (**TTA**: оригінал + дзеркало) та однопотоковим WASM без потреби у `SharedArrayBuffer` / COOP/COEP заголовках.
- `js/engine/cardExporter.js` — генерація горизонтальної (`1600×900`, 16:9) та вертикальної (`1080×1440`, 3:4) карток порівняння, копіювання PNG у буфер обміну, завантаження та Web Share API.
- `js/engine/historyStore.js` — локальна історія останніх 5 порівнянь у `IndexedDB` (~250–350 КБ у стисненому JPEG, без відправки на сервер).
- `assets/` — шрифти, емблема та модель `edgeface_s_gamma_05.onnx` (14.1 МБ).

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

## Ліцензія та атрибуція моделі

Використовуються попередньо навчені ваги **EdgeFace-S** (George et al., [Idiap Research Institute / EdgeFace](https://github.com/otroshi/edgeface), *IEEE T-BIOM 2024*, код під BSD 3-Clause), конвертовані з PyTorch у формат **ONNX** через [yakhyo/edgeface-onnx](https://github.com/yakhyo/edgeface-onnx). Ваги моделі поширюються виключно для некомерційного / навчального використання за ліцензією [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) з урахуванням академічних обмежень датасету WebFace.

