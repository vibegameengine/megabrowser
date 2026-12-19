# Архитектура: Magma, Bedrock и MegaBrowser

## Три продукта

1. **Magma** — модульный веб-рантайм на базе **Gecko + V8**.
   - Вся функциональность разделяется на чёткие подключаемые модули с явными границами (сеть, рендеринг/WebRender/WebGPU, модель процессов e10s/IPC, OS sandbox, политики безопасности/SOP, профили и хранилища, медиа-декодеры/энкодеры).
   - Сама Magma не навязывает «всё сразу»: конечный продукт включает только нужные модули.
2. **Bedrock** — лёгкий, чистый, максимально быстрый рантайм поверх **Magma** для игр и нативных приложений (альтернатива CEF / Electron).
   - Отключает ненужные браузерные модули (профили, историю, браузерный sandbox/политики, лишние подсистемы Firefox).
   - Фокус: минимальный RAM, минимальный размер дистрибутива, максимальная скорость старта и рендера.
3. **MegaBrowser** — полноценный веб-браузер поверх **Magma**.
   - Подключает полный набор браузерных модулей: многопроцессную архитектуру **e10s** (общий Parent/сеть + общий GPU-процесс + изолированные content-процессы в Windows Sandbox), личности/профили, полный security-слой и медиа-стек.

---

## Три главные цели проекта

| Приоритет | Цель | Целевой ориентир | Текущее состояние (2026-11-28) |
|---|---|---|---|
| **1** | **Минимум памяти (RAM)** | Существенно меньше CEF / Electron / Chrome по Private Working Set (без гигабайтных утечек и дублирования подсистем) | `~150 МБ` на вкладку из-за full-parent процесса на каждую вкладку; аудит в [v8-memory-optimization.md](v8-memory-optimization.md) и [v8-internals-memory-research.md](v8-internals-memory-research.md) |
| **2** | **Быстродействие** | Не хуже Chromium / Electron / Firefox по JS/DOM, рендерингу, WebGL/WebGPU и времени открытия вкладок | SP3: **`27.54–27.56`** (быстрее Chrome `25.74` и Firefox `27.05`); холодный старт вкладки ~`310 ms` (локально) / ~`1.3 s` (сеть) из-за отсутствия e10s, общего GPU/сети и кэша шейдеров |
| **3** | **Минимальный размер** | **Bedrock: ~50–100 МБ** (не 200–300+ МБ); **MegaBrowser:** полный браузерный стек без лишнего груза | Сейчас единая сборка `xul.dll = 194.3 МБ` (+ ~50 МБ зависимых DLL) со всеми подсистемами Firefox |

---

## Целевая карта модулей Magma

| Модуль | Ответственность | Bedrock (игры / приложения) | MegaBrowser (браузер) |
|---|---|---|---|
| **Core JS/DOM** | V8 + Gecko DOM/Layout/CSS/WASM | Вкл | Вкл |
| **Rendering / GPU** | WebRender, D3D11/ANGLE, WebGL, WebGPU (Dawn), дисковый кэш шейдеров | Вкл (in-process или лёгкий GPU) | Вкл (**общий GPU-процесс**) |
| **Process Model / IPC** | Однопроцессный embed vs **e10s** (Parent + GPU + Content) | Опционально лёгкий / single-process | **Обязательно e10s** (уход от `MOZ_FORCE_DISABLE_E10S=1`) |
| **OS Sandbox** | Windows Sandbox (Low/AppContainer, Job, mitigations) | Выкл / минимальный | **Вкл (обязательно для content/GPU)** |
| **Security & SOP** | Cross-origin изоляция, CSP, SafeBrowsing/политики, Private Mode | Базовый минимум | **Полный стек** ([security-audit.md](security-audit.md)) |
| **Network** | Necko (HTTP/2, HTTP/3, TLS, общий DNS/connection pool, кэш) | Минимальный / локальные ассеты + опц. HTTP | **Общий сетевой стек в Parent/Socket процессе** |
| **Profiles & Storage** | Личности, SQLite, cookies, IndexedDB, LocalStorage | По запросу (легковесный) | **Полная изоляция личностей + in-memory Private** |
| **Media Codecs** | Видео/аудио декодеры, энкодеры, MSE, WebAudio, WebRTC | По выбору (вырезаемые модули ради 50–100 МБ) | Полный браузерный набор |

---

## Архитектурные ограничения и инварианты

- **Запрещено смешивать бренды в публичных интерфейсах:** `VgeBedrock` — старое внутреннее имя, не должно попадать в User-Agent или UI MegaBrowser.
- **Уход от однопроцессного браузера:** `MOZ_FORCE_DISABLE_E10S=1` для MegaBrowser является временным наследием прототипа и подлежит замене на полноценный e10s (общий Parent/сеть + общий GPU-процесс + песочные Content-процессы). Это одновременно закрывает:
  1. безопасность (`F-03` Windows Sandbox и изоляцию вкладок),
  2. память (отсутствие дублирования GPU/WebRender/NSS/Necko/SQLite в каждой вкладке),
  3. скорость старта вкладок (мгновенное открытие без повторного подъёма сети и GPU).
- **Связанные документы:** [security-audit.md](security-audit.md), [v8-memory-optimization.md](v8-memory-optimization.md), [v8-internals-memory-research.md](v8-internals-memory-research.md), [experiment-log.md](experiment-log.md).
