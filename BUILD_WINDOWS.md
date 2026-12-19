# Сборка Tarkov PvE Pilot под Windows (`.exe` и установщик `.msi` / `.exe`)

Для 0.6.6 RC S2–S4 см. [полный блок PowerShell и проверку сборки](TEST-REPORT.md#повторная-сборка-066-rc).

Проект написан на **Tauri v2** (`Rust` + `React/TypeScript` + системный `WebView2`). Приложение работает полностью локально в режиме **PvE** на русском языке и не внедряется в процесс игры.

---

## Способ 1. Локальная сборка на вашем Windows-ПК

### 1. Необходимые компоненты (ставятся один раз)
1. **Node.js 20+** (рекомендуется LTS 22): [https://nodejs.org/](https://nodejs.org/)
2. **Rust + MSVC Build Tools:**
   - Скачайте и установите [Build Tools for Visual Studio](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (в установщике отметьте галочку **«Разработка классических приложений на C++» / Desktop development with C++**).
   - Установите Rust через `rustup-init.exe`: [https://rustup.rs/](https://rustup.rs/)
3. **WebView2 Runtime:** уже встроен в Windows 11 и большинство сборок Windows 10 (если отсутствует — [скачать Evergreen Bootstrapper](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)).

### 2. Команды сборки
Откройте PowerShell в папке проекта. Для каждой копии используйте отдельный каталог Cargo. У базового RC и S2–S4 одинаковые имена и версии пакетов, поэтому из общего каталога может загрузиться библиотека другой сборки.

```powershell
# 1. Установить зависимости из lock-файла
$env:CARGO_TARGET_DIR = Join-Path $PWD 'src-tauri\target'
npm.cmd ci --ignore-scripts --no-audit --no-fund

# 2. (Опционально) Запустить в режиме разработки с живой перезагрузкой
npm.cmd run tauri dev

# 3. Проверить интерфейс, ядро и приложение Windows
npm.cmd test
npm.cmd run test:regression -- --maxWorkers=2 --minWorkers=1
cargo.exe test --locked --release -j 2 --manifest-path src-tauri\Cargo.toml --workspace --lib

# 4. Собрать готовый Windows .exe и установщик
npm.cmd run tauri build -- --ci -- --locked
```

### 3. Где появятся готовые файлы
После успешного завершения `npm run tauri build`:
- Портативный бинарник: `src-tauri\target\release\tarkov-pve-pilot.exe`
- Установщик NSIS (`.exe`): `src-tauri\target\release\bundle\nsis\`
- Установщик MSI (`.msi`): `src-tauri\target\release\bundle\msi\`

### 4. Проверка содержимого без установки

После локальной сборки выполните `python.exe scripts/check_windows.py` в той же папке и с тем же `CARGO_TARGET_DIR`. Для проверки нужны Python 3.9+, 7-Zip и WiX 3 из кэша Tauri или `PATH`. Скрипт проверяет архитектуру EXE, наличие импорта `CoDecrementMTAUsage` после исправления OCR, имена JS и CSS из `dist/assets` и соответствие команд профилей исходникам. Затем он извлекает приложение из обоих установщиков. Для этих неподписанных сборок допускается только замена трёхбайтовой метки Tauri.

---

## Способ 2. Автосборка в облаке через GitHub Actions

В репозитории уже настроен workflow [`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml).
1. Залейте папку `tarkov-pve-pilot` в свой репозиторий на GitHub (приватный или публичный).
2. Откройте вкладку **Actions** → выберите **Build Windows Desktop App** → нажмите **Run workflow**.
3. После завершения скачайте архив `tarkov-pve-pilot-windows` с готовым `.exe` и установщиками.

---

## Где хранятся настройки и прогресс квестов на Windows

Все данные хранятся локально в `%APPDATA%\dev.tarkovpve.pilot\`:
- `settings.json` — пути EFT, настройки очистки, хоткеи и режим окна. Очистка выключена до подтверждения папки.
- `quest_progress.json` — исходный журнал до выбора профиля.
- `quest_profile.json` — текущий выбор профиля и даты вайпа.
- `profiles\<ID>\<ГГГГММДД>\quest_progress.json` — отдельные журналы с уровнем, квестами и выполненными подзадачами.
- `map-images\` — локальные копии выбранных изображений карт.
- `quest_pin_overrides.json` — ваши ручные поправки координат подзадач;
- `user_markers.json` — ваши личные метки и заметки на картах;
- `custom_maps.json` — откалиброванные по 2 точкам собственные картинки карт;
- `cache\` — офлайн-кеш данных `tarkov.dev` и скачанных SVG-карт.
