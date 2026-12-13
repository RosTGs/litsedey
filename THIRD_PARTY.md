# Состав Лицедея 0.7.0

Код и документация Лицедея распространяются по [лицензии MIT](LICENSE). В дереве исходников находятся редактор, локальный сервер, оболочка macOS, тесты, руководства, встроенная графика мастерской Vega и проект «Посох дождя» (Rainkeeper). Иллюстрации для Vega созданы с помощью ImageGen. [Ведомость внешних компонентов](vendor-manifest.json) содержит размеры и SHA-256 каждого включённого файла.

## Файлы сторонних проектов в дереве

| Материалы | Источник и условия |
| --- | --- |
| `vendor/um/*.py` | Python-модули из [Universal Modder](https://github.com/rehan-remade/universal-modder/tree/2c2201437ca676fb4e5f06a18fff6e8db99eef0f). © 2026 Rehan and universal-modder contributors. [MIT](vendor/LICENSE-universal-modder) |
| `web/fonts/InterVariable.woff2` | [Inter](https://github.com/rsms/inter). © 2016 The Inter Project Authors. [SIL Open Font License 1.1](web/fonts/LICENSE.txt) |
| `web/vendor/mediapipe/` | Выборка из [@mediapipe/tasks-vision 1.1.0](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/1.1.0), CJS и WebAssembly с файлами загрузчика. [Apache License 2.0](web/vendor/mediapipe/LICENSE), [метаданные](web/vendor/mediapipe/package.json), [уведомление о конфиденциальности](https://goo.gle/mediapipe-privacy) |

## Компоненты, устанавливаемые отдельно

- [requirements.txt](requirements.txt) задаёт версии Pillow, NumPy, psd-tools и websocket-client. [requirements-mcp.txt](requirements-mcp.txt) задаёт версию Python SDK для MCP. Пакеты и их зависимости устанавливаются в локальные окружения Python из реестра пакетов.
- Файл модели MediaPipe Face Landmarker в комплект не входит. [Установщик](tools/install_camera.py) по команде пользователя получает его у поставщика. [Адрес файла и SHA-256](web/vendor/mediapipe/SOURCE.json) закреплены для этой версии. Перед использованием проверьте условия поставщика модели.
- Для некоторых импортов и экспорта нужны отдельно установленные программы. Импорт runtime обращается к локальной библиотеке Cubism Core (`LITSEDEY_CUBISM_CORE`). Экспорт через PSD2Live запускает её локальный CLI (`LITSEDEY_PSD2LIVE`). Внешний редактор Cubism можно подключить к его API. SDK, библиотеки Cubism, примеры сторонних персонажей, модели ИИ и исполняемые файлы внешних продуктов в дереве отсутствуют.
- Генерация через ComfyUI и fal выполняется по выбору пользователя на настроенном им сервере или в облачном сервисе. Ключи и рабочие данные в комплект не входят.
- Для сборки на macOS используются инструменты Apple. Для части тестов нужны Node.js и дополнительно Playwright. [Установка и проверка](docs/INSTALL.md).
