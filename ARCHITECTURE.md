# SoundWorld AR — архитектура и точка продолжения разработки

<!-- CURRENT-WORK:BEGIN -->
## Актуальная архитектура и рабочий приоритет — 03.12.2026

Программный HEAD: текущий атомарный main-коммит с этой записью (родитель e622023961b12edb2f6629909b60ca5ca8c8062f); последняя архитектурная точка §146, §§140–145 — предыдущие пакеты. Старые сведения ниже — история.

Существующий путь: явный Play → MusicEngine (новая фабрика fermata-session-engine.ts пока не зарегистрирована) → внешний независимый допуск + inspectFermataPackage/calibration → fermata-session.ts → базовый запрос MusicControlPlanner/buildMusicRequest/conditioning без ожидания датчиков → AdaptiveMidiSource → MNN → собственный REMI+ / MIDI → Sonivox → verified-midi-pcm-bridge → GeneratedPcmSession → native-pcm/Android AudioTrack + существующее WAV-хранилище. Необязательные сенсоры через fermata-live-inputs.ts уточняют следующую композицию, не блокируют первый запрос. continuous-midi-scores ограничивает очередь/отмену/предзагрузку, fermata-prefetch-policy ограничивает дополнительную нагрузку по реальным ресурсам.

Новая связь: AudioTrack head→playedFrames→matching session/счётчики→typed observePlaybackState; Stop/Pause подтверждает освобождение службы и writer owner, новый запуск защищён до подтверждения. Новый пакет §143: read-only admission с отменой/таймаутом, cleanup датчиков сохраняется до подтверждения, события при смене маршрута ограждены, foreground startup только из RESUMED, проверка MainActivity в APK. Новый пакет §144: undo подтверждённой атмосферы через существующую команду, независимые cleanup микрофона/шагомера, точный SHA-256 и ссылки обоих Release assets. Новый пакет §145: независимые нативные команды датчиков, destroyed guard Pause/Stop, отзыв unplayed sensor-conditioned music по revision, точный Android CLI archive cache. Новый пакет §146: нативный retained pause без flush с тем же AudioTrack/PCM, typed bridge и Android route/lifecycle guards, безопасные AAB paths. Недостающие связи: production Play, интеграция retained pause с producer/MusicEngine (обычный Pause пока завершает службу, Resume — новый Play), сквозной звук и интеграционная приёмка. Внешние условия: подлинная 16-bin velocity и независимый лицензионный допуск; сохранять BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE, SkyTNT резерв. Не менять готовые модули без необходимой связи/регрессии.

Следующие блоки: №3 фактические незавершённые Android API 31–37 (permission/lifecycle/service/route/storage/resource/recovery); №15 завершить связанное управление и последовательную адаптацию; №2 точная классификация CI, проверенные кеши, упаковка и релизная доставка. APK №202 и Fermata №98 success: предыдущие изменения подтверждены. Текущий пакет: Java head PASS и 13/13 isolated AAB helper PASS; новый CI/unsigned diagnostic AAB не подтверждены. Продолжать указанные блоки; детали в PROGRESS.md. Целевые проверки по транзитивным входам; один итоговый CI. Нативная сборка и успешная диагностика не доказывают production звук.

Обновлять актуальный блок вместе с PROGRESS.md и AGENTS2.md один раз за пакет. Полная история и детальные архитектурные контракты ниже сохраняются и читаются по необходимости.
**Обязательный порядок чтения (уточнён пользователем 03.12.2026; заменяет прежнюю сокращённую формулировку):**

- **Пункт №3. Чтение AGENTS2.md.** Если правила не менялись, использовать уже известные инструкции. Не перечитывать весь документ заново. Сверять актуальность известных правил по версии файла; если версия изменилась, проверить изменения действующих правил, а если предыдущие инструкции недоступны или их актуальность нельзя подтвердить — прочитать необходимые действующие правила. Не считать неизвестные или изменённые правила уже прочитанными.
- **Пункт №5. Чтение PROGRESS.md.** Читать только актуальную сводку, оставшиеся задачи и точку остановки. Не перечитывать всю историю разработки. Использовать актуальный блок в начале файла; при его несогласованности с последней записью уточнить только текущие сведения.
- **Пункт №6. Чтение ARCHITECTURE.md.** Читать только описание той части приложения, над которой предстоит работать, включая необходимые связанные контракты. Не перечитывать остальные разделы без необходимости.

История сохраняется. При реальной необходимости уточнить действующее правило, текущее состояние или технический контракт обращаться только к конкретному относящемуся к задаче фрагменту. Обязательные ограничения AGENTS.md, действующие требования безопасности и необходимые зависимости сохраняются. Номера 3, 5, 6 относятся к уточнению рабочего процесса пользователем, а не к постоянным ID направлений или нумерации разделов AGENTS2.md.

**Дополнительное уточнение рабочего цикла:** §141 применяет утверждённые 11 исключений, 16 сокращений и 12 объединений по AGENTS2.md §17.6 к затронутому коду, проверкам, точным кешам, CI, безопасному сохранению и выпуску. Это предыдущее документальное уточнение; текущая точка — §146.
<!-- CURRENT-WORK:END -->

> **Действующая точка на 2026-12-01 — §62 в конце документа.** Пользователь утвердил собственный совместимый декодер Fermata на основе найденной реконструкции RSE. Сохранены оригинальный формат, Fermata/MNN, управление жанрами и защитные условия. Сведения о прежних блокерах, APK и CI ниже являются историческими; не считать ожидание автора обязательным условием реализации.

**Дата сверки:** 30 ноября 2026  
**Репозиторий:** BauRP/pixel-perfect-replica  
**Рабочая ветка:** main  
**Проверенный HEAD:** 17b3a371c9954ff85c0959caef801306c732dfb0

Этот документ предназначен для передачи проекта другому помощнику или разработчику. Он описывает фактическую структуру, границы готовности, путь данных и текущий технический блокер. Это не обещание, что все компоненты уже работают как единая музыкальная система.

---

## 1. Краткий статус

SoundWorld AR — Android-приложение с офлайн-интерфейсом, анализом окружения и активности, маршрутизацией микрофонов, музыкальным планировщиком, аудиоконвейером, историей WAV и подготовленным путём интеграции настоящей инструментальной модели Fermata.

Главное различие проекта:

- UI, настройки, обработка сигналов, история, экспорт, диагностические и многие нативные адаптеры уже разработаны.
- Fermata-интеграция продвинута дальше простого плана: есть оригинальный словарь, компилятор управляющей шапки, native bridge, код MNN inference, подготовка model package, кандидат MIDI→PCM синтезатора и CI-компиляция ARM64 библиотек.
- Но полный музыкальный путь всё ещё не завершён: MNN export job блокируется ошибкой теста, оригинальный REMI+ декодер не реализован, полный soundbank/лицензионный комплект не упакован и не принят, production MusicEngine остаётся UNAVAILABLE.

**Не считать успешную APK-сборку подтверждением генерации музыки.** Последняя подтверждённая APK №59 является диагностической Android-сборкой без полного Fermata music bundle.

## 2. Репозиторий и технологическая основа

Единственная рабочая копия проекта — GitHub-репозиторий BauRP/pixel-perfect-replica, ветка main. Новые ветки и дубли репозитория не создавать.

По package.json:
- React 19 и React DOM.
- TanStack Router / TanStack Start.
- Vite и TypeScript.
- Vitest для тестов.
- Capacitor 8 для Android host и связи web-приложения с нативными Java/JNI компонентами.
- Android-часть собирается через Gradle и GitHub Actions.

capacitor.config.ts задаёт appId kz.soundworld.ar, appName SoundWorld AR и webDir dist-android. Android использует локальный web bundle, а не удалённый app server. В приложении запрещено делать сетевую загрузку модели обязательным условием запуска или генерации.

Основные области исходников:
- src/components/sw/ — интерфейс SoundWorld: AppShell, страницы студии/истории/диагностики, сообщения об ошибках.
- src/lib/sw/ — предметная логика: настройки, адаптеры, выбор жанров и инструментов, музыкальный режиссёр, активность и окружение, Fermata bridge, MIDI/PCM, история и WAV.
- src/test/ — Vitest-проверки предметной логики.
- native/android/ — нативные Capacitor plugins и JNI.
- scripts/ — проверяемые Python/Node build helpers и контрактные тесты.
- .github/workflows/ — обычная Android APK-сборка и отдельная developer-side Fermata/MNN pipeline.

AGENTS.md содержит обязательные ограничения Lovable и проекта. Не изменять generated files, Lovable-managed sections, миграции и секреты без соответствующего разрешения/способа.

## 3. Архитектура по слоям

### 3.1. Интерфейс

UI находится в src/components/sw. UI должен показывать доступность функций через typed adapters, а не напрямую вызывать микрофон, YAMNet, MNN или JNI.

Готовность интерфейса по последней таблице PROGRESS.md: 100%. Не перепроектировать и не менять внешний вид в рамках работы над Fermata, если пользователь отдельно этого не просил.

### 3.2. Контракты адаптеров

src/lib/sw/engine.ts задаёт интерфейсы:
- MusicEngine;
- EnvironmentAnalyzer;
- AudioDeviceRouter;
- ActivityProvider;
- MusicLibrary;
- BackgroundAudioBridge;
- PerformanceMonitor;
- Permissions.

Есть Result union с явными кодами UNAVAILABLE, NOT_IMPLEMENTED, PERMISSION_DENIED, TIMEOUT и ERROR. Начальное состояние — unavailableAdapters. registerAdapters() служит точкой dependency injection.

Принцип: экран не должен обещать доступность отсутствующего native компонента. Не заменять ошибки фальшивым успехом.

src/lib/sw/fermata-native.ts устанавливает только реальную проверку доступности Fermata. Даже при наличии отдельных native методов остальные операции движка сохраняют unavailable-поведение, пока полный end-to-end генератор не принят. Функция explainFermataAvailability() объясняет, почему модель отсутствует, неполна или не готова.

### 3.3. Настройки и музыкальный режиссёр

src/lib/sw/settings.ts — версия настроек и миграция сохранённых пользовательских данных. Новые поля добавлять через существующий механизм миграции.

src/lib/sw/music-preferences.ts, music-control.ts, effective-preferences.ts и связанные модули превращают пользовательские жанры, поджанры, любимые/нежелательные/исключённые инструменты, настроение, темп, шаги и события окружения в MusicRequest и музыкальный план.

Различать три состояния предпочтений:
- любимое/предпочтительное;
- нежелательное, но допустимое в крайнем случае;
- жёстко исключённое, которое нельзя использовать.

Жёсткие исключения важнее автоматической аранжировки. Автоматические события окружения и активности обновляют последующие композиции, но не должны произвольно портить уже работающую генерацию.

### 3.4. Окружение и активность

YAMNet используется для классификации окружения. Микрофонная маршрутизация и шагомер управляются через адаптеры, а не прямыми вызовами UI.

src/lib/sw/fermata-live-inputs.ts:
- создаёт live inputs только в явном сеансе;
- не запрашивает микрофон и не начинает захват при открытии приложения;
- запускает микрофон и шагомер после явного Play и прохождения проверок пакета;
- последовательно управляет запуском/остановкой через SerialNativeOperations;
- освобождает только действительно остановленные ресурсы;
- прекращает захват при скрытии WebView, musicOnlyMode или закрытии сеанса;
- обновляет выбор audio route при изменении пользовательских настроек.

События микрофона проверяются по возрасту, доверенной атмосфере и confidence. Шаги/темп учитываются только при актуальном событии и нужном состоянии сеанса.

### 3.5. Подготовка Fermata conditioning

src/lib/sw/fermata-conditioning.ts:
- превращает MusicRequest в проверенную строковую шапку Fermata;
- валидирует жанр, ensemble, tempo, key/mode, размер, GM-программы и drums;
- учитывает жёсткие исключения, GM-алиасы и выбранные инструменты;
- запрещает choir и голосоподобные программы;
- не подменяет домбру или неподдерживаемый инструмент случайным GM-инструментом;
- формирует token strings, а не numeric ID, ноты, MIDI или PCM.

Тесты находятся в src/test/fermata-conditioning.test.ts. Они проверяют формат шапки, точные позиции токенов, запрет вокала, соответствия General MIDI, исключения и выбор жанра.

Эта часть является реальной подготовкой запроса, но сама по себе не является музыкальной генерацией.

## 4. Fermata / MNN: фактический конвейер

### 4.1. Закреплённая модель и словарь

Выбранная модель: haster/Fermata-0.2B-v1. Не менять на другую модель без решения пользователя.

Текущая закреплённая upstream revision:
18b647098f579ee41db67c0ad4c7f7f39ce0eac1

Контрольные значения:
- Vocabulary size: 9507.
- Original vocab.json SHA-256: 40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224.
- Original tokenizer/bpe.json SHA-256: edd9083af2f7c4aa34efdd0df41ef46c8f424db34d35522d7107c489a6ea1a09.
- BPE merge pairs: 7348.
- Base tokens: 1981.
- Boundary tokens: 174.
- Codec: bar-major REMI+.
- Ticks per quarter: 24.
- Context limit: 4096 tokens.
- Codec manifest помечает tokenizationForCheckpoint как atomic и bpeMergesAppliedDuringTraining как false.
- В model card задокументирована особенность ударных: drum pitch offset +1 GM key. В текущем codec manifest исправление ещё не применено; оно должно попасть в проверенный MIDI decoder.

scripts/fetch_fermata_vocabulary.py скачивает небольшие оригинальные tokenizer-файлы в developer-side CI, сравнивает ревизию, лицензионные метаданные и хеши. Это не runtime-загрузка на телефоне. Успешное скачивание словаря не означает, что полные веса или музыкальный decoder подключены.

### 4.2. Экспорт модели

scripts/prepare_fermata_mnn.py предназначен для конвертации реальных закреплённых весов через официальный MNN exporter версии 3.6.1.

Он:
1. Проверяет закреплённую ревизию модели и Apache-2.0 metadata.
2. Проверяет исходные hashes vocabulary и BPE.
3. Проверяет полный mapping token → исходный ID без перенумерации.
4. Сохраняет исходные codec/BPE сведения в codec manifest.
5. Создаёт compatibility WordLevel wrapper только для экспортного процесса; production numeric путь использует реальные исходные ID.
6. Экспортирует MNN model/config и заменяет generic tokenizer table на точный числовой словарь.
7. Проверяет все файлы и записывает SHA-256 inventory.

Важно: manifest явно содержит decoderStatus = not-implemented. Экспортный tokenizer не заменяет музыкальный REMI+ decoder. Преобразование модели и inference должны быть подтверждены фактическим успешным CI.

### 4.3. Web/native bridge

src/lib/sw/fermata-native.ts регистрирует Capacitor plugin SoundWorldFermata и предоставляет операции:
- inspect package;
- encode original header strings to original token IDs;
- decode numeric IDs back to exact original token strings;
- prepare model in app-private storage;
- generate raw Fermata token IDs via MNN;
- create native MIDI renderer;
- read rendered PCM blocks and release native PCM storage.

Native calls ограничены timeout/deadline helper. JavaScript-side timeout не должен приводить к запуску второй параллельной модели, пока первая native операция ещё работает.

### 4.4. Android plugin

native/android/SoundWorldFermataPlugin.java:
- проверяет model manifest и требуемые роли;
- проверяет пути, размеры и SHA-256;
- требует model files, tokenizer, MNN ARM64 JNI, synthesizer ARM64 JNI, soundbank и license evidence;
- умеет проверять native libraries в обычном nativeLibraryDir и в APK/split APK;
- хранит подготовленные файлы модели в app-private directory, а не на общем storage;
- выполняет токенизацию по точному словарю;
- вызывает native MNN raw-token inference;
- ограничивает время/параметры запросов, число потоков, низкую память и термальный режим;
- умеет отправить настоящий MIDI в нативный renderer и прочитать PCM блоками.

Самое важное защитное условие: generationReady намеренно устанавливается в false. Одного наличия файлов, JNI или manifest недостаточно, чтобы разрешить Play/LIVE.

### 4.5. MNN JNI

native/android/fermata-mnn/fermata_mnn.cpp:
- использует Alibaba MNN Transformer LLM API;
- работает с оригинальными числовыми token ID;
- ограничивает длину промпта и output внутри контекстного лимита 4096;
- валидирует все token ID;
- задаёт режимы temperature/top_k/repetition penalty;
- проверяет реальный статус завершения MNN и диапазон выходных ID;
- не синтезирует звук и не расшифровывает REMI+ в MIDI.

В отдельном CI-run №13 Android ARM64 JNI и MNN 3.6.1 успешно скомпилированы. Это подтверждает компиляцию библиотеки, а не загрузку модели или её работу на телефоне.

### 4.6. REMI+ decoder — ключевая отсутствующая часть (историческое состояние; действующий план §62)

src/lib/sw/fermata-session.ts объявляет интерфейс OriginalFermataDecoder, но не предоставляет полноценную реализацию декодера.

scripts/prepare_fermata_mnn.py сохраняет оригинальную BPE/codec metadata, но указывает decoderStatus = not-implemented.

До музыкального PCM надо реализовать точную трактовку выходных токенов:
- завершение управляющего плана и переход к музыкальным тактам;
- границы BAR, TRACK, DRUM_TRACK;
- позиции нот в сетке 24 ticks per quarter;
- pitch, duration и velocity;
- tempo/program metadata;
- CONTINUE для продолжения за контекстным окном;
- ограничения длины/невалидных последовательностей;
- документированную коррекцию drum pitch offset +1.

Не писать собственный упрощённый parser по догадке. Сначала сверить точную грамматику и декодирование с исходным кодом/документацией Fermata. Добавить unit-тесты на известные token sequences, границы тактов, тайминг, треки и непрерывность. Пока decoder отсутствует, MIDI из token IDs не возникает.

### 4.7. MIDI → PCM: Sonivox candidate

native/android/sonivox/sonivox_pcm.cpp — JNI-адаптер кандидата Sonivox EAS:
- принимает реальный MIDI файл;
- требует композицию 60–120 секунд;
- использует реальный stereo render Sonivox;
- исходный формат движка — 22 050 Hz stereo;
- постепенно пересэмплирует в stereo 48 000 Hz, не загружая целую композицию в память;
- выдаёт ограниченные PCM блоки через Java plugin.

В Fermata workflow №13 ARM64 Sonivox candidate был успешно скомпилирован и JNI symbol проверен. Это не подтверждает финальное качество звучания, законность каждого soundbank/sample, полное NOTICE и упаковку в APK. Sonivox должен оставаться candidate до завершения полного Apache-2.0 аудита и реальных аудиотестов.

### 4.8. Непрерывный Android audio pipeline

В проекте уже есть независимые инфраструктурные компоненты:
- AdaptiveMidiSource и continuous-midi-scores — планирование последовательности музыкальных запросов;
- verified-midi-pcm-bridge — преобразование проверенных MIDI scores в блоки PCM через renderer;
- generated-pcm-session — жизненный цикл локальной сессии/записи;
- native-pcm — Android audio sink, session ID, отправка PCM, проверка receipt/status, stop/drain;
- WAV/history modules — сохранение настоящего аудио и экспорт.

Наличие моста не заменяет модель и декодер. В правильной цепочке только настоящий output Fermata должен проходить decoder → MIDI → Sonivox → PCM 48 kHz stereo → Android audio sink → WAV/history.

## 5. Сборки и CI: два независимых workflow

### 5.1. Android APK

Основной workflow: .github/workflows/android_build.yml.

Подтверждённый последний успешный результат:
- APK workflow run: 45766194602.
- Номер запуска: 59.
- Commit: 17b3a371c9954ff85c0959caef801306c732dfb0.
- Статус: completed / success.
- Release: soundworld-ar-build-45766194602-1.
- APK size: 65 350 566 bytes.
- APK SHA-256: 4a019c4dc59340fd1a1f01ebcb37f41ea7bab16b7c60db5dfa52b09dcd01bc8d.
- Download: https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-45766194602-1/soundworld-ar-debug.apk

В этом успешном workflow были skipped:
- restore reviewed model conversion;
- restore exact ARM64 MNN runtime;
- restore exact ARM64 synthesizer;
- assemble reviewed offline music package.

Поэтому APK №59 не является собранным приложением с работающей Fermata. Это подтверждённая debug/diagnostic APK приложения.

### 5.2. Отдельный Fermata MNN workflow

Workflow: .github/workflows/fermata-mnn.yml. Это developer-side конвейер; он не должен скачивать модель на телефон.

Последний запуск:
- run ID 45766194600;
- workflow run №13;
- тот же commit 17b3a371c9954ff85c0959caef801306c732dfb0;
- итог failure;
- ссылка: https://github.com/BauRP/pixel-perfect-replica/actions/runs/45766194600

Результаты:
- original-tokenizer — success;
- android-runtime — success, ARM64 MNN JNI compiled;
- android-synth — success, ARM64 Sonivox candidate compiled;
- report — success;
- convert — failure.

Точная ошибка convert:
scripts/test_fermata_codec_manifest.py, test_rejects_changed_bpe_sizes_and_missing_symbols, строка 44 выполняет bpe["vocab_size"] -= 1 и получает KeyError: 'vocab_size'. Текущий build_codec_manifest не читает это поле. Он проверяет размеры/элементы исходного vocab mapping и фактические BPE arrays/maps: merges, symbols, base_tokens, boundary_tokens, rust_tokens.

Из-за раннего падения не выполнены:
- экспорт оригинальных весов в MNN;
- сохранение verified conversion cache;
- запись готовых MNN model files в asset package;
- реальный host inference оригинальными token ID.

Текущая точка остановки — исправление именно этого контрактного теста. Не начинай повторно аудит всего проекта. Не меняй формат исходных данных ради устаревшего теста.

## 6. Текущее состояние 14 направлений

Последняя записанная инженерная оценка в PROGRESS.md на текущем HEAD:

| № | Направление | Готовность |
|---:|---|---:|
| 1 | Студия и интерфейс | 100% |
| 2 | Android APK и сборка | 81% |
| 3 | Android 12–17 | 56% |
| 4 | Fermata / MNN | 29% |
| 5 | YAMNet | 96,5% |
| 6 | Микрофоны и маршрутизация | 96% |
| 7 | Шаги и активность | 98,5% |
| 8 | Музыкальный режиссёр | 99% |
| 9 | Непрерывное PCM / MIDI | 99,2% |
| 10 | WAV, история и экспорт | 100% |
| 11 | Звонки, Bluetooth и фон | 85,7% |
| 12 | Стабильность | 100% |
| 13 | Батарея, память и нагрев | 96,4% |
| 14 | Приватность и лицензии | 96% |

Средняя оценка: 88,09%.

Это инженерная оценка исходников, не измерение работоспособности функций на устройстве. Fermata 29% не означает, что музыка уже генерируется: generationReady=false, decoderStatus=not-implemented, текущая conversion job падает. APK №40 из прежнего отчёта и старые цифры 81,21% / 2% Fermata не являются текущей точкой репозитория.

## 7. Точный план следующего рабочего цикла

1. Прочитать AGENTS.md, AGENTS2.md, PROGRESS.md и этот файл. Не перечитывать весь репозиторий без причины.
2. Открыть scripts/test_fermata_codec_manifest.py. Исправить обращение к отсутствующему bpe["vocab_size"]. Проверить, что тесты действительно проверяют:
   - неверный/неполный исходный vocab mapping;
   - отсутствующий BPE symbol;
   - неправильное количество merges;
   - неправильный rust token map.
   Не добавлять ложное поле в production manifest.
3. Запустить соответствующие Python tests локально/в доступной среде, затем push в main и повторить Fermata MNN workflow.
4. Если convert job проходит, проверить, что экспортированы точные исходные файлы, hashes, MNN config и tokenizer, после чего подтвердить реальный host inference. Если появляется следующая ошибка, чинить её по журналу, не предполагать заранее.
5. Реализовать и проверить оригинальный REMI+ decoder. Это главный функциональный блок после конвертации; одного списка токенов недостаточно для настоящей партитуры.
6. Закончить review лицензий Sonivox и каждого soundbank/sample; создать проверяемый offline manifest для полного набора.
7. Только после decoder, настоящего MNN inference, синтезатора, лицензий и package completeness связывать полный music bundle с Android workflow. Не включать music bundle в обычную сборку заранее.
8. Только после фактического end-to-end audio output разрешать production MusicEngine и менять generationReady. До этого все недостающие capabilities должны возвращать UNAVAILABLE.
9. После реального кода выполнить целевые автоматические тесты и одну сборку, которая подтверждает изменённый путь. Не выполнять бесконечный повтор одинаковых проверок.

Проверку физического телефона/недоступного эмулятора не включать в программный backlog. Если понадобится, это отдельная ручная приёмка владельца устройства.

## 8. Принципы безопасности и качества

- Только офлайн-работа после установки приложения.
- Никаких сетевых моделей, серверов, аккаунтов, скрытой телеметрии или обязательного интернета.
- Никаких секретов/токенов в Git.
- Все веса и model assets закреплять по revision, size и SHA-256.
- Не распаковывать большие assets на UI thread. Не сканировать сотни мегабайт на главном потоке.
- Не объявлять файл моделью только по имени: проверять manifest, роль, size, hash, ABI, JNI symbol и наличие внутри APK/splits.
- Ограничивать native очереди, сроки ожидания, память, thermal/battery режим и возможность отмены.
- Не запускать захват датчиков до явного Play и полного допуска.
- Не возвращать LIVE до реального и непрерывного музыкального PCM.
- Сохранять готовые UI и WAV/history без изменений, пока пользователь явно не расширит задачу.

---

## 9. Файлы, которые следующий помощник должен открыть первыми

- AGENTS.md — ограничения Lovable и проекта.
- AGENTS2.md — обязательные правила работы.
- PROGRESS.md — история и все 14 направлений.
- src/lib/sw/fermata-conditioning.ts — входные настройки и оригинальный Fermata header.
- scripts/prepare_fermata_mnn.py — закреплённая модель, tokenizer export и codec manifest.
- scripts/test_fermata_codec_manifest.py — текущий падающий тест.
- .github/workflows/fermata-mnn.yml — порядок jobs и CI.
- native/android/SoundWorldFermataPlugin.java — Android package gate и native methods.
- native/android/fermata-mnn/fermata_mnn.cpp — MNN JNI.
- native/android/sonivox/sonivox_pcm.cpp — Sonivox candidate.
- src/lib/sw/fermata-session.ts — orchestration и незавершённый decoder interface.

**Главная мысль для передачи:** проект не остановлен на создании управляющего заголовка Fermata. Инфраструктура продвинулась до оригинального словаря, Android ARM64 JNI и кандидата синтезатора. Остановка сейчас находится в конкретном тесте перед экспортом оригинальных весов. После его исправления следующая крупная задача — настоящий REMI+ decoder. До завершения всей цепочки генерация музыки должна оставаться выключенной.

---

## 10. Актуальная точка продолжения — 30 ноября 2026 (после первоначальной передачи)

Эта запись имеет приоритет над историческими указаниями о старом KeyError и APK №59. Предыдущие сведения сохранены для истории.

- Код сохранён в main, последний кодовый commit 96efd903d48990e96aedbcb5389bbea4d6917e83. Не трогали UI, WAV/history, модель, лицензии и production gate.
- scripts/test_fermata_codec_manifest.py: исправлены два ошибочных сценария (несуществующий vocab_size и несогласованный Rust mapping), добавлены проверки неполного/непрерывного словаря и несовпадающего Rust map. В CI Fermata №14 фактически прошли 9 Python-тестов, включая прежний блокирующий тест.
- Fermata №14 (https://github.com/BauRP/pixel-perfect-replica/actions/runs/46307163356): convert снова упал, но уже ПОСЛЕ тестов и исправления _mnncengine, на import MNN.tools: _tools.cpython-311-x86_64-linux-gnu.so cannot enable executable stack. Конвертация весов и host inference пропущены. original-tokenizer и android-synth success.
- scripts/patch_mnn_wheel_execstack.py и scripts/test_patch_mnn_wheel_execstack.py: добавлен поиск top-level расширений по RECORD установленного MNN distribution, включая _tools, с ограничением путей site-packages и проверкой неисполняемого GNU_STACK; добавлен регрессионный тест принадлежности MNN. Новый запуск Fermata №15 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46307319426 ещё не завершён. Не утверждать успех импорта/конверсии до CI.
- src/lib/sw/fermata-native.ts: Sonivox сохраняет эксклюзивное владение до завершения нативного рендера/чтения и подтверждения release; поздний ответ не принимается после Stop; параллельное чтение запрещено, диапазоны кадров целочисленные. При неудачном release владение остаётся заблокированным (fail closed), возможен повторный endScore; это не работающий генератор.
- src/lib/sw/native-pcm.ts и src/test/native-pcm-lifecycle.test.ts: отказ нативной записи или исчерпание backpressure немедленно отзывает текущую сессию и запрашивает Stop; добавлены два целевых теста. Оценка #9 +0.3, #11 +0.5 за разные изменения: эксклюзивность синтезатора и завершение аудиосессии. Новый полный TypeScript/Vitest/Gradle результат не подтверждён; оценки предварительные, #4 не увеличен за тесты/CI.
- Последняя проверенная опубликованная диагностическая APK до нового кода — №63, run 46306236068, 65 350 566 bytes, SHA-256 6281e25d4cf677ac4c782649a539bc446be46eaef98f480fb94f5e4ad99b5437, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46306236068-1/soundworld-ar-debug.apk. Восстановление music bundle skipped. Новая APK №68 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46307319481 ещё не подтверждена. Среда не имеет прямого сетевого доступа для git clone; исходники изменены через GitHub API.
- Следующий цикл: проверить реальные результаты уже запущенных CI №15 и Android сборки текущего кода. Если импорт конвертера пройдёт, подтвердить экспорт оригинальных весов и host inference; затем оригинальный REMI+ decoder, лицензии Sonivox/soundbank, полный офлайн-пакет и реальный звук. Если CI падает, исправить конкретную новую ошибку. Ручной телефон/недоступный эмулятор не входят в программный backlog.

Текущая инженерная оценка 88.15%; подробная таблица в последней записи PROGRESS.md. Fermata остаётся 29%, production generationReady=false, decoderStatus=not-implemented.

---

## 11. Последняя точка продолжения — экспорт Fermata и сенсорные границы

Ниже актуальное состояние, исторические разделы сохраняются.

- Единый пакет исходников main: e3de7c77f2ee01484aebb0fa84855b24fc3fc8d8, 7 файлов. Модели, технологии, лицензии, UI и WAV/history не менялись.
- Fermata №15 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46307319426: preflight, оригинальный tokenizer, ARM64 MNN и Sonivox candidate успешно прошли. Лог convert подтверждает загрузку настоящих весов, ONNX export, MNN conversion, INT8 quantization и экспорт config. Ошибка после этого: Missing MNN conversion output: tokenizer/vocab.json. Причина: проверка выходных файлов раньше записи codec. Кэш готового комплекта и host inference не выполнены. Не считать модель готовой к воспроизведению.
- scripts/prepare_fermata_mnn.py: finish_conversion_files записывает точный словарь, исходный BPE и codec до проверки комплекта; проверяет сохранённый словарь и закреплённый SHA BPE. verify_conversion_files проверяет identity, обязательные файлы, размер, SHA-256, границы путей и соответствие codec исходным данным перед host inference. scripts/run_fermata_mnn.py использует проверку кэша перед загрузкой MNN. scripts/test_fermata_codec_manifest.py: регрессия порядка записи и повреждения файла, отсутствующего выхода. #4 +3 п.п. предварительно за реальное преобразование весов, подтверждённое логом, и новый функциональный путь подготовки и проверки комплекта; не за CI или тесты сами по себе.
- src/lib/sw/fermata-live-inputs.ts: границы времени новых захватов и смены маршрута отсекают старые события YAMNet и шагов, смена маршрута сериализована с остановкой/запуском датчиков. #5 +0.5 за фильтрацию старых классификаций; #6 +0.5 за упорядочение маршрутизации.
- src/lib/sw/native-sensors.ts: при реальном discontinuity передаётся unknown с timestamp, без выдумывания отдыха; src/lib/sw/music-control.ts: invalidatePace немедленно снимает старый ритм и блокирует запоздалые шаги, целочисленные метки окружающего звука обязательны. Live inputs учитывает достоверные rest/transport и unknown. #7 +0.5 за передачу сброса датчика, #8 +0.5 за реакцию планировщика. src/test/music-control.test.ts: тесты сброса и неправильной метки.
- Последняя подтверждённая APK №70 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46309845261: TypeScript/тесты, Gradle и публикация success для предыдущего кода. APK 65 350 566 bytes, SHA256 22f4b69d85da258b0f09dc929b232cd12c70bf738a25069ac472e9e0d210a9b7; https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46309845261-1/soundworld-ar-debug.apk. Music bundle skipped, диагностическая сборка. Новые проверки пакета e3de7c77 пока не подтверждены: на момент записи Actions ещё не показал новый запуск. Локальный git clone невозможен (DNS github.com недоступен), исходники проверены по контрактам, локальный полный тест не заявляется.
- Далее: проверить CI для e3de7c77, подтвердить запись conversion.json и host inference на оригинальных ID. Затем оригинальный REMI+ decoder, полная проверка лицензий/звуковых ресурсов и упаковка. generationReady=false, decoderStatus=not-implemented; никакого LIVE заранее. Ручные проверки телефона/недоступного эмулятора не входят в программный backlog.

Средняя предварительная оценка 88.51%; точная таблица в PROGRESS.md.

---

## 12. Актуальная точка: настоящие токены Fermata и структурный этап декодера

- Этап 1 (80/20 по AGENTS2.md): кодовый пакет 836c86bd89ad9ea1f16945f047ef36c8eac06421, 9 файлов. Модели, технологии, лицензии, готовый UI и WAV/history сохранены.
- Fermata №16 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46310545540 полностью success, включая оригинальную INT8 конвертацию, сохранение кэша 202473918 байт (сжатый кэш, не размер APK), ARM64 MNN/Sonivox и реальный host inference: 512 оригинальных token ID за 3.984 сек. Это не Android inference, MIDI или слышимая музыка.
- src/lib/sw/fermata-atomic-bars.ts и src/lib/sw/fermata-session.ts: добавлен первый структурный этап исходного atomic REMI+, который сохраняет последовательность BAR/TRK и отделяет незаконченный последний такт от закрытых границ; отклоняет неподдерживаемые семейства/BPE/task markers. Структура передаётся в интерфейс оригинального декодера. Не реализованы музыкальная семантика, mapping TRK→GM, velocity/BEAT/DURATION, CONTINUE и drum correction. Не считать завершённым декодером. Тесты в src/test/fermata-atomic-bars.test.ts. #4 предварительно +10 п.п. за подтверждённое завершение конверсии и реальную генерацию токенов и новый структурный этап, не за повторные проверки.
- native/android/SoundWorldFermataPlugin.java: загрузка трёх точных файлов vocab/BPE/codec с проверкой SHA, модели, revision и согласованности 9507 ID, кэш обратного отображения вместо повторного построения на каждый decodeTokens. #13 +0.2 за повторное использование таблицы, без утверждений о измеренном энергопотреблении. #14 +0.5 за проверку оригинальной BPE revision и согласованности codec в нативном контуре, лицензии soundbank не приняты автоматически.
- scripts/validate-offline-music-assets.mjs: полный package gate требует BPE/codec, проверяет закреплённую ревизию и взаимное соответствие ID; Android gate также проверяет точное соответствие роли каждому обязательному пути. #2 +1 предварительно за функциональный контракт подготовки полного APK, не за CI. Тесты в scripts/test_fermata_native_bridge.py и scripts/validate-offline-music-assets.test.mjs. .github/workflows/android_build.yml исключает автоматические APK сборки только при изменении четырёх файлов документации; обязательные кодовые сборки сохранены.
- scripts/run_fermata_mnn.py печатает точный trace фиксированного developer prompt и оригинальных выходных токенов в CI (не пользовательские данные). Это нужно для доказательного изучения грамматики, не является новой готовой функцией само по себе.
- Последняя подтверждённая диагностическая APK №74: https://github.com/BauRP/pixel-perfect-replica/actions/runs/46313483406, размер 65350642, sha256:c553883f51abdc93f8af4b5ff989c383dadb3789a6756a4a7c869d34cc07557f, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46313483406-1/soundworld-ar-debug.apk. Она содержит предыдущий код, не полный music bundle. Новый пакет: Fermata №17 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46314814574 queued и Android №75 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46314814669 in_progress на момент проверки; не подтверждать результаты до завершения. Прямой git clone здесь недоступен (DNS github.com), полноценные локальные тесты не выполнены; новый код сохранён через GitHub.
- Следующее действие: получить реальный trace №17, сопоставить с оригинальным tokenizer_v2/авторской спецификацией, реализовать точную семантику нот, продолжения и времени, затем проверку Sonivox soundbank/sample лицензий и сборку реального офлайн-пакета. Не угадывать правила: при недостатке спецификации явно фиксировать блокер. Не включать production LIVE/require_music_bundle заранее. Ручной телефон и недоступный эмулятор не входят в программный backlog. Некритические дефекты, не блокирующие работу, не добавлены без подтверждения.

Текущая предварительная инженерная оценка 89.34%; подробная таблица в PROGRESS.md. Полный decoderStatus остаётся not-implemented, production generationReady=false.

---

## 13. Актуальная точка: исходные записи нот и отмена Sonivox

- Этап 1, 80/20. Кодовый пакет bb202afc1f3d4ef6c873b2e2432b7ff23a6f9fbd сохранён в main (7 файлов). Готовые направления, модели, технологии и лицензии не менялись.
- Fermata №17 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46314814574 success, восстановлен проверенный кэш, реальные 512 token ID за 3.202 сек. Лог job 141509182284 содержит оригинальную последовательность BAR, TRK, BEAT, SUBPOS, PITCH/DRUM_NOTE, DURATION, VELOCITY. Получены доказательства порядка записей, одновременных нот и длинных длительностей (192), а также незаконченного последнего такта. Это не готовое звучание.
- src/lib/sw/fermata-atomic-notes.ts и src/lib/sw/fermata-session.ts: реализован разбор оригинальных записей нот из закрытых тактов, с сохранением raw beat/subposition/duration/velocity bin, track, pitch, разделением ударных и мелодических нот, одновременных позиций и незаконченного суффикса. Документированный drum offset -1 представлен отдельным correctedDrumKey, исходный pitch сохранён. Некорректные и неподдерживаемые записи в закрытом такте отклоняются. Не выдумываются GM mapping, velocity mapping, абсолютное время, MIDI или звук. Тесты src/test/fermata-atomic-notes.test.ts. #4 +5 п.п. предварительно за реализованную обработку записей, не за повторный inference. Полный decoderStatus=not-implemented.
- native/android/SoundWorldFermataPlugin.java, native/android/sonivox/sonivox_pcm.cpp, src/lib/sw/fermata-native.ts: добавлена фактическая отмена рендера по AtomicBoolean, JNI проверяет флаг между блоками EAS, отмена передаётся вне занятой очереди, незавершённый файл не принимается, при уничтожении плагина флаг выставляется. #11 +0.5 за связку остановки аудиосессии с native cancel; #13 +0.5 за прекращение лишней работы синтеза после Stop, экономия энергии не измерялась. Регрессия контракта в scripts/test_fermata_native_bridge.py. Не утверждать, что звонки/фон уже полностью интегрированы.
- APK №75 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46314814669 success (TypeScript/тесты, Gradle, публикация). 65350642 bytes SHA256 5bc0126c014b99a0b6bafc3b6347b5abcab7a49ec5f5237bc0d089c3294de315; https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46314814669-1/soundworld-ar-debug.apk. Это диагностическая APK предыдущего пакета, music bundle skipped.
- Новые проверки пакета: Fermata №18 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46316414578 и Android №76 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46316414440 in_progress. Локальный полный тест не выполнен из-за отсутствия прямого доступа к git clone; результаты новых CI пока не подтверждены.
- Следующий шаг: получить первоисточник точной семантики TRK→GM, velocity bins, BEAT/SUBPOS и DURATION, CONTINUE и drum mapping. Реальный trace уже доступен, но не доказывает все значения. Реализовать проверенное преобразование в decoded MIDI score, обеспечить требуемые 60–120 секунд без подмены музыки; параллельно проверить Apache-2.0 каждого встроенного звукового ресурса Sonivox, затем полный офлайн-пакет. Пока не включать generationReady, production LIVE и require_music_bundle. Ручной телефон/недоступный эмулятор не включены в программный backlog.

Средняя предварительная инженерная оценка 89.77%; точная таблица в PROGRESS.md. Полный музыкальный декодер и лицензированный production звук ещё не готовы.

---

## 14. Актуальная точка: autoregressive extension оригинального префикса

- Этап 1, 80/20. Единый кодовый пакет fcc6fd15853e85c2a3b242e51bb8860b21576747, 9 файлов, main.
- Fermata №18 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46316414578 success всех jobs, в том числе native Sonivox после добавления отмены. APK №76 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46316414440 failure: 243 теста прошли, 1 упал в src/test/fermata-atomic-notes.test.ts: ожидание ошибочно включало VELOCITY предыдущего закрытого такта (slice(17)). Исправлено ожидание на границу последнего BAR, проверка сохранения суффикса не отключена.
- src/lib/sw/fermata-prefix.ts, src/lib/sw/fermata-native.ts, native/android/SoundWorldFermataPlugin.java и native/android/fermata-mnn/fermata_mnn.cpp: добавлен сквозной путь autoregressive extension настоящего музыкального префикса в пределах 4096 токенов. Оригинальный заголовок и предыдущие токены кодируются по точному словарю, EOS/неподдерживаемый префикс/превышение контекста отклоняются, результат объединяется с исходным префиксом без выдумывания нот. Не является реализацией специальной инструкции CONTINUE или генерацией за пределами окна. Тесты src/test/fermata-prefix.test.ts и scripts/test_fermata_native_bridge.py. #4 предварительно +3 п.п. за реальный код продолжения в пределах окна, не за тесты.
- scripts/run_fermata_mnn.py: добавлен автоматический реальный host inference продолжения на 256 токенов из оригинального префикса, сохраняющий ID и trace. Результат ещё не подтверждён. Не считать готовым 60–120 секунд MIDI.
- Проверен закреплённый upstream Sonivox CMakeLists.txt и NOTICE: встроенная таблица arm-wt-22k/lib_src/wt_22khz.c действительно компилируется в библиотеку, NOTICE содержит Apache-2.0 от Sonic Network Inc. Точный заголовок большого файла через GitHub не получен; добавлен вывод заголовка и SHA256 этого конкретного файла в .github/workflows/fermata-mnn.yml. Независимое подтверждение лицензии звуковых образцов не завершено; не выдавать общую лицензию за полную проверку. За сбор доказательств процент не начислен.
- Новая Fermata №19 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46318934840 queued; новая APK на момент записи ещё не появилась в списке Actions. Последняя подтверждённая APK №75 https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46314814669-1/soundworld-ar-debug.apk, диагностическая, без полного музыкального комплекта. Локальная полная сборка недоступна; проверки новых изменений ещё не подтверждены.
- Блокер: точная семантика velocity, track→GM, смены метра/темпа и специального CONTINUE пока не подтверждена первоисточником. Не угадывать. Следующий шаг: результаты №19, новый Android CI, получение точной спецификации и завершение REMI+→MIDI, полноценная проверка лицензий встроенной таблицы Sonivox, реальный offline bundle и звук. generationReady=false, production LIVE выключен, require_music_bundle не включать преждевременно. Готовые функции, модели, технологии и лицензионные условия сохранены. Ручные проверки недоступного телефона/эмулятора не включены в программный backlog.

Средняя предварительная оценка 89.99%; полный decoderStatus=not-implemented, generationReady=false.

---

## 15. Актуальная точка: музыкальный режиссёр и готовые направления

- Особое поручение пользователя: работать только по #1, #8, #10, #12. Этап 1. Кодовый пакет 0cb04177d127f523ce81953ae10e52c5d0e2b98c в main, 4 файла, изменения только музыкального режиссёра и его тестов.
- APK №77 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46318934814 success: TypeScript, 44 файла Vitest / 246 тестов, 44 Python preflight, 8 Python publish tests, Gradle и публикация. Подтверждены существующие проверки студии, выбора жанров, настроек, WAV/history, хранения, диагностики и защит стабильности. #1, #10, #12 отмечены 🟢 100% в рамках их программного объёма, без изменения кода этих направлений. Не означает отсутствие любых будущих ошибок или проверку на телефоне; WAV из реальной Fermata ещё зависит от её незавершённого пути.
- #8: src/lib/sw/fermata-conditioning.ts реализует редкую ротацию мягко нежелательных жанров (каждый четвёртый слот в вращающихся режимах при наличии обоих пулов), жёсткие исключения неизменны, familiar сохраняет предпочтение, при отсутствии обычных доступных вариантов допускаются мягкие. src/lib/sw/music-control.ts разделяет последнюю подтверждённую входящую метку и свежесть принятой атмосферы, отклоняет запоздалые события даже после cooldown и применяет одинаковые пороги confidence при lock. Новые 4 теста в src/test/fermata-conditioning.test.ts и src/test/music-control.test.ts. #8 инженерная оценка 100% предварительно (+0.5), относится к логике планирования/conditioning, не к реальному акустическому исполнению директив. Зелёный статус #8 только после успешных проверок нового пакета.
- APK №78 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46320004065 in_progress, результаты нового пакета ещё не подтверждены. Локальная полная сборка недоступна. Последняя подтверждённая диагностическая APK №77: 65350642 bytes, SHA256 a3b9cbd221d58b56e7c052673e6109a004ecfa9d1e444f5395cc30145856e3dc, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46318934814-1/soundworld-ar-debug.apk.
- Fermata №19 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46318934840 failure на host inference continuation; прочие jobs success. Не исправляли в этом цикле, поскольку пользователь ограничил направления. Сохранить прежний блокер полного REMI+ и лицензирования Sonivox, generationReady=false. Следующий цикл: подтвердить #8 по результату №78; при возврате к общей разработке устранить ошибку №19 и продолжить оригинальный декодер. Недоступные ручные проверки не входят в программный backlog.

---

## 16. Актуальная точка: подтверждённый режиссёр и контракт освобождения синтезатора

- Приоритет пользователя #8 завершён: Android APK №78 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46320004065 success, TypeScript и важные тесты, Gradle, публикация прошли. Код режиссёра 0cb04177d127f523ce81953ae10e52c5d0e2b98c подтверждён CI. #8 🟢 100% в пределах логики планирования и conditioning; фактическое исполнение музыкальных директив зависит от Fermata. #1, #10, #12 сохраняют 🟢 100%, не переделаны.
- После закрытия #8 выполнен пакет 080e575e37350c33571f6180db9582b41d7b8f12 (5 файлов). scripts/run_fermata_mnn.py: №19 упал на No real BAR prefix for continuation, trace начинался с DURATION_12/VELOCITY_9, настоящий BAR находился далее. Для диагностического host inference выбран ограниченный оригинальный отрывок с первого BAR до EOS/лимита, полная исходная последовательность и offset сохранены; production parser не ослаблен, BAR не придуман. scripts/test_run_fermata_mnn.py добавляет три регрессии, включён в Fermata workflow. Не считать доказательством готового CONTINUE; прирост #4 не начислен за диагностическое исправление.
- src/lib/sw/verified-midi-pcm-bridge.ts: ошибка освобождения native renderer теперь превращает ранее успешный render outcome в ERROR, последовательность не засчитывает такой фрагмент как завершённый. При двойной ошибке сохраняется первичная причина. Два теста в src/test/verified-midi-pcm-bridge.test.ts. #9 предварительно 100% (+0.5) в пределах программного PCM/MIDI bridge, не зелёный до проверки и не доказательство непрерывного реального звучания; полноценное звучание зависит от #4 и лицензированного синтеза.
- Последняя подтверждённая диагностическая APK №78: 65350634 bytes, sha256:00f221df9e069d7464c0e9b11ccc70f46527d8d388a027add69146eef8af513c, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46320004065-1/soundworld-ar-debug.apk. Новый код: Fermata №20 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46320441987 queued, Android №79 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46320442079 in_progress. Локальная полная сборка недоступна; новый пакет не подтверждён CI.
- Далее: подтвердить №79 и №20; продолжить оригинальный REMI+ decoder и проверку лицензии встроенного soundbank, без выдумывания семантики токенов. generationReady=false, production LIVE не включать, require_music_bundle не включать преждевременно. Недоступные ручные проверки не входят в программный backlog. Модели, технологии, готовый UI и лицензии не менялись.

---

## 17. Актуальная точка: подтверждённый PCM, сенсорные сигналы и закреплённый wavetable

- Этап 1, 80/20, общий объём незавершённых направлений. Кодовый пакет ec0b65aea0f0d9fb1d2d49088a4299a22a44390a, 6 файлов в main. Готовые #1/#8/#9/#10/#12 не переделаны.
- Android APK №79 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46320442079 success, TypeScript/важные тесты, Gradle и публикация прошли. #9 🟢 100% в пределах программного MIDI/PCM конвейера, предыдущие изменения обработки ошибки release подтверждены. Это не подтверждение реальной непрерывной генерации: #4 и лицензированный synth остаются зависимостями. Последняя опубликованная диагностическая APK №79: 65350634 bytes, sha256:727076af3f11f945bd8ef4805035c2c3b3b9b5c51640b3faf3f60808de6b83ed, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46320442079-1/soundworld-ar-debug.apk.
- Fermata №20 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46320441987 success всех jobs; host inference реального продолжения прошёл. Это диагностическое продолжение BAR-aligned отрывка, не полноценный CONTINUE/декодер. Процент #4 не повышен за тестовое подтверждение без нового функционального кода.
- src/lib/sw/environment-smoothing.ts: оценка доверия подтверждённой атмосферы теперь минимум двух независимых последних окон, а не только последней сильной классификации; некорректные временные метки отклоняются. #5 +0.5. StepPaceEstimator выявляет реальный разрыв >2200 мс перед приёмом новой серии шагов, native-sensors немедленно сообщает unknown, без выдуманного rest. #7 +0.5. Два регрессионных теста.
- src/lib/sw/sound-route-fence.ts: первая версия физического маршрута сбрасывает старые unversioned наблюдения, конфликт источника в той же версии и неизвестный source отклоняются. #6 +0.5. Регрессия в src/test/sound-route-fence.test.ts.
- src/lib/sw/native-sensors.ts: ограничены ожидания performanceSnapshot, setBatteryMode и actualMicrophone, подтверждение режима батареи должно совпадать с запросом. #13 +0.5 за реальный контракт управления нагрузкой и ограничения ожидания; снижение энергопотребления не измерялось.
- Sonivox: подтверждён конкретный встроенный wavetable arm-wt-22k/lib_src/wt_22khz.c, upstream d07f6b355fbdfe79d60f0cb9192cbd8a317737e7, лог CI #20 job 141527063954 содержит Copyright (c) 2009 Sonic Network Inc. и явный Apache License Version 2.0; SHA-256 785f4f25f13d050e998ed746e5c8fb4b9eaa3135907032e6a43ba48e70e2e64f. native/android/sonivox/CMakeLists.txt требует точный hash и лицензионный заголовок этого встроенного файла до компиляции. #14 +0.5 за программное ограничение подмены звукового ресурса. Не является полной лицензией всех зависимостей, NOTICE/итоговое package review и реальная проверка синтеза ещё обязательны.
- Новый Android №80 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46321033727 in_progress; Fermata workflow для нового CMake ещё не появился на момент фиксации. Локальная полная сборка недоступна, новый пакет CI ещё не подтверждён. Оценки предварительные.
- Далее: подтвердить новый пакет, точная исходная семантика REMI+ (track/velocity/timing/CONTINUE) и лицензированный синтез, полный офлайн комплект. Не угадывать семантику и не включать generationReady/production LIVE/require_music_bundle заранее. Недоступные ручные проверки не являются программным backlog. Модели, технологии и правила лицензирования не изменены.

---

## 18. Актуальная точка: аппаратные события шагов и разрывы счётчика

- Этап 1, 80/20. Кодовый пакет 9a4e7c1e82f158c0b2f77ac5556ad8a0e3128b65, 5 файлов, main. Готовые направления не изменены.
- APK №80 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46321033727 success, опубликована диагностическая версия 65350794 bytes, sha256:b495022d3367ad8df3565905aec049f07dc00848881d38c24869d75f4cd3cb62, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46321033727-1/soundworld-ar-debug.apk. Fermata №21 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46321033701: convert, original-tokenizer, android-runtime и android-synth success при последней проверке jobs; report тогда ещё не завершён. В частности, новый обязательный SHA и лицензионный заголовок встроенного wavetable прошли компиляцию Sonivox. Это не полный music bundle.
- native/android/SoundWorldSensorsPlugin.java и SoundWorldStepTime.java: синхронизированы запуск/остановка/приём шагов; нативный timestamp текущего захвата проверяется до изменения накопительного счётчика. Старые/повторные/вне сессии события не меняют baseline. Дубликат значения cumulative counter не создаёт шаг. Реальный скачок/сброс counter сразу выдаёт discontinuity и stepObserved=false, без реконструкции несуществующих времён шагов.
- src/lib/sw/native-sensors.ts: порядок аппаратных событий защищён до сброса cadence, discontinuity без отдельного шага немедленно инвалидирует pace и не попадает в estimator. Добавлены 4 Java assertions в scripts/SoundWorldStepTimeTest.java и тест новой серии в src/test/environment-smoothing.test.ts. #7 предварительно 100% (+0.5) за закрытие данного контракта реальных шагов и ритма, не зелёный до проверки; не заявляется доказанная классификация rest/transport только по отсутствию шагов.
- Новые CI: Android APK №81 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46322008243: in_progress/не подтверждено. Локальная полная сборка недоступна, новый код не подтверждён итоговым CI. 
- Поиск исходной семантики Fermata не дал достаточного подтверждения полного оригинального decoder; не добавляли догадки, не повышали #4. Блокер остаётся точным TRK→GM/velocity/timing/CONTINUE и итоговым package review. Не включать generationReady/production LIVE/require_music_bundle заранее. Далее подтвердить шагомер и продолжить настоящий музыкальный декодер, Android и фоновые функции. Недоступные ручные проверки не входят в программный backlog.

---

## 19. Актуальная точка: обязательный полный music bundle и актуальный вход Android

- Этап 1, правило 80/20. Пакет d0382c040220182eb473cf8be37998b7fadaafb5 (6 файлов) сохранён в main. Готовые направления не переделывались.
- Android APK №81 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46322008243 success всех шагов, включая TypeScript и важные тесты, native plugin, Gradle, проверку и публикацию APK. #7 🟢 100% в пределах существующего программного контракта реальных шагов и ритма (не независимая классификация транспорта/отдыха). Последняя опубликованная диагностическая APK: 65350806 bytes, SHA-256 d526fb569faa60cd8d8b41da52bb8c0ff24852239ced1ef887a2da5354e25e3f, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46322008243-1/soundworld-ar-debug.apk. Полный music bundle skipped.
- scripts/validate-offline-music-assets.mjs: даже необязательный музыкальный комплект перед фактической упаковкой теперь обязан удовлетворять полному контракту оригинального codec; отсутствие комплекта по-прежнему позволяет diagnostic APK. Ограничено количество записей manifest, как в Android. Два регрессионных теста в scripts/validate-offline-music-assets.test.mjs. #2 +0.5 за обязательный контракт реальной упаковки.
- native/android/SoundWorldFermataPlugin.java: прямой prepareModel также требует полного пакета и проверенного оригинального словаря до использования кэшированного каталога. Проверка размера/hash манифеста и лимита контекста без integer overflow. Регрессия в scripts/test_fermata_native_bridge.py. #14 +0.5 за защиту от обхода допуска артефактов. Не является завершением независимой проверки всех лицензий.
- native/android/SoundWorldSensorsPlugin.java и src/lib/sw/native-sensors.ts: подтверждение микрофона считывает актуальный AudioRecord.getRoutedDevice, а не сохранённую информацию прошлого окна классификации; запрос explicit phone/headset не считается успешным без соответствия фактической категории, ответа native preference и текущих настроек. #6 +0.5. Фактический выход звука по-прежнему не проверяется этим методом.
- Fermata №21 полностью success. Поиск публичного первоисточника полного REMI+ декодера не дал достаточной спецификации. Не придумывать velocity/track/timing/CONTINUE; #4 без прироста, generationReady=false. Полный офлайн-комплект и реальная генерация ещё не готовы.
- Новый CI для d0382c04 на момент проверки не появился в Actions; локальная полная сборка недоступна. Новые оценки предварительные. Следующий шаг: подтвердить этот пакет, затем завершать исходный decoder Fermata и сборку лицензированного комплекта, Android и фоновые функции. Недоступные ручные проверки не входят в программный backlog.

---

## 20. Актуальная точка: отменяемое MNN inference и физический маршрут YAMNet

- Этап 1, 80/20. Пакет b0eae9313f709ac658a25f64c8bd9a71a9cebb4a (5 файлов) сохранён в main. Готовые направления не переделывались.
- APK №82 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46323024536 success; опубликована диагностическая APK 65350870 bytes, SHA256 a147d220badeea69b876160149c7271cfe1e6e32c5d04d593a595d3fab2652b1, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46323024536-1/soundworld-ar-debug.apk. Не доказательство полноценного музыкального комплекта.
- native/android/fermata-mnn/fermata_mnn.cpp: на основании исходников MNN 3.6.1 (llm.hpp, llm.cpp, speculative_decoding/generate.cpp) добавлено продолжение в том же контексте порциями до 16 токенов, с проверкой статуса, прогресса, лимита и флага отмены. Не добавляются новые prompts или придуманные токены. #4 +1 предварительно за программный путь управляемой генерации; полная REMI+ семантика не реализована.
- native/android/SoundWorldFermataPlugin.java и src/lib/sw/fermata-native.ts: отдельный сигнал отмены MNN вне занятой очереди, единственный владелец вычисления, передача AbortSignal, ожидание завершения native вызова и доставки отмены до снятия JS защиты. #13 +0.5 за прекращение лишней работы после отмены, без измеренных показателей экономии. Загрузка/префилл и одна порция не прерываются немедленно; поддержка пошаговой генерации проверена по исходникам MNN, но реальный Android runtime ещё не подтверждён.
- native/android/SoundWorldSensorsPlugin.java: перед inference и перед выдачей YAMNet проверяется физический ID и тип текущего AudioRecord route, epoch/generation; результаты старше 12 секунд или из будущего отбрасываются. #5 +0.5 за фильтр просроченного результата, #6 +0.5 за проверку текущего физического устройства. Два статических регрессионных контракта в scripts/test_fermata_native_bridge.py. Не утверждать физическую проверку микрофона.
- Новые CI: Android APK №83 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46324424490: in_progress/не подтверждено; Fermata MNN conversion №22 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46324424540: in_progress/не подтверждено. Новые изменения не подтверждены итоговыми сборками. Полная локальная сборка не выполнена. Прирост предварительный.
- Следующий шаг: подтвердить компиляцию JNI и Android-пакет, проверить реальное пошаговое inference по оригинальным ID; искать первоисточник точного REMI+ mapping TRK/velocity/timing/CONTINUE, завершить декодер и лицензированный полный офлайн-комплект. Не угадывать семантику и не включать generationReady/production LIVE/require_music_bundle до подтверждения. Ручные недоступные проверки не являются программным backlog.

---

## 21. Актуальная точка: thermal cancellation и физический выход AudioTrack

- Этап 1, 80/20. Пакет 0c5de49f07b41eba08c555f224300ee9d697f212 (5 файлов) сохранён в main.
- Android №83 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46324424490 success, диагностическая APK 65350870 bytes, sha256:de1acdb057d9a8c856bfec4700c63cb607a03672d4376e1eb21e5cb7c633726e, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46324424490-1/soundworld-ar-debug.apk. Fermata №22 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46324424540 success, включая компиляцию изменённого JNI; это не подтверждение реального пошагового inference на Android.
- native/android/SoundWorldFermataPlugin.java: подписка на thermal status на время фактического native inference, критический нагрев выставляет существующий флаг отмены, проверяемый между порциями токенов. Снятие подписки в finally. native/android/SoundWorldSensorsPlugin.java: версия изменения режима нагрузки защищает от устаревших результатов расчёта stride и повторно планирует пропущенное обновление. #13 +1 п.п. предварительно за два реализованных контракта, без измерений энергопотребления.
- native/android/SoundWorldPlaybackService.java: наблюдение за фактическим выходом AudioTrack, остановка текущей сессии при переходе с приватного выхода на другой; callback аудиофокуса и маршрута привязаны к ID сессии, подписка снимается перед освобождением AudioTrack. #11 +1 предварительно. Это дополнительная защита наряду с ACTION_AUDIO_BECOMING_NOISY, не гарантия отсутствия краткого звука до получения системного callback. Готовые функции не переделаны; изменение касается незавершённой фоновой маршрутизации.
- scripts/test_fermata_native_bridge.py и scripts/test_android_lifecycle_contract.py: три статических регрессионных контракта. Новые CI: Android APK №84 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46327068261: in_progress/не подтверждено. Локальная полная сборка не выполнена. Новые проверки пока не подтверждены.
- Полный оригинальный REMI+ декодер остаётся блокером, #4 без прироста. Следующий шаг: подтвердить новый Android пакет, получить точную исходную семантику нот/дорожек/velocity/timing/CONTINUE и реализовать декодирование, закончить лицензированный комплект. Не включать generationReady/production LIVE/require_music_bundle заранее. Недоступная ручная приёмка исключена из программного backlog.

---

## 22. Актуальная точка: встроенный банк и уведомление о реальной смене входа

- Этап 1, 80/20. Кодовый пакет dc491b494f12bc3d3202cf97ebc82eb8c23643fc (8 файлов) сохранён в main.
- APK №84 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46327068261 success, опубликована диагностическая APK 65350870 bytes, sha256:a64318fda1dbc262fe9b947ac8e94d37448c05e5ebfbf62882e27d06ccf96aa1, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46327068261-1/soundworld-ar-debug.apk.
- native/android/sonivox/embedded_bank_evidence.py создаёт доказательство происхождения реально встроенной звуковой таблицы из закреплённого исходника и связывает его с SHA256 конкретной ARM64 библиотеки. Workflow fermata-mnn.yml сохраняет этот файл вместе с библиотекой, android_build.yml восстанавливает их, scripts/assemble_reviewed_music_bundle.py переносит точный файл по независимому reviewed manifest. #2 +0.5 за реализованный путь упаковки встроенного банка.
- scripts/validate-offline-music-assets.mjs и native/android/SoundWorldFermataPlugin.java требуют точное соответствие доказательства встроенного банка закреплённой ревизии, исходной таблице и хэшу библиотеки. #14 +0.5. Это не независимое лицензионное одобрение всех зависимостей, не внешний звуковой банк и не доказательство синтеза.
- native/android/SoundWorldSensorsPlugin.java сообщает о фактической смене входа AudioRecord даже без hotplug, аннулируя прежнюю атмосферу; проверяет разрешение микрофона до классификации. #6 +0.5. scripts/test_fermata_native_bridge.py добавляет два статических регрессионных контракта.
- Новые CI: Android APK №85 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46335400788: in_progress/не подтверждено; Fermata MNN conversion №23 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46335400792: in_progress/не подтверждено. Локальная полная сборка не выполнена; новый пакет пока не подтверждён. Оценки предварительные.
- Публичное описание закреплённой Fermata не дало достаточной точной семантики REMI+ для завершения оригинального декодера. #4 не повышен. Далее: подтверждение нового пакета, получение оригинальной спецификации/декодера, полное независимое лицензирование и сборка music bundle; generationReady=false. Не включать production LIVE/require_music_bundle преждевременно. Готовые направления не переделаны, ручные недоступные проверки не входят в программный backlog.

---

## 23. Актуальная точка: защита физического входа и целостность APK

- Этап 1, 80/20. Пакет 7f74388fed1e71f424ebace12c2fde599467d0ec (6 файлов) сохранён в main.
- Android APK №85 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46335400788 success, 44 файла тестов Vitest / 256 тестов, Gradle, публикация. Диагностическая APK 65350870 bytes, sha256:a3f6ba9131d35c35e4d2a25ad91b1cff82ac17c7a24e29fc9d621764cff65f86, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46335400788-1/soundworld-ar-debug.apk. Fermata №23 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46335400792 success всех jobs. Это не полный музыкальный комплект.
- src/lib/sw/sound-route-fence.ts и native-sensors.ts: немедленное повышение нижней границы версии физического микрофона при уведомлении Android, отклонение запоздалых результатов предыдущего устройства до появления первой новой классификации, сброс накопленной атмосферы, освобождение обеих подписок. #5 +0.5 предварительно за реализованную обработку доказательств. Регрессия src/test/sound-route-fence.test.ts.
- native/android/SoundWorldSensorsPlugin.java: сверка реального маршрута до и после блокирующего чтения, отказ от смешанного блока и его RMS, завершение чтения при отзыве разрешения. #6 +0.5 предварительно. scripts/test_fermata_native_bridge.py добавляет два статических контракта.
- scripts/verify_android_apk.py: итоговый APK обязан содержать точный оригинальный SHA256 YAMNet; полный музыкальный APK отклоняется при несовместимых 16 KiB ELF/ZIP alignment любой ARM64 библиотеки. Это усиление обязательного допуска, не новый функционал, #2/#3 без прироста. APK №85 уже показала aligned ELF, minSdk31/targetSdk36; не доказательство совместимости на всех версиях Android.
- Новые CI: Android APK №86 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46381636376: in_progress/не подтверждено. Локальные полные тесты и сборка не выполнялись. Новый пакет предварительный до результатов CI.
- Полный оригинальный REMI+ декодер остаётся блокером. В доступных ранее материалах точная семантика TRK→GM, velocity, timing и CONTINUE не установлена. #4 без прироста. Не подменять оригинальный декодер. Следующий шаг: получить исходный код или точную спецификацию автора, завершить декодер и независимый reviewed manifest, полный офлайн комплект. generationReady=false. Ручная недоступная приёмка не входит в программный backlog. Готовые направления, модели, технологии и лицензии не менялись.

---

## 24. Актуальная точка: фоновые сессии и безопасный нативный синтез

- Этап 1, 80/20. Пакет 82d70296121da92a460b62571271d046120f583c, 5 файлов, main.
- Android APK №86 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46381636376 success. Опубликована диагностическая APK 65350986 bytes, sha256:e49fc39946fa7dc0dcc8918024473fecebd394d0c77401efeae9bdabfd7907b9, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46381636376-1/soundworld-ar-debug.apk. Fermata №23 success. Полный музыкальный комплект не подтверждён.
- native/android/SoundWorldPlaybackService.java: команды уведомления привязаны к ID конкретного сеанса, старое уведомление не останавливает новый сеанс; запуск нового сеанса в той же службе запрещён до освобождения старого writer. Синхронизирован onStartCommand. native/android/SoundWorldPcmLifecyclePolicy.java и scripts/SoundWorldPcmLifecyclePolicyTest.java: контракт canStartFresh и две проверки. #11 +1 предварительно за изоляцию фоновых сессий.
- native/android/SoundWorldFermataPlugin.java: Sonivox теперь получает сигнал отмены при критическом нагреве во время фактического рендера, подписка снимается в finally. #13 +0.5 предварительно. Измерения экономии ресурсов не выполнялись.
- Там же: удаление временного PCM больше не подтверждается при неудачном удалении, владение файлом сохраняется для повторной очистки; временный MIDI удаляется до успешного ответа, байтовый буфер MIDI обнуляется, неудачная очистка старых временных файлов блокирует новый рендер. #14 +0.5 предварительно за контракт приватности временных данных. scripts/test_fermata_native_bridge.py: два статических регрессионных контракта. История/WAV пользователя не менялись.
- Новые CI: Android APK №87 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46396167716: in_progress/не подтверждено. Локальная полная сборка не выполнена. Новый пакет пока не подтверждён.
- Дополнительный поиск исходного декодера Fermata не дал точной спецификации, поэтому #4 без прироста. Не угадывать семантику и не включать generationReady/production LIVE/require_music_bundle преждевременно. Следующий шаг: подтвердить новый пакет, получить оригинальный REMI+ decoder/спецификацию и независимо проверенный полный лицензионный комплект; закрывать остальные реально доступные незавершённые функции. Готовые направления не переделаны, недоступная ручная приёмка исключена из программного backlog.

---

## 25. Актуальная точка: отмена подготовки и границы аудиосессий
- Этап 1, 80/20. Единый пакет в main; готовые направления и интерфейс не изменены.
- Android APK №87 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46396167716: job Build and publish SoundWorld AR APK завершён success; наличие/размер нового Release отдельно не проверены. Fermata №23 ранее success. Полный музыкальный комплект не подтверждён.
- native/android/SoundWorldFermataPlugin.java, src/lib/sw/fermata-native.ts, src/lib/sw/fermata-session.ts: эксклюзивное владение подготовкой весов, отдельная нативная отмена при Stop/таймауте/уничтожении, проверки отмены при копировании и хешировании, отказ от присоединения новой сессии к незавершённой подготовке, сохранение JS-владения до завершения вызова/отмены. #4 +0.5 п.п. предварительно за реализованный жизненный цикл подготовки; #13 +0.4 за прекращение ненужного дискового I/O. Проверка скорости/энергии не выполнена.
- native/android/SoundWorldSensorsPlugin.java: уровень микрофона теперь проверяется по актуальному физическому устройству, разрешению и версии маршрута непосредственно перед отправкой; устаревший RMS не выдаётся за уровень нового устройства. #6 +0.5 предварительно; #5 без двойного начисления.
- native/android/SoundWorldPlaybackService.java: публикация PLAYING сериализована с Pause/Stop и привязана к действующему ID; первый PCM и таймаут ожидающей службы синхронизированы; при ошибке writer сессия отзывается и очередь очищается до снятия владения. #11 +0.5 предварительно.
- native/android/SoundWorldFermataPlugin.java: временные массивы MIDI/PCM очищаются и при ошибках валидации, создания файлов, записи/чтения. #14 +0.5 предварительно.
- scripts/test_fermata_native_bridge.py: добавлены три статических контракта изменённых путей. Проверены точные места замен и наличие новых контрактов при подготовке коммита; полный TypeScript/Vitest/Python/Gradle не запускался локально (нет DNS GitHub/локальной рабочей копии). Новый CI не подтверждён на момент сохранения. Никакого фиктивного звука или ослабления защит.
- Блокер: точная исходная семантика REMI+ (TRK/velocity/timing/CONTINUE), полный независимо проверенный Apache-2.0 комплект, фактический Android inference и PCM. generationReady=false. Следующее: получить оригинальный decoder/spec, завершить лицензированную упаковку и оставшиеся реально доступные функции; один необходимый цикл CI. Недоступные физические проверки исключены из программного backlog.

---

## 26. Актуальная точка: атомарная упаковка и контроллеры Android

- Этап 1 (80/20), единый пакет main. APK №88, run 46398688650, success; Release подтверждён через API: 65367370 bytes, sha256:773abaef25591d4a40b857124344ca901ee518b9837994c8196b59eaf6d0d9cf, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46398688650-1/soundworld-ar-debug.apk. Это диагностическая APK без полного музыкального комплекта.
- scripts/assemble_reviewed_music_bundle.py: новый preflight независимого manifest проверяет все 11 обязательных runtime-артефактов, привязку каждого к локальному notice, Apache-2.0 provenance, безопасные пути и 900 MB бюджет до копирования; после копирования точные байты проверяются существующим полным Node gate в изолированной папке до атомарного rename. Не создаёт лицензионное одобрение, не подменяет синтез и не ослабляет проверку. #2 +1, #14 +0.5 предварительно за реально завершённый этап упаковки.
- native/android/SoundWorldSensorsPlugin.java и src/lib/sw/native-sensors.ts: input hotplug и остановка захвата немедленно поднимают поколение маршрута; JS-фильтр для прямых YAMNet и RMS подписок отбрасывает события прежнего устройства, устаревшие, неверно датированные, неполные или поступившие после запрета сенсоров, освобождает обе подписки. #5 +0.5, #6 +0.5 предварительно за два отдельных контракта. Дизайн и шагомер не изменены.
- native/android/SoundWorldPlaybackService.java: отдельная MediaSession для каждого реального PCM-сеанса, снятие старой MediaSession и привязка аппаратных Bluetooth/lock-screen Pause/Stop к конкретному ID. #11 +0.5 предварительно. Не обещает автоматическое возобновление после звонка.
- Добавлены 4 Python unit-теста preflight, 2 статических контракта, 2 Vitest-проверки native evidence; Python тест включён в Android CI. GitHub DNS в локальной среде отсутствует, полноценная локальная проверка/Gradle недоступны. Новый CI не подтверждён при сохранении. Не начислять за тесты отдельно.
- #4 без прироста: проверена публичная документация https://huggingface.co/haster/Fermata-0.2B-v1/blob/main/README.md, автор использует собственный декодер, но точного алгоритма TRK/velocity/timing/CONTINUE не предоставлено. Оригинальный REMI+ декодер, независимое одобрение полного комплекта и реальный Android inference/PCM остаются блокерами. generationReady=false. Не повторять поиски без новых источников; следующий приоритет получить оригинальную спецификацию/референс от автора, закончить лицензированный комплект и оставшиеся доступные функции. Недоступная физическая приёмка исключена из программного backlog.

---

## 27. Актуальная точка: подлинность словаря и эксклюзивный фоновый вывод

- Этап 1 (80/20), единый пакет main. Android APK №89 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46400274044 success. Опубликованная диагностическая APK 65367598 bytes, sha256:6c809c2b67373c566b0dbf1b6870691596f8cd67ee856def1ed0b341a23c1d62, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46400274044-1/soundworld-ar-debug.apk. Полный музыкальный комплект отсутствует; Fermata №23 остаётся предыдущим подтверждённым workflow.
- scripts/prepare_fermata_mnn.py, scripts/validate-offline-music-assets.mjs, native/android/SoundWorldFermataPlugin.java: сохраняется оригинальный vocab.json без перезаписи JSON; закреплённый исходный SHA-256 проверяется при экспорте, восстановлении, упаковке и чтении Android. Поддержан исходный словарь в плоском/обёрнутом формате без перенумерации. #4 +0.5 предварительно за устранение разрыва в подлинности оригинального tokenizer. Изменение экспортера требует новой конвертации из закреплённой модели (ключ cache меняется); не утверждать её успех заранее.
- native/android/SoundWorldPlaybackService.java: эксклюзивное process-wide владение AudioTrack, включая пересоздание Service; ожидание освобождения старого writer вместо параллельного вывода; ограниченный PARTIAL_WAKE_LOCK только при принятом настоящем PCM, продление при реальной подаче и освобождение в finally. #11 +1.5 предварительно за программную поддержку фонового вывода при выключенном экране и изоляцию hardware. native/android/SoundWorldPlaybackPlugin.java очищает непринятый PCM в finally. #14 без прироста, полный независимый лицензионный комплект ещё отсутствует.
- native/android/SoundWorldSensorsPlugin.java: окно YAMNet и RMS сохраняют поколение физического входа с начала чтения; при смене поколения даже без изменения device ID накопленное окно и ресемплер сбрасываются, а поздняя классификация не маркируется новым поколением. #5 +0.5 предварительно. Готовые направления не переделаны, изменения в общих файлах только по незавершённым контрактам.
- scripts/test_fermata_codec_manifest.py: расширен исполняемый тест оригинальных байтов и подмены после пересчёта инвентаря. scripts/test_fermata_native_bridge.py: добавлены 3 статических контракта. Проверены уникальность точек правок и наличие тестов при формировании пакета; локальные полные тесты и сборка не выполнены. Новые GitHub Actions не подтверждены на момент коммита. Прирост только за код.
- #2/#3 без прироста: новая упаковка/конвертация и совместимость Android ещё не подтверждены. Главный блокер: оригинальный REMI+ decoder с точной семантикой TRK/velocity/timing/CONTINUE и полный независимо проверенный Apache-2.0 комплект. Повторных поисков без новых источников не выполнялось. generationReady=false, production LIVE и require_music_bundle не включены. Недоступные физические проверки не входят в программный backlog.
- Далее: получить результаты нового Android/Fermata CI, использовать оригинальный decoder/spec от автора, завершить полный лицензированный музыкальный пакет и интеграцию реального звука. Не подменять музыкальное декодирование, не менять готовые направления.

---

## 28. Актуальная точка: эксклюзивность runtime и инвентарь лицензионной проверки

- Этап 1 (80/20), main. Android APK №90 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46402009153 success, Release подтверждён: 65367598 bytes, sha256:cb11c19d465fce6af949acbddffccefd72bb1b4eb7ef15456d37a9618c451a51, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46402009153-1/soundworld-ar-debug.apk. Диагностическая, без полного музыкального комплекта.
- Fermata №24 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46402009199: original-tokenizer, convert (включая оригинальные байты словаря и host inference), android-synth — success; android-runtime ещё in_progress при проверке, полный workflow не подтверждён.
- native/android/SoundWorldFermataPlugin.java: общепроцессное эксклюзивное владение подготовкой модели и вычислениями MNN; отдельное владение Sonivox до освобождения настоящего PCM, включая пересоздание Activity. Старый runtime не может одновременно менять файлы модели или удалять PCM нового экземпляра; завершение synth executor освобождает файлы и владение даже при заполненной очереди. src/lib/sw/fermata-native.ts отклоняет противоречивый статус complete без компонентов. #4 +1 предварительно за новые рабочие контракты жизненного цикла; #14 без отдельного начисления.
- scripts/create_music_review_candidate.py, .github/workflows/fermata-mnn.yml: добавлен реальный инвентарь из точных восстановленных результатов конвертации, JNI, Sonivox и доказательства встроенного банка, с хэшами, размером, источниками, бюджетом и хэшами исходных лицензионных материалов. Новый job review-inventory выводит UNAPPROVED JSON в Summary без публикации модели и без подмены reviewed manifest. Не заполняет owner/license/noticePath/reviewedBy/reviewedAt за независимого проверяющего. #2 +1 предварительно за реализованный этап подготовки реального комплекта к независимому review, #14 без прироста до подтверждения лицензий.
- scripts/test_create_music_review_candidate.py, src/test/fermata-native.test.ts и scripts/test_fermata_native_bridge.py: добавлены проверки инвентаря, противоречивого статуса, эксклюзивности при пересоздании. Сохранены проверки прежних контрактов с учётом нового владения. Локальный полный запуск не выполнен; новый Android/Fermata CI не подтверждён при коммите. Готовые направления не изменены.
- Главный блокер остаётся точная исходная семантика REMI+ (TRK/velocity/timing/CONTINUE), независимое подтверждение Apache-2.0 всех компонентов и реальный полный музыкальный путь. Не повторять поиск без новых источников; нужен исходный decoder/spec или точные эталонные пары токены→MIDI от автора. generationReady=false, production LIVE и require_music_bundle не включены. Далее: получить готовый review-inventory и оригинальный decoder, завершить независимую лицензионную проверку и упаковку. Недоступная физическая приёмка не входит в программный backlog.

---

## 29. Актуальная точка: инструментальный допуск синтезатора

- Этап 1 (80/20), main. Android APK №91 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46405221787 failure: job 141801714801, 68 Python тестов прошли, TypeScript остановлен TS4111 (status.packageComplete индексная сигнатура). Исправлено на status["packageComplete"] без ослабления строгой типизации. Последняя подтверждённая опубликованная диагностическая APK №90: 65367598 bytes, SHA256 cb11c19d465fce6af949acbddffccefd72bb1b4eb7ef15456d37a9618c451a51, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46402009153-1/soundworld-ar-debug.apk.
- Fermata №24 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46402009199 и №25 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46405221933: все jobs success, включая реальные host inference, ARM64 MNN/Sonivox и новый review-inventory №25. Восстановлены точные кэши; тест инвентаря прошёл. Инвентарь UNAPPROVED, не лицензия и не доказательство Android inference.
- native/android/SoundWorldSynthMidiPolicy.java и SoundWorldFermataPlugin.java: перед реальным Sonivox добавлен нативный допуск только собственного существующего MIDI format-0 сериализатора (500 TPQN, 120 BPM). Проверяет фактические события, ограничение времени 60–120 секунд и точное согласование с PCM frames с допуском округления 24 кадра, запрет GM 52–55, обязательный program change для мелодических каналов, явные note on/off, отсутствие дублирующихся/висячих нот, недопустимых контроллеров/SysEx/tempo и чрезмерных пауз. Не сочиняет музыку, не интерпретирует неизвестную семантику REMI+. #4 +0.5 предварительно за реально реализованный защитный контракт синтезатора. #14 не начисляется повторно, независимое лицензирование отсутствует.
- scripts/SoundWorldSynthMidiPolicyTest.java: исполняемые протокольные тесты на чистой Java (тестовые байты не воспроизводятся и не поставляются как музыка). Добавлен статический контракт и подключение нового класса во всех трёх существующих сборочных путях. Новый Android CI не подтверждён при сохранении; полной локальной сборки не было. #2 без прироста за исправление ошибки и проверки. Остальные направления не переделаны.
- Главный блокер остаётся внешний исходный оригинальный REMI+ decoder/spec, точные правила TRK, velocity, timing, CONTINUE и независимое подтверждение Apache-2.0 полного комплекта. Без получения этого источника повторная разработка обвязки не закроет критический путь. Следующее конкретное действие — получить оригинальный decoder/эталонные пары у автора Fermata и провести независимую проверку реального инвентаря №25; не выдумывать музыкальную семантику, не включать generationReady/production LIVE/require_music_bundle. Недоступная физическая приёмка исключена из программного backlog.

---

## 30. Актуальная точка: допуск лицензий, реальные категории YAMNet и гарнитура

- Этап 1 (80/20), main. Android APK №92 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46407060102 success, включая прежние исправления TypeScript и Java MIDI policy. Release подтверждён API: 65367618 bytes, sha256:4630b3552364cc9bfa9a014b0990b3debc8b4206abc44877259aed8e1c37433e, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46407060102-1/soundworld-ar-debug.apk. Диагностическая версия; Fermata №25 success с UNAPPROVED inventory.
- native/android/SoundWorldFermataPlugin.java: Android самостоятельно требует заполненный reviewed manifest, provenance каждого файла, ограничение общего объёма 900 MB, допустимые роли/пути, реальные локальные notice с точной длиной, SHA256 и идентификатором Apache-2.0, покрытие noticePath каждого артефакта. До этого runtime считал наличие одной записи notice достаточным. Не заменяет независимое подтверждение прав. #14 остаётся 99.5%; #4 без двойного начисления.
- native/android/SoundWorldSensorsPlugin.java: YAMNet объединяет реальные категории из результатов в один набор уникальных меток, сохраняет максимальный фактический score каждой, выдаёт три наиболее уверенные вместо первых трёх по порядку обхода. Сохраняет исходную отметку времени и поколение входа, повторно проверяет маршрут непосредственно перед публикацией. #5 +0.5 предварительно, 100% программного контракта без утверждений о фактической точности на устройстве.
- native/android/SoundWorldPlaybackService.java: ACTION_AUDIO_BECOMING_NOISY зарегистрирован отдельно для каждого подтверждённого foreground-сеанса с привязкой к ID. Старое уведомление об отключении гарнитуры не прерывает новый сеанс; при Pause/Stop receiver освобождается. #11 +0.5 предварительно. Нет обещания автопродолжения после звонка.
- scripts/test_fermata_native_bridge.py: три новых статических контракта изменённых путей. Проверены точные точки замен при формировании коммита; полная локальная сборка не выполнена, новый CI не подтверждён при сохранении. Готовые направления, дизайн, модели и пользовательские данные не изменены.
- Главный блокер не устранён: точный оригинальный REMI+ decoder/spec (TRK/velocity/timing/CONTINUE), независимая проверка лицензий полного комплекта. Для содержательного продвижения нужно получить авторский исходник или эталонные пары токены→MIDI, а не повторять доработки обвязки. generationReady=false, production LIVE и require_music_bundle не включены. Недоступная физическая приёмка не входит в программный backlog. Далее: оригинальный decoder, независимое review инвентаря №25, интеграция полного комплекта.

---

## 31. Актуальная точка: Apache-only и подтверждённая MIT-зависимость MNN

- Этап 1 (80/20), main. Android APK №93 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46410333568 success, Release подтверждён: 65367618 bytes, sha256:aa809a4a1dc73e21c3624b20705567f53d98c736af6252866eb20c2aa3d05682, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46410333568-1/soundworld-ar-debug.apk. Диагностическая APK. Fermata №25 success, инвентарь UNAPPROVED.
- По прямой просьбе пользователя #14 обработан первым. В точном upstream MNN 3.6.1 обнаружено противоречие Apache-only: Llm::createLLM создаёт LlmConfig (https://github.com/alibaba/MNN/blob/3.6.1/transformers/llm/engine/src/llm.cpp), LlmConfig включает ujson.hpp (https://github.com/alibaba/MNN/blob/3.6.1/transformers/llm/engine/src/llmconfig.hpp), который по умолчанию использует RapidJSON (https://github.com/alibaba/MNN/blob/3.6.1/transformers/llm/engine/src/ujson.hpp). Исходная лицензия RapidJSON прямо MIT: https://github.com/alibaba/MNN/blob/3.6.1/3rd_party/rapidjson/license.txt. Это зависимость используемого пути, а не просто наличие каталога. Дополнительно half/LICENSE.txt — MIT, присутствие в include paths подтверждено, попадание в итоговый ARM64 не доказано. Sonivox pinned NOTICE — Apache-2.0 (https://github.com/M-HT/sonivox/blob/d07f6b355fbdfe79d60f0cb9192cbd8a317737e7/NOTICE); полный независимый review не получен. Fermata model card декларирует Apache-2.0, но не подтверждает все сторонние компоненты.
- scripts/music_license_policy.json: закреплены факты и источники, BLOCKED для выбранного MNN 3.6.1. scripts/assemble_reviewed_music_bundle.py блокирует дистрибуцию до копирования; scripts/validate-offline-music-assets.mjs блокирует staging даже если предоставлен внешне заполненный manifest; scripts/verify_android_apk.py проверяет отсутствие случайно попавших в диагностический APK музыкальных JNI/данных даже без manifest. Отсутствие полного комплекта по-прежнему разрешено для диагностической сборки. scripts/create_music_review_candidate.py показывает известное противоречие в инвентаре. Никакой смены модели/движка или лицензии, никакого фиктивного approval.
- Два регрессионных контракта в scripts/test_assemble_reviewed_music_bundle.py и scripts/test_create_music_review_candidate.py. Проверены исходные пути в закреплённом upstream и уникальные точки правок; локальный полный запуск отсутствует, новый CI не подтверждён. #14 остаётся 99.5%: механизм защиты доработан, но юридическое противоречие действительно не закрыто. #2 без начисления за защиту сборки и #4 без начисления за поиск. Остальные направления не переделаны. Не добавлять недоступную проверку телефона/эмулятора в программный backlog.
- Следующий реальный шаг требует решения пользователя: сохранить Apache-only и получить официально совместимый вариант исходного MNN без MIT-зависимостей/с соответствующими правами, либо явно разрешить совместимые разрешительные лицензии (MIT и др. только после отдельного review). Не менять правило самостоятельно. До решения не пытаться формально ставить 100% #14. Отдельно остаётся оригинальный REMI+ decoder/spec. generationReady=false, production LIVE и require_music_bundle не включены. Не тратить следующие циклы на повторное доказательство того же конфликта.

---

## 32. Актуальная точка: подтверждение Android START и STOP

- Этап 1 (80/20), main. APK №94 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46413804619 success, Release подтверждён API: 65367618 bytes, sha256:f449702443481c2f612b47f9bdc57171357d10647c3e1427a6bf7f9126963345, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46413804619-1/soundworld-ar-debug.apk. Fermata №26 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46413804596 success. Диагностическая APK.
- native/android/SoundWorldPlaybackService.java, SoundWorldPlaybackPlugin.java, src/lib/sw/native-pcm.ts: номер запроса запуска выдаётся native bridge и передаётся в Android Intent, подтверждённое состояние возвращает тот же номер. Pause/Stop отзывают pending START; старый Intent не открывает допуск PCM. Отозванный foreground-start при необходимости кратковременно подтверждается нейтральным уведомлением об отмене и завершается без PCM. Запуск/остановка сериализованы на main looper вместе с callback Service. Статус службы считывается согласованным snapshot под блокировкой сеанса, JS отклоняет старое подтверждение. Явно передаётся тип mediaPlayback при запуске foreground (API 31+). #11 +1 предварительно; #3 без отдельного начисления до подтверждения совместимости. Нет автоматического возобновления после звонка.
- src/test/native-pcm-lifecycle.test.ts: исполняемый регрессионный тест старого подтверждения START; mock уточнён под действительный контракт, старые сценарии сохранены. scripts/test_fermata_native_bridge.py: новый статический контракт. Проверены уникальность точек замен и согласованность изменённых сигнатур; новый CI не подтверждён на момент коммита. Полного локального запуска не было.
- #14: прежнее Apache-only требование сохранено, RapidJSON MIT остаётся блокером. #4: точный оригинальный decoder REMI+ не получен; повторный поиск без нового источника не выполнялся. Не ослаблять допуск и не включать generationReady/production LIVE/require_music_bundle. Другие направления не переделаны. Следующее: получить авторский decoder/spec и решение по лицензиям, завершить настоящий музыкальный путь и доступную совместимость. Недоступная физическая приёмка исключена из программного backlog.

---

## 33. Актуальная точка: реальный сигнал Sonivox и общий дедлайн MNN

- Этап 1 (80/20), main. Android APK №95 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46458214006 failure: job 141986926353, 74 Python теста, один ошибочный статический assertion сравнивал createMediaSession с первым startForeground (нейтральным уведомлением об отмене). Исправлен на точное сравнение с вызовом настоящего MediaStyle уведомления, прежний смысл сохранён. Последняя подтверждённая APK №94 https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46413804619-1/soundworld-ar-debug.apk, 65367618 bytes, SHA256 f449702443481c2f612b47f9bdc57171357d10647c3e1427a6bf7f9126963345. Fermata №26 success, диагностический комплект.
- native/android/sonivox/pcm_signal.hpp и sonivox_pcm.cpp: фактические стереокадры после ресемплинга проверяются потоково; результат отклоняется, если количество кадров не соответствует запросу или оба канала на всей композиции постоянны (включая полностью нулевой PCM). Без синтетической подмены, изменения звука, искусственного заполнения тишины или утверждения музыкального качества. Повторная проверка отмены до финальной записи. Реальный допуск Sonivox, не оригинальный decoder.
- native/android/fermata-mnn/fermata_mnn.cpp: общий монотонный предел 110 секунд для загрузки и всех порций вычислений одного вызова, а не новый бюджет на каждую порцию. Проверка отмены перед load и после каждого продолжения, проверка наличия контекста MNN. Не гарантирует прерывание внутри блокирующего стороннего вызова; поздний результат не принимается. #4 +1 предварительно за два новых нативных контракта Sonivox/MNN, без двойного начисления.
- native/android/sonivox/pcm_signal_test.cpp: отдельный host-тест на числовых PCM значениях (не музыка), не включён в Android .so; добавлен в существующий Fermata workflow. scripts/test_fermata_native_bridge.py: исправление assertion и дополнительный статический контракт. Новый CI пока не подтверждён; полный локальный запуск не выполнялся. #2/#3/#11 без начисления за исправление прежнего теста. 
- #14 Apache-only без изменений, RapidJSON MIT блокирует полную дистрибуцию; независимое подтверждение остальных лицензий не получено. #4: отсутствует точная оригинальная семантика REMI+; не угадывать её, не включать generationReady/production LIVE/require_music_bundle. Готовые направления и дизайн сохранены. Следующий критический шаг: оригинальный decoder/spec от автора и решение по лицензиям; не повторять прежние поиски без новых источников. Недоступная физическая приёмка вне программного backlog.

---

## 34. Актуальная точка: многомаршрутный AudioTrack и верификация JNI

- Этап 1 (80/20), main. APK №96 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46464264450 success, Release подтверждён API: 65367618 bytes, sha256:76cb3918f1b66f095d25da19d17471bea6fceb6ee7649a9d4307b930ddc9cc61, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46464264450-1/soundworld-ar-debug.apk. Fermata №27 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46464264475 success, включая новый host-тест PCM и компиляцию MNN/Sonivox. Диагностическая APK, не доказательство музыкального вывода на Android.
- native/android/SoundWorldPlaybackService.java, SoundWorldPcmLifecyclePolicy.java: реализована обработка фактического списка выходов AudioTrack на API 36+ (Android 16/17), на API 31–35 сохранён getRoutedDevice. Одновременный вывод в наушники и публичный выход либо переход с приватного на публичный прекращает сеанс, без автоматического возобновления. Проверка при изменении маршрута и до очередной записи, неизвестный маршрут не считается доказанным динамиком. #3 +1 предварительно за поддержку нового Android API, не результат теста на устройстве. Для аудиофокуса явно указан main Handler и setWillPauseWhenDucked(true), чтобы существующая политика Stop при потере фокуса получала системные события вместо автоматического ducking. #11 +0.5 предварительно за отдельный контракт. Официальные API: https://developer.android.com/reference/android/media/AudioRouting и https://developer.android.com/reference/android/media/AudioFocusRequest.Builder.
- native/android/SoundWorldFermataPlugin.java: перед первым System.loadLibrary каждого worker проверяются реальные размер и SHA-256 нативной библиотеки из reviewed manifest, включая извлечённую копию и пакетные base/split APK; конфликтующие копии и отмена блокируют загрузку. Проверка на worker, не на UI; повторная загрузка в том же экземпляре не перечитывает успешно проверенную библиотеку. #4 +0.5 предварительно за реальный допуск исполнения нативного runtime. Не заменяет независимый review и не включает генерацию.
- scripts/SoundWorldPcmLifecyclePolicyTest.java: пять новых исполняемых случаев маршрутизации. scripts/test_android_lifecycle_contract.py и scripts/test_fermata_native_bridge.py: целевые регрессионные контракты нового API и допуска .so. Проверены уникальность замен и порядок вызовов при формировании пакета. Полный локальный запуск не выполнялся, новый CI не подтверждён при коммите. #2/#14 без прироста. 
- Apache-only и BLOCKED policy сохранены, RapidJSON MIT не разрешён. Точная исходная REMI+ семантика всё ещё отсутствует; не угадывать decoder. generationReady=false, production LIVE и require_music_bundle не включены. Не повторять поиск без новых источников. Следующий критический шаг: решение о лицензиях и авторский decoder/spec; остальные доступные незавершённые функции Android. Недоступная физическая приёмка вне программного backlog. Готовые направления и дизайн не переделаны.

---

## 35. Актуальная точка: ограниченный вывод и renderId

- Этап 1 (80/20), main. Android APK №97 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46474409535 success, Release подтверждён: 65384002 bytes, sha256:0755e93d35e888816097e0b4c0250133d7269adea833356e61c75bbdf4c03396, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46474409535-1/soundworld-ar-debug.apk. Fermata №27 ранее success. Диагностическая APK, полный музыкальный комплект не включён.
- native/android/SoundWorldPlaybackService.java: заменён потенциально длительный блокирующий AudioTrack.write на неблокирующие порции с сохранением порядка/частичной записи и счётчика фактически принятых кадров. Нулевой ответ hardware допускается только при ограниченном ожидании: пауза между попытками 10 мс, прекращение при отсутствии прогресса 5 с. Перед каждой записью проверяется фактический маршрут и под общей блокировкой действующий session/start ID, Pause/Stop исключают дальнейшую запись. Не обещает прекращения внутри зависшего vendor native API. #11 +1 предварительно за реализованный управляемый вывод. #3 без двойного начисления.
- native/android/SoundWorldFermataPlugin.java и src/lib/sw/fermata-native.ts: каждая завершённая реальная партитура получает уникальный renderId; чтение и ответ PCM должны относиться именно к нему, а очистка отзывает ID даже при невозможности удаления файла. Старый результат не принимается новой партитурой. JS приобретает владение только после успешной сериализации MIDI. #4 +0.5 предварительно за реальный контракт синтезатора. Не заменяет музыкальный decoder.
- scripts/SoundWorldPcmLifecyclePolicyTest.java: три случая ограниченного ожидания hardware; scripts/test_android_lifecycle_contract.py и scripts/test_fermata_native_bridge.py: целевые контракты. Проверены уникальность замен и согласованность интерфейсов при формировании пакета; полные локальные тесты/Gradle не запускались, новый CI не подтверждён при коммите. #2/#14 без прироста. Готовые направления не изменены.
- Критические блокеры не изменились: оригинальный REMI+ decoder/spec и конфликт Apache-only с RapidJSON MIT. Никакой смены лицензий, технологии или фиктивной генерации; generationReady=false, production LIVE и require_music_bundle не включены. Следующий результативный шаг — получить оригинальный decoder/spec и явное решение по лицензиям. Недоступные телефон/эмулятор исключены из программного backlog.

---

## 36. Актуальная точка: адресное управление Sonivox и системное уведомление

- Этап 1 (80/20), main. Android APK №98 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46480302633 success, Release подтверждён: 65384002 bytes, SHA256 a11e9e866de4f63f294e9bca5dd47bfee2c5693c4cfbc417dfccf00cf47def70, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46480302633-1/soundworld-ar-debug.apk. Fermata №27 ранее success. Диагностическая APK без полного комплекта.
- native/android/SoundWorldFermataPlugin.java и src/lib/sw/fermata-native.ts: JS выдаёт идентификатор операции до вызова render, нативное состояние отмены связано с ним, release удаляет только принадлежащий этой операции PCM. Запоздалые cancel/release не затрагивают следующий рендер; новый render не удаляет ещё принадлежащий предыдущему сеансу файл. Ответ render проверяет operationId, ответ чтения — renderId и точный диапазон кадров. При неудачном удалении владение сохраняется для повторной очистки. #4 +0.5 предварительно за рабочий контракт управления синтезатором. Не является реализацией REMI+ decoder.
- native/android/SoundWorldPlaybackService.java: системное уведомление сменяет ожидание на воспроизведение после фактического перехода writer, возвращается к ожиданию при исчерпании PCM; обновление через main Handler с проверкой действующего ID и MediaSession. Позднее событие не восстанавливает уведомление остановленного сеанса. #11 +0.5 предварительно. Без изменений интерфейса приложения.
- scripts/test_fermata_native_bridge.py и scripts/test_android_lifecycle_contract.py: добавлены целевые регрессионные контракты, прежние проверки адаптированы к новому идентификатору без ослабления отмены. Проверены уникальные точки замен и сквозные сигнатуры; локальный полный запуск не выполнялся, новый CI не подтверждён при коммите. #2/#3/#14 без прироста.
- Главные блокеры прежние: оригинальный REMI+ decoder/spec и Apache-only против RapidJSON MIT. generationReady=false, production LIVE и require_music_bundle не включены. Не менять лицензии без решения пользователя. Следующий приоритет — оригинальная спецификация декодера и лицензионное решение, не повторять поиск без новых источников. Недоступная физическая приёмка вне программного backlog. Готовые направления и дизайн не изменены.

---

## 37. Актуальная точка: адресная отмена MNN и аппаратное подтверждение PCM

- Этап 1 (80/20), main. Android APK №99 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46485829952 success, Release подтверждён: 65384002 bytes, SHA256 6af4325e53481ad66c01d982419c120b367934a36cce9f492b29a1fc5c1e2dd3, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46485829952-1/soundworld-ar-debug.apk. Fermata №27 ранее success. Диагностический APK без полного комплекта.
- native/android/SoundWorldFermataPlugin.java и src/lib/sw/fermata-native.ts: подготовка и генерация получают собственный operationId до обращения к Android, отмена проверяет конкретную операцию, ответы подтверждают тот же ID. Запоздалые отмена/ответ старого вызова не затрагивают новую подготовку или генерацию. Сохранены атомарное владение, оригинальные ID и все прежние лицензионные ограничения. #4 +0.5 предварительно за завершённый контракт отмены.
- native/android/SoundWorldPlaybackHead.java и SoundWorldPlaybackService.java: состояние PLAYING теперь зависит от реального продвижения аппаратного счётчика, а не просто передачи PCM. Учитываются 32-битное переполнение, полное проигрывание буфера, недопустимый скачок счётчика, повторное начало после опустошения и остановка при непродвижении с непрослушанными кадрами более 5 секунд. Проверка привязана к активному сеансу. #11 +1 предварительно за реализованное управление фактическим выводом. Это не акустическая проверка на устройстве. 
- scripts/SoundWorldPlaybackHeadTest.java: чистый Java-тест выполнен локально javac/java успешно (progress, drain, stall, wrap, invalid head, refill). Добавлены контракты в scripts/test_fermata_native_bridge.py и scripts/test_android_lifecycle_contract.py; новый Java-файл подключён в трёх существующих сборочных путях, тест в двух GitHub workflows. Полный локальный Android/TS запуск не выполнялся, новый CI не подтверждён на момент сохранения. #2/#3/#14 без прироста; нет начисления за тесты или CI.
- Блокеры: оригинальная семантика REMI+ decoder/spec и Apache-only против RapidJSON MIT; не включать generationReady/production LIVE/require_music_bundle и не менять лицензии без решения пользователя. Следующий критический шаг — получить оригинальную спецификацию и решение по лицензиям. Готовые направления и дизайн сохранены. Недоступная физическая приёмка вне программного backlog.

---

## 38. Актуальная точка: события завершения и проверенный кэш MNN

- Этап 1 (80/20), main. Android APK №100 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46501809381 failure: 85 Python tests, 1 failure, устаревший assertion active.set(true) после адресной отмены. Исправлена проверка именно cancelMidiRender: проверяет operationId, флаг отмены и отсутствие очереди. TypeScript/Gradle этой сборки не дошли до выполнения. Последняя подтверждённая APK №99 https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46485829952-1/soundworld-ar-debug.apk, SHA256 6af4325e53481ad66c01d982419c120b367934a36cce9f492b29a1fc5c1e2dd3, 65384002 bytes. Fermata №27 ранее success.
- native/android/SoundWorldPlaybackService.java, SoundWorldPlaybackPlugin.java, src/lib/sw/native-pcm.ts, fermata-session.ts: нативная остановка публикует ID завершённого сеанса. JS немедленно отзывает допуск PCM текущего сеанса и отменяет его вычисления/синтез через AbortController при доставке события; запоздалые и повторные события не применяются. Подписка очищается при завершении, polling сохранён как резерв. При полностью приостановленном WebView доставка события не гарантирована; нативный вывод останавливается независимо. #11 +1 предварительно.
- native/android/SoundWorldFermataPlugin.java: быстрый путь повторной подготовки теперь сверяет наличие, размеры, время изменения и состав ранее проверенных файлов вместо одного существования каталога. Изменения заставляют повторить существующую SHA-256-проверку/восстановление; непосредственная генерация не использует изменившийся каталог. Это контроль обычной порчи/удаления кэша, не криптографическое доказательство неизменности при совпадающих метаданных. #4 +0.5 предварительно.
- scripts/test_fermata_native_bridge.py: исправление блокера и целевой контракт. src/test/native-pcm-lifecycle.test.ts: исполняемый тест отмены текущего сеанса, игнорирования чужого ID, повторного события и снятия подписки. Проверены точки правок и контракт; новый CI не подтверждён при коммите, локальный полный запуск не выполнялся. #2/#3/#14 без прироста. За тесты проценты не начисляются.
- Блокеры остаются: точная оригинальная семантика REMI+ и Apache-only против RapidJSON MIT. Не менять лицензии, технологии, готовые направления; generationReady=false, production LIVE и require_music_bundle не включены. Следующий критический шаг: получить авторский decoder/spec и решение пользователя о допустимости MIT либо совместимую исходную зависимость. Недоступная физическая приёмка вне программного backlog.

---

## 39. Актуальная точка: нативная отмена при завершении звука и диагностический AAB

- Этап 1 (80/20), main. APK №101 https://github.com/BauRP/pixel-perfect-replica/actions/runs/46515784404 success, Release подтверждён: 65384002 bytes, SHA256 184c030b96762684e6c8b13f8f9bc586984a97b335f1934e15b5565c4026c7af, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46515784404-1/soundworld-ar-debug.apk. Fermata №27 ранее success. Диагностическая APK без полного комплекта.
- native/android/SoundWorldFermataPlugin.java, src/lib/sw/fermata-native.ts, fermata-session.ts: операции подготовки, MNN inference и Sonivox после открытия звукового сеанса несут его ID; остановка из Android выставляет флаги отмены непосредственно в Java, независимо от JS callback. Проверка действительности ID при приёме, после получения владения запросом, перед native вызовом и после вычисления. Не затрагивает другой сеанс; первая композиция до открытия звука сохраняет ID 0. Нативная отмена действует в предусмотренных точках проверки, не прерывает произвольный блокирующий вызов мгновенно. #11 +1 предварительно за нативный путь прекращения работы; #4 без двойного начисления.
- .github/workflows/android_build.yml: опциональный ручной build_release_format запускает Gradle bundleRelease только для диагностической конфигурации, без подписи, без публикации AAB и без обхода require_music_bundle. scripts/verify_diagnostic_aab.py проверяет фактический AAB, наличие ресурсов и ARM64, исходный SHA256 YAMNet, отсутствие запрещённого музыкального комплекта и подписей. Это подготовка сборочного пути, а не готовый подписанный AAB. #2 без прироста за настройку CI; #3/#14 без прироста.
- scripts/test_fermata_native_bridge.py и scripts/test_android_workflow_release_contract.py: обновлены целевые контракты. Проверены уникальность точек замен и сквозные аргументы. Новый CI и AAB ещё не подтверждены, локальный полный запуск не выполнялся. Не заявлять проверку на устройстве.
- Блокеры прежние: точный оригинальный REMI+ decoder и Apache-only против RapidJSON MIT. Не включать generationReady/production LIVE/require_music_bundle, не менять лицензии или выбранные технологии. Следующий критический шаг: получить авторскую спецификацию и лицензионное решение. Готовые направления и дизайн не изменены. Недоступная физическая приёмка вне программного backlog.

---

## 40. Актуальная точка: отзыв готовой партитуры и идентичность кэша MNN

- Этап 1 (80/20), единственная ветка main. Перед изменением подтверждена Android APK №102, run 46518613348, success: TypeScript и обязательные тесты, Gradle, проверка и публикация APK успешны. Release: 65384002 bytes, SHA256 6b421b4e6ce7f005067724a80f445ccff43559638dbc41a4b5af9075733ad5e4, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46518613348-1/soundworld-ar-debug.apk. Сборка диагностическая: восстановление полного music bundle и unsigned AAB skipped. Fermata №27 ранее success.
- native/android/SoundWorldFermataPlugin.java, src/lib/sw/fermata-native.ts, src/lib/sw/fermata-session.ts: завершённая временная PCM-партитура сохраняет нативный RenderRequest после завершения синтеза. Первая партитура привязывается к положительному ID Android-сеанса до отправки первой порции PCM; последующие уже имеют ID. Запрещены перепривязка к другому сеансу и чтение PCM до/после чтения файла при отменённом сеансе. Нативное событие Stop отзывает готовую партитуру и ставит её удаление на последовательный synthWorker; при заполненной очереди очистку выполняют finally уже принятых задач. Неудачное удаление не освобождает владельца файла преждевременно. Поздняя остановка другого сеанса не отзывает новую партитуру. #11 +1 предварительно за закрытый нативный путь остановки после завершённого синтеза. Это не подтверждение физического аудиовыхода.
- native/android/SoundWorldFermataPlugin.java: проверка кэша MNN теперь учитывает устройство, inode и ctime через Android lstat помимо размера и mtime, исключает символические ссылки каталога и файлов, использует уникальные временные файлы при копировании. Подготовка повторно проверяет сеанс и отмену перед быстрым и полным успешным ответом. При изменении метаданных выполняется существующая SHA-256-проверка/восстановление. Это не полное хеширование модели перед каждым inference; ctime имеет ограниченное разрешение. #4 +0.5 предварительно за программное укрепление кэша и отмену подготовки, не за тесты.
- scripts/test_fermata_native_bridge.py: добавлены два регрессионных контракта, проверены уникальность замен, сквозные аргументы и порядок bind до submit, проверки до/после чтения, сохранение generationReady=false. Полный локальный Python/TypeScript/Gradle не выполнен: локальное окружение не может скачать репозиторий/зависимости (DNS). Новый полный CI не подтверждён при сохранении. #2/#3/#14 без искусственного прироста, подписанный AAB не получен.
- Блокеры прежние: требуется точный оригинальный REMI+ decoder/spec и разрешение Apache-only против RapidJSON MIT (или Apache-совместимый исходный вариант без смены утверждённого синтезатора). Не включать generationReady/production LIVE/require_music_bundle, не менять лицензии и технологии самовольно. Следующий шаг: решить эти два критических ограничения и завершить #11 по результатам CI; недоступная ручная приёмка телефона/эмулятора вне программного backlog. Готовые направления и дизайн не переделаны.

---

## 41. Актуальная точка: адресная отмена START, готового PCM и проверки пакета

- Этап 1 (80/20), main. APK №103 (run 46598063153) failure: 90 Python-тестов, 2 failures в test_fermata_native_bridge.py. Первый тест ошибочно включал новый bindMidiPcm в диапазон cancelMidiRender; второй проверял старый текст условия удаления PCM без null guard. Исправлены границы и точный контракт, защита не ослаблена. TypeScript/Gradle в этом run не выполнялись. Последняя подтверждённая диагностическая APK №102, run 46518613348, success, 65384002 bytes, SHA256 6b421b4e6ce7f005067724a80f445ccff43559638dbc41a4b5af9075733ad5e4, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46518613348-1/soundworld-ar-debug.apk. Fermata №27 ранее success.
- src/lib/sw/native-pcm.ts, fermata-session.ts: отмена AbortSignal адресно отзывает только свой ожидающий START и ставит STOP в существующую последовательную очередь; запоздалый ответ не разрешает PCM. Слушатель снимается после результата, старый сигнал не останавливает новый запрос. Сеанс Fermata очищает даже начатый, но не подтверждённый START; после асинхронной подписки, status и bind проверяет отмену, исключает поздний запуск monitor/submit, а очистка выполняется в общем finally. #11 +0.5 предварительно за реальный путь отмены старта; без утверждения о 100% до автоматической проверки.
- native/android/SoundWorldFermataPlugin.java, src/lib/sw/fermata-native.ts: cancelMidiRender отзывает также уже завершённую временную партитуру по точному operationId, запускает штатную последовательную очистку. endScore отправляет адресную отмену независимо от состояния render callback, затем ожидает release. Инспекция пакета в подготовке и синтезе учитывает флаг отмены между чтениями и элементами манифеста, не подтверждает packageComplete после отмены. #4 +0.5 предварительно за два программных пути отмены, не за тесты; не изменяет оригинальные токены или лицензии.
- scripts/test_fermata_native_bridge.py и src/test/native-pcm-lifecycle.test.ts: 2 исправленных и 4 добавленных целевых контракта/сценария. Проверены уникальность замен и согласованность изменённых строк; полноценный локальный Python/TS/Gradle недоступен (git ls-remote: DNS github.com). Новый CI не подтверждён. AGENTS2.md уточнён по просьбе пользователя: один список, готовые сверху, номера сохранены. Готовые направления не изменены.
- #2/#3/#14 без прироста: выпуск подписанного AAB и полноценный музыкальный комплект не подтверждены. Главные препятствия: точная авторская семантика REMI+ и требование Apache-only против RapidJSON MIT. Не менять выбранные технологии и лицензии без решения пользователя; не включать generationReady/production LIVE/require_music_bundle. Следующий шаг: подтвердить исправленный CI, завершить #11 и получить оригинальный decoder/spec и решение о допустимости MIT либо исходный вариант, соответствующий строгому правилу. Телефон/эмулятор вне программных задач.

---

## 42. Актуальная точка: отмена после START и независимый нативный отзыв

- Этап 1 (80/20), main. APK №104 (run 46624740149) failure: два устаревших точных текстовых утверждения Python после добавления отменяемого inspectPackage; TypeScript/Gradle не запускались. Исправлены оба утверждения под фактическую сигнатуру и сохранены требования packageComplete, reviewedEvidence и filesPresent; защита не ослаблена. Последняя подтверждённая диагностическая APK №102, run 46518613348, success, 65384002 bytes, SHA256 6b421b4e6ce7f005067724a80f445ccff43559638dbc41a4b5af9075733ad5e4, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46518613348-1/soundworld-ar-debug.apk. Fermata №27 ранее success.
- src/lib/sw/native-pcm.ts: AbortSignal теперь принадлежит всему подтверждённому аудиосеансу, а не только ожиданию START. Отмена после успешного START немедленно отзывает PCM и ставит STOP в очередь; слушатель снимается при новом START, PAUSE, STOP, нативном завершении и неуспешном запросе. Старый сигнал не может отозвать новый сеанс. Добавлены два Vitest-сценария отмены после START и очистки старого сигнала.
- native/android/SoundWorldPlaybackService.java, SoundWorldFermataPlugin.java: отдельные нативные наблюдатели остановки вызываются после отзыва ID сеанса и до обращения к потенциально блокирующим методам AudioTrack. Они только устанавливают флаги отмены и ставят очистку на рабочий поток, не вызывают UI и не ждут worker. Асинхронное уведомление JS оставлено отдельным. #11 +0.5 предварительно за закрытие отмены после успешного запуска и независимый нативный отзыв. До успешного CI не считать 100%.
- native/android/SoundWorldFermataPlugin.java: подготовка оригинального словаря учитывает отмену операции и завершение Activity между этапами чтения, в цикле проверки всех 9507 ID и перед сохранением кэша; encodeHeader/decodeTokens отказываются выдавать данные после уничтожения plugin. Сохранены закреплённые хеши, оригинальные ID, Apache-only и generationReady=false. #4 +0.5 предварительно за прекращение устаревшего разбора и отсутствие публикации частичного словаря; без двойного начисления за аудиоотмену.
- scripts/test_fermata_native_bridge.py, scripts/test_android_lifecycle_contract.py, src/test/native-pcm-lifecycle.test.ts: два исправленных и четыре добавленных целевых сценария/контракта. Проверены точные изменённые контракты и порядок вызовов; полный локальный запуск недоступен (DNS github.com), новый CI на момент коммита не подтверждён. Правила AGENTS2.md сохранены без изменения.
- #2/#3/#14 без прироста: подписанный релизный AAB и полный музыкальный комплект не готовы. Повторная целевая сверка публичной карточки https://huggingface.co/haster/Fermata-0.2B-v1 подтверждает собственный tokenizer_v2, но исходный авторский decoder не получен; прямой запрос закреплённого каталога tokenizer недоступен. Нельзя считать это доказательством отсутствия decoder в интернете. Прежнее Apache-only ограничение блокирует MNN 3.6.1 из-за MIT RapidJSON; не менять лицензии или технологии без разрешения. Следующий шаг: подтвердить CI, завершить #11 и получить авторский REMI+ decoder/spec и решение по MIT либо строго Apache-совместимый исходный вариант. Физический телефон/эмулятор вне программного backlog.

---

## 43. Актуальная точка: восстановление приватного кэша и идемпотентная остановка

- Этап 1 (80/20), main. APK №105 (run 46626959700) failure: из 94 Python-тестов один failure и один error. Устаревшие assertions проверяли вызов loadAtomicVocabulary без параметра отмены и соседство двух строк остановки, между которыми добавлен нативный отзыв. Исправлены точный вызов и проверка порядка операций, включая новый revokeNativeMusic. TypeScript/Gradle в run №105 не выполнялись. Последняя подтверждённая диагностическая APK №102: https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46518613348-1/soundworld-ar-debug.apk, 65384002 bytes, SHA256 6b421b4e6ce7f005067724a80f445ccff43559638dbc41a4b5af9075733ad5e4. Fermata №27 ранее success.
- native/android/SoundWorldFermataPlugin.java и SoundWorldModelCache.java: до копирования проверяется весь список обязательных файлов MNN; затем удаляются только неуказанные файлы выделенного приватного кэша, включая остатки прерванного копирования. Никакой рекурсии, перехода по символическим ссылкам или доступа к пользовательским WAV. Неправильный каталог запрещён. Повреждённый подтверждённым хешем кэш-файл заменяется с освобождением занимаемого им места перед проверкой свободного пространства; правильные файлы не удаляются. Отмена оставляет восстановимый кэш, generationReady=false. Повторная проверка состава после копирования. Также nativeLibraryPresent не проверяет относительные пути при отсутствующем nativeLibraryDir. #4 +1 предварительно за восстановление установки/кэша; не за проверки и не за декодер.
- native/android/SoundWorldPlaybackPlugin.java: повторный STOP после уже отозванного аудиосеанса (в том числе после звонка или потери фокуса) теперь идемпотентен даже пока Android уничтожает Java service; отрицательный ответ stopService при ранее активном сеансе по-прежнему считается ошибкой. #11 +0.2 предварительно за устранение ложной ошибки повторной остановки, 99.9% до CI.
- scripts/SoundWorldModelCacheTest.java: локально javac/java выполнены успешно на чистом Java (сохранение утверждённых файлов, удаление двух остатков, безопасная обработка ссылки, повторная очистка, отказ от рекурсии и неправильного каталога). Новый helper подключён к трём сборочным путям; Java-тест в двух GitHub workflows, два новых Python-контракта и две исправленные проверки. Проверен порядок изменённых контрактов (21 целевое условие); полная локальная сборка недоступна из-за DNS github.com, новый CI не подтверждён. AGENTS2.md сохранён.
- #2/#3/#14 без прироста: подписанный AAB и полный музыкальный комплект не готовы. Сверена публичная карточка автора https://huggingface.co/haster/Fermata-0.2B-v1 (оригинальный tokenizer_v2, известная ошибка BPE и ударных); оригинальный decoder/spec не получен. Официальное описание MNN https://github.com/alibaba/MNN/discussions/4353 подтверждает использование RapidJSON; его MIT противоречит текущей строгой Apache-only политике проекта, а не является юридической несовместимостью лицензий. Не менять технологии/политику без решения пользователя и не включать production LIVE/require_music_bundle. Следующая точка: подтвердить новый CI и #11, получить оригинальный decoder/spec, согласовать допустимость MIT либо найти строгий Apache-вариант без самовольной смены технологий. Телефон/эмулятор вне программных задач.

---

## 44. Актуальная точка: полный бюджет установки и диагностический AAB

- Этап 1 (80/20), main. APK №106, run 46631364331, success на 5648a59: Python 96/96, Vitest 266/266 (45 файлов), TypeScript, Java-тесты, Gradle, проверка/публикация APK и 8 тестов публикации пройдены. ARM64 ELF LOAD alignment 16 KiB подтверждён, minSdk=31, targetSdk=36. APK 65400386 bytes, SHA256 057435767cb4230372af0fb951af64128bc573a7845887a8bc6e26325fb65bd0: https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46631364331-1/soundworld-ar-debug.apk. Полный музыкальный комплект и AAB в этом запуске skipped. Fermata №27 ранее success.
- #11 «Звонки, Bluetooth и фон»: 99.9 → 100% (+0.1 п.п.) по завершению ранее реализованного программного пути, подтверждённого успешным CI №106, включая адресный отзыв, остановку после потери фокуса, повторный STOP, нативную отмену и сценарии жизненного цикла. Не переделывать это направление; это не доказательство звучания полного движка или физической приёмки.
- native/android/SoundWorldFermataPlugin.java, SoundWorldModelCache.java: подготовка модели теперь сначала проверяет имеющиеся файлы по хешам, удаляет только повреждённые восстанавливаемые копии из собственного кэша и определяет общий объём всех недостающих файлов. Если не хватает места на весь остаток с резервом 16 MiB, копирование не начинается. Перед каждым большим файлом повторно учитывается оставшийся объём, а после успешной установки он уменьшается. Проверенные файлы сохраняются; неожиданное изменение пути во время установки отклоняется. Не создаются музыкальные данные или сетевые загрузки. #4 +0.5 предварительно за исправленный сценарий установки при нехватке места.
- scripts/SoundWorldModelCacheTest.java: семь дополнительных сценариев бюджета места. Локально реально компилирован точный обновлённый чистый Java helper и выполнены семь проверок (PASS) отдельным небольшим Java harness. Добавлен целевой Python-контракт порядка планирования/копирования. Полный локальный запуск проекта недоступен: git ls-remote не разрешает DNS github.com. 
- .github/workflows/android_build.yml: прежний ручной unsigned diagnostic AAB сохранён; добавлена возможность одного явного запуска через маркер [diagnostic-aab] в коммите main, без новой ветки, подписи, публикации AAB, обязательного эмулятора или обхода музыкальной лицензии. Текущий коммит содержит маркер; следующий обычный push не повторяет AAB. scripts/verify_diagnostic_aab.py проверяет DEX, ARM64/x86_64 состав и 16 KiB ELF alignment, исходный YAMNet и отсутствие неподтверждённого music bundle/подписей. Отчёт runner содержит размер и SHA-256 AAB. Обновлён существующий контракт workflow; #2 и #3 без прироста до реального результата, не за настройку CI/тесты.
- #14 без прироста: строгая Apache-only политика против MIT RapidJSON и исходный REMI+ decoder/spec остаются блокерами. Не менять лицензионную политику, технологии или generationReady=false. Следующая точка: проверить итог единственного нового CI и фактический диагностический AAB; затем завершить оригинальный декодер и лицензионно разрешённый комплект. Физический телефон/эмулятор вне программных задач. AGENTS2.md не менялся, готовые направления не переделаны.

---

## 45. Актуальная точка: подтверждённый AAB и точный состав музыкального комплекта

- Этап 1 (80/20), main. APK №107, run 46634102796, success на f1f8cd4: Python 97/97, Vitest 266/266 (45 файлов), TypeScript, Java helper, Gradle APK, 16 KiB ARM64 ELF, minSdk=31 targetSdk=36, 8 тестов публикации и публикация APK подтверждены. APK 65400386 bytes, SHA256 6744ec9fcb7739db3c55ce077b1d7d54c5f6074ba99a2f8a457ceed2793b21bd: https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46634102796-1/soundworld-ar-debug.apk.
- Впервые подтверждены Gradle bundleRelease и verify_diagnostic_aab.py на реальном unsigned AAB: DEX, YAMNet, ARM64/x86_64, 16 KiB ELF alignment, отсутствие подписей и неподтверждённого музыкального комплекта. AAB не опубликован и не подписан. #2 +1 за ранее реализованный и теперь впервые подтверждённый сборочный путь формата магазина, не за повторные проверки. #3 без прироста: предыдущая совместимость диагностической APK не доказывает новый API или полный музыкальный runtime.
- scripts/assemble_reviewed_music_bundle.py, validate-offline-music-assets.mjs, verify_android_apk.py, native/android/SoundWorldFermataPlugin.java: усилены реальные границы допуска лицензированного музыкального комплекта. Проверяется допустимость путей по роли; известные JNI, tokenizer и soundbank имеют точный список; дополнительные model-файлы допускаются только в плоском model/ и остаются отдельно проверяемыми по хешу/лицензии. NOTICE не может занимать пути runtime. Финальный APK отвергает повторяющиеся ZIP entries, слишком большой manifest и расхождение точного списка music assets/известных JNI с review, включая лишние/отсутствующие файлы и неправильный ABI. Строгий BLOCKED остаётся. #14 +0.2 предварительно за защиту реального пути поставки, не за устранение лицензионного блокера.
- native/android/SoundWorldFermataPlugin.java: нехватка места на полный остаток установки возвращает понятное требование свободного места, вместо общей ошибки; правильный файл кэша перед rename проходит проверку SHA256 и принудительное сохранение на диск. Отмена при flush по-прежнему проверяется перед rename. #4 +0.5 предварительно за улучшение сценария установки/восстановления, а не за декодирование.
- Добавлены два Python-сценария metadata/final inventory, один Node-сценарий с метаданными extra JNI (не музыка), один Python-контракт нативных ограничений. Проверены точки замен и связи вызовов, полный локальный CI не выполнялся. Новая сборка ещё не подтверждена; результаты №107 относятся к предыдущему коммиту. AGENTS2.md без изменения, готовые 10 направлений не переделаны.
- По исходному декодеру повторный публичный поиск показал карточку https://huggingface.co/haster/Fermata-0.2B-v1 с описанием собственного tokenizer_v2, но доступ к полному оригинальному decoder/spec не получен. Apache-only против MIT RapidJSON не решено. Не заменять технологию, не включать generationReady/LIVE/require_music_bundle, не объявлять подписанный релиз готовым. Следующий шаг: оригинальный decoder/spec и разрешение/совместимый исходный вариант по MIT, затем полный музыкальный комплект и подписанный релиз. Телефон/эмулятор вне программных задач.

---

## 46. Актуальная точка: потерянный callback отмены и финальный допуск APK

- Этап 1 (80/20), main. APK №108, run 46636642375, success на f4f3b75: Python 100/100, Vitest 266/266 (45 файлов), TypeScript, Java helper, Gradle, проверка 16 KiB ARM64 ELF, minSdk=31 targetSdk=36, 8 тестов публикации и публикация APK подтверждены. APK 65400386 bytes, SHA256 b65ec872a44f8eca7d9d0f4a64fd2a32c2cb6715a77b7bf726d17a52850ba07c: https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46636642375-1/soundworld-ar-debug.apk. Полный music bundle skipped. Диагностический unsigned AAB ранее подтверждён в №107, не подписан и не опубликован.
- src/lib/sw/fermata-native.ts: ограничено ожидание ответа на адресные отмены подготовки, генерации и синтеза (2 секунды). Утрата callback отмены не держит завершившийся реальный запрос вечно. Пока сама операция не завершилась, guard сохраняется; потеря callback не признаётся успешной отменой. Отдельно release временного PCM теперь имеет предел ожидания 5 секунд: при неизвестном исходе сохраняется владелец, возможен повторный endScore с тем же operationId; переход к новой партитуре только после подтверждённого release. Не добавлены fake tokens, музыка или сеть. #4 +1 предварительно за исправление программных путей зависания отмены/очистки, не за новые проверки.
- scripts/verify_android_apk.py и .github/workflows/android_build.yml: явное требование полного музыкального комплекта теперь передаётся и в проверку фактического APK после Gradle. Если обязательный manifest был потерян при упаковке, сборка останавливается до публикации; существующие license clearance, exact inventory и SHA256 проверки не ослаблены. Обычная диагностическая APK не требует комплект. Параметр require_music_bundle НЕ включён, подпись/релиз не инициированы. #2 +0.5 предварительно за реальную защиту от публикации неполной обязательной сборки.
- src/test/fermata-native-cancellation.test.ts, scripts/test_fermata_native_bridge.py, scripts/test_assemble_reviewed_music_bundle.py, scripts/test_android_workflow_release_contract.py: добавлен сценарий потерянного ответа отмены с сохранением guard до реального завершения, три целевых контракта. Выполнена проверка точек замен и порядка guard/release/публикации в изменённых исходниках. Полный новый CI не выполнен на момент сохранения, локальные runtime тесты не заявляются. AGENTS2.md не менялся.
- #14/#3 без прироста: нет решения о MIT RapidJSON, исходный авторский REMI+ decoder/spec не получен (карточка https://huggingface.co/haster/Fermata-0.2B-v1 подтверждает собственный pipeline, закреплённый каталог tokenizer недоступен через публичный просмотр). Не менять технологии, лицензионную политику или generationReady=false. Следующий конкретный шаг: подтвердить новый CI, получить исходный авторский декодер и решение по MIT; затем полная сборка и подписанный AAB. Телефон/эмулятор вне программных задач. 10 готовых направлений не переделаны.

---

## 47. Актуальная точка: приватные промежуточные файлы и проверка первой генерации

- Этап 1 (80/20), main. APK №109, run 46638577206, success на f35328f: Python 103/103, Vitest 267/267 (46 файлов), Java cache helper, TypeScript, Gradle APK, minSdk=31 targetSdk=36, 8 тестов публикации и опубликованный APK подтверждены. APK 65400386 bytes, SHA256 e40546b14d234e42657eccd293e93d1dd8659056306ddc0aa808758f23eae3e2: https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46638577206-1/soundworld-ar-debug.apk. Полный музыкальный пакет не включён; unsigned AAB ранее подтверждён №107.
- native/android/SoundWorldFermataPlugin.java, SoundWorldModelCache.java: временные MIDI/PCM, оставшиеся после аварийного завершения процесса, теперь удаляются при загрузке плагина даже без новой генерации. Очистка выполняется на последовательном synthWorker только после захвата общего SYNTH_OWNER; живой владелец другой Activity не затрагивается. При новом синтезе очистка повторяется; запрещён symlink каталога, ссылки внутри удаляются без перехода к цели, каталоги не обходятся рекурсивно. Удаляются только score-*.mid и render-*.pcm из fermata-audio, не WAV пользователя. Ошибка при startup не блокирует диагностический интерфейс, но повторная ошибка при render запрещает синтез. #14 +0.1 предварительно за новый реальный путь очистки, не за закрытие лицензирования.
- src/lib/sw/fermata-native.ts: одинаковая структурная проверка реального BAR/EOS применяется к первой выдаче модели и к продолжению. Некорректное начало посреди ноты не передаётся потребителю как допустимая последовательность. Не вставляются BAR, не выдумываются токены или семантика оригинального декодера. #4 +0.2 предварительно за исправление контракта первого результата на границе native bridge.
- scripts/SoundWorldModelCacheTest.java и scripts/test_fermata_native_bridge.py: добавлены сценарии очистки временных файлов, сохранения соседнего WAV и цели ссылки, отказа от каталога/ссылки корня, два Python-контракта. Проверены уникальность замен, порядок владения/очистки, отсутствие повторного ограничения только prefix. Новый CI ещё не подтверждён; полная локальная компиляция не выполнялась. AGENTS2.md не менялся.
- #2/#3 без прироста: нет подписанного полного музыкального AAB, новый диапазон Android не подтверждён; не начислять проценты за старые сборки. Проверен публичный README автора https://huggingface.co/haster/Fermata-0.2B-v1: авторский tokenizer_v2 и собственный pipeline; оригинальный исходный decoder/spec не получен. Apache-only против MIT RapidJSON остаётся отдельным препятствием (не юридическая несовместимость Apache и MIT). Не менять условия, технологии и generationReady=false. Дальнейшая приоритетная задача: получить точный decoder/spec и решение о MIT, затем собрать полный комплект и подписанный релиз; не растить проценты мелкими несвязанными изменениями. Телефон/эмулятор вне программных задач. Готовые 10 направлений не переделаны.

---

## 48. Актуальная точка: единая проверка APK и музыкального AAB

- Этап 1 (80/20), main. APK №110, run 46641004322, success на 43f2ff8: Python 105/105, Vitest 267/267 (46 файлов), Java cache helper, TypeScript, Gradle APK, ARM64 ELF LOAD 16 KiB, minSdk=31 targetSdk=36, 8 тестов публикации и опубликованный APK подтверждены. APK 65400386 bytes, SHA256 8ebee8a3ae1f6d7cab2374e51aa02e1fd4f43a9af725e06a9f03c6639fcc4867: https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46641004322-1/soundworld-ar-debug.apk. Полный music bundle не включён. Ранее подтверждён unsigned diagnostic AAB №107.
- scripts/verify_android_apk.py и scripts/verify_diagnostic_aab.py: реализован общий реальный путь проверки музыкального комплекта в APK и release-format AAB. Для AAB обязательный manifest должен быть в base/assets, библиотека каждого утверждённого JNI — в base/lib/arm64-v8a, любые дополнительные копии известных JNI/музыкальных assets в других модулях или ABI отклоняются. Проверяются точный состав, размеры, потоковые SHA256, 16 KiB ELF LOAD и существующая лицензионная блокировка. Диагностический AAB по-прежнему запрещает музыкальные assets/JNI; обычный APK сохранён.
- .github/workflows/android_build.yml: добавлен ранее отсутствовавший путь bundleRelease для двух явных ручных inputs build_release_format и require_music_bundle, после существующих обязательных проверок комплекта и APK. Результат только unsigned AAB в runner, без подписи или публикации AAB. Не запускали require_music_bundle; оба defaults false, текущий коммит обычный без diagnostic-aab marker. Apache-only BLOCKED, decoderStatus not-implemented, generationReady=false остаются. #2 +1 предварительно за реализованный путь упаковки и проверку полного музыкального AAB; сам полный AAB ещё не собран. Не начислять проценты за повторные сборки и за настройки CI сами по себе.
- scripts/test_assemble_reviewed_music_bundle.py, scripts/test_android_workflow_release_contract.py: два целевых сценария нового пути (base inventory, дополнительные модули/ABI; отсутствие обязательного manifest и сохранение блокировки MIT), обновлён контракт явного запуска и порядка проверок. Проверены точные замены и порядок шагов; полноценный локальный запуск репозитория недоступен (git ls-remote: Could not resolve host github.com). Новый CI не подтверждён на момент записи.
- #3/#4/#14 без прироста: повторный целевой поиск публичных исходников автора подтвердил https://huggingface.co/haster/Fermata-0.2B-v1 и оригинальную грамматику верхнего уровня, но каталог tokenizer недоступен через веб-просмотр, точный decoder/spec не получен. Никакие музыкальные ID или события не угадывались. Текущая строгая политика Apache-2.0 для каждого компонента несовместима с использованием MIT RapidJSON в проекте по установленному правилу, не из-за юридической несовместимости Apache и MIT. Нужны явное решение пользователя по MIT или подходящий строго Apache-вариант исходников MNN 3.6.1, и оригинальный decoder/spec от автора. Не делать вид, что дальнейшая упаковка заменяет эти задачи. Следующая точка: проверить новый CI, затем получить decoder и лицензионное решение; после этого полный комплект и подписанный выпуск. Телефон/эмулятор вне программного backlog. 10 готовых направлений не переделаны, AGENTS2.md без изменения.

---

## 49. Актуальная точка: Apache-2.0 и MIT по решению пользователя

- Пользователь 2026-12-01 прямо разрешил Apache-2.0 и MIT одновременно и подключение оригинального REMI+ decoder. AGENTS2.md и docs/FERMATA_MNN_ANDROID_GATES.md обновлены; исторические записи не переписаны.
- scripts/music_license_policy.json: RapidJSON MIT больше не блокируется типом лицензии. Разрешённые выражения Apache-2.0, MIT, Apache-2.0 AND MIT. BLOCKED сохранён для неподтверждённого полного состава и фактических лицензионных текстов/авторства. Разрешение не означает review конкретного бинарника. Остальные лицензии не разрешены.
- scripts/assemble_reviewed_music_bundle.py, scripts/validate-offline-music-assets.mjs, native/android/SoundWorldFermataPlugin.java: согласованно принимают оба разрешённых типа и их совместное применение. Каждому файлу требуется notice с покрытием всех заявленных лицензий; Node и Android проверяют признаки соответствующих текстов и хеши. Фактические оригинальные notices и независимый review по-прежнему обязательны; не переименовывать MIT в Apache. Проверки pinned модели и Sonivox bank не изменены.
- Обновлены Python, Node и native source-контракты для MIT, смешанной лицензии, недопустимых лицензий и неполного notice. Сборка №111 success по API (run 46643073273, head 136bdc3); новый CI ещё не подтверждён. Локальные тесты не запускались. Проценты оставлены прежними до реального подтверждения комплекта.
- Оригинальный decoder не подключён: публичная карточка автора https://huggingface.co/haster/Fermata-0.2B-v1 подтверждает собственный tokenizer_v2/pipeline, но каталог закреплённой ревизии недоступен через веб-просмотр и исходный decoder/spec не получен. Разрешение на подключение есть, дополнительное разрешение не нужно; необходим сам авторский код или точная спецификация. Не включать generationReady, production LIVE или require_music_bundle. Следующая точка: полный review реального инвентаря MNN/Sonivox с обеими лицензиями и получение авторского decoder/spec. Телефон/эмулятор вне программных задач.

---

## 50. Актуальная точка: native build provenance и точные license notices

- Этап 1 (80/20), main. APK №112 run 46646000766 success на 48661ca: Python 108/108, Vitest 267/267, Java helper, TypeScript, Gradle, 16 KiB ARM64, minSdk=31 targetSdk=36, 8 тестов публикации; APK 65400386 bytes SHA256 e86a6f8e6542e71cb286651f1097f3dbd672aefc968b427ae6eaf881cf59431d https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46646000766-1/soundworld-ar-debug.apk. Fermata №28 run 46646000782 success: все 6 jobs; фактический host inference 512 original IDs за 5.408 s, ARM64 MNN и Sonivox собраны, UNAPPROVED inventory сформирован. В логе исходный bank wt_22khz.c содержит copyright 2009 Sonic Network Inc. и Apache-2.0, hash 785f4f25f13d050e998ed746e5c8fb4b9eaa3135907032e6a43ba48e70e2e64f.
- scripts/collect_native_music_evidence.py: добавлен рабочий путь сохранения точных исходных LICENSE/NOTICE MNN, RapidJSON, half, Sonivox и инвентаря реально прочитанных компилятором upstream исходников/headers из .o.d; привязка к sha256 конкретной ARM64 библиотеки, revision, хешам каждого notice и каждого source input. Проверка clean tracked checkout и обязательного bank input. Источники BSD msinttypes/JSON jsonchecker отмечаются для отдельной проверки, не утверждается их фактическая линковка или разрешение. Это evidence, не независимое одобрение.
- .github/workflows/fermata-mnn.yml, android_build.yml и scripts/create_music_review_candidate.py: отдельные версионированные кэши библиотека+доказательства, одинаковые keys/paths в сборке и восстановлении; кандидат требует оба точных evidence receipt и совпадение MNN source revision с conversion.json, проверяет неизменность текстов и бинарников, сохраняет их метаданные. Не создавать manifest или автоматически менять BLOCKED на CLEARED. Добавлен тест привязки к конкретным bytes, ревизии и оригинальному notice; CI нового кода не подтверждён. Сохранено Apache-2.0 + MIT, другие лицензии не разрешены.
- По REMI+: журнал original-tokenizer №28 подтверждает в закреплённом каталоге ровно два непосредственно перечисленных файла vocab.json (193100 bytes), bpe.json (626449 bytes), а README https://huggingface.co/haster/Fermata-0.2B-v1 описывает собственный pipeline. Отдельный исходный decoder не найден; не угадывать TRK/velocity/tempo semantics. Сохранять generationReady=false и require_music_bundle=false. Следующий шаг: получить исходный decoder/spec автора и рассмотреть результаты evidence нового Fermata CI. Никакого повторного запроса разрешения MIT. Телефон/эмулятор вне программных задач.
- Оценка без изменения: новый сбор доказательств не считать завершённой функциональностью либо независимым review. Готовые 10 направлений не изменены, AGENTS2.md действует в новой редакции.

---

## 51. Актуальная точка: реальный первый BAR, ранний отказ и одна повторная генерация

- Этап 1 (80/20), main. APK №113 run 46648774217 success на 41a5a04: Python 108/108, Vitest 267/267 (46 файлов), TypeScript/Gradle, 16 KiB ARM64 ELF, minSdk=31 targetSdk=36, 8 тестов публикации. APK 65400386 bytes SHA256 9f277a037f68b9f07c164879052fbdbc92375135a5086df354a8448b7d69355b https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46648774217-1/soundworld-ar-debug.apk. Полный комплект не включён. Fermata №29 run 46648774293 на момент сверки: original-tokenizer, convert и android-synth success, android-runtime in_progress, review-inventory не завершён. Не объявлять подтверждённым полный результат №29. Последняя полная Fermata №28 success.
- native/android/SoundWorldFermataPlugin.java, native/android/fermata-mnn/fermata_mnn.cpp: для header-only запроса Java получает точные ID PLAN_END и BAR из уже проверенного оригинального словаря, передаёт requiredFirstId в JNI (для продолжения -1). Если первый реальный MNN batch начинается не с BAR, C++ прекращает дальнейшие вычисления и возвращает короткую настоящую, но недопустимую последовательность без изменений; ошибки MNN не маскируются. Ранее на host наблюдались такие фрагменты, и production gate их отвергал только после полной генерации.
- src/lib/sw/fermata-native.ts: для первой такой выдачи допускается ровно один повтор новой реальной генерации с новым operationId, теми же настройками/подлинным header, только если первая попытка заняла <=10 секунд после кодирования и не было отмены. Сохраняются общий guard и существующий 120-секундный deadline потребителя. Не повторять ошибки native и continuation, не вставлять BAR и не отбрасывать начало с целью выдать результат за партитуру. Второй неправильный результат отклоняется. #4 +0.5 предварительно за реализованный сценарий восстановления первого результата, не за декодирование.
- src/test/fermata-native-recovery.test.ts: четыре сценария контракта bridge (повтор, второй отказ, native failure, отмена); изменённый source-контракт в scripts/test_fermata_native_bridge.py. Моки используются только в тестах. Новый CI не подтверждён, локальные тесты не заявляются. Изменение JNI требует повторной сборки соответствующей библиотеки; cache key уже зависит от исходников. Готовые 10 направлений не изменены.
- Публичная карточка автора https://huggingface.co/haster/Fermata-0.2B-v1 и оригинальная модель перечисляют custom tokenizer и samples, но оригинальный decoder/source или эталонные пары tokens→MIDI не получены. Никакие неизвестные правила REMI+ не угадывались. #2/#3/#14 без прироста: проверенный пакет, полный review фактических зависимостей и подписанный выпуск остаются не завершены; Apache-2.0 + MIT уже разрешены, повторного разрешения не нужно. generationReady=false, production LIVE и require_music_bundle выключены. Следующая точка: подтвердить Fermata №29 и новый CI, провести review оригинальных evidence, получить исходный decoder/spec (предпочтительно напрямую от автора). Не повторять прежние поиски без нового источника. Телефон/эмулятор вне программных задач. AGENTS2.md не менялся.

---

## 52. Актуальная точка: первый одиночный токен и доказательства линковки

- Этап 1 (80/20), main. Сверка: Fermata №29 run 46648774293 — все 6 jobs success; предыдущий HEAD db922a1 имеет success SoundWorld/APK (run 46653468878) и все 5 Fermata statuses (run 46653468836). Эти статусы относятся к прежнему коду, не к новому пакету. Не считать диагностический APK полноценным музыкальным релизом.
- native/android/fermata-mnn/fermata_mnn.cpp: новый header-only вызов запрашивает у реальных весов ровно один первый токен, а не 16, затем продолжает существующими MNN batches при допустимом BAR. Неверное начало прекращает вычисления раньше; сохранены настоящие IDs, однократный retry, deadline, отмена, проверка статуса и continuation. Это функциональное улучшение затрат первой попытки; +0.5 п.п. #4 предварительно, не доказательство MIDI или звука.
- native/android/fermata-mnn/CMakeLists.txt, native/android/sonivox/CMakeLists.txt, scripts/collect_native_music_evidence.py: собираются оригинальные lld map и why-extract TSV обеих ARM64 библиотек, с хешами, размерами и привязкой к существующему receipt конкретного .so. Выделяются архивы с ненулевыми вкладами input sections и количество извлечённых членов. Карта сохраняется целиком, не угадывается соответствие архивов лицензиям. Отсутствие или изменение доказательств блокирует кандидат. Формат lld проверен на локальном Clang/LLD 17 с небольшим реальным статическим архивом; Android NDK-сборка нового кода ещё не подтверждена.
- .github/workflows/fermata-mnn.yml: фактический UNAPPROVED JSON candidate теперь также выводится в job log для дальнейшей сверки, без публикации весов или использования квоты artifacts. Изменения cache hash автоматически отделяют прежние receipts. scripts/test_create_music_review_candidate.py и scripts/test_fermata_native_bridge.py: сценарии map, ненулевого вклада, изменения файла и первого batch. Полный локальный репозиторий недоступен (DNS github.com), новые Python/Android CI ещё не подтверждены. #2/#3/#14 без прироста: доказательства и проверки не приравниваются к завершению функциональности/независимому review.
- Следующая точка: получить новый CI и actual map evidence; проверить реальные upstream лицензии и состав, получить оригинальный REMI+ decoder/spec либо эталон автора, затем полноценный reviewed music package и подписанный выпуск. Apache-2.0 и MIT уже разрешены; иных разрешений нет. generationReady=false, production LIVE и require_music_bundle выключены. 10 готовых направлений не изменены. Телефон/эмулятор вне программных задач. AGENTS2.md не изменён.

---

## 53. Актуальная точка: фактические NDK архивы и локальная подпись AAB

- Этап 1 (80/20), main. Предыдущая APK №115 run 46657190916 success на 7b6b7b8, Release asset подтверждён API: 65400386 bytes, SHA256 d5dcf8251fdfea1ab6fa11ad282f9e04868a7664fc2eceb6dc371a53e816cb15, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46657190916-1/soundworld-ar-debug.apk. Это диагностический APK без полного music bundle. Fermata №31 run 46657190844 — все 6 jobs success. Новый пакет ещё не проверен CI.
- Впервые получен реальный UNAPPROVED candidate из job 142680111159: общий размер до notices 311562290 bytes; MNN 520 upstream inputs, группы flatbuffers/half/rapidjson, 546 извлечённых членов архивов; Sonivox 68 inputs, 43 члена; обе библиотеки фактически содержат вклады NDK libc++_static.a, libc++abi.a, libunwind.a, libclang_rt.builtins-aarch64-android.a. Дополнительные пути msinttypes/jsonchecker не выявлены по текущему inventory, но это не независимое лицензионное одобрение. FlatBuffers оригинальный LICENSE.txt проверен на точной ревизии MNN d407447ed56c4121a11ccbd266dc184ca1ead0c2. Android Developers и LLVM официально описывают Apache-2.0 WITH LLVM-exception; это базовая Apache-2.0 с разрешающими исключениями, но точная формулировка ещё не в whitelist пользователя. Нужны явное решение по LLVM-exception и дальнейший review конкретных notices. Не считать агрегированный NDK notice доказательством использования всех перечисленных лицензий.
- scripts/collect_native_music_evidence.py, scripts/test_create_music_review_candidate.py, scripts/music_license_policy.json и fermata-mnn.yml: сохранение оригинального FlatBuffers LICENSE и точных NDK NOTICE/NOTICE.toolchain, привязка четырёх фактически линкованных архивов к установленной NDK 27.2.12479018 и их SHA256/размерам. Неизвестные абсолютные архивы или неполный состав блокируют кандидат; прежний cache hash меняется. Политика остаётся BLOCKED, разрешённые Apache-2.0/MIT не менялись. Новый конкретный blocker LLVM-exception зафиксирован; #14 без прироста за evidence.
- scripts/sign_reviewed_music_aab.py и scripts/VerifyAabSigner.java: реализован явный локальный путь подписи готового reviewed music AAB существующим ключом пользователя. Проверяет исходный комплект и текущую лицензионную блокировку, требует future codec decoderStatus=verified-original только после фактической интеграции и верификации оригинального REMI+, проверяет неизменность каждого payload, подпись каждого файла и точный SHA256 сертификата, не перезаписывает выход, не публикует и не создаёт release key. Пароли только через environment; диагностический AAB по-прежнему unsigned. Новый внутренний маркер допуска не утверждает наличие decoder. #2 +1 п.п. предварительно за исполняемую возможность подписи и проверки, не за новую CI конфигурацию. scripts/test_sign_reviewed_music_aab.py включён в Android CI. Локально JDK21 javac, py_compile и 3/3 целевых теста на временном тестовом ключе и ZIP (не реальный AAB; импорт полного APK verifier замещён локально, запрет отсутствующего декодера проверен с mock). Неверный сертификат и добавленный неподписанный файл отклонены. Production подпись, полный Android CI и новые NDK receipts не подтверждены.
- #3/#4 без прироста; оригинальный REMI+ decoder/spec всё ещё отсутствует, не повторял прежние поиски без нового источника. Следующая точка: проверить новый CI и точные NDK receipts, получить решение пользователя по Apache-2.0 WITH LLVM-exception и исходный оригинальный decoder/spec, затем полный проверенный музыкальный комплект. generationReady=false, production LIVE и require_music_bundle=false, ключей и секретов не добавлено. 10 готовых направлений не изменены; AGENTS2.md соблюдён и не изменён. Телефон/эмулятор не входят в программные задачи.

---

## 54. Актуальная точка: сквозной дедлайн и отмена при lowMemory

- Этап 1 (80/20), main. Сверка предыдущего 28755c3: Android APK №116 run 46659262904: completed/success; Fermata MNN conversion №32 run 46659262934: completed/success. Последняя ранее подтверждённая диагностическая APK №115 (run 46657190916), Fermata №31 (6/6). Новый CI ещё не подтверждён.
- src/lib/sw/fermata-native.ts, native/android/SoundWorldFermataPlugin.java, native/android/fermata-mnn/fermata_mnn.cpp: реализован единый 110-секундный бюджет именно вычислений первой генерации и допустимого повторного запуска после кодирования. JS передаёт оставшиеся миллисекунды, Android вычитает время очереди/верификации, JNI применяет оставшееся время и к MNN timeout_ms, и к monotonic deadline. Результат после дедлайна не допускается; не выдаётся повторный полный лимит времени. Предыдущий общий deadline потребителя, отмена и настоящий BAR/IDs сохранены. Callback генерации доставляется после освобождения MODEL_OWNER и флага операции, устраняя ложную занятость при немедленном повторе.
- Android 12–17: добавлено адресное наблюдение реального Android ActivityManager.MemoryInfo.lowMemory во время нативной генерации, включая загрузку весов, с отменой только текущего запроса и остановкой наблюдателя в finally. JNI проверяет флаг между пакетами; зависший отдельный вызов MNN не обещаем принудительно прервать. Существующая тепловая защита сохранена. #4 +0.5 п.п. и #3 +0.5 п.п. предварительно за две отдельные функциональные части; не за проверки или предположения о физическом устройстве.
- src/test/fermata-native-recovery.test.ts: добавлены два сценария общего бюджета (просроченный результат, второй запрос получает остаток). scripts/test_fermata_native_bridge.py: проверка согласованности JS/Java/JNI и порядка освобождения владельца. Проверены уникальные замены и строковый контракт; полный локальный запуск TypeScript/Java/Android недоступен, новый CI не подтверждён. Не заявлять выполнение тестов до CI.
- Новый целевой поиск по прежнему имени Clef-0.2B не дал авторского decoder/spec; оригинальная карточка подтверждает переименование и собственный pipeline (https://huggingface.co/haster/Fermata-0.2B-v1). Не подменять его обычным REMI+ от другой модели. Остаются внешние блокеры: точный оригинальный decoder/spec и отдельное разрешение на Apache-2.0 WITH LLVM-exception; Apache-2.0/MIT не менялись. #2/#14 без прироста. Не включать generationReady/LIVE/require_music_bundle. Десять готовых направлений не тронуты, AGENTS2.md соблюдён. Телефон и эмулятор вне программного backlog. Следующая точка: подтверждение CI нового пакета, реальные NDK receipts, оригинальный decoder и лицензионное решение; затем полный комплект.

---

## 55. Актуальная точка: освобождение подготовки и причины остановки Fermata

- Этап 1 (80/20), main. Предыдущая APK №117 run 46660430546 на 61cd869 завершилась failure: обязательный Python тест test_first_native_generation_has_same_structural_gate_as_continuation упал с UnboundLocalError (cpp/native до присваивания), Gradle не запускался. Причина устранена перестановкой существующих определений без снятия assertions. Fermata №33 run 46660430806: original-tokenizer, convert, android-synth success, android-runtime на момент сверки in_progress. Последняя подтверждённая APK №116 run 46659262904 (success), Release asset 65400386 bytes SHA256 4fe57fe8c537e8502bc8dcde6167b448dd60c296d32e133e92bcd7693a1e1c99, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46659262904-1/soundworld-ar-debug.apk; диагностическая без полного music bundle. Fermata №32 success.
- native/android/SoundWorldFermataPlugin.java: оба пути подготовки модели (проверенный cache и новая установка файлов) теперь доставляют результат исключительно после освобождения MODEL_OWNER и preparationCancellation. Повторно проверяется действующий аудиосеанс перед отправкой результата; отменённый или уничтоженный экземпляр не подтверждает готовность. Сохранены фактическая проверка пакета, хеши, проверка private cache и ошибка нехватки места. Это устраняет гонку владения при переходе к следующему запросу после подготовки, не ослабляя защиту.
- В том же native bridge адресная причина остановки от реального Android lowMemory или критической температуры сохраняется на конкретную операцию; выводится понятная причина вместо общего сообщения, без повторного запуска или подмены аудио. Обычная отмена/потеря аудиосеанса сохраняют обычное сообщение. Наблюдатель памяти и thermal listener освобождаются до callback. Никакой новой модели или UI.
- scripts/test_fermata_native_bridge.py: исправлен конкретный блокер CI и добавлены два узких контракта для порядка release/callback и причины системной остановки. Проверены уникальные замены и порядок определений; полный локальный Python/Java/Android запуск не выполнен, новый CI не подтверждён. Не утверждать, что APK №117 была собрана. Исправления сохраняют текущую предварительную оценку, не начислять прирост за регрессионные тесты и исправление предыдущего пакета.
- Основные блокеры не изменились: оригинальный авторский REMI+ decoder/spec не предоставлен; разрешение Apache-2.0 WITH LLVM-exception отдельно не получено. Не менять лицензионную политику или модель без указания, не включать generationReady/LIVE/require_music_bundle. #2/#3/#4/#14 без прироста в этом цикле; 10 готовых направлений не изменены. Следующая точка: подтверждение CI исправления, точное решение по лицензии, получение авторского декодера, полный музыкальный комплект и выпуск. Телефон/эмулятор вне программных задач, AGENTS2.md соблюдён и не изменён.

---

## 56. Актуальная точка: ARM64-only музыкальная поставка

- Этап 1 (80/20), main. Подтверждена Android APK №118 run 46662392825 success на c344280, ошибка №117 больше не блокирует сборку. Release asset 65400386 bytes SHA256 b95c08d73610fbbb1ae1dbf88e0f78d9f50cca8b6e6eafba0f9aac68dc5af372, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46662392825-1/soundworld-ar-debug.apk. APK диагностическая без полного комплекта. Fermata №33 run 46660430806 — все 6 jobs success на 61cd869. Новый CI текущего пакета ещё не подтверждён.
- .github/workflows/android_build.yml: после существующего допуска и staging реального музыкального комплекта устанавливается ARM64-only ABI filter для APK и AAB. Это выполняет заранее согласованную архитектуру ARM64 и не раздаёт приложение с обязательной генерацией устройствам, для которых MNN/Sonivox не собраны. Диагностический путь и его ABI не изменены. Никаких новых технологий, require_music_bundle остаётся false по умолчанию.
- scripts/verify_android_apk.py и scripts/verify_diagnostic_aab.py: общий реальный инвентарь ABI, включая все модули AAB; полный музыкальный комплект допускает только arm64-v8a и обе обязательные JNI библиотеки. Существующая проверка license/inventory/hash/ELF/YAMNet сохранена. Для диагностической сборки остаётся прежнее требование ARM64+x86_64 и ARM64 counterparts. #2 +0.5 п.п. предварительно за реализованную конфигурацию полноценной поставки, а не за тесты. #3 без двойного прироста за ту же работу; Android 12–17 остаётся незавершённым.
- scripts/test_assemble_reviewed_music_bundle.py и scripts/test_android_workflow_release_contract.py: добавлены 3 целевых контракта, включая несовместимый ABI в feature-модуле и неизменность диагностики. Проверены уникальные места замены и согласованность вызовов; новый полный CI и локальная сборка не подтверждены. Полный music APK/AAB не собран, лицензии и decoder остаются заблокированными.
- #14/#4/#3 без прироста. Для выпуска остаются исходный REMI+ decoder/spec, явное разрешение Apache-2.0 WITH LLVM-exception и дальнейший review точных notices; разрешённые Apache-2.0 и MIT не менялись. generationReady=false, LIVE выключен. Не менять модель, 10 готовых направлений, AGENTS2.md. Телефон/эмулятор не входят в программный backlog. Следующая точка: подтверждение этого пакета, получение решений по лицензии и оригинальному decoder, затем допуск полноценного ARM64 музыкального комплекта и подпись.

---

## 57. Актуальная точка: точный build fingerprint и отдельный diagnostic release

- Этап 1 (80/20), main. Подтверждена Android APK №119 run 46678078970 success на 01f979b. Release asset 65400386 bytes SHA256 3ecd049ba8d946033dacd5bd110d3f2f120bd2b493b2a53ddca79050cd05e222, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46678078970-1/soundworld-ar-debug.apk. Это диагностическая APK. Fermata №33 ранее 6/6 success; новый CI не подтверждён.
- scripts/create_music_review_candidate.py и scripts/assemble_reviewed_music_bundle.py: стабильный SHA256 всего фактического доказательства сборки (оригинальные веса/словарь, MNN revision, embedded bank, upstream evidence, native receipts, точный инвентарь runtime). UNAPPROVED candidate выводит buildEvidenceSha256. Независимый reviewer должен закрепить его как reviewedBuildEvidenceSha256; перед копированием реальных файлов assembler заново строит candidate из точных CI outputs, сверяет fingerprint и весь runtime inventory с review. Изменение одного receipt/библиотеки/набора файлов требует нового review. Политика BLOCKED остаётся, автоматических разрешений нет.
- .github/workflows/android_build.yml: полный музыкальный путь требует свежей сборки из точных восстановленных evidence, не использует заранее размещённый offline-music. Передаёт обе папки native evidence. Reviewed music build не отправляет debug APK в публичный диагностический канал, имеет отдельный статус SoundWorld/ReviewedMusicBuild; обычный диагностический APK по-прежнему публикуется. scripts/publish_apk_release.sh дополнительно проверяет реальные ZIP entries перед любым GitHub upload и блокирует music assets/native music libs даже при ошибочном вызове из другого workflow. Сохраняются контроль хеша, подтверждение публикации и отсутствие автоматической подписи/выдачи полного комплекта. #2 +0.5 п.п. предварительно за реальное разделение путей поставки; #14 без прироста до независимой полной проверки лицензий.
- scripts/test_create_music_review_candidate.py, scripts/test_android_workflow_release_contract.py, scripts/test_publish_apk_release.py: добавлены целевые сценарии подмены evidence/файла, отсутствия привязки, публикации музыкального комплекта через диагностический канал. Тестовые ZIP не приложение. Проверена уникальность замен и согласованность связей; локальные тесты и новый CI не подтверждены. Реальный музыкальный комплект и подписанный релиз не созданы.
- #3/#4/#14 без прироста: оригинальный REMI+ decoder/spec и отдельное разрешение Apache-2.0 WITH LLVM-exception остаются обязательными. Не подменять музыкальную модель, не менять whitelist Apache-2.0/MIT и не включать generationReady/LIVE/require_music_bundle. Следующая точка: подтвердить новый CI, получить решение по лицензии и оригинальному decoder, затем независимый review именно fingerprint фактического комплекта и полноценная сборка/подпись. 10 готовых направлений не изменены, AGENTS2.md соблюдён и не изменён, телефон/эмулятор вне программных задач.

---

## 58. Актуальная точка: общая нативная политика входа Fermata

- Этап 1 (80/20), main. Сверка предыдущего HEAD 8f51fa1: Fermata MNN conversion №34 run 46681844676: in_progress/pending; Android APK №120 run 46681844660: completed/success. Последняя ранее подтверждённая APK №119 (run 46678078970, диагностическая, 65400386 bytes SHA256 3ecd049ba8d946033dacd5bd110d3f2f120bd2b493b2a53ddca79050cd05e222); Fermata №33 6/6 success. Новый CI текущего пакета не подтверждён.
- native/android/SoundWorldFermataPromptPolicy.java: исполняемая нативная проверка согласованного оригинального conditioning header до вычисления. Точный порядок BOS, genre, instrumental ensemble, tempo, key, meter, PLAN, допустимые уникальные программы (0..127 без 52–55, до 16), необязательный DRUM_TRACK последним и PLAN_END. Не принимаются пустой план, choir, повторяющиеся партии и неожиданный второй заголовок. Сохраняется существующая грамматика атомарного prefix, BAR первым, без EOS внутри продолжения. Не вводятся новые семантические правила нот или не подтверждённая трактовка TRACK внутри тела.
- native/android/SoundWorldFermataPlugin.java: общая проверка вызывается при encodeHeader и независимо при generateIds для реальных строк, полученных по точным cachedTokensById. Прямой запрос к JNI не обходит обязательный музыкальный заголовок; проверка перед загрузкой библиотеки и модели, отмена проверяется в цикле. Существующий контроль словаря, deadline, retry, лицензионный допуск и generationReady=false сохранены. #4 +0.5 п.п. предварительно за реализованную нативную валидацию вычислительного входа, не за тесты или реализацию REMI+.
- scripts/SoundWorldFermataPromptPolicyTest.java: локально javac и java, 16/16 сценариев успешно на чистом Java, включая настоящий формат заголовка, drum-only и continuation, отклонение вокала, пустого плана, неверных границ и повтора. Обе Android workflow копируют новый helper и запускают тест; scripts/test_fermata_native_bridge.py добавляет контракт обоих входов. Полная Android/TypeScript сборка нового кода локально не выполнена; результат нового CI не подтверждён.
- #2/#3/#14 без прироста. Ключевые блокеры остаются: оригинальный REMI+ decoder/spec и отдельное разрешение Apache-2.0 WITH LLVM-exception. Не повторять неизменные поиски, не расширять лицензии, не подменять модель и не включать LIVE/require_music_bundle. Следующая точка: подтвердить текущий пакет, получить исходник/спецификацию декодера и лицензионное решение; затем полный reviewed music комплект и выпуск. Телефон/эмулятор вне программных задач, 10 завершённых направлений не изменены, AGENTS2.md не менялся.

---

## 59. Актуальная точка: проверка завершённых тактов перед продолжением

- Этап 1 (80/20), main. Предыдущий HEAD df786c9: Android APK №121 run 46684111945 success; Release asset 65416770 bytes SHA256 28f0d2c4f09bdc557bb5d11e2e25b67a7e1cdad958a372479b56c5eea35a063d, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46684111945-1/soundworld-ar-debug.apk. Fermata №34 run 46681844676 все 6 jobs success. APK диагностическая без полноценной генерации.
- src/lib/sw/fermata-prefix.ts: перед продолжением реальных токенов внутри окна 4096 применяется уже существующий строгий parser завершённых тактов с проверкой структуры нот, а не только границ BAR. Неполная/неподдерживаемая запись внутри закрытого такта прекращает запрос до расходования ещё одного inference pass. Незавершённый последний такт сохраняется целиком, никакие ноты не добавляются, неизвестная семантика не интерпретируется. Это относится только к существующему поддерживаемому подмножеству формата, не оригинальный полный REMI+ decoder.
- src/test/fermata-prefix.test.ts: добавлен целевой сценарий сохранения настоящего префикса с завершённой записью и незавершённым последним тактом, отказа при оборванной записи внутри закрытого такта. Уникальные изменения проверены по исходникам; локальный TypeScript/Vitest и новый CI не подтверждены. Не начислять новый прирост за эту защиту существующего пути; предварительная оценка остаётся 93.61%.
- Следующая точка: подтвердить новый CI; необходимы оригинальный REMI+ decoder/spec и отдельное разрешение Apache-2.0 WITH LLVM-exception. Без них полноценное музыкальное исполнение и поставка остаются заблокированными. Не расширять whitelist, не менять модель, не включать LIVE/require_music_bundle. Готовые 10 направлений не изменены. Телефон/эмулятор вне программных задач. AGENTS2.md не изменён.

---

## 60. Актуальная точка: разрешение LLVM-exception и сохранение оригинальных notices

- Этап 1 (80/20), main. Прямое разрешение пользователя 2026-12-01: Apache-2.0 WITH LLVM-exception и оригинальный REMI+ decoder. Зафиксировано в AGENTS2.md; повторно запрашивать это разрешение не нужно. Apache-2.0 и MIT сохраняются; другие лицензии и исключения запрещены.
- scripts/music_license_policy.json, scripts/assemble_reviewed_music_bundle.py, scripts/validate-offline-music-assets.mjs, native/android/SoundWorldFermataPlugin.java: снят конкретный blocker пользовательского разрешения LLVM; согласованы точные разрешённые выражения, включая сочетания трёх условий через AND, без OR и произвольных исключений. Обычный Apache notice не покрывает LLVM-exception; проверяются признаки реального текста исключения в JS и Android. Сохранены независимый review, хеши и fail-closed status BLOCKED для Exact distribution evidence. Не заявлять полное лицензионное одобрение.
- По фактическому CI Fermata №34 (run 46681844676, job 142768799236) NDK NOTICE 522923 bytes, NOTICE.toolchain 806124 bytes. Для двух точных путей licenses/NDK_NOTICE и licenses/NDK_TOOLCHAIN_NOTICE расширен лимит с 500000 до 2000000 bytes в Python/JS/Java; другие notices сохраняют прежний лимит. Это позволяет сохранить оригинальные тексты без обрезки; агрегированные notices не подтверждают автоматически лицензии конкретных объектов. Добавлены целевые Python/JS тесты, обновлены документы допуска. #14 остаётся 99.8% до независимого подтверждения, прирост за разрешение сам по себе не начислять.
- Проверка предыдущего HEAD 73f6c9a: APK №122 run 46688193784 success, диагностическая 65416770 bytes SHA256 6e68e5fcb9377cf8de3399b6376436ad53658632997b72e4cac446bbfb332352, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46688193784-1/soundworld-ar-debug.apk. Fermata №34 все 6 jobs success. Новый CI ещё не подтверждён; локальные тесты не запускались.
- Повторная целевая проверка карточки https://huggingface.co/haster/Fermata-0.2B-v1 и поисковых результатов по tokenizer_v2/REMI+/бывшему имени Clef: автор подтверждает собственный pipeline; исходный оригинальный декодер не найден. Разрешение пользователя получено, но оно не предоставляет исходник. Не заменять декодер догадками или универсальным REMI. Следующая точка: получить оригинальный исходник/spec или эталонные пары от автора, реализовать и проверить полный путь; независимая проверка точных лицензий и полный reviewed bundle. generationReady/LIVE/require_music_bundle не включены. #2/#3/#4/#14 без нового прироста, 10 готовых направлений не изменены. Телефон/эмулятор вне программных задач.

---

## 61. Актуальная точка: частичный review реальных исходных лицензий и материалы декодера

- Этап 1 (80/20), main. Предыдущий HEAD 6046818: Android APK №123 run 46689668945 success, диагностическая 65416770 bytes SHA256 44039d04c03928dcdb3f5b506406c6f6bc110ac38fcc0f244d4a830faf7e8a1c, https://github.com/BauRP/pixel-perfect-replica/releases/download/soundworld-ar-build-46689668945-1/soundworld-ar-debug.apk. Fermata №35 run 46689668962: original-tokenizer/convert/android-synth success; android-runtime in_progress на последней сверке. Fermata №34 все 6 success.
- Выполнена фактическая сверка лицензионных исходников с real CI run 46681844676 job 142768799236: 13 runtime artifacts, 311569122 bytes, MNN 520 upstream inputs/546 extracted archive members, Sonivox 68/43; обе библиотеки содержат четыре NDK archive. SHA256 шести оригинальных файлов MNN_LICENSE, FLATBUFFERS_LICENSE, HALF_LICENSE, RAPIDJSON_LICENSE, SONIVOX_LICENSE, SONIVOX_NOTICE рассчитаны по исходникам закреплённых ревизий независимо и 6/6 совпали с receipt. В docs/fermata-license-review/run-34 сохранены исходные тексты, Git blob IDs, SHA256, исторический UNAPPROVED candidate и REVIEW.md. Это реальная частичная проверка, не clearance; оригинальные NDK notices 522923/806124 bytes ещё не прочитаны полностью независимо, агрегированное NOTICE не заменяет установление применимых условий. RapidJSON BSD msinttypes и JSON jsonchecker не обнаружены в flagged paths текущего receipt, но требуется полный source/header review. Пользовательские разрешения получены, дополнительных не запрашивать. Политика BLOCKED сохранена.
- scripts/create_music_review_candidate.py: исполняемое формирование отдельной папки исходных материалов для независимого review из фактических кешированных артефактов — оригинальные license texts, upstream evidence, обе receipts, обе linker maps/extraction files, точные хеши. Не копирует веса/.so, не создаёт manifest и не утверждает лицензию; на ошибке не оставляет частичную папку. Fermata workflow формирует этот комплект и выводит в job log полный список исходников/headers с hashes, ранее доступный только в cache. Целевой тест сохранения и отказа при подмене добавлен. Новые локальные Python/CI не подтверждены; проценты за проверки и материалы не повышать.
- На Hugging Face непосредственно проверены дерево модели, tokenizer и samples, карточка автора и его discussion. В tokenizer только vocab.json/bpe.json, MIDI samples не имеют paired tokens; оригинальный decode source/spec не найден. Сохранён конкретный англоязычный запрос автору docs/fermata-license-review/run-34/author-request.md (не отправлен). Требуется оригинальный исходник либо точная спецификация/эталонные пары; не заменять модель/decoder или интерпретировать неизвестные семантики. Следующая точка: получить полный source review из нового CI, точные оригинальные NDK notices и применимые attribution, получить ответ автора/декодер, выполнить настоящее MIDI→PCM и только потом complete bundle/release. generationReady/LIVE/require_music_bundle остаются выключены. 10 готовых направлений не изменены; AGENTS2.md соблюдён и не изменён. Телефон и эмулятор вне программных задач.

---

## 62. Действующая архитектурная точка — самостоятельный совместимый Fermata REMI+ decoder (2026-12-01)

### 62.1. Решение и границы архитектуры

Пользователь утвердил следующий путь: оставить Fermata 0.2B/MNN и все существующие средства управления жанрами, разработать собственный совместимый декодер на основании найденных технических сведений, подключить его к Sonivox и подтвердить настоящую генерацию. SkyTNT — только отложенный резерв, без разработки/интеграции/загрузки в текущем проекте. Не требуется повторное решение пользователя для начала собственного decoder. Это уточняет историческое требование оригинального декодера: нужен проверенный декодер оригинального формата, а не обязательно исходный код автора. Отказ от оригинального формата и любые произвольные предположения по-прежнему запрещены.

Не менять архитектуру готовых независимых частей. Весь runtime офлайн; ARM64, minSdk 31, целевой Android 12–17. Оставить React/TypeScript, Capacitor typed adapters, native Java/JNI, MNN 3.6.1, существующую систему жанров, инструментов, предпочтений и сенсорный музыкальный режиссёр. Декодер — обычная логика, не ещё одна нейросеть; не включать Python, NES-компоненты или новые модели в APK.

### 62.2. Закреплённые источники и фактический уровень доказательств

- [Репозиторий Retro Synthesis Engine](https://github.com/uestraven/retro-synthesis-engine), авторская для RSE (не для Fermata) реконструкция, закреплённый commit f860df91b0722320051ca7df2d46e7510a19e144.
- [Код декодирования](https://github.com/uestraven/retro-synthesis-engine/blob/f860df91b0722320051ca7df2d46e7510a19e144/rse/transfer/fermata.py), [автоматические тесты](https://github.com/uestraven/retro-synthesis-engine/blob/f860df91b0722320051ca7df2d46e7510a19e144/tests/test_fermata.py), [отчёт Phase 4](https://github.com/uestraven/retro-synthesis-engine/blob/f860df91b0722320051ca7df2d46e7510a19e144/docs/fermata_phase4_results.md), [pyproject.toml](https://github.com/uestraven/retro-synthesis-engine/blob/f860df91b0722320051ca7df2d46e7510a19e144/pyproject.toml).
- [Карточка Fermata](https://huggingface.co/haster/Fermata-0.2B-v1), [закреплённая модель](https://huggingface.co/haster/Fermata-0.2B-v1/tree/18b647098f579ee41db67c0ad4c7f7f39ce0eac1), [обсуждения автора](https://huggingface.co/haster/Fermata-0.2B-v1/discussions).

RSE на указанной ревизии повторно прочитан: это независимая реконструкция rse-fermata-reconstruction/1.0.0, не авторский декодер Fermata. Отчёт указывает model revision 18b647098f579ee41db67c0ad4c7f7f39ce0eac1, weights SHA-256 4ca6a5db3a2d1510bad7acde4d313a9ad732fc91dcda4776f044c5b5bd8ea9b7, 201398272 параметра. Сравнить их с локальными pin/manifest. Не менять исходные vocab.json SHA-256 40ac92aa8a3683693e2bf725d46cf8a4825221185ed29a7fcec550deacf81224 и bpe.json SHA-256 edd9083af2f7c4aa34efdd0df41ef46c8f424db34d35522d7107c489a6ea1a09; исходные ID 9507, atomic tokenization, context 4096. Отчёт RSE различает 7348 BPE-записей и 2159 остальных записей; не удалять их из исходного mapping и не принимать BPE как музыкальные команды.

Стороннее evidence: 12 CPU-генераций (6 scenarios/2 seeds), 17–34 tokens/sec, 10/10 запланированных percussion cases, 3812/3812 событий round-trip двух примеров. Все 12 остановлены token budget без EOS, 4–19 тактов; опубликованная NES-аранжировка ограничивает полифонию. Не использовать метрики NES как доказательство нашей MIDI/PCM-цепочки; эксперименты не воспроизведены нами. Оригинальный авторский source/spec не найден; запрос автору сохранён, не отправлен и не является обязательным ожиданием.

### 62.3. Спецификация для независимой реализации

Ниже функциональные требования и гипотезы из публичного описания/отчёта, подлежащие проверке собственными настоящими token sequences, а не лицензированная копия RSE.

| Область | Требование / подтверждение |
|---|---|
| Заголовок | Сохранить утверждённый conditioning header, GENRE/ENSEMBLE/TEMPO/KEY/METER и PLAN, инструменты/DRUM_TRACK; использовать существующую строгую политику. Не передавать новую семантику в production без доказательства. |
| Дорожки | Слоты TRK_i предположительно индексируют порядок объявлений PLAN; подтвердить нулевую базу и границы по действительному словарю и выводу. Сопоставлять с настоящими GM program и percussion, не с эвристикой RSE/NES. Разрешать полифонию и несколько дорожек, не сводить музыку к четырём голосам. |
| События | Восстановленный порядок: BAR → TRK_i → повторение BEAT_b, SUBPOS_s, PITCH_p либо DRUM_NOTE_k, DURATION_d, VELOCITY_v. DURATION перед VELOCITY. Подтвердить закрытые такты, обязательность полей и допустимость повторения команд; исключить догадки. |
| Время | 24 ticks per quarter. BEAT относится к текущему BAR; SUBPOS 0..23; длительность в той же сетке. Проверить реальное значение BEAT при неделимых/составных размерах. MIDI-длительность такта при стандартной четвертной сетке n×4×24/d ticks; это математический ориентир (6/8 = 72 ticks), не автоматическое доказательство того, как модель трактует BEAT. Сохранить numerator и denominator, проверять выход за границу такта, сброс позиции, длительности нот, пересечение BAR и сортировку. |
| Динамика | RSE использует 16 уровней velocity и середины интервалов при преобразовании в MIDI. Проверить полный диапазон оригинальных VELOCITY, соответствие 1..127 и крайние значения по реальным данным; не переносить чужую шкалу как доказанный оригинальный алгоритм. DURATION допускается только из оригинального vocab, без скрытого округления/выдуманных длин. |
| Ударные | Учесть задокументированное в model card смещение drum pitch +1 GM key: независимо установить направление коррекции и диапазон, применить ровно один раз, проверить граничные MIDI keys, правильную percussion дорожку/канал, отсутствие ошибочного превращения ударных в мелодию. |
| Строгость | RSE допускает неявный BAR, неуказанный слот, пропуск неизвестных/BPE токенов и незавершённые записи. В production нашего проекта такие эвристики запрещены, неизвестные или невалидные события — явная причина отказа/ограниченного повторного inference. Не выставлять значения по умолчанию вместо отсутствующих полей и не подменять инструменты. |
| Продолжение | Сохранить действующие правила BAR/префикса/CONTINUE, EOS, token-budget stop, контекст 4096. Не считать незакрытый BAR/EOS по лимиту естественным завершением, не терять/дублировать ноты между сегментами. Сохранить сырой поток и метаданные причины завершения. Проверить длительность 60–120 с без искусственной петли. |
| MIDI | Валидная партитура с правильным timing/tempo/программами/каналами, note-on/off, завершением нот и строгими ограничениями; не создавать MIDI из неподтверждённых ID. Сохранить запрет вокала/хора и не подменять неподдерживаемые инструменты. |

### 62.4. Интеграция в существующий код (план, не реализован в этом цикле)

Путь данных:

1. Реальные YAMNet/шаги/микрофон, пользовательские жанры/настройки → существующий MusicControlPlanner / AdaptiveMidiSource / conditioning header. Без изменений согласованных интерфейсов и жанрового каталога.
2. src/lib/sw/fermata-native.ts → native/android/SoundWorldFermataPlugin.java → native/android/fermata-mnn/fermata_mnn.cpp → реальные числовые output ID. Сохранять отмену, дедлайны, низкую память/нагрев, единственное владение моделью, настоящий vocab.
3. Сопоставление ID с исходными атомарными токенами → собственный совместимый decoder в существующем контракте OriginalFermataDecoder (src/lib/sw/fermata-session.ts; связанные parser/score modules найти по импортам; src/lib/sw/fermata-prefix.ts уже проверяет границы закрытых тактов). Перед правкой изучить существующий частичный parser и тесты. Расширять его или реализовывать недостающую часть с сохранением контрактов, не создавать параллельный дублирующий движок. Статус manifest decoderStatus менять только после подтверждения полноты.
4. Проверенный MIDI → существующий verified-midi-pcm-bridge / native Sonivox candidate (native/android/sonivox/sonivox_pcm.cpp), после лицензионного допуска. Настоящее синтезированное stereo PCM (конверсия штатного Sonivox в 48 kHz), bounded blocks → generated-pcm-session / continuous-midi-scores / native-pcm → Android AudioTrack и WAV/история. Проверить недублирование событий, непрерывность, управление сеансом, реальное завершение/отмену. Не заменять вывод тестовым PCM или готовыми аудиопетлями.
5. Полный reviewed music bundle → ARM64 APK/AAB. Сохранить независимую проверку исходных лицензий, хешей, notices и actual distribution evidence; policy BLOCKED до завершения review. Только после сквозных программных подтверждений менять generationReady, production LIVE, require_music_bundle.

### 62.5. Критерии приёмки и минимально необходимые проверки

- Собственные воспроизводимые unit-векторы, основанные на оригинальном vocab, реальных raw IDs модели и независимых ожидаемых событиях; 4/4, 3/4, 6/8 и другие поддержанные размеры, несколько тактов/треков, полифония, tempo/program, duration/velocity, percussion и крайние границы. Не включать неподтверждённые команды как готовую поддержку.
- Негативные случаи: неправильный header, неизвестные ID/BPE, slot вне PLAN, тип дорожки не соответствует событию, неполная запись, неверное время/длительность/velocity, EOS/обрыв и запрет на мнимое продолжение. Тесты границ 4096 и сохранения непрерывности, отсутствия повторов нот, соответствия исходным событиям.
- Интеграционный проход на реальном Fermata/MNN output → валидированный MIDI → Sonivox → ненулевой PCM с корректной длительностью, каналами, sample rate и receipt; несколько контролируемых жанров/инструментов, без демо-музыки. Проверить существующие механизмы адаптивного продолжения и аудиосессий, не подменять качество субъективной оценкой или успехом CI.
- Один полноценный цикл целевых TypeScript/Vitest, Python, Java/JNI, необходимой Fermata/Android CI и проверки комплекта по затронутым путям; реальные результаты записывать в PROGRESS. Телефон/эмулятор не включать в программный backlog. Не заявлять качество работы на телефоне без факта.
- Лицензионный допуск: RSE pyproject.toml указывает MIT, запрос корневого LICENSE на pin вернул 404; не копировать исходники/тесты/аудио или подключать его как зависимость. Самостоятельная реализация и свои тесты с документированными источниками функциональных правил. Сохраняются только разрешённые Apache-2.0, MIT, Apache-2.0 WITH LLVM-exception; завершить отдельный review фактического MNN/Sonivox/NDK source/header/linker evidence, soundbank и оригинальные notices, уже зафиксированные в §61 и PROGRESS. Не считать пользовательское разрешение или metadata достаточными для полной поставки.

### 62.6. Резерв и точка передачи

SkyTNT MIDI-Model TV2O Medium (https://huggingface.co/skytnt/midi-model-tv2o-medium, https://github.com/SkyTNT/midi-model) хранится только как информация на случай доказанной непригодности Fermata; без скачивания, интеграции, обучения, LoRA или разработки жанрового адаптера сейчас. Справочные размеры из предыдущего исследования: ~234M параметров, исходно ~468 MB, ONNX ~938 MB, INT8 ~234 MB оценочно, эти форматы альтернативны, не суммируются. Для него гипотетически возможен жанровый MIDI-префикс от музыкального режиссёра; не считать это утверждённой задачей. Stanford/Text2MIDI/другие варианты не выбраны; полный сохранённый обзор находится в последней записи PROGRESS.md.

Документация обновлена на базе bafbd500e128587ef9e5762cb3205b000e4adda0, программных изменений/новых сборок нет; текущий записанный прогресс 93.61% без прироста. Следующий рабочий цикл: начать собственную реализацию и независимые проверки семантики на реальном output, одновременно закрывая точный лицензионный review. Не возвращаться к блокирующему ожиданию автора, не начинать SkyTNT. AGENTS2.md §12 и последняя запись PROGRESS.md обязательны при любом переходе чата.

---

## 63. Актуальная программная точка: независимая временная шкала Fermata и диагностическая MIDI-проекция

- Реализация в src/lib/sw/fermata-compatible-timeline.ts, тесты src/test/fermata-compatible-timeline.test.ts. Сохранены правила §62: никаких сторонних зависимостей/кода RSE и никакой смены модели. Это собственный следующий слой поверх существующих fermata-atomic-bars/notes, не дублирующий parser и не полный production decoder.
- decodeFermataCompatibleTimeline связывает исходный PLAN с TRK_i, сохраняет все закрытые ноты в сетке 24 TPQN/96 ticks per 4/4 bar, вычисляет абсолютные startTick/endTick, не обрезает удерживаемые ноты, сохраняет velocityBin, однократно использует существующую коррекцию drum pitch, выделяет GM канал 9 ударным и исключает его из мелодических каналов. Проверяет тип события, слоты и границы, отклоняет неподдержанные размеры (включая 6/8), неправильный план/контекст и повреждённые закрытые записи. Незакрытый такт возвращает отдельно; ended не подменяется. projectFermataDiagnosticScore переводит ticks в microseconds с явно переданной шкалой 16 velocity; эта шкала пока не авторизована для production.
- Реальная независимая опора: [Fermata №36](https://github.com/BauRP/pixel-perfect-replica/actions/runs/46691317862), convert job 142799203008, output 512 tokens, 2 BAR markers at 151/401. Диагностический срез 251 token (ровно один закрытый такт), 49 событий (21+7+7+14), 130 BPM, 3 melodic programs + drums. Полный поток не начинается BAR и не должен автоматически исправляться. Закрытый такт 96 ticks, удержанные ноты до 120; короткий score не проходит обычный gate. В тестах отдельно проверяется синтетическая арифметика 60s и существующий encodeDecodedMidiFile, это не реальный model sample.
- Локальный изолированный TypeScript strict compile + 19 targeted assertions success; полная сборка и новый CI не подтверждены. Предыдущая APK №124 диагностическая, Fermata №36 6/6 success; сохранены SHA/URL в PROGRESS. Review-inventory №36 success, candidate UNAPPROVED, license policy BLOCKED.
- Следующая работа: дополнительные настоящие трассы и независимое доказательство velocity/meter/CONTINUE, затем безопасный полноценный score на 60–120s, реальный Sonivox PCM, закрытие точного лицензионного review и полная ARM64 поставка. Не менять generationReady/LIVE/require_music_bundle до сквозного допуска; не запускать SkyTNT. 10 готовых направлений не изменены, №4 65.2% предварительно, остальные значения прежние, общий 93.71%. Телефон/эмулятор не программный backlog.

---

## 64. Актуальная точка: безопасный MIDI-сегмент и сбор оригинальных трасс

- src/lib/sw/fermata-score-segment.ts: prepareFermataDiagnosticSegment принимает полный исходный поток внутри одного окна, использует decodeFermataCompatibleTimeline и projectFermataDiagnosticScore, затем существующие validateDecodedMidiScore и encodeDecodedMidiFile. Возвращает ready с genuine EOS либо оригинальной BAR-границей, score/MIDI bytes/consumedTokenCount/remainingTokens; сохранённый остаток не разрешает начинать контекст заново. Кандидат 60–120 с без обрезки нот, тишины и несовместимых перекрывающихся нот. При недостатке данных needs-more, при EOS/4096/неподходящем длинном префиксе rejected, повреждённая закрытая грамматика отклоняется. Нет искусственного EOS, нового inference, утверждённой шкалы velocity и активации Play/Sonivox. 
- Тесты src/test/fermata-score-segment.test.ts (9 целевых сценариев); strict TypeScript изолированно и 11 Node-сценариев с тестовыми векторами прошли, не полный CI. Предыдущий timeline полностью прошёл CI Android №125, 48 файлов/280 тестов, diagnostic APK SHA/URL в PROGRESS.
- scripts/fermata_decoder_evidence.py: developer-only MNN probe cases long-4-4-solo/3072, 3-4-solo/768, 6-8-chamber/768. Используются оригинальные IDs и header, bounds 4096, исходные raw tokens, фиксируется наличие BAR/EOS/velocity, неправильный старт сохраняется, отсутствующий header token не подменяется. Не утверждается семантика сложных размеров, валидность decoder или audio. 3 Python unit tests с test double success; scripts/run_fermata_mnn.py --collect-decoder-evidence подключён к workflow Fermata, реальные дополнительные результаты нового run пока не получены.
- #4 66.2%, +1.0 п.п. за реальную программную логику сегмента; общее 93.79% предварительно. #2/#3/#14 прежние: полный reviewed bundle, независимое рассмотрение исходных лицензий/NDK notices, подтверждение Sonivox и Android production ещё не завершены. Сохранить все guards; десять готовых направлений не менять, SkyTNT не запускать. 
- Следующая работа: обработать actual evidence нового CI, получить подтверждение meter/velocity (сверка с независимыми ожидаемыми MIDI событиями), провести полноценное сквозное воспроизведение и лицензионный допуск, затем окончательная ARM64 APK/AAB. Не считать short/synthetic diagnostic реальной готовой композицией.

---

## 65. Действующая техническая точка: наблюдаемые размеры и ограниченное продолжение Fermata

- Реальные evidence из Fermata CI №37 convert job 142843960195: 4/4, 425 IDs/12 тактов/80 нот/EOS, 24 с; 3/4, 768 IDs/16 закрытых тактов/140 нот/открытый suffix index 732, 32 с; 6/8, 595 IDs/11 тактов/EOS, BEAT 0..2/max onset 66, незаявленный TRK_2 в каждом такте при двух программах, полный поток недопустим. Сохранён оригинальный immutable fixture src/test/fixtures/fermata-run37.ts с IDs и tokens, не подмена output.
- src/lib/sw/fermata-compatible-timeline.ts использует 96 ticks для 4/4, 72 для 3/4 и диагностической 6/8 при 24 TPQN. Не считать 6/8 равным 6/4, не угадывать непроверенные размеры. Валидация PLAN, type/channel, open suffix, bounds и исходные bins остаются. 6/8 временная арифметика реализована, полная семантика/совместимость не подтверждена. 
- src/lib/sw/fermata-diagnostic-collection.ts соединяет генерацию полного префикса с prepareFermataPrefix и prepareFermataDiagnosticSegment. До 4 passes по ≤1024 новых tokens с общим header+body ≤4096, проверка отмены, неизменности префикса и роста. Не продолжать настоящий EOS и не выдавать исчерпание бюджета за конец; без искусственных нот, BAR, EOS, loop, sliding-window CONTINUE. Возвращает результат, исходные rawTokens, число passes; native wrapper collectNativeFermataDiagnosticSegment в fermata-native.ts использует существующий native MNN bridge, только диагностически, без активации Play/LIVE или обхода допуска. Caller owns overall abort/deadline. 
- Тесты fermata-real-meter.test.ts и fermata-diagnostic-collection.test.ts (4+6) и уточнён старый meter test. Предыдущий CI Android №126 289/289 Vitest, Python checks success и опубликованная диагностическая APK; Fermata №37 6/6. Новый CI ещё не подтверждён, локальный полный clone заблокирован DNS; факты сохранены в PROGRESS.
- Следующее: реальные новые extension receipts из исходного полного 3/4 context, независимая velocity calibration, фактический score 60–120s → Sonivox → PCM, complete reviewed license evidence и музыкальная ARM64 сборка. Не включать generationReady/LIVE/require_music_bundle; 6/8 с лишней дорожкой не восстанавливать эвристически, SkyTNT не трогать. №4 67.7%, общий 93.89% предварительно; #14/#2/#3 без прироста.

---

## 66. Действующая техническая точка: replay сохранённого контекста и общий Sonivox renderer

- scripts/fermata_decoder_evidence.py continue_saved_context принимает только exact header 3/4/90 BPM/solo и исходные IDs/tokens, сопоставленные с pinned vocab. CI экспортирует original 768-token prefix из src/test/fixtures/fermata-run37.ts, дополняет реальным MNN без повторной генерации начала, ≤4 passes по ≤1024, общий context ≤4096. При EOS/empty/33 BAR/лимите прекращает; raw full receipt не исправляется, не интерпретируется как автоматически готовый score. 
- scripts/fermata-host-diagnostic.ts использует именно app decoder + score gate + MIDI serializer. Выход MIDI только ready 60–120s; явная тестовая 16-bin calibration 4+8*i не подтверждена автором, никакого production approval. Raw prefix проверяется повторно. Ошибка/недостаток output фиксируется без музыки.
- native/android/sonivox/sonivox_pcm.cpp общий renderRealSonivox для JNI и developer host executable; прежние EAS, bank, sample format, resample, exact frames, variable PCM, cancellation сохранены. scripts/sonivox-host/CMakeLists.txt отдельный host build, pinned Sonivox/bank, только CI и только если действительный MIDI принят. Не включать host executable в APK. Workflow проверяет byte count и hashes, не публикует звук. Это диагностическая real chain, не подтверждение production, Android playback или лицензии.
- Предыдущий Android №127 success (299/299 Vitest), Fermata №37 6/6. Новый CI пока не подтверждён; три дополнительных Python test scenarios saved. #4 69.2% предварительно, общий 94.00%; #14/#2/#3 прежние, точный review и calibration открыты. Не повторять старые пробы без причины; следующая задача — обработать actual saved-context, MIDI и PCM receipts, выполнить точный license review и закончить полноценную offline поставку. SkyTNT не трогать; LIVE/require_music_bundle false.

---

## 67. Действующая точка: полная настоящая партитура → диагностический Sonivox

- №38 convert job 143055878734: 768+247 исходных ID, 1015 total, 22 BAR, 194 records, EOS, 44s. Точная копия ID/строк в fixture fermata-run38.ts. Production gate отклонил короткую длительность, audio не получено. №37: 24s/80 notes. 
- Host-only score validator/serializer 1–120s используют те же строгие ограничения, production 60–120s не ослаблен. scripts/fermata-complete-host-score.ts требует настоящий EOS, не изменяет tokens/notes; отдельные свободные melodic channels той же программы сохраняют overlap (в №38 два события pitch 76 at 1440..1464). Это diagnostic-only projection; percussion collision и exhaustion отклоняются. 
- Host C++ macro разрешает 1s minimum, Android 60s; общий renderRealSonivox, cancellation/exact PCM/variable signal guards остаются. CI complete-sample run37/run38 и новый 60 BPM real probe (decode-long, production gate) получают PCM только после принятого MIDI; no publication or production approval. Calibration 4+8*i только diagnostic. 
- Предыдущая APK №128/299 Vitest, Fermata №38 6/6 success. Новый код и 3 Vitest + 1 Python test ожидают подтверждения CI. #4 70.4%, общий 94.09% preliminary; #14/#2/#3 прежние. Следующее: actual host PCM, реальная длинная композиция, независимая velocity calibration, точный license review и полный ARM64 bundle. SkyTNT не трогать, LIVE не включать.

---

## 68. Обязательная очередность завершения (2026-12-02)

- По прямому решению пользователя первыми завершаются №14 «Приватность и лицензии» и №4 «Fermata / MNN» до 100% с подтверждёнными результатами. Технический путь §67 и требования §62 остаются в силе: реальный decoder/inference/MIDI/Sonivox/PCM, velocity calibration, точная проверка лицензий и отсутствие фиктивного LIVE. Не ослаблять release guards.
- После завершения обоих направлений переходить к финальной №2 «Android APK и сборка» и №3 «Android 12–17». До этого только необходимая связанная программная работа Android/CI для завершения Fermata и лицензирования; отдельные работы над финальной APK и диапазоном Android отложены. Ручные недоступные проверки не являются программными задачами.
- SkyTNT не интегрировать, десять завершённых направлений не переделывать. Текущая инженерная оценка не изменена. Действующая очередность AGENTS2.md §13 сохраняется в новых чатах, пока пользователь её не изменит.

---

## 69. Действующая техническая точка: реальные PCM и переменная длина такта

- Fermata №39 6/6: actual Sonivox host generated 24s/44s stereo 48 kHz, 1,152,000 / 2,112,000 frames, exact byte counts/variable signal, hashes в PROGRESS; diagnostic velocity only, не Android production.
- Реальный long #39 2924 tokens/36 bars/570 notes/EOS; METER_4/4 на index 2486 сразу после BAR 31 при initial 3/4. 30×72+6×96=2736 ticks, 60 BPM → 114s. Независимый подсчёт подтверждает positions/no overlap, не новый выполненный MIDI/PCM. fixture fermata-run39.ts сохраняет оригинал.
- Atomic parser сохраняет явную смену meter только непосредственно после BAR, допускает известные 3/4, 4/4, 6/8, отвергает остальное; timeline выдаёт barEndTicks и meterChanges, считает абсолютное время по реальным длинам тактов, score segment использует эти границы. SMF fixed timing, не записывает отдельную time-signature meta пока. CI saved-long проверяет существующий настоящий 114s output без повторной генерации. Production guards и velocity admission не менялись.
- Exact native original notices теперь обязательны в reviewed bundle (licenses/<name>, SHA256 и size совпадают, конфликт блокирует), separate unit test. Это integrity, не license approval; policy BLOCKED. #14 99.8% без прироста, #4 72.4% предварительно. №2/№3 отложены по §68; новое CI не подтверждено. Следующее: фактический 114s MIDI/PCM, независимая velocity calibration и завершение exact license review. SkyTNT не трогать.

---

## 70. Действующая точка: реальный 114s PCM и сохранение исходной музыкальной структуры

- Fermata №40 convert job 143085449093 успешно создал 114s, 570-note MIDI→Sonivox PCM (5472000 stereo frames 48000 Hz, SHA256 в PROGRESS). Реальная длинная генерация подтверждена на build host с диагностической velocity, не production Android.
- Optional FermataScoreTiming в decoded-midi-score.ts сохраняет 24 TPQN, original tempoBpm, validated meter timeline; строгая проверка grid/positive duration/meter boundary, copy/freeze. projectFermataDiagnosticScore сохраняет initial meter и changes до среза. Existing MIDI serializer сохраняет tempo 0x51, time signature 0x58 и source ticks для Fermata, generic scores используют прежнюю fixed 1000 ticks/s схему. #39: 60 BPM, tick 0 3/4, tick 2160 4/4, 2736 ticks, 570 noteOn/Off. Новая реализация ещё не подтверждена CI; старый PCM получен с прежним fixed-timing MIDI.
- src/lib/sw/fermata-session-decoder.ts concrete OriginalFermataDecoder, explicit velocity calibration, strict prepare/decode. Legacy decode принимает только полный EOS (иначе требуется сохранённый continuation receipt). Host saved-long вызывает этот контракт. diagnosticOnly=true; live session отвергает его до подготовки/сенсоров; не подключать production без допуска. Сохраняются native ownership/cancellation, все guards.
- #14: partial RapidJSON source review run39 (six source MIT declarations, conditional legacy MSVC msinttypes, actual compiler input absence); proof file docs/fermata-license-review/run-39/RAPIDJSON-REVIEW.md. Не считать exact NDK/source review завершённым, no policy clearance. #4 74.0%, общий 94.34% предварительно. #2/#3 отложены согласно §68, SkyTNT не трогать.

---

## 71. Актуальная точка: целая последовательность из одного оригинального контекста

- Fermata №41 convert success: concrete decoder + original 24 TPQN and meter metadata produce actual 114s/570 notes/5472000 frames stereo 48 kHz; PCM hash identical to #40. No production approval.
- src/lib/sw/fermata-complete-sequence.ts partitions a natural EOS timeline into complete 60–120s scores, cuts only on genuine BAR boundaries without sustained notes, searches backwards so tail is never dropped; token ranges, absolute ticks, original note counts and inherited meter preserved. All segments pass existing score and MIDI gates, bounded 8192 candidate attempts, reject whole sequence on failure. Diagnostic RealScoreSource returns ordered scores exactly once, cancellation respected. Session decoder prepareSequence available, legacy single-score decode remains strict, no live registration.
- Five unit scenarios saved, including unchanged actual #39 and synthetic control vectors (not generated music). CI new package unconfirmed. Android №130 success 305/305, №131 success status confirmed. #4 75.5% preliminary, total 94.45%; #14 99.8%, exact NDK/native review and velocity still open. No changes to policy, generationReady, LIVE, require_music_bundle or SkyTNT. #2/#3 deferred.

---

## 72. Актуальная точка: передача полной композиции в существующий adaptive session

- Optional OriginalFermataDecoder.decodeSequence в fermata-session.ts и concrete decoder implementation: все validated parts из prepareFermataCompleteSequence передаются как explicit FermataScoreBatch. AdaptiveMidiSource проверяет всю batch до выдачи первого score (existing score/PLAN guards), удерживает максимум 64 parts и выдаёт остаток строго по порядку; новая inference только после исчерпания, sequenceIndex один на композицию. Revision change rejects stale queued parts, cancellation does not consume them. Legacy single-score interface сохранён. Native runtime не активирован: concrete decoder diagnosticOnly, guard сохранён, no new engines or substitute music.
- Четыре целевых Vitest scenarios добавлены; текущий CI не подтверждён. Предыдущие Android №131 (306 tests) и Fermata №41 complete success; №132 ещё in progress при сверке. #4 77.0% preliminary, total 94.56%; #14 99.8% unchanged, exact license review and velocity calibration remain blocking. #2/#3 отложены; SkyTNT не трогать.

---

## 73. Визуальное представление готовности направлений

По указанию пользователя (2026-12-02) действующий формат графика — AGENTS2.md §14. Числа берутся из последней программной записи PROGRESS.md, все 15 направлений сохраняются. Порядок показа: подтверждённые 100% сверху, затем по убыванию; отображаемые номера заново присваиваются 1–15 после сортировки, без пропусков. Постоянные технические ID остаются в учёте разработки и правилах. Мелкий шрифт названий, процентов, номеров и прироста; непрерывные полосы около 3 px в чате; минимальные интервалы; в Markdown компактные 10-сегментные полосы. График не определяет рабочую очередность: §68 и техническая точка §72 остаются в силе. Изменение только документационное, никаких новых функций или допусков.

<!-- PROGRESS-GRAPH:BEGIN -->
**Готовность всех 15 направлений: 94,72%** · завершено 10 из 15.  
Прирост справа — документационное закрепление плана ускорения 03.12.2026: 0 п.п. по всем направлениям; предыдущие оценки кода сохранены, CI отдельно.

| № | Направление | Полоса готовности | Готовность | Прирост, п.п. |
|---:|---|---|---:|---:|
| 1 | 🟢 **Студия и интерфейс** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 2 | 🟢 **YAMNet** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 3 | 🟢 **Микрофоны и маршрутизация** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 4 | 🟢 **Шаги и активность** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 5 | 🟢 **Музыкальный режиссёр** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 6 | 🟢 **Непрерывное PCM / MIDI** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 7 | 🟢 **WAV, история и экспорт** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 8 | 🟢 **Звонки, Bluetooth и фон** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 9 | 🟢 **Стабильность** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 10 | 🟢 **Батарея, память и нагрев** | 🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩 | **100%** | 0 |
| 11 | Приватность и лицензии | ⬜⬜⬜⬜⬜⬜⬜⬜⬜▪️ | 99,9% | 0 |
| 12 | Fermata / MNN | ⬜⬜⬜⬜⬜⬜⬜⬜⬜▪️ | 97,2% | 0 |
| 13 | Android APK и сборка | ⬜⬜⬜⬜⬜⬜⬜⬜⬜▪️ | 94,0% | 0 |
| 14 | Автономная и адаптивная генерация музыки | ⬜⬜⬜⬜⬜▪️▪️▪️▪️▪️ | 66,2% | 0 |
| 15 | Android 12–17 | ⬜⬜⬜⬜⬜⬜▪️▪️▪️▪️ | 63,6% | 0 |

Зелёные полосы и названия — подтверждённые 100%; незавершённые нейтральные. В чате непрерывные полосы около 4 px, читаемый small, компактные интервалы; номера отображения 1–15 после сортировки, постоянные ID неизменны. Источник чисел — последняя запись PROGRESS.md.
<!-- PROGRESS-GRAPH:END -->


---

## 74. Актуальная точка: полный оригинальный контекст до EOS

- collectFermataCompleteContext in fermata-diagnostic-collection.ts requests remaining original 4096-token budget, retains exact prefix and extends only open contexts, maximum four calls; validates atomic grammar, growth, cancellation and natural EOS, no manufactured ending or sliding-window CONTINUE. The existing overall AdaptiveMidiSource deadline and native ownership remain authoritative.
- fermata-session.ts uses the complete collector for decodeSequence only; legacy single score path unchanged. No new production registration; diagnosticOnly, generationReady and license guards remain. Host saved-long now exercises same collector and decodeSequence on original #39 (114 seconds) before actual Sonivox rendering. Four additional targeted Vitest scenarios. Android #132 previous diagnostic APK and checks successfully completed; new CI unconfirmed. #4 78.0% preliminary, total 94.63%. #14 99.8% unchanged; no independent final license/velocity evidence. Next: actual multi-part receipt and PCM, exact license review and calibration. #2/#3 deferred; SkyTNT untouched.


---

## 75. Актуальная точка: эффективный partition и реальные многосоставные receipts

- Complete sequence partition binary-searches last duration-eligible boundary and selects first feasible descending cut. No shorter candidates serialized after success; previous maximal-cut semantics, no note loss and all bounds retained. Android #134 obsolete literal-prefix assertion corrected to retain native audio owner on every pass; previous Fermata #42 6/6 and actual 114s PCM confirmed.
- New SEQUENCE_CASES exact 4/4 60 and 3/4 45 BPM use full original context budget; separate run_fermata_mnn.py mode avoids repeated old probes. fermata-sequence-host.ts uses existing strict decoder, accepts only genuine natural EOS and multiple valid 60–120s parts, emits ordered MIDI + per-part token/tick ranges, hash/frame receipts. CI renders all accepted parts using real Sonivox and verifies PCM bytes; rejection is visible and not equivalent to multi-part success. New CI pending. #4 79.0% preliminary, total 94.70%.
- All 23 RapidJSON compiler-header MIT declarations reviewed (17 new, six previous); exact native/NDK review and velocity still outstanding; #14 unchanged 99.8%, BLOCKED, no production activation. #2/#3 deferred, SkyTNT unchanged. Report font increased slightly per user, §14 AGENTS2.md.


---

## 76. Актуальная точка: встроенный GM-банк без внешнего DLS, реальная 252s последовательность

- Fermata #43 6/6 actual 803 tokens/136 notes/4536 ticks, three complete 120/72/60s parts, 12096000 actual PCM frames, hashes in PROGRESS. Android #135 green 319 Vitest and 119+9 Python, diagnostic APK. Exact saved run43 fixture and ID check avoid repeated inference. Host continuous bridge reads real PCM from Sonivox and verifies identical MIDI, order, full frame count and cumulative hash. New package CI unconfirmed.
- Sonivox optional DLS headers have unresolved public-use terms; shared CMake embedded-bank-only configuration removes DLS_SYNTHESIZER and two optional sources from upstream object target, not the pinned embedded GM bank. Native evidence capture/verify now rejects those four source paths. No external DLS feature used by app; no change to instruments or model. New real compilation inventory and PCM required. Policy stays BLOCKED, #14 99.8%. #4 80.2% preliminary; total 94.79%. Next exact native/NDK and velocity review, approved music bundle. #2/#3 deferred, SkyTNT untouched, no LIVE activation.


---

## 77. Актуальная точка: нативный допуск оригинального 24 TPQN MIDI

- Previous #44 convert and android-synth successful: embedded bank only preserved PCM hashes; actual continuous bridge accepted 3 scores/12096000 frames/48384000 bytes, aggregate SHA256 in PROGRESS. Full #44 and Android #136 initially still running.
- SoundWorldSynthMidiPolicy.java now accepts strict format-0 24 TPQN original Fermata grid as well as legacy 500 TPQN, validates canonical integer BPM, initial/bar-aligned meter changes, exact original-grid PCM frame count and existing 60–120s/silence/instrument/paired-note restrictions. Unsupported commands remain rejected. Java vectors and host workflow now exercise this same Android admission before every actual MIDI render; new CI unconfirmed. #4 82.2% preliminary, total 94.93%. #14 99.8%, distribution still BLOCKED. No changes to generationReady, LIVE, SkyTNT or require_music_bundle. #2/#3 deferred. Next exact license/velocity evidence and approved offline bundle.


---

## 78. Актуальная точка: сохранение мелодической полифонии и фиксированный RapidJSON inventory

- Original Fermata same-pitch overlaps allocate extra unused melodic channel with identical GM program, track, pitch, velocity and original grid timing, via fermata-midi-voices.ts. Complete sequence uses it before serialization; old standalone segment unchanged. Host diagnostic shares it, actual #38 overlap and control vectors added. Percussion/channel exhaustion fails closed, no invented notes. New CI unconfirmed.
- #44 full success, exact 23 RapidJSON inputs, no excluded DLS inputs. Pinned source/compiler receipt equality now enforced in capture/verify for exact MNN revision. No final distribution or velocity clearance; #14 remains 99.8%. #4 83.2% preliminary, total 95.00%. Previous Android #136 Maven 429; #45 convert successful initially, #137 pending. #2/#3 deferred; SkyTNT untouched, production gates preserved. Next exact review, velocity and approved bundle.


---

## 79. Актуальная точка: полноценная композиция и атомарный допуск всей MIDI очереди

- #138 Android and #46 Fermata green before new package. collectFermataPlayableContext rejects short natural EOS, allows one fresh independent attempt only if valid closed score and first sample under 60s arrives within 20s, within original outer deadline; no extending or repairing a finished candidate, no retry of malformed/native failures. AdaptiveMidiSource validates and serializes every part before returning first. Existing decoder and instrument restrictions preserved. New CI pending, #4 84.2% preliminary, total 95.07%.
- Exact recorded NDK r27c four archives and two notice hashes pinned, matching run34 and observed run46; capture/verify reject drift for pinned revisions. No new legal clearance or velocity evidence. #14 99.8%, policy BLOCKED; #2/#3 deferred, SkyTNT untouched, no LIVE activation. Next complete independent source/NDK and velocity review then approved full bundle.


---

## 80. Актуальная точка: строгий открытый префикс и настоящие ансамбли

- Previous Android #139 and Fermata #47 green. Open-bar grammar validation now reuses the same original note parser, accepts only actually present correct fields, checks current/inherited meter and actual header plan before any continuation. Closed prefix checked by compatible timeline; no missing fields invented. Complete context collector and native deadline unchanged. Four targeted regression cases.
- Original full-context duo piano+cello and band piano+bass+drums developer path added; requires actual planned instrument notes in accepted receipts, preserves all actual parts and passes them to existing Android MIDI admission and genuine Sonivox. Rejections not treated as proof. New CI pending; #4 85.2% preliminary, total 95.14%.
- Ten more exact Sonivox compiler source declarations documented; seven Apache-2.0, two empty, one compatibility macro header with no explicit file license. #14 99.8%, exact remaining license/NDK and velocity evidence pending, policy BLOCKED. #2/#3 deferred, SkyTNT untouched, no live or bundle activation. Next confirm new ensemble output and complete independent review.


---

## 81. Актуальная точка: полный состав выбранных инструментов и реальный 75s дуэт

- #140 Android/#48 Fermata green. Actual original 75s piano/cello duet, 194 notes, 3600000 genuine PCM frames; short actual band rejected. Both exact receipts saved with vocabulary check. New popular/jazz drum full-context prompts only; accepted results must contain planned instruments and drums. No retiming or invented notes.
- Shared missingFermataPlanParts separates percussion from melodic programs. Explicit favorite plan checked across entire native complete context and atomic adaptive batch; one independent fresh retry for missing parts under existing time bound; automatic arrangements remain preferences. All protective gates preserved. Four new Vitest cases; CI pending. #4 86.2%, total 95.21% preliminary.
- Four other MNN third-party source portions reviewed; final attribution, exact remaining native/NDK scope and velocity pending. #14 99.8% and distribution BLOCKED. #2/#3 deferred; SkyTNT untouched. No production activation. Next actual accepted drum receipt and complete independent review.


---

## 82. Актуальная точка: наблюдаемый размер 2/4 в оригинальной джазовой композиции

- Actual run49 convert successful but both new band candidates initially rejected. Saved full 3081/2683-token receipts. Jazz changes 4/4 → 2/4 → 4/4, 516 notes/2256 ticks/112.8 seconds, no identical-key overlap observed. Popular band has 7 identical percussion overlaps; strict rejection retained.
- Added 48-tick 2/4 to original grammar, timeline, prefix, score timing and Java synth MIDI gate, preserving existing restrictions. New actual jazz regression and native control vectors, CI replay requires accepted jazz score then actual Sonivox PCM. New CI not confirmed. #4 87.2%, overall 95.29% preliminary.
- #14 unchanged 99.8%; exact remaining license and velocity mapping pending. No production activation; #2/#3 deferred, SkyTNT untouched, no manual devices in backlog.


---

## 83. Актуальная точка: атомарный допуск воспроизводимой композиции и точный Sonivox inventory

- #142 Android, #50 Fermata green. Actual jazz 112.8s/516 notes/262 drum notes, 5414400 real PCM frames, hashes in PROGRESS. Actual popular band with overlapping percussion rejected.
- Complete sequence detects impossible percussion overlap once before partitioning; typed FermataUnrenderableCompositionError allows exactly one fresh candidate under same existing 20s first-attempt bound and outer deadline, together with existing short/missing-plan retry. collectFermataPlayableResult performs actual complete decoder admission before returning the decoded batch to native session; unrelated failures/cancellation do not retry. No note/channel changes, no new production activation. Three new targeted regression cases. New CI pending; #4 88.2%, total 95.36% preliminary.
- All 62 Sonivox recorded compiler inputs have source-declaration dispositions, with 48 new explicit Apache-2.0 declarations and one generated diagnostic table examined. Actual 62 Sonivox and four other MNN third-party compiler inputs pinned and enforced alongside existing 23 RapidJSON and NDK pins. Exact source scope/NDK and distribution review remain open, policy BLOCKED, #14 99.8%. #2/#3 deferred, SkyTNT untouched. Next finish remaining attribution and velocity evidence, then approved offline bundle.


---

## 84. Актуальная точка: достижимые разбиения и исходные лицензионные документы

- #143 Android/#51 Fermata green. Complete sequence excludes unreachable intermediate cuts (both sides must span at least 60s), typed voice capacity error permits alternate partition while unexpected serializer failure propagates. Existing musical contract intact; four targeted regressions. New CI pending, #4 89.2%, total 95.43% preliminary.
- Full bundle requires exact original upstream model card and conversion MNN license in addition to all native notices. Native compiler evidence captures bounded actual source text clues tied to file hashes and original line numbers, verifies coverage and makes them accessible for review. These clues are not license approval. #14 remains 99.8%, distribution BLOCKED; exact attribution, NDK and velocity open. #2/#3 deferred, SkyTNT untouched, production disabled. Next consume new evidence and resolve remaining review.

---

## 85. Завершение поручений (организация разработки, не функция приложения)

- По уточнению пользователя отменены периодическое отслеживание завершения поручений и специальные маркеры. Действует §15 AGENTS2.md: финальный сигнал «Я закончил» в текущем чате после выполнения поручения; звуковое уведомление зависит от возможностей интерфейса ChatGPT, не от репозитория.
- Никаких новых Android-компонентов, сетевых сервисов или изменений музыкального движка. Сохранённая техническая точка §84, приоритеты и оценка 95,43% остаются прежними.


---

## 86. Актуальная точка: поиск полного пути из начала и фактические BSD-декларации

- Android #144 failed TypeScript test exactOptionalPropertyTypes; fixed test by omitting optional property. Fermata #52 six jobs success; new CI pending. Complete-sequence forward bounded backtracking, explicit stack, dead-suffix memo, original timing and candidate guards unchanged. Real 252s regression checks exactly three MIDI serializations, #4 89.7% preliminary, total 95.46%.
- Run52 actual MNN compiler declaration evidence reveals five BSD-style paths (Matrix.h, Rect.h, Matrix_CV.cpp, SkNx.h, SkNx_neon.h). Explicit unresolved policy blocker; exact compiler review paths recalculated on restore; actual nonzero contributing and extracted archive member names preserved in verified linker receipt. Not proof of header inclusion or license approval. #14 99.8%, BLOCKED. Next actual linker/source rights and independent velocity evidence, then complete bundle. #2/#3 deferred, SkyTNT untouched, production disabled.


---

## 87. Актуальная точка: общий допуск мелодических голосов и авторские MIDI velocity

- Previous Android run 46891683171 success (347 Vitest tests, diagnostic APK published); Fermata #53 run 46891683321 six jobs success on 3cffc99. Legacy segment now allocates exact melodic voices using shared original-grid allocator, retains typed percussion/capacity rejection and propagates unexpected failures. New CI pending. #4 90.2%, total 95.50% preliminary.
- Developer-only pinned original author MIDI velocity evidence script, strict SMF format 0/1, byte/source identity, positive note-ons only, separate drums and melodic histograms, explicit no bin mapping or production approval. Original sample downloads are never app assets. Actual report awaited, velocity remains diagnostic.
- Original pinned MNN five BSD-style files and unconditional core MNNCV target verified. Optional OpenCV OFF is insufficient evidence of exclusion. Actual run53 review-inventory job 143500437233 confirms mnn/libMNN.a(Matrix_CV.cpp.o) in both nonzero contributing and extracted archive members, and linked CPUImageProcess/ImageProcessFunction/ImageProcessUtils. Skia upstream publishes BSD-3-Clause; historical exact attribution and user approval or safe exclusion still needed. Policy explicitly retains blocker, no license expansion. #14 99.8%, distribution BLOCKED, #2/#3 deferred; SkyTNT, production guards unchanged. Next actual sample and linker evidence, then approved offline bundle.


---

## 88. Актуальная точка: уникальные GM-партии и ограниченное восстановление после пустого EOS

- Previous Android 46893022346 success (349 Vitest tests, diagnostic APK published), Fermata #54 run 46893022318 6/6 on 84f87b0. New code: exact GM aliases deduplicated before explicit favorite rotation; impossible 16th melodic program rejected in header. Structurally valid all-rest EOS can trigger the same one independent bounded retry; no silence admission, grammar failures or late retries. Four targeted regression cases; #4 90.7%, total 95.54% preliminary, new CI pending.
- #14 99.8%, confirmed linked BSD-style MNN source unresolved; actual author MIDI evidence run54 job 143501904286: all 3842 positive note-ons velocity 67, outside diagnostic 16-bin alphabet, report docs/fermata-license-review/run-54/author-velocity-evidence.json; no paired token mapping, constant samples cannot establish calibration. No policy broadening, no production activation. #2/#3 deferred, SkyTNT untouched. Continue from actual evidence, then reviewed complete offline package.


---

## 89. Актуальная точка: ранний допуск разбиений и обязательный review flagged native inputs

- Complete original context: typed all-rest rejection; prefilter exact relative-tick edge rests before projection/voice allocation, using the shared existing 2s limit. Three focused regression cases, no altered notes or timing. #4 91.1%, total 95.56% preliminary. Previous programming commit 6e3cf24 confirmed APK run 46894360895 (353 Vitest, 129 Python tests) and Fermata #55 run 46894361009, 6/6; new code CI pending.
- Native candidate includes exact flagged source SHA256 from verified compiler receipt. Assembler requires per-source decision matching actual path/hash, authorized terms covered by both library and inventoried notice, owner and source. Policy remains BLOCKED, #14 99.8%, BSD not authorized; no fabricated review. Remaining original velocity mapping, exact linked licenses and complete offline bundle. #2/#3 deferred; production disabled, SkyTNT untouched.


---

## 90. Актуальная точка: проверка подлинности результата декодера

- Independent fermata-score-integrity.ts gate compares entire decoded batch to actual parsed complete context: original total ticks, BAR cuts, no crossed notes, exact timing/meter, track/program/percussion/pitch/start/end multisets, consistent increasing observed velocity bins. Melodic transport channels may differ. Both native session decoder paths use it before AdaptiveMidiSource; no diagnostic admission or proof of calibration. Three regression cases; #4 91.7%, total 95.61% preliminary; new CI pending.
- #14 99.8%, distribution BLOCKED; original velocity mapping and confirmed linked BSD-style MNN license approval/exclusion unresolved. Production flags unchanged, #2/#3 deferred, completed directions untouched.


---

## 91. Актуальная точка: неизменяемая полная шкала громкости и точное сопоставление

- APK 46895181528: 356 Vitest success, Maven HTTP 429 Gradle failure; APK 46896055746 stale source-contract Python assertion failure, updated to preserve both complete-context paths and native ownership. Fermata 46896055684 6/6 success. New CI pending.
- Session requires explicit frozen 16-bin calibration before package preparation and checks every decoded note against it. Paired-reference derivation requires complete exact note identity, all sixteen observed bins and no conflicts across pairs. This does not certify actual provenance or grant production activation. Diagnostic decoder still rejected. #4 92.1%, overall 95.64% preliminary.
- #14 99.8%, BLOCKED; actual author velocity mapping and BSD terms/approval remain unresolved. #2/#3 deferred; no production flags changed.


---

## 92. Актуальная точка: score-only partition и единственная сериализация

- Last successful APK run 46897652415, 362 Vitest +129 Python tests, previous Fermata #57 6/6. Later run 46897652378 failed SDK CMake archive reading in android-synth; three bounded attempts on recognized transient archive/network errors now shared by both existing SDK install steps, pinned packages unchanged; new CI pending. New code separates exact original score partition from MIDI file materialization; concrete session decoder returns only scores, host saved-long uses full integrity and one MIDI serialization. Existing diagnostic-only and license guards unchanged. Two real-receipt regression tests; #4 92.5%, total 95.66% preliminary; new CI pending.
- #14 99.8%, policy retains linked BSD-style source blocker and original copyright declarations; separate authorization and exact historical notice needed. Original velocity mapping still unresolved. #2/#3 deferred, completed directions untouched.


---

## 93. Актуальная точка: импорт парных MIDI-эталонов

- APK 46899146224 success (364 Vitest, 129 Python), Fermata 46898908129 6/6. Developer-only scripts/fermata-reference-midi.ts parses exact reference MIDI and matches note identity to original token timeline, including short evidence; scripts/fermata-velocity-pairs.ts validates pinned vocab and pair hashes and emits only an unapproved 16-bin candidate. No new runtime dependencies or shipped samples. Three regression tests; #4 93.0%, total 95.70% preliminary, new CI pending.
- #14 99.8%, BSD license/authorization and authentic reference evidence remain unresolved. Production flags unchanged; #2/#3 deferred.


---

## 94. Актуальная точка: JNI-only ABI и удаление недостижимых секций MNN

- APK 46900886412 success (367 Vitest, 129 Python). Native static MNN bridge now uses exports.map (single actual JNI export) plus --gc-sections; no deleted upstream source or altered operators. CI pins actual upstream revision before compilation, checks exact defined ABI and preserves existing maps/receipts. New native CI not confirmed; size and actual linked license scope not yet proven. #4 93.2%, total 95.71% preliminary.
- #14 99.8%, BSD unresolved; no weakened review/allowlist, original calibration and complete offline bundle still required. #2/#3 deferred, production flags false, SkyTNT untouched.


---

## 95. Актуальная точка: исходная тональность в партитуре и MIDI

- APK 46902103042 success (367 Vitest, 130 Python). Exact original KEY metadata now survives projection/partition/validation and MIDI: major/minor standard key meta, other modes exact inert text. No changed notes or timing. Two regressions; #4 93.5%, total 95.74% preliminary, new CI pending.
- Historical Skia m69 counterpart blobs and LICENSE pinned in docs/fermata-license-review/skia-m69-provenance.md; source similarity corroborates BSD ancestry, no license authorization inferred. #14 99.8%, BLOCKED; original calibration and actual complete offline bundle still required. #2/#3 deferred, production flags unchanged.

- Confirmed prior native run 46902103328 6/6, JNI-only export and actual binary reduction 1,283,760 bytes; Matrix_CV.cpp.o still contributes nonzero linked sections and is extracted. BSD not resolved by export localization. No extra readiness increment for confirmation.


---

## 96. Актуальная точка: строгий нативный допуск оригинального KEY

- On 528bad7, APK 46903868664 failed the stale 570-note meter test (missing key metadata); Fermata 46903869326 convert failed at Java validation of the actual serialized MIDI before Sonivox render. Native tokenizer/runtime/synth succeeded; review-inventory skipped. Fix native SoundWorldSynthMidiPolicy to accept exactly one original-grid key event immediately after tempo at tick zero: signed fifths -7..7 and major/minor byte, or bounded exact modal ASCII key token; rejects arbitrary text, duplicates, wrong mode, late/legacy keys. Legacy and existing note, timing, instrument gates preserved. Update independent 570-note MIDI test to assert actual key bytes. Add Java protocol controls for all supported values and invalid cases. #4 93.8%, total 95.76% preliminary; new CI not yet confirmed.
- #14 remains 99.8% BLOCKED: linked Matrix_CV and BSD-3-Clause authorization/exclusion unresolved; no approval or production enablement. Original velocity calibration and complete reviewed offline bundle remain required. #2/#3 deferred under §13, SkyTNT and completed directions unchanged. Next confirm actual host rendering with the new native policy, then finish calibration/licensed bundle. No inaccessible manual device checks in programming backlog.


---

## 97. Актуальная точка: целостность открытого такта и парные MIDI-эталоны

- Verified previous commit 13cd89d: APK [46910656209](https://github.com/BauRP/pixel-perfect-replica/actions/runs/46910656209) success including TS/tests and publication; Fermata [46910653400](https://github.com/BauRP/pixel-perfect-replica/actions/runs/46910653400) all six jobs success, including actual Sonivox render after native KEY admission. Diagnostic PCM, not production activation.
- Shared original timeline now validates every present open-bar field with inherited actual meter and declared instrument slots, while retaining unfinished tokens and never exporting partial notes. Prefix uses shared check; complete collector verifies all returned receipts, not only atomic EOS. Diagnostic segment cannot admit earlier valid notes when returned suffix is malformed, including exhausted context. Three focused runtime regression cases and corrected full-window fixture.
- Developer-only reference pairing sorts equal musical identity multiplicities by the existing strictly increasing velocity contract; exact equal-note observations across distinct valid transport channels can contribute to candidate recovery. Conflicts/non-increasing values fail. No invented table, new model, dependency, shipped MIDI or provenance claim. One regression. #4 94.2%, overall 95.79% preliminary; current CI pending.
- #14 99.8% unchanged: pinned MNN CPUOPRegister.cpp registers CPUImageProcess unconditionally, whose implementation references ImageProcessUtils/Matrix. MNN_BUILD_MINI/REDUCE_SIZE are not proven to remove that path, and would change other capabilities. No risky upstream surgery or unauthorized license expansion. BSD authorization or proven exclusion, original velocity evidence and complete reviewed bundle remain necessary. Production disabled; #2/#3 deferred; ten completed directions and SkyTNT unchanged.


---

## 98. Актуальная точка: независимый нативный допуск и исчерпание оригинального окна

- Previous main 5a31b15 confirmed success in APK [47026430560](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47026430560) and Fermata [47026430557](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47026430557), all six reported status contexts successful. No extra readiness for confirmation.
- Android SoundWorldFermataPromptPolicy validates header and original body prefix in both encodeHeader and direct generateIds paths before token encoding/native inference. Enforces fifteen melodic slots plus optional drum slot, supported 2/4, 3/4, 4/4, 6/8 meters, actual inherited meter, field order, bounded numeric values, declared slots, per-bar track uniqueness, monotonic onsets and correct pitched/drum type. Only a final incomplete note may be extended; no new BAR/track repairs a broken note. Exact changed Java policy and test blobs compiled and executed locally successfully (066ecf16 and dc986072). Plugin integration and TS regressions require new CI.
- Complete receipt collector returns the already validated timeline internally, without re-parsing the same EOS in admission. A structurally valid original full 4096-token window lacking natural EOS has its own failure type and can trigger one independent new attempt only under the existing 20-second retry budget. No artificial EOS, discarded suffix passed to playback, partial-window/grammar/native failure retries, or extra attempt after slow exhaustion. Regression covers actual run39 following a full-window control vector; malformed, slow, four short passes and two exhausted windows remain failures. #4 94.6%, total 95.81% preliminary; new CI pending.
- #14 99.8% unchanged: no authorization of BSD-3-Clause or proven exclusion, and no verified 16-bin original calibration. Complete reviewed offline music bundle remains blocked. No license relaxation or changes to model, production readiness, LIVE or require_music_bundle. #2/#3 deferred, SkyTNT reserved, completed directions untouched. Manual device acceptance outside programming backlog.


---

## 99. Актуальная точка: сквозной допуск независимо проверенной шкалы громкости

- Previous main c04360d confirmed both workflows completed success: APK [47028595081](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47028595081), Fermata [47028595082](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47028595082). Confirmation alone grants no readiness increment.
- Developer pair importer now identifies the exact original vocabulary SHA256 in its unapproved arithmetic candidate report. Independent calibration review is an additional field of the existing manifest, not a new runtime asset or license. Contract: velocityCalibration = {schemaVersion:1, reviewedBy, reviewedAt, reviewedReportSha256, reportJson}; reportJson contains the exact UTF-8 paired evidence report (max 65536 bytes), SHA256 bound to the independent reviewer decision. Report remains provenanceVerified:false and productionApproved:false; the separate reviewer is responsible for authenticating original paired MIDI/token sources before attesting. No automatic reviewer, guessed mapping, or redistribution of source MIDI. Report includes pinned model/revision/vocab hash, 16 increasing MIDI values and unique bounded pair receipts with their exact hashes. An actual independent report and review have not been obtained.
- scripts/assemble_reviewed_music_bundle.py requires the calibration review before copying any assets; scripts/fermata-velocity-review.mjs enforces the same admission in full staging; scripts/verify_android_apk.py applies it in final APK/AAB verification via shared verify_packaged_music. Generic inventory-only checks and shell-only diagnostic APK remain unchanged; license clearance is still independently required. Android inspectPackage returns the verified table only from the complete package after verifying the embedded report digest, original identity, scope, values and paired receipts. TypeScript copies/freezes the table, and the future runNativeFermataSession refuses any decoder calibration differing from the reviewed package before model preparation or capture. diagnosticOnly, generationReady=false, LIVE and require_music_bundle=false unchanged. This is a real admission path, not proof of the missing original mapping or production activation.
- Node helper exact blob c5bb394fbe127c4543c99658ec8484e50f51c307 verified via git hash-object, node --check and local arithmetic admission assertions PASS. Added corresponding Python, Node and TypeScript regression cases; full new CI pending. #4 95.1%, total 95.85% preliminary. #14 stays 99.8% BLOCKED: BSD-3-Clause authorization or proven exclusion and full independently reviewed distribution evidence remain necessary. #2/#3 deferred under §13; no changes to the completed directions or SkyTNT. Manual acceptance excluded from programming backlog.


---

## 100. Актуальная точка: строгая типизация и повторное использование подготовленной модели

- Previous main e074294: Fermata [47029524762](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47029524762) completed success; APK [47029524772](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47029524772) failed in TypeScript job 143990645249 before tests/build/publication, four TS4111 errors in fermata-native.ts lines 73–75. Bracket access to Record<string,unknown> fixes the actual compiler cause; strict settings and calibration checks unchanged. An isolated local copy of the corrected parser and calibration function compiled using tsc strict/noPropertyAccessFromIndexSignature/noUncheckedIndexedAccess/exactOptionalPropertyTypes; five Node assertions passed. This is not full repository typecheck or Android CI.
- The guarded runNativeFermataSession already prepares the verified model once before capture. It now requests reusePreparedModel for subsequent composition/continuation calls; standalone generateNativeFermataTokens retains full preparation by default. No repeated package/notice inspection and model-directory preparation inside the same explicitly prepared session. Android generateIds still requires an existing verified model directory, checks actual file identity stamps and cancellation before invoking MNN, and rejects stale/changed files; no bypass, automatic recovery, warm native model cache, altered inference or changed musical events. Operation-specific IDs and audio-session checks retained. Added targeted adapter routing and native contract regressions. Full new CI pending.
- #4 remains 95.1%, total 95.85%; no readiness increase for compiler repair or removal of redundant preparation, since the independent original velocity mapping and licensed bundle remain unresolved. #14 remains 99.8% BLOCKED, BSD-3-Clause not authorized and actual linked inclusion proven. No production approval, no change to generationReady=false, LIVE, require_music_bundle=false, model, license allowlist, SkyTNT or completed directions. #2/#3 remain deferred per AGENTS2 §13; inaccessible manual device checks are outside programming backlog. Next: independent original calibration evidence, explicit BSD authorization or proven exclusion, complete per-artifact reviewed bundle; do not substitute further routine validations for those blockers.


---

## 101. Актуальная точка: импорт оригинальных эталонов и частичное восстановление калибровки

- Previous main f608fb2: Fermata [47031047584](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47031047584) success; APK [47031047493](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47031047493) failed in Python test_native_music_operations_cancel_when_bound_audio_session_ends (job 143995701232; 123 tests, one failure). TypeScript compilation reached Python tests successfully. The stale literal assertion did not include the new reusePreparedModel=true argument. Updated the assertion to the actual argument list; session ID protection and native checks remain intact. No additional readiness for fixing the test.
- New scripts/fermata-reference-receipt.ts imports actual raw header-array receipt format and the existing typed header form. Reconstructs canonical conditioning using existing header compiler, verifies every header/body token against externally hash-verified original vocabulary; rejects contradictory metadata and supplied IDs. Absent IDs are derived exactly from pinned dictionary, with idSource recorded in the report, not claimed to be original supplied IDs. CLI retains exact source receipt/MIDI SHA256, same original model and revision, and current provenance requirements.
- scripts/fermata-reference-midi.ts now exposes partial coverage with explicit null for unknown values, independent pair counts per bin and exact missing-bin list. Rejects cross-pair conflicts and non-increasing observations even before all 16 bins are available. CLI --coverage produces a separate paired-midi-coverage-only report, never accepted by existing release gates requiring paired-midi-arithmetic-candidate. Full candidate generation still requires all 16 bins; no interpolation, fake author evidence, new runtime dependency or approval. Two targeted regression cases cover receipt formats and partial coverage.
- Local exact new normalization source (blob 63d15d785455df850883fbb0140f6ebd2293c451, verified git hash-object) passed isolated tsc --noEmit with strict, noPropertyAccessFromIndexSignature, noUncheckedIndexedAccess and exactOptionalPropertyTypes, using the header compiler's declared public signature. This is a type check of the new module, not full runtime tests. Full new CI pending. Corrected previous #4 estimate from 95.1 to 95.3 (+0.2 pp for preparation reuse, as reported in chat); new import capability +0.3 pp to 95.6. Overall 95.89% preliminary.
- #14 99.8% unchanged: still no authenticated original 16-bin report, approved BSD-3-Clause inclusion or proven exclusion, nor complete reviewed distribution evidence. No policy override; generationReady=false, LIVE off, require_music_bundle=false. No separate Android work until #14 and #4 complete; ten completed directions and SkyTNT untouched. Manual acceptance is not a programming backlog item.


---

## 102. Актуальная точка: ограниченное разбиение полной оригинальной композиции

- Previous main fe3bd04: APK [47032927725](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47032927725) and Fermata [47032927717](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47032927717) still in progress at last observed status. No new success claim.
- The original complete score partitioner previously could produce more than the 64 parts accepted by integrity and adaptive source admission. A single shared MAX_FERMATA_SCORE_PARTS now applies to all three. A reverse dynamic lower bound on required parts uses the farthest duration-legal bar ignoring musical constraints; it rejects an impossible 65+ part context before projection, and prunes branches that cannot fit the remaining budget. Dead suffix memoization now includes remaining allowance, preserving alternative feasible paths. The bound is conservative; exact 60–120s duration, original note crossings, original meters, voice allocation and note preservation checks stay unchanged. Excessive original gaps that cannot be repaired by legal cuts are rejected before projection (one microsecond rounding margin, percussion rejection preserved). These are explicit unrenderable candidate errors under the existing one-retry policy, not repaired music.
- Isolated JS comparison of the relaxed lower bound against exhaustive dynamic programming: 1500 deterministic generated boundary cases passed. Added targeted Vitest cases for impossible internal gaps, 193 bars at 5 BPM exceeding 64 parts, and exact 192-bar/64-part valid control. Full repository tests and Android build of this commit are not yet confirmed. #4 95.6 → 95.8 (+0.2 pp preliminary), total 95.90%.
- Original model card (https://huggingface.co/haster/Fermata-0.2B-v1/blob/main/README.md) describes CONTINUE but does not provide the exact instruction syntax or 16-bin velocity mapping; no invented grammar or calibration. #14 99.8% unchanged: independent original paired evidence and exact authorized distribution remain unavailable; linked BSD-3-Clause not permitted. No change to model, license allowlist, generationReady=false, LIVE, require_music_bundle=false, SkyTNT or completed directions. #2/#3 deferred under §13. Manual acceptance excluded from programming backlog.


---

## 103. Актуальная точка: неизменяемый контекст для декодирования без повторного разбора

- Previous main 17b1058: [APK 47033553293](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47033553293) and [Fermata 47033553201](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47033553201) completed success. APK job 144004042612 confirms typecheck/tests, offline output, built APK verification, publication contract and diagnostic APK publication succeeded. Reviewed music AAB was not built.
- src/lib/sw/fermata-compatible-timeline.ts mints an immutable FermataContextReceipt from the original context and validated header. Private WeakSet identity prevents a fabricated structurally similar receipt entering the optimized path; raw snapshot, notes and timing remain immutable. No persistent strong-reference cache. The complete collector supplies this exact receipt to the admission callback. prepareFermataCompleteScoresFromReceipt uses the existing partition algorithm on the same parsed timeline; old raw-input wrapper remains supported. Native session's optional decodeValidatedContext path avoids redundant raw/bar/note parsing and preserves the final verifyFermataDecodedParts check of every note against the original timeline/calibration. Existing custom decoder fallback unchanged. Compatible decoder remains diagnosticOnly; host saved-long diagnostic now exercises this path. Targeted Vitest covers the original 570-note/114s fixture, snapshot independence, fabricated receipt rejection, incomplete EOS rejection and exact score equivalence. New full CI and actual runtime results not yet confirmed.
- Considered retaining MNN weights across JNI calls. Pinned upstream Llm::reset and generate_init reset context, but safe model retention across cancellation, thermal/memory changes and ownership lifetimes was not established; no persistent native weight cache added. Do not claim native loading optimization. This package only removes repeated musical parsing, with no changes to actual notes or generation.
- #4 95.8 → 96.0 (+0.2 pp preliminary); total 95.91%. #14 99.8% unchanged: original calibration, exact reviewed distribution evidence, BSD-3-Clause authorization or proven exclusion still outstanding. No new license authorization, no model or LIVE/generationReady/require_music_bundle activation. #2/#3 remain deferred under §13; completed ten directions and SkyTNT unchanged. Inaccessible manual checks excluded.


---

## 104. Актуальная точка: передача подготовленного MIDI в Sonivox

- Previous main 87ed20a: [APK 47034601999](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47034601999) failed at Python test_native_music_operations_cancel_when_bound_audio_session_ends, job 144007531461, because the previous static assertion counted two complete-context admission branches while there are now three. TypeScript reached Python tests. The assertion now covers all three branches and explicitly verifies the new receipt path and final original-note integrity gate. Existing session ownership/cancellation assertions retained. [Fermata 47034602021](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47034602021) was still in progress when checked.
- New src/lib/sw/fermata-prepared-midi.ts validates each score and serializes genuine MIDI before adaptive queue admission. The immutable validator-created score identity is the key of a private weak map holding its base64 representation; an admitted score consumes its exact prepared string once at the existing native beginScore boundary. No strong retention of discarded compositions or caller-provided bytes. Copies and standalone callers follow the same original full serializer, not the prepared cache. Rejects files over the existing Android 1,000,000-byte bound before queue admission. Native renderMidi still checks actual MIDI policy, package licensing, audio-session ownership, PCM length and cancellation; no changes to musical content, synth, general playback or readiness flags. Existing atomic batch and instrument-plan checks retained. Added focused Vitest for byte-exact handoff, one-time reuse, original input mutation, and rejection of copied invalid scores.
- #4 96.0 → 96.2 (+0.2 pp preliminary) for the implemented handoff and earlier native size admission. #14 99.8% unchanged. Full new CI not confirmed; no local execution claim. Original calibration, exact reviewed music bundle and BSD-3-Clause authorization or proven exclusion still block production. No new licenses or activation. #2/#3 deferred per §13, ten completed directions and SkyTNT unchanged. Manual device acceptance outside programming backlog.


---

## 105. Актуальная точка: проверка оригинального вывода внутри MNN inference

- Previous main b491f84: [APK 47035221654](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47035221654) completed success. Job 144009601595 confirms TypeScript/important tests, offline web verification, APK verification, publication contract and diagnostic APK publication success. This is not reviewed music packaging.
- Native SoundWorldFermataPromptPolicy now shares a stateful PrefixState between supplied-prefix admission and GeneratedOutputGuard. The latter uses the original verified 9507-ID vocabulary and carries meter, declared track, note-field position and EOS state across incremental batches. JNI calls accept(int[]) on the same worker for each actual new batch of at most 16 IDs before requesting another MNN batch. Illegal tracks, positions, note fields, premature EOS, unknown IDs and post-EOS output fail closed; no sample rewriting, synthetic EOS, note deletion or extra inference retry. The existing first-BAR short rejection and TS bounded retry remain unchanged. Original full-context and calibration verification remain mandatory.
- Renamed the JNI entry point to generateMnnIdsGuarded in Java, C++, export map and exact ABI assertion in the Fermata workflow. This prevents a mismatched older native library from silently accepting the new Java call without executing the guard. Native source hash changes invalidate the existing hash-keyed runtime cache. No changes to upstream model/runtime source or packaging admission.
- Local Java compilation and execution of exact source/test blobs 7aa3c4138892ca1e3990b9163ed5eaea95edeee6 and c57713a968d9632e46f424f1adb10d0f6342eb30 passed after correcting a duplicate test variable. Existing prefix controls and new valid split-batch, resumed note, meter, premature EOS, unknown/undeclared token and post-EOS cases passed. This is not Android JNI compilation or actual guarded MNN inference. New full CI not confirmed.
- #4 96.2 → 96.5 (+0.3 pp preliminary) for early native output rejection, not a measured inference speed increase. #14 remains 99.8% BLOCKED: BSD-3-Clause authorization or proven exclusion, independent original 16-bin calibration, and full reviewed package still outstanding. No model substitution, new license, LIVE/generationReady/require_music_bundle activation or independent Android directions work. Ten completed directions and SkyTNT untouched; manual device acceptance excluded.


---

## 106. Актуальная точка: импорт числовых оригинальных токенов и исключение повторных источников

- Main base 6137bd0: [APK №167](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47036303108) and [Fermata №73](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47036303103) both completed success according to GitHub Actions run metadata. No reviewed music distribution or actual guarded Android inference claimed.
- №4: scripts/fermata-reference-receipt.ts now accepts a header and numeric-only original output IDs, reverses only the externally hash-verified original dictionary, rejects duplicate inverse IDs, unknown IDs, overlong contexts and inconsistent supplied strings. Records idSource=supplied-ids-decoded, preserves both previous formats. The paired MIDI CLI (scripts/fermata-velocity-pairs.ts) now rejects duplicate normalized header/body contexts despite JSON reformatting and duplicate MIDI digests across different receipts. Raw source SHA256 and independent review remain mandatory. No new model, default calibration, invented notes or runtime dependency. New targeted Vitest controls in src/test/fermata-reference-midi.test.ts.
- №14: duplicate MIDI digests are independently rejected in the Python bundle assembly/final package validation, Node staging and native Android review inspection (scripts/assemble_reviewed_music_bundle.py, scripts/fermata-velocity-review.mjs, native/android/SoundWorldFermataPlugin.java). Existing report format and independent provenance/approval requirements retained; added Python regression for same MIDI with different receipt hash. Canonical context deduplication applies in the importer; independent reviewer still establishes source authenticity. No new license authorization or complete independent original mapping; #14 remains 99.8% BLOCKED.
- Local isolated TypeScript strict compilation of the new receipt module against the original header constructor and 10 targeted Node assertions passed (numeric input, unknown/ambiguous IDs, mismatched supplied strings, duplicate contexts/MIDI, independent source, empty/oversized context). Not a full repository test run. New CI pending. #4 96.5 → 96.6 (+0.1 pp preliminary) only for added import functionality, not for confirmed original calibration. Overall 95.96%. No progress credited for duplicate checks alone.
- Real release blockers remain: actual independently sourced paired original MIDI/token evidence or authoritative original 16-bin calibration; explicit BSD-3-Clause authorization for confirmed linked MNN components or safe proven exclusion; complete independently reviewed exact distribution and real offline production path. No repeated general audit or guessed calibration. generationReady=false, LIVE off, require_music_bundle=false. Android #2/#3 remain deferred under AGENTS2 §13; all ten completed directions and SkyTNT untouched. Manual phone/emulator/PC acceptance is outside programming backlog.


---

## 107. Актуальная точка: единая передача оригинальных токенов MNN в декодер

- Base 9209d2e: GitHub Actions [APK №168](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47037345387) and [Fermata №74](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47037345425) completed success. These are not a reviewed production music package or phone inference evidence.
- #4: Native generation now returns both original numeric IDs and corresponding token strings from the same already verified cachedTokensById used by GeneratedOutputGuard, while the operation still owns the model. No new sampling, vocabulary, altered musical event or simulated result. The same operation ID, cancellation, session ownership, deadline and output length guards remain. The TypeScript adapter uses readNativeFermataGenerationReceipt to validate matching arrays, bounded actual IDs, nonempty strings, consistent one-to-one mapping within a reply and immutable snapshot. The second asynchronous decodeTokens bridge invocation is removed from the generation path; the standalone decoder API remains for other callers. The existing first-BAR retry and original-context admission remain unchanged. An older/incomplete response without token strings fails closed; no fake fallback. No measured speed claim.
- Updated command-routing and failure regression tests for the same-operation receipt, plus targeted Python native contract assertions. Exact new pure TypeScript helper compiled locally with strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes and noPropertyAccessFromIndexSignature; 14 Node assertions passed (source git blob 26e4d20ac281ab19695d9bff5662e59f4ea047c4). Full repository CI and Android JNI/device inference for this commit are not confirmed yet. #4 96.6 → 96.8 (+0.2 pp preliminary engineering estimate) for the implemented handoff; total 95.97%.
- #14 99.8% remains blocked: no new BSD-3-Clause authorization or safe proven exclusion, no independent original 16-bin calibration, no full reviewed offline distribution. No approval invented, no changes to license allowlist, model, generationReady=false, LIVE off, require_music_bundle=false. #2/#3 remain deferred under AGENTS2 §13 until #14 and #4 complete; all ten finished directions and SkyTNT untouched. Manual phone/emulator/PC acceptance remains outside programming backlog. Next: actual independent original calibration evidence and authorization/exclusion of confirmed linked BSD component, then exact reviewed package and complete real offline path; do not substitute repeated routine audits for these blockers.


---

## 108. Актуальная точка: изолированный кандидат MNN без регистрации обработки изображений

- Base 8319353: [APK №169](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47040543206) failed in Python test_preparation_and_generation_cancel_and_receipts_are_scoped (job 144027494846): 123 Python tests, one failure, outdated literal assertion counted two operationId comparisons in the adapter, whereas the previous real change moved the generation comparison into fermata-generation-receipt.ts. Replaced it with explicit assertions for preparation comparison, new receipt comparison and actual call site. Native scope/cancel guards unchanged. No progress credited for test repair.
- #14/#4: actual pinned MNN CPUOPRegister.cpp unconditionally references CPUImageProcessCreator even with optional OpenCV and LLM_OMNI off; CPUImageProcess.hpp depends on Matrix and ImageProcessUtils. The pinned CPU CMake glob includes CPUImageProcess.cpp, and root CMake unconditionally links MNNCV. Added a separate developer-only CMake target in scripts/fermata-mnn-text-only. It derives a registration source in the candidate build directory by removing exactly the two original image-registration lines (fails if upstream layout differs), removes that operator translation unit and MNNCV object target from candidate sources, and forbids undefined symbols. Original upstream files, normal Android bridge, model weights, CPU math functions, regular runtime and APK workflow untouched. CommonOptFunction still references ImageProcessFunction and can include Matrix/Rect headers; no claim of complete BSD exclusion.
- New separate diagnostic workflow builds the real ARM64 candidate with the same pinned MNN 3.6.1, NDK, Android 31 and JNI ABI. No candidate cache, publication, APK staging or production use. New scripts/fermata_text_only_evidence.py records actual compiler paths and lld map/extraction evidence bound to the candidate hash, fails if identified CV archive members remain, and explicitly retains licenseApproved=false, productionApproved=false and realInferenceVerified=false. Remaining BSD compiler inputs reported separately; absence of a linked object is not proof of absent inline code. No policy relaxation or unsupported inference claim.
- Local isolated CMake configure/build with synthetic targets exercised exact exclusion module (blob 2624f635ebbb789329d62437c98dcd6cf4e47818): normal registration/other function remained linked, CV and image-registration symbols absent. This proves only the target-filter mechanism, not real MNN compilation or inference. New full CI pending. #14 remains 99.8%, #4 remains 96.8%, overall 95.97%: no readiness increase until the candidate actually builds and evidence is reviewed. If candidate fails, do not switch to it or hide undefined references. Next: actual candidate link results, remaining header contribution analysis, real original model inference comparison; independent original 16-bin velocity calibration and exact reviewed bundle still mandatory. No authorization inferred, generationReady=false, LIVE off, require_music_bundle=false; #2/#3 deferred under §13, ten finished directions and SkyTNT untouched. Manual device/PC acceptance outside programming backlog.


---

## 109. Актуальная точка: исключение оставшихся BSD-заголовков из изолированного MNN

- Base f9656e9: [APK №170](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47042034216) completed success. [Text-only ARM64 candidate №1](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47042034215), job 144032506743, completed success: actual ARM64 library 92,376,640 bytes, SHA256 81feb3a75a6bf6e56add7ef99841537173e256fd8da7b57f86520b9e1e2b6fa4; 511 actual compiler inputs, no matching CV archive contributions or extractions, remaining known BSD compiler inputs include/MNN/Matrix.h and include/MNN/Rect.h only. This is confirmed partial exclusion, not license approval or inference evidence.
- #14/#4: traced remaining header inclusion to CommonOptFunction.h direct Rect.h include and CommonOptFunction.cpp ImageProcessFunction.hpp -> ImageProcess.hpp -> Matrix.h. Added scripts/fermata_text_only_source.py for the isolated disposable upstream checkout only: requires exact original revision and two original Git blobs, derives two narrowly scoped modified files, forward declares Point only (no BSD implementation), preserves internal dispatch layout and initializes all 13 unused image pointers to nullptr; removes exactly ten image dispatch assignments and image-function include. CMake excludes ImageProcessFunction.cpp as well as the previously excluded image operator and CV target. No changed model, numeric kernels, bridge ABI, production MNN build, APK staging or license policy. The ordinary capture/approval path still rejects modified upstream sources. Candidate evidence independently checks exact allowed changes against original Git blobs and byte hashes, records them, and rejects any known BSD compiler input or matched CV archive member. No claim of absence until actual ARM64 candidate compiles. No stub image operation or hidden unresolved reference.
- Local exact source preparer (Git blob c17ff77b16b97739d95d3be97697bef78c9b4512) passed five targeted assertion groups for header/source transformation, preservation of math assignment, rejection of unexpected layouts and C++17 compile/run with representative dispatch declarations. This is a synthetic isolated test, not upstream ARM64 compilation. Full new candidate build pending. #14 remains 99.8%, #4 remains 96.8%, total 95.97%; actual partial archive exclusion confirmed but complete exclusion and inference are not yet proven, so no readiness increment. Next: obtain real new candidate output, resolve any remaining dependencies without bypassing checks, then real original model inference comparison and full independent distribution review. Independent original 16-bin velocity calibration still required. No new license authorization, generationReady=false, LIVE off, require_music_bundle=false. Android #2/#3 deferred under §13, ten completed directions and SkyTNT untouched. Manual device/PC acceptance outside programming backlog.


---

## 110. Актуальная точка: сравнение настоящего inference исходного и облегчённого MNN

- Base ece6009: [APK №171](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47043188804) and [ARM64 text-only candidate №2](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47043188799) were both still in progress at initial check. No new ARM64 exclusion or APK success claimed. Last confirmed APK №170 and candidate №1 remain successful.
- #14/#4: implemented a developer-only native C++ MNN inference comparison, separate from the Android APK and ARM64 candidate workflow. Both executables build from the same pinned MNN revision, with identical portable Linux CPU settings (SSE disabled for both), actual converted INT8 weights and original 9507-ID vocabulary. Candidate applies the existing exact source preparer and exclusion module; baseline remains untouched. Four fixed real original contexts derived from two saved run43 receipts: two headers and their exact 64-token continuations. Verifies conversion hashes and original IDs before native inference. Each executable generates genuine greedy output in up to three 16-ID batches, resets between contexts, requires actual progress and correct status, preserves complete original prefix and output order. Exact equality of the four output arrays required, with at least 64 actual output IDs in total. No new sampling mode in the app, fabricated tokens, candidate deployment, APK staging, or device/emulator dependency. Host comparison does not prove ARM64 kernel equivalence or full production musical grammar.
- New workflow restores the existing hash-keyed conversion cache read-only; missing cache fails explicitly rather than creating alternative weights or silently skipping. Records conversion, prompt, executable and actual output hashes. Local six targeted comparator checks passed on exact helper blob 9b229bba743bc3c378cfabb017ed882118a2d7c7 (matching and malformed/different synthetic receipt rejection, not actual inference). New native compilation and inference comparison are not confirmed yet. No readiness increase for verification infrastructure: #14 99.8%, #4 96.8%, overall 95.97%.
- Next: actual ARM64 candidate №2 result and exact known-BSD exclusion evidence; actual new host comparison; independent review of modified-source distribution and full exact bundle. Independent original 16-bin velocity calibration remains required. No permission for BSD inferred; normal source and package gate untouched; generationReady=false, LIVE off, require_music_bundle=false. Android #2/#3 remain deferred under AGENTS2 §13; all ten completed directions and SkyTNT unchanged. Inaccessible manual phone/emulator/PC acceptance not in programming backlog.


---

## 111. Актуальная точка: исключение image API из MNN Express и сравнение настоящего вывода

- During current cycle the previously running [APK №171](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47043188804) completed success. [ARM64 candidate №2](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47043188799), job 144036400288, compiled and linked an actual ARM64 library (92,247,984 bytes, SHA256 315ba74b375602fc9416b83cf9e0f7676e22d80633b8c6cea21b5bebf00706a7), with 509 upstream compiler inputs and no named CV archive contributions or extractions. However the mandatory evidence gate failed because Matrix.h and Rect.h remained actual compiler inputs. Do not report candidate №2 as successful or BSD removed.
- Traced another concrete pinned include path: include/MNN/expr/NeuralNetWorkOp.hpp (original blob 8932f9e392afd8fdd5176ead0230ed80f56f4a6a) imports ImageProcess.hpp for _ImageProcess factory declaration, whose implementation in express/NeuralNetWorkOp.cpp (original blob bbb018fd32243c33a1097a00d60fc3400adc4df6) constructs image-only operations and accesses Matrix. Extended the isolated source preparer to require and verify these exact two original blobs, remove only that declaration/include and the image factory body, and preserve neighboring tensor/transformer operators. Four exact changed files in disposable upstream checkout are now verified; normal upstream source and package admission unchanged. No image replacement or fake operation. Candidate evidence now reports the actual compiler translation units using any remaining known BSD input, so another failure is actionable instead of a repeated inventory. Host comparison is triggered by changes to the candidate source preparer and exclusion module, ensuring it uses the new candidate rather than treating an earlier comparison as proof.
- Previous new host comparison and APK №172 were in progress when observed; new ARM64 and host builds pending. No additional local compile or full inference claim for this follow-up patch. #14 99.8%, #4 96.8%, overall 95.97%; no increase while actual exclusion and equivalent inference remain unconfirmed. Independent original 16-bin calibration and reviewed exact distribution still required. Keep license policy unchanged, generationReady=false, LIVE off, require_music_bundle=false, #2/#3 deferred under §13, ten completed directions and SkyTNT untouched. No inaccessible phone/emulator/PC work as programming backlog.


---

## 112. Актуальная точка: единый лимит времени оригинальной композиции Fermata

- Base e139ec4: [APK №173](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47044156374), [ARM64 text-only candidate №3](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47044156232) and [native host inference comparison №2](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47044156439) remained in progress when read at start of cycle; no new BSD exclusion or real inference result claimed. Last known confirmed APK №171.
- #4: implemented one monotonic composition deadline from AdaptiveMidiSource through LicensedLocalMidiGenerator and runNativeFermataSession into generateNativeFermataTokens. The exact budget survives all continuations and fresh candidate retries, including header encoding before inference; each JNI request still receives at most the existing 110000 ms ceiling and never more than the remaining composition budget. Expired calls reject before expensive native work; a delayed JS timer cannot admit a late generated result or prepared MIDI batch. Existing abort, native operation ownership, settings revision, score gate, model and authentic token handling unchanged. Standalone adapter retains its existing independent native ceiling. No fake audio, production activation or new dependency.
- Local strict TypeScript compilation of exact new pure deadline module (Git blob 4e96e4bdc21188cfb99974880ff5311eb34dcab2) and 13 Node assertions passed. Added targeted bridge and adaptive-source regressions for continuation budget, encoding expiry and late receipt, updated existing native contract test to match preserved ceiling. New integration CI pending; no full build or performance measurement claim. #4 96.8 → 96.9 (+0.1 pp preliminary engineering estimate) for actual bounded continuation functionality, overall 95.98%. #14 remains 99.8%; independent original 16-bin calibration, actual complete BSD exclusion, equivalent inference and reviewed exact offline distribution still needed. No permission for BSD inferred. generationReady=false, LIVE off, require_music_bundle=false; Android #2/#3 deferred under §13, ten completed directions and SkyTNT untouched. Manual phone/emulator/PC acceptance not in programming backlog.


---

## 113. Актуальная точка: исправление двух CI-блокеров и точный инвентарь облегчённого MNN

- Confirmed earlier results: [APK №173](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47044156374) success. [ARM64 candidate №3](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47044156232), job 144039654622, success: 506 actual upstream compiler inputs, none of the five known BSD paths, no matched CV archive contributions/extractions, library 92,238,872 bytes, SHA256 8110cc24b8016ba1f637e6701aa27d8f742613c51d8f08978dcc6edcfb85b182. This proves exclusion of those known paths for that exact candidate, not full license approval.
- Base efd6fe8: [APK №174](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47044752734), job 144041638130, failed two stale Python source-contract assertions after compositionDeadline was appended to the existing native audioSessionId/prepared-model call. Corrected both assertions to require the actual full argument list, preserving the tested safety requirements. [Host comparison №2](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47044156439), job 144039655547, compiled and ran the baseline; candidate compilation failed in dflash.cpp because removal of the transitive image header removed declarations of std::isnan/std::isinf. Added explicit C++ standard cmath include via source-specific CMake compile options for that translation unit in both Linux host builds. Actual ARM64 candidate and upstream source transformations unchanged. Local synthetic CMake two-directory target compile succeeded with the same TARGET_DIRECTORY source-specific option, confirming the mechanism only. No actual candidate inference claim.
- #14: extended isolated candidate evidence to generate a distinct UNAPPROVED distribution-review inventory of actual compiler files with SHA256 and source-declaration clues, derived registration source with original/modified hashes and exact two-line deletion, actual linker data, pinned third-party inputs, and original upstream and NDK notice/archive hashes. Existing pinned inventory gates reused; different dependencies or remaining flagged files fail, not approved automatically. Records exact output bytes in separate review format, printed in diagnostic job logs without uploading binary or consuming artifact quota. Ordinary production evidence and bundle acceptance remain unchanged; no modified source may masquerade as original unmodified upstream. New ARM64 inventory capture and host comparison must finish; no new full checks claimed. #14 remains 99.8%, #4 remains 96.9% (previous preliminary estimate), total 95.98%; no readiness increase for fixing tests/build and preparing review. Original 16-bin calibration still lacks independent source evidence; complete independent exact distribution review and real inference/PCM remain mandatory. generationReady=false, LIVE off, require_music_bundle=false, license allowlist unchanged. #2/#3 deferred under §13; ten finished directions and SkyTNT untouched. No inaccessible device/emulator acceptance counted as programming work.


---

## 114. Актуальная точка: остановка проверки нативной библиотеки при истечении времени генерации

- Base 7b4df8c: [APK №175](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47045616192) completed success; [ARM64 review №4](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47045616224) and [host comparison №3](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47045616151) still in progress when observed. Do not restart unchanged diagnostics.
- #4: integrated monotonic generation expiry into actual installed MNN library verification, including the extracted file and each APK/split library stream. New dependency-free Java SoundWorldNativeLibraryIntegrity checks cancellation/interrupt/expiry before and after each bounded read and before success, rejects zero-progress streams, preserves exact SHA256 and size check and 900MB upper bound. Queue-expired generation exits before private model validation, verification must finish before System.loadLibrary, and the same original deadline remains for JNI and receipt. Distinct timeout rejection; synth still enforces exact integrity and cancellation without imposing a new time limit. No cache trust expansion, fake audio, package approval or new dependency. Both Android workflow copy/test paths updated.
- Local javac and execution of eight integrity scenarios passed for exact helper/test blobs 9bd62648fbb45a65daa6e809f126432dc1544f97 and a469782ea73ac41ef8d8808242ae2e139bbc2848 (valid digest, short/oversized/altered bytes, expiry before and during read, cancellation during read, zero progress). Android integration build pending; no measured speed claim or guarantee that blocking OS reads can be interrupted mid-call. #4 96.9 → 97.0 (+0.1 pp preliminary engineering estimate) for bounded real native work; total 95.99%. #14 remains 99.8%. Known BSD exclusion established in candidate №3, full candidate distribution review, original 16-bin calibration and actual equivalent inference/PCM remain required. generationReady=false, LIVE off, require_music_bundle=false, unchanged license allowlist. #2/#3 deferred under §13, ten completed directions and SkyTNT untouched. Manual device acceptance outside programming backlog.


---

## 115. Актуальная точка: точный совместный комплект облегчённого Fermata и Sonivox для рассмотрения

- Confirmed [ARM64 text-only review №4](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47045616224/job/144044519461): 506 actual MNN inputs, all five known BSD paths absent; no matched CV archive members, exact ARM64 library SHA256 8110cc24b8016ba1f637e6701aa27d8f742613c51d8f08978dcc6edcfb85b182, UNAPPROVED review SHA256 21e9e3bad5864c542341945e22e20518c3ead00f64d163a271f9a2f84a69907e. Pinned RapidJSON/other third-party and NDK checks passed. [Host comparison №3](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47045616151/job/144044519521) completed success: four real original contexts, all 192 generated IDs match exactly; output SHA256 5ae2d0f85ef4d7f0b46c981e115ae334a9eedb850e76b70c233c6c83ab8ed117; same four changed source hashes as ARM64 review. Conversion SHA256 b89eea5f2eb70b3524fedc7450c7bf6f9c7c1eacfbc03ec21e571ae93901a17c. Portable Linux greedy scope only, not Android inference, full composition or release approval. APK №175 success; №176 still in progress at start.
- #14/#4: implemented distinct combined UNAPPROVED text-only music inventory using the actual fresh ARM64 binary/receipt, pinned original INT8 conversion and verified Sonivox library + embedded bank evidence. Existing inventory construction is shared, ordinary production build_candidate still requires ordinary native evidence. Combined diagnostic independently binds the same ARM64 library hash, conversion manifest, exact four modified upstream source hashes and derived registration identity to the confirmed host comparison, preserves native notice/archive evidence and includes it in the existing build fingerprint. Changed model/runtime/transformations or falsely approved receipts fail. The isolated ARM64 workflow restores the already existing caches read-only, generates both inventories from actual bytes in one build and prints the combined inventory, without staging, publishing or saving an unapproved native binary. No change to allowed licenses, existing assembler or package activation; no self-approval. Four targeted regression test methods added; actual new workflow pending, local execution not claimed. #14 remains 99.8%, #4 remains 97.0%, overall 95.99%: do not increase merely for verified prior work or unapproved inventory preparation. Independent original velocity evidence and exact distribution review still needed, as does genuine Android music inference/PCM. generationReady=false, LIVE off, require_music_bundle=false. #2/#3 deferred under §13, ten completed directions and SkyTNT untouched. Inaccessible manual device tests outside programming backlog.


---

## 116. Актуальная точка: единый срок завершения декодирования Fermata

- Base 05620bb: [APK №177](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47047255503) completed success. [Text-only licensing candidate №5](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47047255433) restored both exact caches, passed its focused inventory contract and installed the SDK/NDK; actual native build was still running when observed. Fermata conversion №76 in progress. Do not restart unchanged workflows.
- #4: propagated the same existing monotonic composition deadline through all three native decoder paths into the complete context collector and score admission. Checks occur before prefix preparation, before and after inference, after parsing the immutable receipt, before decoder admission, after admission, and before a fresh retry. A late callback cannot spend more decoder work or return an admitted result just because a WebView abort timer is delayed. Cancellation and original 20-second retry restriction preserved; diagnostics without an explicit deadline remain compatible. No changed model, grammar, audio, license policy or production activation. Four focused Vitest control-flow regressions added (expired before inference, late callback, late decoder, timely admission); local full execution not claimed; new CI required. #4 remains 97.0%, #14 99.8%, overall 95.99%: no double credit for extending the existing deadline protection pending integration results. Independent original 16-bin calibration, full exact distribution review and actual production music inference/PCM remain necessary. generationReady=false, LIVE off, require_music_bundle=false. #2/#3 deferred under §13, ten completed directions and SkyTNT untouched; manual phone/emulator/PC acceptance excluded from programming backlog.


---

## 117. Актуальная точка: отдельный путь сборки облегчённого MNN

- Base b5830ff: [APK №178](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47047983500) completed success; [Text-only licensing candidate №5](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47047255433) and [Fermata conversion №76](https://github.com/BauRP/pixel-perfect-replica/actions/runs/47047255453) completed success, confirming actual combined candidate and original model build. Conversion №77 was still in progress when checked. No repeat of unchanged diagnostics.
- #14: implemented the previously missing explicit assembly route for the exact modified text-only MNN (new --text-only-receipt, mutually exclusive with ordinary evidence). Before any runtime asset is copied it requires the existing global clearance AND independent variant-specific policy binding to the reviewed build fingerprint, exact pinned ARM64 library, exact modification notice hash and size; then reconstructs the actual combined inventory and checks all existing review, notice, calibration and copied-byte gates. Both Node staging and final APK/AAB verification enforce the same variant clearance; removing the variant label cannot admit the known modified binary. Added deterministic modification attribution export from the verified unapproved inventory, describing four source changes and derived registration, without inventing approval or replacing original notices. The policy file, license allowlist, caches, selected runtime and production workflows are unchanged. No text-only release or production activation. Two targeted regression methods added; new CI required, local full execution not claimed. #14 99.8 → 99.9% (+0.1 pp preliminary engineering estimate) for the actual newly implemented conditional distribution assembly path, not for repeated checks or independent approval. #4 remains 97.0%, overall 95.99% rounded (unrounded +0.007142857 pp). Independent exact distribution clearance, original 16-bin velocity evidence and genuine production inference/PCM still required; generationReady=false, LIVE off, require_music_bundle=false. #2/#3 deferred under §13; ten completed directions and SkyTNT untouched; unavailable manual device checks outside programming backlog.


---

## 118. Актуальная точка: подключение облегчённого MNN к сборке и прерывание декодера

- Base 659b2ef: APK №179, conversion №78 and text-only candidate №6 were still running when checked. No duplicate manual reruns. Last confirmed APK №178 success, combined text-only candidate №5 and conversion №76 success.
- #14: connected the actual conditional reviewed Android build to the text-only assembly route. Explicit reviewed dispatch first requires preflight, global license clearance, exact variant clearance and original velocity review; only then does it restore assets and select ordinary MNN or rebuild the exact text-only binary and receipt. Both diagnostic and reviewed path use the same isolated pinned SDK/NDK/MNN build script in identical runner directories, without changing the Android host SDK environment, caching unapproved binaries, changing allowed licenses or publishing reviewed APK/AAB. No fallback from an unknown variant. Ordinary pushes remain diagnostic. Policy remains BLOCKED; this is implementation of the missing build connection, not clearance or a release. #14 stays 99.9% (no additional credit for CI wiring).
- #4: implemented interruption of the actual synchronous compatible REMI+ partition search using the existing original composition deadline and abort signal, propagated through validated-receipt and raw sequence decoder paths. Checks stop scanning notes/boundaries, backtracking, and further projection/voice allocation when budget is exhausted, including rejection before independent verification of a late decoder result. The same original notes, partition algorithm, 60–120s bounds, max 64 parts, and diagnostic-only policy are preserved. Added three targeted Vitest cases (expired before projection, expiry during real projection, real 570-note receipt and cancellation) and a workflow contract test. New CI pending; local full tests not claimed. #4 97.0 → 97.1% (+0.1 pp preliminary engineering estimate) for actual interruption inside the decoder, not duplicate credit for outer collection deadline. Overall 96.00% (+0.007142857 pp unrounded). Independent exact distribution clearance, original 16-bin velocity evidence and genuine production inference/PCM remain mandatory. generationReady=false, LIVE off, require_music_bundle=false; #2/#3 deferred under §13, ten completed directions and SkyTNT unchanged. Manual phone/emulator/PC acceptance outside programming backlog.


---

## 119. Актуальная точка: точная передача лицензионных материалов

- Base e3894b6: APK №180 failed in the Python native bridge contract: its exact-source assertion expected the obsolete pre-budget decoder expression (125 Python tests, 1 failure; TypeScript and Gradle not reached). Last confirmed successful APK №179. Corrected the assertion to require the original composition budget and ordered expiry check before independent score verification on both decoder paths, retaining cancellation and calibration contracts.
- #14: added real export of exact original model/MNN/Sonivox/NDK notices, modification attribution, native receipts and linker evidence from the isolated text-only build. Copies only review materials, no runtime binary/weights, no approved manifest. Shared original notices must match byte-for-byte; incomplete or conflicting evidence cannot leave a partial output. The conditional reviewed APK/AAB assembly can now consume these original notice bytes from the same runner after existing global, variant-specific and velocity clearances and full reconstructed evidence verification. The independently reviewed manifest still determines exact size/hash/attribution/authorized license; additional notices stay with the reviewer. Existing ordinary route unchanged. Added synthetic file-handoff regression covering deduplication, tampering, conflict and atomic failure. The policy remains BLOCKED; no self-approval, no public review artifact, no generation activation. #14 remains 99.9%, #4 remains 97.1%, overall 96.00%; no duplicate progress for evidence packaging or fixing a stale regression assertion. New CI required; full local execution not claimed. Independent exact distribution clearance, original 16-bin evidence and genuine production inference/PCM remain required; generationReady=false, LIVE off, require_music_bundle=false; #2/#3 deferred per §13, ten completed directions untouched and SkyTNT remains reserve. Manual phone/emulator/PC acceptance not in programming backlog.


---

## 120. Актуальная точка: универсальное преобразование оригинального вывода Fermata в PCM

- Base b93d9ad: APK №181 and text-only candidate №8 were still running when observed; conversion №80 original-tokenizer, convert and android-synth jobs passed, android-runtime pending. Last confirmed APK №179 success; №180 failed its stale Python assertion, fixed in b93d9ad. No manual duplicate run.
- #4: implemented a general complete-original-receipt rendering path instead of a hard-coded sample-specific command. The reusable immutable receipt-to-MIDI materializer shares the exact existing complete-context decoder and composition budget; no second parse, fake EOS or suffix loss. New developer command accepts the pinned 9507-entry vocabulary, any complete original header/ID/token receipt and an explicitly supplied 16-value calibration array, independently checks the entire partition and instrument plan, emits each real MIDI part, invokes the existing Sonivox host executable for every part and streams actual PCM in order into one bounded-memory 48kHz stereo s16le file. Exact part ranges, MIDI/PCM hashes, total frame count and source/calibration digests are retained; an error removes temporary output rather than exposing a partial composition. No production default calibration, source authorship or Android/license approval is inferred. Existing native runtime and licensed build gate unchanged. One targeted regression uses the actual 570-note run39 receipt; the existing host workflow now exercises the generic route instead of duplicating the old hard-coded run39 rendering. New CI pending; full local execution not claimed. #4 97.1 → 97.2% (+0.1 pp preliminary engineering estimate) for the reusable actual original-receipt-to-PCM path, not for repeat checks. #14 remains 99.9%; overall 96.01% rounded (+0.007142857 pp unrounded). Independent original velocity calibration and exact distribution clearance are still absent; true production inference/PCM not yet proven, generationReady=false, LIVE off, require_music_bundle=false. #2/#3 deferred under §13; ten completed directions and SkyTNT untouched. Manual phone/emulator/PC acceptance not in programming backlog.


---

## 121. Актуальная точка: ускоренная параллельная разработка (решение пользователя 2026-12-03)

Этот раздел заменяет рабочую очередность ARCHITECTURE.md §68, прежние ссылки на неё (включая §72 и последующие исторические записи) и ограничение о заморозке №2/№3. Исторические результаты не переписываются. Нормативный порядок — AGENTS2.md §13 (13.1–13.5), текущий план и числа — последняя запись PROGRESS.md. Сохраняются §62, §11–12 AGENTS2.md и все обязательные технические, лицензионные и защитные условия.

### Рабочие потоки и архитектурные зависимости

- Независимые рабочие потоки: №3 Android 12–17 (25% ресурса), №4 Fermata/MNN (25%), №2 APK/AAB и CI (10%), №14 приватность/лицензии (10%), №15 автономная и адаптивная генерация (10%); 10% исправление ошибок, 10% необходимые проверки. Это гибкое распределение 80/20 на этапе 1, а не готовность. Завершённую или временно блокированную долю передавать доступной работе; критические дефекты выше бюджета. Параллельность не требует новых веток или фоновых обещаний.
- Музыкальный путь неизменен: оригинальная закреплённая Fermata INT8 + точный словарь → MNN → оригинальные ID/REMI+ → собственный проверенный декодер → MIDI → Sonivox с точным звуковым банком → действующий PCM/audio sink. Обязательны подлинная калибровка 16 bins, реальные исходные ноты/темп/размер/партии/жанры, естественный EOS и 60–120-секундные части. Не вводить новые модели, не менять формат, не создавать фиктивный результат. Приоритет сквозной законченной функции и устранения текущего подтверждённого JSON-блокера, а не дополнительные слои диагностики.
- Лицензионный путь: точные исходные и линковочные квитанции/хеши, оригинальные уведомления, точная проверка варианта обычного или облегчённого MNN, источника модели, токенизатора, Sonivox/банка, NDK и фактического комплекта → независимый допуск → сборка только допущенных материалов → проверка реальных байтов APK/AAB. Подтверждённое исключение известных BSD-входов в изолированном кандидате не равно разрешению поставки. Список Apache-2.0, MIT, Apache-2.0 WITH LLVM-exception неизменен; политика BLOCKED, generationReady=false, LIVE off, require_music_bundle=false до предусмотренного подтверждения. Никакого автоматического одобрения, ослабления проверок, недопущенного кеширования или публикации.
- Android-путь №3 API 31–37 и №2 упаковка/сборка независимы в тех частях, которым не требуется принятый музыкальный пакет. Их реализация разрешена сейчас, полная музыкальная интеграция и релиз требуют выполнения всех зависимостей. Сохранять ARM64, существующие версии и контракты, не переделывать десять готовых направлений, SkyTNT не активировать. Ручная приёмка недоступного устройства отделена от программной готовности.

### Целевая архитектура CI (план реализации, не текущий факт)

Разделить целевые проверки и дорогие компоненты по действительным входам/зависимостям: TypeScript/REMI+ и связанная интеграция; конверсия/словарь и inference; MNN/JNI/NDK; Sonivox/банк/PCM; лицензии и упаковка; Android API/APK/AAB. При изменении общей зависимости, защитной логики, самой классификации или при неопределённом воздействии включать расширенную проверку. Дешёвые проверки выполняются до дорогостоящих операций, когда это безопасно и возможно. Текущие обязательные статусы, проверки выпуска, fail-closed и ручной полный запуск не удалять.

Точное переиспользование: идентичные закреплённые исходники, веса/словарь, параметры конверсии, флаги, ABI, SDK/NDK/CMake/Gradle/toolchain, вариант сборки и влияющие скрипты/конфигурации + подтверждённые фактические хеши артефактов, квитанций, происхождение и успешный результат для этих входов. Cache-hit, частичный ключ, отсутствующий job или старый успех сами по себе не доказывают пригодность. Промах/расхождение → необходимая пересборка или явный отказ. Не смешивать обычный/text-only MNN, не ослаблять допуск, не добавлять хранение недопущенных бинарников. Перед изменением автоматизации проверить классификацию и обязательные статусы, положительные/отрицательные сценарии; сохранить консервативный путь при неопределённости. Сохранить проверку Release asset bytes и browser_download_url, независимость от Actions artifact quota. До реализации CI его текущая конфигурация остаётся неизменной.

Пакет разработки: согласовать зависимости и критерии результата, реализовать взаимосвязанные функции, выполнить доступные целевые автоматические тесты/типизацию и необходимые сборки, исправить обнаруженный критический дефект, безопасно сохранить один логически завершённый пакет в main и один раз обновить документацию/графики. Никаких принудительных перезаписей, лишних промежуточных сборок и дублирования неизменённых дорогих проверок; не скрывать красный CI. Перед релизом — полный необходимый сквозной контроль и точный состав поставки. Отсутствие оригинальной калибровки/независимого допуска фиксировать как внешний конкретный блокер, не заменять дополнительными проверками и не останавливать независимую разработку.

**Фактическое состояние:** HEAD до организационной правки 3934c94; APK №182 success; Fermata №80 6/6 success; text-only №8 success; Fermata №81 convert failure (JSON parse, обратная косая черта), последнее состояние остальных jobs зафиксировано в PROGRESS.md. Это документационный пакет: никакие исполняемые компоненты или workflows сейчас не изменяются; готовность 96,01%, прирост 0 п.п. Цель 2–3-кратного ускорения должна оцениваться по реальным результатам, а не обещаниям, дробным процентам или количеству файлов. 


---

## 122. Актуальная точка: оптимизация конверсии и Android Sonivox lowMemory

- Первый программный пакет после введения §13 (новый порядок 80/20). База b7a0ee3. Подтверждённая APK №182 success; Fermata №80 6/6 success, text-only №8 success; №81 convert failure (JSON parse). Исправлена первопричина: вместо shell printf с буквальным обратным слешем формирование диагностической таблицы через стандартный JSON encoder и проверка её разбора до компиляции host Sonivox. Добавлен тест, исполняющий именно команды workflow и читающий реальные байты как JSON. Это диагностическая таблица, не оригинальная калибровка.
- №2: первая безопасная оптимизация CI: недорогие контракты выполняются до установки конвертера; на push с точным cache-hit не устанавливаются неиспользуемые MNN wheel и patchelf и не выполняется импорт конвертера; при промахе или ручном полном запуске сохраняются установка, исправление ELF и проверка импорта. Проверка точных файлов конверсии (включая веса, словарь, BPE и codec) обязательна для всех путей до использования/сохранения кеша, несовпадение блокирует job. Реальные host MIDI/PCM и Android native jobs, все статусы, существующие ключи/ограничения кешей и релизные проверки сохранены. Расширен trigger для изменяемого импортера receipt и теста CI. Это частичная оптимизация, не заявлять уже достигнутое ускорение; полное разделение дорогих native jobs ещё не реализовано. Прирост №2 89.5 → 90.0 (+0.5 п.п. предварительная инженерная оценка за реальную функциональность сборочного процесса).
- №3: в настоящем Android Sonivox render добавлен контроль фактического lowMemory через ActivityManager (доступен на всём целевом диапазоне), до нативного синтеза и во время него, с отменой только текущего запроса через существующий JNI flag, остановкой наблюдателя в finally и сохранением очистки недописанного PCM. Не меняются музыкальные данные, разрешения, выходы, пользовательский интерфейс или готовые функции. Добавлен целевой контракт Android; фактическая проверка на телефоне не заявлена. №3 57.5 → 58.0 (+0.5 п.п. предварительно за недостающий совместимый нативный путь).
- №4 остаётся 97.2%, исправление предыдущей регрессии не начисляется повторно. №14 99.9%: независимый допуск и оригинальная 16-bin калибровка пока отсутствуют, новых сведений нет; повторные аудиты не запускались. Политика BLOCKED, generationReady=false, LIVE off, require_music_bundle=false. Не расширены лицензии/модели. Десять готовых направлений и SkyTNT не затронуты. Полные новые проверки выполняются существующим CI, локальный полный запуск не заявлен. Недоступная ручная приёмка вне программного backlog. Следующий пакет: продолжить независимые Android/сборочные функции и полное разделение CI по проверенным входам, завершать сквозной музыкальный путь при наличии обязательных независимых доказательств. Общая готовность 96.08% (+0.07142857 п.п. без округления).


---

## 123. Актуальная точка: точный кеш обычного MNN и Android ARM64/хранилище

- Base fe0a89e: APK №183 success (128 Python, 400 Vitest, 9 delivery tests; actual minSdk 31/targetSdk 36, ARM64 16 KiB ELF alignment passed, no ZIP alignment warning). Fermata №82 convert, tokenizer and Sonivox jobs success; Android MNN runtime still in progress at observation. JSON regression resolved. No duplicate manual runs.
- №2: implemented exact ordinary MNN ARM64 native build reuse. Extracted unchanged pinned SDK/NDK/CMake/MNN build recipe to scripts/build_ordinary_fermata_arm64.sh; new v2 cache key binds recipe, bridge sources, native evidence collector, all three pinned inventories and cache/ELF validators. On exact push hit skip SDK download and native compilation, always verify original source revision, library and receipt SHA, notices, linker maps, pinned inventories, ELF AArch64 and page alignment. Fresh miss/manual dispatch compiles pinned native runtime, checks same evidence before cache save; manual dispatch forces fresh bytes. Reviewed assembly and inventory use identical new key with no approximate restore or approval; text-only candidate and Sonivox caches untouched, no new unapproved publication. One initial v2 build is necessary before reuse; old cache not deleted. Native reuse time saving not measured yet. Added focused workflow contract, retained all required statuses and gates. №2 90.0 → 91.0 (+1.0 p.p. preliminary engineering estimate).
- №3: APK verifier now requires the existing pinned targetSdk 36 in addition to minSdk 31 and actual 16 KiB ARM64 ELF/ZIP alignment for every APK, not only music builds. ELF PT_LOAD requires power-of-two alignment and offset/address congruence; AAB shares the stronger ELF parser. Previous actual APK satisfied prior page alignment checks; new full check pending. Android native synthesis admission now accounts for both temporary MIDI and actual PCM plus the existing reserve before creating files, using bounded 60–120s frames and original MIDI byte length; retains cancellation, cleanup and private storage. Added six Java boundary cases and ELF positive/negative cases. No runtime API/SDK upgrade, no device test claim, no changes to completed directions. №3 58.0 → 59.0 (+1.0 p.p. preliminary for binary admission + real storage path).
- №4 remains 97.2%, №14 99.9%; no new independent velocity or licensing evidence. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false. No repeated general audits, no model substitution, no new licenses. SkyTNT reserve unchanged. Full CI pending, local full execution not claimed. Manual phone/emulator/PC acceptance outside programming backlog. Overall 96.22% rounded (+0.142857143 p.p.). Next: validate the new native cache path from actual CI and continue independent Android and Sonivox reuse/release tasks, retaining exact music gates.


---

## 124. Актуальная точка: точный кеш Sonivox и единый Android-манифест

- Base 80557a9: Fermata №83 confirmed all 6 jobs successful, including new ordinary MNN v2 cache creation/verification and exact review inventory. APK №184 failed two obsolete source assertions before Gradle (MNN commands moved into shared script; alignment guard now applies to all APKs). Corrected assertions to verify actual recipe invocation, exact JNI export and strengthened unconditional ELF/ZIP gates; no weakened test or new progress credit for repair. Last successful APK №183.
- №2: extracted exact existing Sonivox ARM64 SDK/NDK/compiler recipe and implemented exact v2 cache restore/save, with source revision, native inputs/archives/notices/linker receipts, actual library SHA, AArch64 ELF alignment and exact embedded bank evidence verified before reuse or save. Cheap real C++ PCM-signal test still runs on every path; manual full build forces fresh compilation. Existing ordinary MNN v2 path unchanged. Conversion review inventory and reviewed APK/AAB assembly consume same v2 Sonivox key with explicit fail on miss. Isolated text-only candidate workflow deliberately retains the existing v1 Sonivox cache for this transition to avoid concurrent cold-cache failure; do not delete v1, migrate that remaining consumer after v2 is confirmed. No extra artifact publication, no new approval or license. Cache hit savings not yet measured. №2 91.0 → 92.0 (+1.0 p.p. preliminary).
- №3: implemented shared XML manifest configuration for main APK workflow, manual Android workflow and Codemagic. Idempotent generation of the same five existing permissions and two non-exported mediaPlayback services; preserves existing unrelated manifest components, refuses duplicates/conflicting declarations, unexpected exported service or intent-filter, writes atomically. No extra permissions, no auto-start receiver, no change to UI/audio features. Tests cover repeat configuration, preserving unrelated attributes, rejecting conflicting declarations without partial writes and all three build paths. №3 59.0 → 59.5 (+0.5 p.p. preliminary for shared actual platform packaging compatibility).
- №4 97.2%, №14 99.9% unchanged: original independent 16-bin calibration and exact distribution clearance still missing; no redundant audits or fabricated values. generationReady=false, LIVE off, require_music_bundle=false; policy BLOCKED. Ten completed directions, model, license allowlist and SkyTNT unchanged. New CI pending, no full local test claim; manual device/PC acceptance separate. Overall 96.33% (+0.107142857 p.p. unrounded). Next: finish remaining Sonivox v2 consumer after cache verified, then continue independent Android/release functionality and exact production music path when prerequisites available.


---

## 125. Актуальная точка: Sonivox v2 и Android-хранилище/итоговый манифест

- Base e05c829: Fermata №84 6/6 success. Actual ordinary MNN v2 cache hit (20 MB, recovered and revalidated in logs; compile skipped), Sonivox v2 freshly compiled/verified/saved and review inventory passed. APK №185 at Gradle build when observed, previous stale test failures resolved before it; last confirmed APK №183 until final result. No duplicate manual runs.
- №2: migrated the remaining isolated text-only consumer to exact confirmed v2 Sonivox key, explicitly validates all original bank/native evidence before starting the expensive candidate rebuild. Existing v1 cache retained, no publishing/approval. All consumer keys synchronized. No new source changes to the already confirmed MNN/ Sonivox recipes or validators (avoid needless cache invalidation). №2 92.0→92.5 (+0.5 p.p., preliminary estimate).
- №3: added real in-progress disk-space admission for the largest private model assets on Android: check remaining inventory plus 16 MiB reserve after each 4 MiB written and before fsync, reject zero-progress stream, reuse existing precise insufficient-space response and temp cleanup; never alter user files or lower integrity requirements. Java boundary cases cover changing free space, last chunk reserve and invalid accounting. Added compiled APK binary XML structural verifier (not string pool presence): exact five existing permissions, no restricted/duplicate permission, both private mediaPlayback services, exact typed exported=false/service type, no disabled service or intent-filter, compiled package. Invoked on actual APK in all three build paths after existing verification and before publication; no extra permissions, UI changes or weakening of license gates. Focused binary XML positive/negative regression and workflow contract. №3 59.5→60.5 (+1.0 p.p. preliminary). No API/SDK upgrade, device checks not claimed.
- №4 97.2%, №14 99.9% remain unchanged: original independently supported velocity table and exact independent distribution decision missing. Reallocated available work to Android/build; no repeated author audit or new invented calibration. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false; ten completed directions and SkyTNT untouched. New CI pending; no local full test claim. Manual device/PC acceptance outside programming backlog. Overall 96.44% (+0.107142857 p.p. unrounded). Next: verify current actual APK and text-only migration, continue remaining Android/release tasks.

---

## 126. Автономная и адаптивная генерация музыки — утверждённая архитектура №15 (2026-12-03)

Этот раздел дополняет §121–125 и AGENTS2.md §16. Текущий состав — 15 направлений, пять незавершённых, порядок 80/20 по обновлённому §13. Исторические результаты сохранены. Это план интеграции, не подтверждённая работа нового режима.

### Схема и существующие компоненты

- Явный Play → проверка готовности музыкального комплекта и настроек → базовый ControlPlan независимо от данных сенсоров → buildMusicRequest → Fermata conditioning → AdaptiveMidiSource → MNN / оригинальный REMI+ / валидный MIDI → разрешённый Sonivox → настоящий PCM → существующий Android audio sink / история и WAV. При подтверждённой окружающей сцене использовать тот же путь, а не второй генератор. Микрофон/YAMNet и шаги — дополнительные данные, не блокирующие базовый запрос.
- src/lib/sw/music-control.ts: MusicControlPlanner уже имеет исходную unknown, вычисляет базовый темп (94 + speed × 10), настроение/плотность, умеет musicOnlyMode, проверку порогов/достоверности, истечение среды 30 с, ограничения повторной генерации 12/20/35 с в зависимости от настройки и директивы дождя/транспорта/природы/quiet. Не менять эти существующие параметры без обнаруженной необходимости. unknown не является quiet. src/lib/sw/music-preferences.ts: buildMusicRequest уже передаёт разрешённые направления, исключения, любимые инструменты, темп и эффекты. src/lib/sw/adaptive-midi-source.ts: запрос строится из настроек и плана; явная ревизия настроек отзывает очередь, обычная среда применяется к следующей композиции. src/lib/sw/continuous-midi-scores.ts: имеется ограниченное получение следующей партитуры во время текущей, отмена. Наличие этих четырёх строительных блоков — исходная оценка, не доказательство полного звука.

### Состояния и контракты

- BASE: старт без значимого подтверждённого события, неизвестная/истёкшая сцена, отсутствие микрофона/датчиков либо режим «Только музыка» → базовая композиция по настройкам. CONFIRMED: устойчивая подтверждённая сцена → ограниченная коррекция планируемых музыкальных параметров с сохранением пользовательских предпочтений. RETURN: истечение свежести/смена сцены → следующее подходящее произведение по базе или новому подтверждённому плану. Названия — концептуальные состояния, не новые пользовательские режимы. PAUSE/STOP/ошибка и запрет генерации остаются действующими состояниями жизненного цикла, не обходятся автоматикой. Явная блокировка атмосферы сохраняется кроме режима «Только музыка», который игнорирует сенсоры.
- Перепроверить фактический запуск из UI через typed Engine, чтобы микрофон/шаги не стали обязательным gate для музыкального сеанса. Разрешения датчиков добровольны, отказ не блокирует допущенный генератор. Не включать микрофон самопроизвольно; не записывать окружающее аудио в историю без существующего согласия. Использовать подтверждённые наблюдения, различать неизвестное и тишину, не применять неизвестные события как доказательство. Не менять настройки/схему хранения без нужды.
- Сохранить приоритет genre/instrument hard exclusions, выбранный поджанр, tempo/mood; адаптация только в допустимых возможностях оригинального conditioning. Проверить, что запланированные эффекты реально попадают в модельный запрос и подтверждаются реальным выводом, не выдавать управляющие метаданные за изменение звука. Не менять скорость воспроизведения вместо темпа новой музыки. Краткий шум и повтор одного события не инициируют дорогостоящую inference. При переходе не отменять текущий корректный музыкальный контекст/партитуру на каждый сенсорный callback; применять изменение в следующем пригодном музыкальном запросе с естественными границами. Предзагрузка должна учитывать фактическую длительность подготовки, сохранять single-flight, bounded queue, deadlines, отмену и проверку свежести настроек. Не обещать мгновенное начало или бесшовность без измерения; при задержке/ошибке сообщать честно, не вставлять заглушку, луп, поддельный MIDI/PCM. Сохранять согласованные длительности 60–120 с, натуральный EOS, ноты, безопасный gain, правила фокуса, памяти, нагрева и остановки.
- Сквозной production допуск зависит от №4/№14: настоящая 16-bin калибровка, независимый допуск точных материалов, реальные модель/MIDI/PCM и проверенная упаковка. Без них остаются BLOCKED, generationReady=false, LIVE off, require_music_bundle=false. Не добавлять новых весов/моделей, SkyTNT не активировать. Изменения по №15 относятся к интеграции пользовательского сценария, не повторно к уже завершённым №8/№9. Минимальные правки общих контрактов с тестами, без переустройства готового UI.

### Критерии и этапы №15

Исходные четыре из десяти равновесных контрольных результатов (40%): базовый план без сенсорных данных; запрос по предпочтениям с исключениями; существующая реакция/сглаживание и истечение данных; существующая подготовка следующего score и отмена. Это предварительная инженерная оценка уже имеющегося кода, не результат новых тестов и не подтверждение полной функции. Оставшиеся шесть (максимум по 10 п.п. за каждый критерий, с обязательным пропорциональным начислением за уже реализованную часть до окончания критерия и до CI; итоговый критерий считается закрытым после необходимых проверок): (5) фактический Play без датчиков и без их разрешений, (6) устойчивые переходы подтверждённое событие → базовый план без нарушения настроек, (7) интеграция явных изменений настроек/режимов/отмены и согласованной очереди, (8) непрерывный реальный музыкальный тракт с проверенными музыкальными границами и предзагрузкой, (9) ограничение ресурсов, корректные задержки/ошибки без подмены звука, (10) сквозная автоматическая приёмка с допущенным комплектом, реальными базовыми и адаптивными композициями и регрессиями. Не начислять прирост за документацию или повторное доказательство уже учтённого. Независимые пункты выполнять сейчас, заблокированные — после №4/№14. Ручная приёмка отдельно. Размер APK и задержки измерить после реализации; новых моделей не планируется.

---

## 127. Независимая подготовка музыки без ожидания датчиков (2026-12-03)

- №15: устранили реальную зависимость старта первого запроса от ожидания микрофона/шагомера. В fermata-session.ts после всех существующих package/calibration/model gates необязательный onPrepared запускается через startOptionalSensorCapture без await; отмена проверяется до планирования и до вызова, отказ/синхронная ошибка датчика не останавливает генерацию. Существующий владелец capture выполняет последовательную остановку/очистку. В fermata-live-inputs.ts независимая безопасная регистрация необязательных наблюдателей; без подписки на события/маршрут микрофон не открывается, отсутствие шагов не блокирует музыку; синхронные ошибки старта датчика обрабатываются как отказ, закрытый экземпляр не перезапускается. Настройки и их ревизии остаются обязательными. Не изменены разрешения, UI, режим «Только музыка», обработка реального PCM, модель, лицензии, политика BLOCKED. Это частичная реализация критерия 5 §126, не подтверждение полноценного Play через production Engine; 40% без искусственного прироста до полного контрольного результата. Добавлены пять целевых Vitest-сценариев для helper. Локально точная копия helper прошла tsc --strict --noEmit и 5/5 Node тестов поведения (не полный Vitest/Android); полная типизация/сборка репозитория локально недоступна из-за DNS GitHub. Новые CI результаты ещё не подтверждены.
- Предыдущий программный HEAD 943c935: Android APK №186 success (run 47058978590), Fermata №85 success (47058978515), text-only №9 success (47058978473), подтверждённые push runs. Наличие опубликованного APK/байты отдельно не сверялись; новый код этими прогонами не проверен. №2/№3 не начислять прирост за проверку предыдущего пакета. №4/№14: внешние доказательства не поступили; не менять допуски и не повторять прежние поиски. Следующий шаг: интеграция Play без датчиков в допущенный Engine и целевой тест последовательности base→confirmed→base, очередь и корректная отмена; параллельно продолжать Android/сборку. Ручная приёмка вне backlog.

---

## 128. Допуск актуальной композиции и исправление строгой типизации (2026-12-03)

- Предыдущий Android APK №187 failure (run 47061192186, job 144096828244): 135 Python-тестов прошли, tsc обнаружил TS7030 в optional-sensor-start.ts (проект использует noImplicitReturns, предыдущая изолированная strict-проверка не включала этот флаг). Gradle и публикация не запускались. Исправлен callback на async/await с однозначным Promise<void>, отмена и независимость от сенсоров сохранены. Точная версия helper проверена локально tsc --strict --noImplicitReturns --noUncheckedIndexedAccess --exactOptionalPropertyTypes (ES2022), 5/5 самостоятельных Node сценариев поведения; git blob 8d69f7902cdc72bf44bebf0bb004f89c4ded9a70 соответствует проверенному локальному файлу. Это не полный Vitest или сборка. Fermata №86 success (47061192286); последняя успешная Android сборка №186 (47058978590), байты опубликованной APK отдельно не проверялись.
- №15: закрыта гонка между предварительной генерацией и фактическим запуском следующей партитуры. AdaptiveMidiSource фиксирует ревизию явных настроек для каждого принятого неизменяемого объекта MIDI в WeakMap (без удержания истории и без изменения нот, хеша или байтов); isCurrent и discardStale проверяют реальное происхождение партитуры, очищают только ещё не проигранный остаток старой batch. continuous-midi-scores проверяет допуск перед передачей следующего score, при уже подготовленном устаревшем score разрешает ровно один новый запрос с текущими настройками, повторно проверяет при фактическом вызове renderer; при новой смене настроек, отсутствии свежего результата, отмене или ошибке безопасно прекращает поток, не повторяет native failures. Уже начатая корректная композиция не обрывается новой сенсорной посылкой; обычные наблюдения не меняют settings revision. Никаких дополнительных моделей, синтетического звука, подмены MIDI, изменённых разрешений, изменений интерфейса или обхода лицензии. Добавлены 1 тест AdaptiveMidiSource, 3 теста реального sequence scheduler и 1 интеграционный тест plan→request→original header: базовая музыка → отвергнутый краткий шум → подтверждённый дождь → возврат к базовым настройкам с сохранением жанра/темпа/запрета инструмента. Это тест управляющего пути, не свидетельство фактического звука. Полный новый CI пока не подтверждён, локальная загрузка репозитория блокируется DNS github.com.
- №15 остаётся 40%: частичная реализация критериев 5–7, ни один новый 10%-контрольный результат ещё не подтверждён целиком (см. §126). №2 92,5%, №3 60,5% — нового независимого Android/упаковочного результата нет, исправление прежней ошибки не считается новым прогрессом. №4 97,2%, №14 99,9%: отсутствуют независимая оригинальная 16-bin шкала и точный лицензионный допуск, повторные аудиты не проводились. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false. Десять завершённых направлений и SkyTNT не изменены. Все 15 направлений 92,67%, 0 п.п. Ручная приёмка телефона/эмулятора/ПК отдельно от программного backlog.

Следующий пакет: подтвердить автоматический Android результат текущих изменений, завершить программную интеграцию Play через typed Engine без обхода действующего UNAVAILABLE/delivery gate, проверить переходы на границе композиций и отмену при явной смене настроек в ожидании in-flight inference; независимые Android/сборочные задачи продолжить параллельно. Production-звук допускается только после обязательных независимых доказательств; не повторять прежние проверки без причины.

---

## 129. Обязательное дробное начисление реализованной работы (2026-12-03)

**Обязательное правило начисления прироста (прямое указание пользователя 2026-12-03; действует во всех следующих циклах и чатах):** сразу по завершении работы в текущей сессии оценивать и записывать реально реализованную часть программной задачи по каждому затронутому направлению, включая частичные критерии и небольшие доли процента (например +0,1, +0,5, +2,5 п.п.). Не ждать закрытия целого 10%-этапа, результата GitHub Actions, сборки APK/AAB, ручной проверки или следующей сессии. Если новая функция реализована частично, начислять пропорциональную инженерную оценку именно этой части и обозначать её предварительной до подтверждения; статус CI, ошибки, ограничения и допуски сообщать отдельно. Для каждого направления явно указать было → стало → прирост и кратко за какой реальный код он начислен; положительный прирост зелёным в графике. Ноль допустим только при отсутствии нового учитываемого программного результата (или уже учтённый результат, документация/анализ/повтор проверки); нельзя обнулять реальную новую работу только из-за незавершённого этапа или ожидающего CI. Не считать одно изменение дважды, не начислять за исправление собственной регрессии, если оно лишь восстанавливает уже учтённое состояние; при выявлении дефекта пересчитать только реально затронутую часть с объяснением. 100% и зелёное завершение направления — только после выполнения полного объёма и обязательных доступных автоматических проверок; ручная приёмка вне программного backlog. Не ослаблять fail-closed, лицензии, безопасность и проверки ради процентов. Это правило отменяет конфликтующее требование начислять №15 только целыми блоками по 10% после CI и любые прежние записи, связывающие частичный прирост с ожиданием сборки.

- Пересчёт по прямому указанию пользователя: №15 исходные 40,0%. aa0134b: +5,0 п.п. из максимальных 10 по критерию 5 за независимый запуск генерации без ожидания микрофона/шагов, обработку отказа наблюдателей, защиту отмены и закрытого экземпляра; остаётся полный путь Play через production Engine и обязательные проверки. 40,0 → 45,0%. 46caad2: +5,0 п.п. из максимальных 10 по критерию 7 за привязку ревизии к неизменяемой партитуре, отбрасывание устаревшего остатка batch, ограниченный новый запрос и повторный допуск перед renderer; остаётся полный жизненный цикл смены настроек и очереди. 45,0 → 50,0%. Исправление TS7030 не начислено вторично; новый тест base→rain→base по критерию 6 не считается новой функциональностью сам по себе. Критерии не объявлены завершёнными, это инженерная предварительная оценка уже сохранённого кода, не измерение звука. Суммарно ранее пропущенные +10,0 п.п. по №15, остальные 14 направлений без изменения; среднее 1400,1 / 15 = 93,34% (было 92,67%, +0,6666667 п.п. без округления). Текущая документационная правка не является новым программным прогрессом. Все прежние записи с 0 п.п. сохраняются как история, актуальные цифры — последняя запись PROGRESS.md. CI этой правкой не запускался вручную; результаты сборки отражаются отдельно и не являются условием начисления частичного прогресса. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false сохранены.

---

## 130. Восстановление при смене настроек и защита совместимости APK (2026-12-03)

- Предыдущий Android APK №188 (47062137212, job 144099985025) подтверждён success: TypeScript и важные тесты, сборка offline Capacitor, Gradle debug APK, верификация содержимого и публикация диагностической APK в GitHub Releases завершены успешно. Не путать с полноценной музыкальной поставкой. Повторной ручной сборки не было. Fermata №86 ранее success. Новые изменения этими результатами не проверены.
- №15: реализован отдельный тип MusicPreferencesChangedError только для явной смены настроек; старые элементы multipart и результат in-flight отзываются, ошибка отличима от обычного native failure и timeout. AdaptiveMidiSource отслеживает фактическое завершение старого generator promise отдельно от JS-отмены; retryAfterSettingsChange ждёт освобождения с AbortSignal и проверяет отмену до нового next. continuous-midi-scores разрешает один свежий запрос после такого отзыва в существующем временном бюджете fetch; если повторно изменились настройки/истёк срок/Stop/ошибка — остановка без бесконечной генерации, без двух одновременных MNN calls, без выдачи устаревшего MIDI. Дополнительная проверка ревизии после сериализации партии. Уже начатый звук и обычные сенсорные события не вызывают этот повтор. Два целевых теста с фактическим AdaptiveMidiSource (ожидание settlement и Stop), два теста scheduler (не повторяет обычный отказ и повторное отозвание). Критерий 7 §126: прежние 5 из 10 п.п. +3 за новый путь in-flight recovery; остаётся обработка полного жизненного цикла и действующая интеграция Play. №15 50,0→53,0% (+3,0 п.п. предварительно).
- №3: scripts/configure_android_manifest.py не допускает disabled application при конфигурировании, без частичной перезаписи; scripts/verify_compiled_android_manifest.py проверяет реальный корневой элемент без namespace, единственный uses-sdk, типизированные minSdk=31/targetSdk=36, отсутствие maxSdkVersion (иначе будущие поддерживаемые версии могут быть исключены), действующий application enabled (не только отдельные службы). Используется существующий общий verifier во всех путях APK; не изменены SDK, разрешения, ABI или дизайн. Расширены бинарные AXML regression cases и добавлен отрицательный source manifest case. №3 60,5→61,0% (+0,5 п.п. за новые рабочие защитные условия совместимости, не за повторную проверку старой APK). №2 без двойного начисления.
- №4 97,2% и №14 99,9% без прироста: независимые доказательства 16-bin калибровки и точного лицензионного допуска ещё отсутствуют, не подменять их и не повторять исчерпанные проверки. №2 92,5% без независимого нового результата. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false; production Engine пока остаётся UNAVAILABLE, SkyTNT и десять завершённых направлений не изменены. Общая готовность 93,57% (1403,6 / 15), +0,2333333 п.п. без округления. Новые тесты добавлены в репозиторий, результаты нового CI ещё не подтверждены; локальное клонирование GitHub недоступно (DNS). Не заявлять запуск новых локальных тестов. Ручная приёмка отдельно.

Следующий пакет: проверить текущий обязательный CI один раз, продолжить реальную интеграцию Play через typed Engine без обхода действующих допусков, выполнить независимые задачи переходов и ограничений ресурсов №15 и Android/релиза; №4/№14 — при поступлении новых доказательств. Начислять доли процента по факту кода, не ждать CI.

---

## 131. Допуск первого PCM, экономия ресурсов и Android-хранилище (2026-12-03)

- Предыдущий Android APK №189 (47063841447, job 144105670646) подтверждён success: TypeScript и важные тесты, offline Capacitor SPA, Gradle APK, верификация реальной сборки и публикация диагностической APK в GitHub Releases завершены успешно. Проверенные предыдущие APK не подтверждают текущий новый код или полноценную музыкальную поставку. Fermata №86 ранее success. Повторный ручной CI не запускался.
- №15: verified-midi-pcm-bridge.ts теперь проверяет актуальность партитуры до начала нативного синтеза, после его подготовки, после получения первого реального PCM и непосредственно при передаче первого пакета потребителю. renderContinuousVerifiedMidiToPcm связывает проверку с реальной ревизией AdaptiveMidiSource; RealPcmConsumer получает необязательную функцию допуска первого пакета. fermata-session.ts повторно проверяет её после асинхронного открытия Android audio sink и привязки партитуры, перед session.submit(bytes). Уже допущенная к очереди композиция не прерывается обычной сменой настроек в последующих пакетах. Если первая порция отозвана, не выдавать её и безопасно завершить поток с существующей очисткой; отдельное восстановление после такого позднего отзыва ещё не реализовано. Не обещать абсолютной атомарности относительно внутренней асинхронной очереди WAV/AudioTrack или реального звука. Четыре целевых теста: отзыв при подготовке синтеза, первом чтении PCM, асинхронной настройке sink, сохранение уже начатой композиции. Критерий 7: +1,5 п.п. (итого 9,5 из 10).
- №15: musicSettingsRevisionKey учитывает настройки, реально влияющие на музыкальный запрос, обработку сенсоров и политику ресурсов, сохраняет порядок выбранных направлений/инструментов, канонизирует неупорядоченные карты и включённые правила. Изменение onboarding/afterCallAutoResume или эквивалентная запись не отзывает действующий расчёт. fermata-live-inputs.ts обновляет ревизию только при реальном изменении этого ключа и повторно согласует запуск датчиков только при смене musicOnlyMode или маршрутизации (сохраняется существующий запуск при Play/возврате видимости). Это устраняет ненужные запросы к датчикам, например при смене жанра/настроения после отказа в разрешении, и лишнюю генерацию при эквивалентном обновлении. Не меняет схему хранения, запросы разрешений, пользовательские настройки или нативную модель. Два теста ключа ревизии. Критерий 9: +1,0 п.п. за реальный ресурсный путь; всего №15 53,0→55,5% (+2,5 п.п. предварительно).
- №3: SoundWorldModelCache.hasPcmRenderSpace рассчитывает остаток места для полного PCM 60–120 с и существующего резерва 8 MiB уже после записи MIDI. SoundWorldFermataPlugin проверяет это непосредственно перед нативным Sonivox, после потенциально длительной проверки библиотеки/подготовки ресурсов; при изменившемся свободном месте отказывается до тяжёлого синтеза, без двойного учёта уже записанного MIDI. Существующее владение, проверки и очистка временных файлов сохраняются, четыре граничных Java assertions. №3 61,0→61,3% (+0,3 п.п. за новый реальный Android-путь защиты при изменении доступного хранилища).
- №2 92,5%, №4 97,2%, №14 99,9% без нового независимого результата: не дублировать учёт, точная оригинальная 16-bin калибровка и независимое лицензионное решение остаются необходимыми. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false; production Engine остаётся UNAVAILABLE, SkyTNT и десять завершённых направлений не изменены. Общая готовность 93,76% (1406,4 / 15), +0,1866667 п.п. без округления. Новые тесты добавлены, ещё не заявлять их прохождение до текущего CI. Локальный полный запуск не выполнялся. Ручная приёмка устройства отдельно.

Следующий пакет: подтвердить обязательный CI текущего кода, закрыть оставшийся допуск на границе фактической очереди и позднее восстановление без повторного синтеза устаревшей партитуры; продолжить доступную интеграцию Play и базовых/адаптивных композиций, независимые задачи Android/сборки. Не активировать production без независимых доказательств №4/№14, не ждать CI для начисления частичных процентов.

---

## 132. Допуск PCM в нативной очереди и реальные ABI упакованных библиотек (2026-12-03)

- Предыдущий Fermata MNN №87 (47064726446) success. Android APK №190 (47064726440, job 144108690597): на момент сверки in_progress, TypeScript и важные тесты, offline Capacitor SPA и проверка offline web успешно; Gradle и публикация ещё не подтверждены. Последняя подтверждённая опубликованная диагностическая APK №189 (47063841447). Не заявлять новый APK готовым по старой сборке, не запускать дублирующий ручной CI.
- №15: ранее проверка первого PCM завершалась перед submit, однако реальная асинхронная очередь и открытие WAV могли пропустить позднюю смену предпочтений. GeneratedPcmSession принимает необязательный admission callback, сохраняет его вместе с принадлежащим очереди буфером, проверяет после ожидания предыдущего пакета и после открытия WAV; при отказе не отправляет PCM, не добавляет байты в историю, оставляет существующее завершение/очистку короткого WAV. Передаёт проверку в AudioSink только для первой части первого пакета; уже принятые части не обрезаются и не дублируются. Native AudioSink передаёт её в appendRealPcm, где она проверяется после ожидания serial queue и непосредственно перед вызовом native.appendPcm, также при подтверждённом отрицательном backpressure. Не переигрывать после неоднозначного native receipt; действующие session ID, лимиты, тайм-ауты и остановка сохранены. fermata-session.ts передаёт тот же admission callback в очередь. Изменение общих готовых контрактов минимальное, новые опциональные параметры, без изменения UI/WAV формата и без двойного начисления №9/№10. Три целевых теста на ожидание очереди, смену настроек при открытии WAV и целостность составного пакета; актуализирована привязка существующего Python source contract. Это программная защита границы отправки, не гарантия отзыва уже переданного Android аудио. Поздний отказ ещё приводит к безопасной остановке (включая существующую очистку при ошибке); повтор после позднего отзыва и сохранение предшествующей незаконченной записи при таком отказе остаются отдельной задачей. Критерий 7 §126: +0,3 п.п. (9,8 из 10), №15 55,5→55,8%.
- №2: общий release verifier scripts/verify_android_apk.py добавляет проверку реального ELF e_ident (magic, class, little-endian, version), ET_DYN и e_machine для каждой упакованной lib/<ABI>/*.so, а scripts/verify_diagnostic_aab.py вызывает тот же код для каждого модуля AAB, не только base. Переименованная ARM64/x86_64 библиотека, неверный ELF class, endian, тип, обрезанный заголовок или неизвестный ABI больше не пройдут верификацию только за счёт имени/выравнивания. Проверка дополняет действующие SHA, exact inventory, 16 KiB и лицензионные gate, не меняет ABI, модель или ключи. Три тестовых метода (синтетические ELF/ZIP fixtures, в том числе отдельный feature module) добавлены в существующий scripts.test_fermata_native_bridge, включённый в обязательный Android CI. №2 92,5→93,0% (+0,5 п.п. за новый исполняемый защитный контракт упаковки; не за повторную проверку прежнего APK). №3 без двойного начисления. Изменение общего verifier входит в уже действующие hash-based cache keys, поэтому допустима одна необходимая пересборка изменившегося ключа.
- №3 61,3%, №4 97,2%, №14 99,9% без нового независимого результата. Оригинальная 16-bin калибровка и независимый лицензионный допуск остаются необходимыми; не выдумывать доказательства. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE, SkyTNT не активирован. Десять завершённых направлений сохранены. Все 15 направлений 93,81% (1407,2 / 15), +0,0533333 п.п. без округления. Новые тесты написаны и включены в существующий путь CI; полный локальный запуск не выполнен, не заявлять его успех. Ручная приёмка отдельно.

Следующий пакет: один раз подтвердить необходимый CI, завершить безопасное позднее восстановление без потери предыдущего музыкального материала и без повторного воспроизведения уже переданных байтов, затем доступный Play и управление переходами; параллельно продолжать независимые Android/релизные задачи. Не ожидать CI для начисления долей за реальную программную работу. Полноценный звук только после допуска №4/№14.

---

## 133. Позднее восстановление музыкальной очереди и границы ELF (2026-12-03)

- Предыдущий Android APK №191 (47065653355) подтверждён success: обязательная типизация и тесты, offline SPA, Gradle APK, проверка совместимости и содержимого, публикация диагностической APK в GitHub Releases завершены успешно. №190 (47064726440) failure исключительно по журналу Gradle dependency download: Maven Central HTTP 429, три попытки исчерпаны; тесты и offline web предыдущей сборки успешны. Не приписывать это дефекту исходников и не считать повторную успешную сборку новым функциональным приростом. Fermata №87 success, №88 (47065653403) ещё выполняется при сверке. Новая сборка данным CI не подтверждена.
- №15: новый внутренний тип PcmRevoked (pcm-admission.ts) означает только явный отказ допуска до передачи байтов, а не timeout, неизвестный ответ Android или дисковый сбой. Native appendRealPcm, GeneratedPcmSession, fermata-session, verified-midi-pcm-bridge передают этот результат через существующий Result без изменения публичных кодов. GeneratedPcmSession не вызывает разрушительный fail/abort при подтверждённом отказе до первого отправленного байта текущего пакета; предыдущие PCM/WAV и счётчики остаются, следующий допустимый пакет может продолжить запись. Не изменены формат WAV, длительности или интерфейс. Renderer возвращает специальный признак только при нулевой передаче, при успешном освобождении начатого stateful синтезатора; при ошибке release специальный признак снимается и сеанс останавливается. Scheduler допускает ровно одну замену на границе композиции с общим бюджетом попыток для раннего/позднего отзыва, лишь если источник подтверждает устаревшую партитуру, нет переданных кадров и prefetch, Stop не вызван. При повторном отзыве, ошибке или неоднозначной передаче — безопасная остановка. Не обещать отзыв байтов, уже принятых Android, бесшовность или реальный звук до допуска. Три уровня тестов: сохранение предыдущего PCM/продолжение, успешное позднее восстановление и запрет при неудачном release, единый лимит замены и запрет повтора после кадров (5 новых сценариев). №15 55,8→57,0% (+1,2 п.п.): +0,2 за позднее восстановление критерия 7 (инженерно реализованный объём 10/10, окончательное подтверждение ещё предстоит), +1,0 за самостоятельное сохранение активной записи и продолжение потока критерия 8; без двойного учёта. Это предварительная оценка кода, не доказательство сквозного воспроизведения.
- №2: elf_load_alignment проверяет не только совпадение адреса/смещения и 16 KiB, но и границы таблицы программных заголовков относительно фактического размера ZIP-элемента, p_filesz<=p_memsz, непустой PT_LOAD целиком внутри файла. Реальный размер передаётся из APK, AAB, точного музыкального inventory. Нулевая файловая часть сегмента не ошибочно ограничена размером файла; все прежние gates сохраняются. Один новый тестовый метод с положительным случаем и четырьмя отрицательными. №2 93,0→93,4% (+0,4 п.п. за исполняемый контракт проверки бинарной целостности, не за повторную сборку). Изменение общего verifier может изменить точный cache key; не обходить сверку.
- №3 61,3%, №4 97,2%, №14 99,9% без отдельного нового результата. Оригинальная 16-bin калибровка и независимый лицензионный допуск по-прежнему обязательны. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE. SkyTNT и десять завершённых направлений сохранены. Все 15 направлений 93,92% (1408,8 / 15), прирост 0,1066667 п.п. без округления. Новые тесты добавлены, их прохождение ещё не подтверждено; локальный полный запуск не выполнен. Ручная приёмка вне программного backlog.

Следующий пакет: одна обязательная сверка текущего CI, далее доступный Play через typed Engine с сохранением fail-closed gate, переходы базовая→адаптивная→базовая композиция, ресурсные ограничения; параллельно независимые Android/релизные задачи. Не повторять исчерпанные проверки лицензии без новых доказательств. Начислять частичный прирост сразу за реально реализованный код.

---

## 134. Возвращение к базовой музыке и безопасный жизненный цикл датчиков (2026-12-03)

- Предыдущие Android APK №192 (47066685712) и Fermata MNN №89 (47066686147) завершены success. Успешный предыдущий CI не доказывает новую функциональность, полноценное музыкальное звучание или лицензионный допуск. №2 без прироста только за сборку. Новый CI отдельно, локальный полный запуск не выполнялся.
- №15: MusicControlPlanner.expireAmbient теперь переводит истёкшее подтверждённое окружение в реальное внутреннее состояние unknown при построении плана и при поступлении свежего достоверного наблюдения, сбрасывает старый cooldown, птиц и неиспользованную директиву генерации, но сохраняет временной барьер против более старых callback. Поэтому после 30 с без свежего подтверждения прежняя погода не блокирует новую даже в слабом режиме и повторно подтверждённая прежняя сцена становится новым наблюдением; блокировка уже истёкшей базовой сцены не восстанавливает старый дождь. Непрерывно подтверждённая сцена сохраняет прежний cooldown и не запускает лишних расчётов, существующий явный lock не сбрасывается самим expiry. Не менять жанр, темп, исключения, MIDI/PCM или пороги. Три целевых теста. +1,5 п.п. по критерию 6.
- №15: createLiveFermataInputs получает отдельную captureEpoch и токены владения для двух датчиков; Stop, сворачивание и переключение musicOnlyMode сразу отзывают старые наблюдения, сбрасывают базовый план и временные барьеры. Быстрое выключение/включение режима не восстанавливает прежние события до свежего подтверждённого запуска; запоздалый START очищается в существующей последовательной очереди; неудачный STOP сохраняет владение без допуска старых данных, повторный старт только после освобождения. Синхронные ошибки адаптеров STOP обрабатываются независимо. close сразу отсоединяет подписки, возвращает один общий Promise остановки, wrapper ожидает его без дублирования; сенсоры по-прежнему необязательны. Два теста реального live-контракта с тестовыми адаптерами: отсутствие разрешений/датчиков и быстрое переключение приватности. +0,5 п.п. по критерию 9 за ресурсный жизненный цикл, не за исходную готовность музыки. №15 57,0→59,0% (+2,0 п.п.). 
- №3: SoundWorldSensorsPlugin.java защищает нативный startSteps при неактивной/уничтоженной Activity, повторно проверяет после регистрации датчика и освобождает его при отзыве; onSensorChanged блокирует старые callback, onPause запрещает запуск до остановки, onResume восстанавливает возможность только для неуничтоженной Activity, onDestroy окончательно отзывает. Это независимая Android-защита даже при запаздывающем JavaScript, без новых разрешений и изменения музыкальной фоновой службы. Добавлен один целевой source-contract test в уже запускаемом Python модуле; реальная компиляция Android ожидается. №3 61,3→61,8% (+0,5 п.п.). Десять завершённых направлений не переоткрыты, изменения общих компонентов минимальны, без двойного начисления.
- №2 93,4%, №4 97,2%, №14 99,9% без отдельной новой реализации. Независимые доказательства оригинальной 16-bin шкалы и лицензионного допуска отсутствуют; BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE. SkyTNT не активирован. Общая готовность 94,09% (1411,3 / 15), +0,1666667 п.п. без округления. Новые тесты добавлены, не считать пройденными до нового CI. Ручная проверка телефона/эмулятора/ПК отдельно.

Следующая точка: подтвердить обязательный CI текущего пакета один раз; развивать доступный автономный Play и переходы base→confirmed→base в реальном планировщике и запросах Fermata, ресурсы предзагрузки, независимые Android/релизные задачи. Не активировать production без требуемых доказательств, не повторять старые проверки без основания. Начислять доли по факту реализованного кода.

---

## 135. базовый запрос до датчиков, экономия предзагрузки, отзыв разрешения шагомера

- Предыдущие Android APK №193 (47067840773) и Fermata MNN №90 (47067840808) подтверждены success по GitHub Actions для fdd492afff5785ddf93401f55e2fec7939f48c63. Новые результаты этой сборки не подтверждены.
- №15: runNativeFermataSession переносит единственный необязательный запуск датчиков в первый фактически допустимый вызов генератора, после фиксации базового запроса и conditioning в AdaptiveMidiSource. Отменённый до вызова генератора запрос не запускает capture; датчики не задерживают генерацию и не меняют уже зафиксированный первый запрос. Нулевой прогресс рендера не запускает спекулятивную генерацию: сохраняется единственное разрешённое восстановление отзыва до первого принятого PCM. Явный prefetchLeadFrames=0 отключает спекулятивный запрос до завершения текущего рендера. Положительная предзагрузка после реального PCM сохраняет прежние пределы. Два новых Vitest-сценария и один Python source-contract. №15 59,0→60,0% (+1,0 п.п.: +0,5 за начальный базовый запрос критерия 5, +0,5 за ресурсный контракт предзагрузки критерия 9).
- №3: шагомер повторно проверяет разрешение ACTIVITY_RECOGNITION после регистрации, при обнаруженном отзыве разрешения в callback снимает регистрацию и сбрасывает состояние; не продолжает сбор и не выдаёт старые события. Новый Python source-contract. №3 61,8→62,2% (+0,4 п.п. за независимую защиту Android lifecycle/permission). Реальная компиляция и новые тесты ожидают CI.
- №2 93,4%, №4 97,2%, №14 99,9% без отдельного нового результата. Отсутствуют независимые доказательства 16-bin velocity и лицензирования точного комплекта; BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE; SkyTNT резерв. Десять завершённых направлений не переоткрыты. Общая готовность 94,18% (1412,7 / 15), прирост 0,0933333 п.п. без округления. Полный локальный запуск недоступен; новые тесты не объявлять пройденными до CI. Ручная приёмка отдельно.

Следующая точка: один обязательный CI этого пакета; продолжить typed Engine Play без обхода допуска, реальные переходы base→confirmed→base в запросах и ограничение предзагрузки по реальным ресурсам, независимую Android/релизную работу; не повторять поиски внешних доказательств без новых оснований.



---

## 136. ресурсная предзагрузка Fermata и целостность x86_64

- Предыдущие Android APK №194 (47070366947) и Fermata MNN №91 (47070366968) завершены success для 95e098e82f5fed6d3cdd662ec14860630156fc4f. Новые проверки отдельно.
- №15: SequenceOptions.canPrefetch ограничивает исключительно спекулятивную генерацию. При отказе, исключении или недоступности ресурсного допуска очередная необходимая композиция запрашивается на границе без подмены PCM; single-flight, Stop, пределы очереди и проверки актуальности сохранены. Native Fermata session использует существующий getNativePerformanceSnapshot без нового фонового таймера: первая выборка после открытия аудиосеанса, затем не чаще 10 секунд из действующего monitor, без ожидания в аудиопути. Только свежие (до 15 с по монотонным часам) полные показания Android разрешают дополнительную нагрузку: lowMemory=false, thermalStatus 0–2, заряд выше 15% в auto или 5% в maxPerformance. Неизвестные/неполные данные запрещают только спекуляцию; нативные защиты MNN при обязательной генерации не изменены. Это консервативное решение для дополнительной нагрузки, не обещание бесшовности. +1,5 п.п. критерия 9: 60,0→61,5%. Два теста scheduler, два теста resource policy. Дополнительно один интеграционный тест реального пути MusicControlPlanner→MusicRequest→Fermata conditioning с тестовым генератором проверяет base→rain→base, изменения ударных, сохранение темпа и жанра; за тест существующей функции дополнительный процент не начисляется.
- №2: проверка фактически упакованных x86_64 ELF теперь использует существующие проверки границ таблицы PT_LOAD, сегментов и корректности выравнивания, не требует 16 KiB от x86_64; отдельные ARM64 требования сохранены. Один Python test с APK/AAB и усечённым ELF. 93,4→93,8% (+0,4 п.п. за новый исполняемый контракт целостности). Изменение общего verifier может привести к изменению точного cache key; не обходить проверку. №3 остаётся 62,2%, без отдельной новой Android API реализации.
- №4 97,2%, №14 99,9% без новых независимых доказательств оригинальной 16-bin velocity и лицензирования точного комплекта. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE, SkyTNT резерв. Десять завершённых направлений не переоткрыты. Общая готовность 94,31% (1414,6 / 15), прирост 0,1266667 п.п. без округления. Новые тесты написаны, локальный полный запуск не выполнен; не считать их пройденными до CI. Ручная приёмка отдельно.

Следующая точка: одна обязательная сверка CI текущего пакета; продолжать безопасное подключение typed Engine Play (без производственной активации до допуска), управление паузой/остановкой и адаптивными запросами; независимые Android/релизные задачи; внешние доказательства только при появлении новых оснований.



---

## 137. запрет фонового старта микрофона и ранняя остановка сенсоров

- Android APK №195 (47071480440) для c42675fdbe63f50ebec64913a2c15c36bf7c1741: failure в обязательных Python tests, PackagedElfAbiTests.test_actual_abi_headers использовал только 20-байтный заголовок ELF, который новая корректная проверка таблицы PT_LOAD отклоняет. Исправлена старая тестовая фикстура: полный ELF64 заголовок и ограниченный PT_LOAD; отрицательные случаи сохранены. Не ослаблять verifier. Сборка и публикация №195 не выполнялись. Fermata №92 (47071480407) выполнялась на момент сверки. За исправление собственной тестовой регрессии прирост не начисляется, ранее реализованный исполняемый verifier сохранён. Последняя подтверждённая APK №194.
- №3: SoundWorldSensorsPlugin.java теперь блокирует входы startAnalysis/startMicrophoneProbe и openCapture при неактивной или уничтоженной Activity, повторно проверяет состояние и разрешение перед дорогой инициализацией/записью и перед публикацией захвата. currentCapture запрещает выдачу событий после onPause/Destroy или нового stop epoch, даже пока очередь освобождения занята. onResume возвращает разрешение на запуск только живой Activity. Фоновый музыкальный сервис не изменён, новых разрешений нет. +0,8 п.п. (62,2→63,0%) за нативный lifecycle, один новый Python source-contract; компиляция Android отдельно.
- №15: runNativeFermataSession получает необязательный onStopping; настоящий Stop, потеря аудиосеанса/фокуса и внешний isCancelled немедленно отменяют sessionAbort и инициируют идемпотентный live.close, который синхронно отзывает подписки и данные. Завершившийся producer также закрывает датчики до drain аудио; wrapper по-прежнему ожидает тот же close. PCM/WAV cleanup не ослаблен, отмена отдельного модельного запроса не закрывает весь сеанс. +0,6 п.п. (61,5→62,1%) по критерию 9 за раннее освобождение и приватность. Один новый Vitest сценарий и один source-contract. Не считать подтверждённым до CI.
- №2 93,8%, №4 97,2%, №14 99,9% без отдельного нового функционального результата; независимая 16-bin калибровка и точный лицензионный допуск отсутствуют. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE, SkyTNT резерв. Десять завершённых направлений не переоткрыты. Общая готовность 94,40% (1416,0 / 15), прирост 0,0933333 п.п. без округления. Полный локальный запуск не выполнен; новый CI отдельно. Ручная приёмка вне программного backlog.

Следующая точка: один обязательный CI текущего пакета, продолжать доступную часть typed Engine Play и безопасное управление сеансом без преждевременной production активации, независимые Android и релизные задачи; не повторять поиск отсутствующих внешних доказательств без новых оснований.



---

## 138. команды живого сеанса и проверка доступности media services

- Предыдущие Android APK №196 (47072374101) и Fermata MNN №93 (47072374171) для 093d1152894ad4c783c7d08528ebb50022ebd48d подтверждены success. Ошибка тестовой ELF-фикстуры №195 устранена. Новый CI отдельно.
- №15: createLiveFermataInputs реализует типизированные команды lockAtmosphere и requestNextVariation (Pick<MusicEngine>), предоставляет их только в рамках фактического сеанса через optional onControls в runFermataWithLiveInputs, после первого допустимого запроса и начала необязательного capture. Команды недоступны до startCapture и после stop/close; lock проверяет expiry перед сохранением, отказывается сохранять неизвестную сцену, скрытое приложение или режим Только музыка, не превращает устаревшие данные в подтверждённые. Повтор идентичного lock не отзывают партитуру; явная смена lock и запрос вариации с актуальными настройками повышают revision и используют уже реализованный отзыв ожидающих партитур и ограниченное восстановление. Это запрос новой композиции без обрезания уже принятого PCM, не подтверждение звучания или гарантированно иной партитуры. Разрешённое сохранение атмосферы не заменяет пользовательские предпочтения. Production Engine пока не регистрирует команды, gate сохраняется. Два новых Vitest сценария. №15 62,1→63,3% (+1,2 п.п.: +0,6 за явную блокировку/разблокировку подтверждённой сцены критерия 6 и +0,6 за интеграцию запроса вариации в revision критерия 7/8; без повторного учёта прежнего механизма отмены). Предварительная инженерная оценка, не доказательство сквозного звука.
- №2: verifier фактического compiled AndroidManifest требует каноническое boolean true (1 или 0xffffffff) для enabled каждого private playback service, не принимает произвольное ненулевое значение. Добавлены положительные/отрицательные варианты в существующую AXML-фикстуру. 93,8→94,0% (+0,2 п.п. за новый исполняемый контракт проверки установочного пакета). №3 63,0% без отдельного нового Android API результата.
- №4 97,2%, №14 99,9%: отсутствуют новые независимые доказательства оригинальной 16-bin velocity и точного лицензионного допуска; BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE; SkyTNT резерв. Десять завершённых направлений не переоткрыты. Общая готовность 94,49% (1417,4 / 15), прирост 0,0933333 п.п. без округления. Новый CI отдельно, полного локального запуска нет. Ручная приёмка вне программного backlog.

Следующая точка: один обязательный CI текущего пакета, далее управление владением Play/Stop/Pause через typed Engine с подтверждёнными статусами Android, без production активации до допуска; независимые Android/релизные задачи; не повторять исчерпанные внешние поиски без новых оснований.



---

## 139. типизированное владение музыкальным сеансом и Android lifecycle

- Предыдущие Android APK №197 (47073459668) и Fermata MNN №94 (47073459533) для 7c52b030a99b1a8eb8ef6890719fea7d874c78c0 подтверждены success. Новый CI отдельно.
- №15: createFermataSessionEngine реализует существующий MusicEngine для будущего независимо допущенного native Fermata пути, с обязательным внешним authorize, отказом diagnosticOnly, точной проверкой reviewed calibration и полного пакета перед запуском. Production installNativeFermataAdapter не изменён, фабрика не зарегистрирована, отсутствие допуска не обходится. Play принимает команду после проверки допуска и выбора жанра, возвращает подтверждение команды, а не звучания; длительная генерация не блокирует команду. Единственный owner остаётся до фактического завершения runFermataWithLiveInputs, Stop/Pause немедленно отзывают сигнал и команды; повторный Play не обгоняет очистку, даже при 4-секундном timeout ожидания Stop. Старые callback не могут восстановить LIVE. Состояние LIVE только по status.audible=true того же подтверждённого Android PCM session ID; при отсутствии audible статус PREPARING. Не выдавать queued PCM за услышанную позицию, observer позиции пока не реализован. Ошибки завершения GeneratedPcmSession.stop теперь не проглатываются в finally, передаются контроллеру. Атмосфера и вариация маршрутизируются к командам именно текущего сеанса. Pause завершает текущий нативный сеанс по существующей политике, resume — новый явный Play по текущим настройкам, не продолжение с прежней ноты; непрерывная пауза с точной позицией не заявлена. Undo остаётся UNAVAILABLE. Три новых Vitest сценария с тестовыми зависимостями, не доказательство реального звука. №15 63,3→66,2% (+2,9 п.п.: +1,1 за типизированный Play/допуск и владение критерия 5, +1,3 за отмену/переходы Stop/Pause и защиту callback критерия 7, +0,5 за подтверждённый статус и передачу ошибок очистки критерия 9). Не начислять отдельно за уже учтённые команды и отмену.
- №3: SoundWorldPlaybackPlugin отклоняет START после handleOnDestroy и повторно перед отложенной обработкой команды на Android main looper. Не запускает новую foreground service из уничтоженного экземпляра Activity, не останавливает уже действующую фоновую музыку и не ограничивает её штатный lifecycle. Новый Python source-contract. №3 63,0→63,6% (+0,6 п.п. за независимую защиту Android lifecycle). Реальная компиляция отдельно.
- №2 94,0%, №4 97,2%, №14 99,9% без отдельного нового программного результата. Независимая оригинальная шкала 16-bin и точный лицензионный допуск отсутствуют; BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE; SkyTNT резерв. Десять завершённых направлений сохранены. Общая готовность 94,72% (1420,9 / 15), прирост 0,2333333 п.п. без округления. Новые тесты и Android compilation не подтверждены до CI; локальный полный запуск не выполнен. Ручная приёмка отдельно.

Следующая точка: один обязательный CI текущего пакета; продолжить реальные команды сеанса, обработку подтверждения остановки и независимые Android/релизные задачи; точный допуск и сквозной звук только при реальных новых доказательствах.



---

## 140. Утверждённый технический план ускорения всех направлений (03.12.2026)

Документационное решение пользователя; код и workflows не изменены. Обязательная политика AGENTS2.md §17 уточняет §13. 80% разработка / 20% ошибки и проверки; пока №4/№14 внешне заблокированы, 35% Android API 31–37, 30% автономная музыка, 15% APK/выпуск, 10% ошибки, 10% необходимые проверки. При новых независимых доказательствах вернуть №4/№14 на критический путь. Десять завершённых направлений и все ограничения сохраняются.

### Рабочие блоки и зависимости

- Android: выделить остаточные реальные совместимостные требования по разрешениям/отзыву, lifecycle Activity/Service, фону/фокусу/маршрутам, хранилищу/ресурсам и восстановлению; закрывать группы, переиспользуя существующие Java/TS модули. Не объявлять поддержку устройства по компиляции.
- Музыка: использовать существующий typed MusicEngine и fermata-session-engine, fermata-session, live-inputs, planner, preferences, adaptive-midi-source, continuous-midi-scores, verified-midi-pcm-bridge, generated-pcm-session, native-pcm; завершать Play/Stop/Pause/восстановление/подтверждение ошибок и очереди как функциональный блок, сохранять WAV и подлинные музыкальные границы. Не выдавать новый Play за точное продолжение. Не добавлять промежуточные дубли, новые модели или UI. Реальный звук после независимых gates.
- Упаковка: завершить целевой CI и APK/AAB релизный путь; точные хеши и состав, ABI, разрешения, notices, подписываемый комплект и проверяемые байты доставки по действующим контрактам. Не публиковать неподтверждённое.
- Fermata/MNN: оригинальные 16 velocity, полная подлинная цепь MNN→REMI+→MIDI→Sonivox→PCM, 60–120 секунд, естественный EOS, выбранные жанры/инструменты и исходные ноты. Лицензии: независимый допуск точного состава модели, токенизатора, JNI/MNN, Sonivox, embedded soundbank, NDK и notices; только утверждённые лицензии. Не повторять исчерпанные проверки, обращаться к внешним лицам только с разрешения. BLOCKED/generationReady=false/LIVE off/require_music_bundle=false/production Engine UNAVAILABLE до допуска. SkyTNT резерв.

### Техническое ускорение CI

Фактически android_build.yml запускается почти на все программные изменения, fermata-mnn.yml включает fermata-session.ts и общие скрипты в paths. Fermata №95 success, exact-cache weights восстановлены, повторная конверсия пропущена, остальные задачи выполнялись. Сохранить работающий точный кеш, реализовать классификацию изменённых и транзитивных входов по AGENTS2.md §13.4 и §17.3, включая lockfile, toolchain, CI, общие верификаторы и защитные контракты; неясность/невалидный кеш ведёт к более широкому обязательному контролю. Не превращать пропуск в success. Документы — согласованность; TS — проектная типизация/связанные тесты; декодер — целевые интеграции; Android — необходимая компиляция/проверка; MNN/Sonivox — затронутые компоненты; лицензии/упаковка — точные инвентари и отрицательные тесты. Один итоговый прогон завершённого пакета и полный релизный цикл перед выпуском. Проверить маршрутизацию/обязательные статусы и ручной полный запуск до сокращённого режима; никаких обходов, изменений секретов или лимитов хранения. Exact cache keys, хеши, доказательства происхождения, разделение ordinary/text-only и Release bytes/browser_download_url остаются обязательными.

### Предварительный контроль и передача работы

APK №198 (47075272416) остановилась на test_startup_cancellation_is_scoped_to_current_request (1 failure из 147 Python-тестов), старая проверка строки if(openingAttempted)await session.stop() не учитывает новый контроль результата остановки. Сохранять смысл теста и усиленное поведение, а не отключать проверку. Потенциальный exactOptionalPropertyTypes конфликт присваивания undefined полю controls проверить проектным компилятором. Использовать точный tsconfig, связанные Python/Java/TS проверки, проверять source-contract dependencies перед коммитом, при возможности заменять хрупкий текстовый тест проверкой поведения; при недоступном локальном запуске честно фиксировать. Последний Fermata №95 success; APK №197 последний success, №198 не компилировалась. Следующий пакет исправляет дефекты и продолжает доступную разработку, а не заканчивается на проверке. Один безопасный атомарный main-коммит с актуальными тремя документами, один обязательный итоговый CI. Историю сохранять; актуальные блоки читать вначале, связанные исторические контракты по необходимости. Метрики: реальные законченные блоки, устранённые препятствия, сопоставимое время и повторные прогоны; ориентир 2–3 раза не гарантия и не норма процентов. Все оценки и статус прежнего кода — PROGRESS.md. Ручная приёмка вне программного backlog.

---

## 141. Техническое применение сокращённого рабочего цикла (03.12.2026)

Утверждённый пользователем полный перечень 11 исключений, 16 сокращений и 12 объединений с исходными номерами — AGENTS2.md §17.6; текущая очередь и оценки — PROGRESS.md. Это обязательная организация будущей работы, а не реализация CI или изменения архитектуры приложения. §139–140, §62/§126, безопасность и лицензирование сохраняются.

- **Получение данных и разработка (2/3, 4–7, 11–15, 16/17/18/20, 21–29):** фиксировать HEAD, пакетно получать необходимый контекст согласно §17.5, изучать только затронутый код, транзитивные зависимости и защитные контракты. Использовать готовую очередь. Не переанализировать неизменённое (19), не выполнять второстепенные улучшения (30), не переделывать готовые функции без ошибки (31), не проводить диагностику без конкретной задачи (41). Не добавлять лишних слоёв и моделей. Оптимизация ресурсов (27) связана с текущим функциональным блоком, некритическую комплексную оптимизацию оставить стабилизации.
- **Проверки (33–37, 39/40):** единый целевой контроль проектного TypeScript, source-contract и необходимых Python/Vitest/Java/Gradle проверок по влиянию изменений. Критические и необходимые тесты сразу (36); необязательное расширение на этапе стабилизации. Исправление причины ошибки и целевая перепроверка; не повторять неизменённые проверки (38). Не отменять обязательные интеграционные/защитные/релизные проверки. Недоступные ручные проверки (42) отдельно от программного backlog.
- **Документы и сохранение (43–49, 50–52):** один расчёт готовности в конце пакета (44), актуализация правил и фактической архитектурной точки (45/47), прогресса и всех 15 направлений, один атомарный коммит main с проверкой HEAD. Не скачивать все сохранённые файлы повторно (53), если подтверждение коммита/ветки и путей достаточно; при сомнении проверять только требуемое.
- **CI и публикация (54–56, 59/60):** предыдущий CI проверять по факту, при ошибке — конкретный сбой (9). Не ждать пассивно ни предыдущую (10), ни новую (58) сборку. Выполнять независимые задачи, пока CI выполняется, в пределах текущей сессии и без гонок/конфликтов. Один необходимый итоговый прогон по §140/AGENTS2.md §17.3; при неизменённых точных входах и валидном результате использовать кеш библиотек (56) и Fermata (57), включая весовую ревизию, токенизатор, MNN/Sonivox, ABI, toolchain, lockfile, параметры, хеши и доказательства лицензий. При несовпадении, повреждении, изменении зависимостей или новом защитном требовании пересобрать/проверить затронутое, при неясности расширить контроль. Не считать пропуск success, не отключать обязательные статусы. Перед выпуском полный релизный цикл с фактическими байтами APK/AAB, составом и проверкой Release URL; не публиковать старую APK как новую.
- **Отчёт (61–65/67):** единый краткий результат без повторов (66), фактические статусы CI и публикации, все 15 направлений, прирост, блокеры и точка продолжения. Недоступная ручная приёмка отдельно.

Текущий программный HEAD d57087124989cf4c72e24c26a0448fbd2abc660b, ошибку APK №198 и потенциальную strict TS проблему не считать исправленными этим документом. Fermata №95 success, APK №197 последняя подтверждённая согласно PROGRESS.md; реальный звук и выпуск остаются закрыты независимой оригинальной 16-bin velocity и точным лицензионным допуском. BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE; SkyTNT резерв. Никакого изменения исходников, workflow, архитектурных контрактов, допусков или процентов этим документальным пакетом.

---

## 142. Аппаратные кадры, освобождение аудиовыхода и процессный контракт Android (03.12.2026)

- SoundWorldPlaybackHead отдаёт накопленный проверенный playedFrames, включая unsigned wrap. SoundWorldPlaybackService сбрасывает на новый сеанс и обновляет в synchronized refreshPlaybackHead текущего track/session; публикует с acceptedFrames/writtenFrames, а plugin без службы сообщает 0 и глобальный hasOutputOwner(). confirmedPlaybackFrames допускает только matching session, serviceActive/readyForPcm, отсутствие ошибки и непротиворечивые целые счётчики. fermata-session использует имеющийся status monitor, engine принимает строго возрастающие положительные кадры своего owner, выдаёт позицию 120-секундного сегмента (120 на точной границе), не подставляет очередь/фиктивный clipId. Старые callback после Stop не принимаются.
- Stop/Pause: delete controls соответствует strict exactOptionalPropertyTypes. Stop из PAUSED снимает состояние без нового звука. confirmNativeAudioReleased ограниченно опрашивает статус: serviceActive=false, writerActive=false, sessionId=0, readyForPcm=false, audible=false. Глобальный WRITER_OWNER может жить после onDestroy. finally после попытки открытия требует результат session.stop и доказательство освобождения; awaitingNativeRelease удерживает барьер следующего сеанса при неподтверждённой очистке. Ошибки не скрыты. Никакого автоматического Play; Pause/Resume с прежней ноты пока не реализован. Timeout команды не означает успех.
- Android plugin отклоняет новые appendPcm после handleOnDestroy; уже начатая работа не объявляется отменённой. Configurator AndroidManifest и verifier compiled AXML запрещают иной process приложения/служб и isolatedProcess/externalService; процессное владение необходимо для статических session ID. Положительные/отрицательные фикстуры, без новых разрешений.
- Причина APK №198 исправлена: обновлён контракт scoped cleanup и обязательного результата Stop/освобождения. Локальный точный PlaybackHeadTest (git SHA обоих файлов сверены) javac/java PASS; полные tsc/Vitest/Python/Gradle и новый APK не подтверждены до CI. Маршрутизация CI и полный релизный цикл не завершены. Внешние оригинальная 16-bin velocity и независимый лицензионный допуск неизменны. BLOCKED/generationReady=false/LIVE off/require_music_bundle=false/production Engine UNAVAILABLE, SkyTNT резерв. Оценки и следующая точка — PROGRESS.md.

---

## 143. Отмена допуска, восстановление датчиков, Android foreground и ранний CI (03.12.2026)

- fermata-session-engine: отменяемый read-only admission через AbortSignal и bounded withTimeout(10000); отмена/таймаут отзывают результат, late authorize не запускает inspect/рендер. checkAvailability также ограничен. При reentrant transition прерывается доставка старого state, исключения наблюдателей изолированы. Это не отмена внешнего read-only запроса на аппаратном уровне, не снятие допуска.
- fermata-live-inputs: ambiguous ERROR/TIMEOUT/rejected start удерживает cleanup ownership, но не авторизует события. stopOwned отзывает micEpoch/stepsEpoch до вызовов Android; close закрывает подписки немедленно, при неподтверждённом stop отклоняет результат и допускает retry. fermata-session pendingLiveClose сохраняет старый cleanup между wrappers, перед новым сеансом требует подтверждения. При смене маршрута синхронно закрывается evidence fence, routeRevision отбрасывает промежуточные команды, при ошибке выполняется cleanup. Датчики остаются необязательными для музыки, однако неизвестный результат ранее начатого захвата нельзя трактовать как освобождение. Новые тесты поведения, не реальные аппаратные проверки.
- SoundWorldPlaybackPlugin: ветка нового запуска требует getActivity().getLifecycle() RESUMED и не destroyed/finishing; уже подтверждённый текущий playback может продолжаться в фоне. configure_android_manifest и compiled AXML verifier защищают MainActivity от отдельного процесса, disabled/non-exported, compiled verifier требует ровно одну запись. Сохранены private services, разрешения и ограничения SDK.
- APK workflow: Python/Java preflight перед bun install --frozen-lockfile, TypeScript/Vitest после точной установки; manual workflow также Bun 1.4.4 и frozen lock. Не пропускать обязательные тесты, не менять проверенные модельные кеши. Ошибка APK №199 исправлена null-safe явным guard и точным обновлением контракта; 15 прямых проверок соответствия исходников выполнены, полноценные тесты/сборка ожидают фактического CI. Fermata №96 success. Маршрутизация тяжёлых CI задач и подписанный релиз ещё не завершены.
- Внешние условия №4/14 сохранены, BLOCKED, generationReady=false, LIVE off, require_music_bundle=false, production Engine UNAVAILABLE. SkyTNT резерв. Pause пока завершает сеанс, Resume — новый Play; точное возобновление не заявлять. Все оценки и текущая очередь — PROGRESS.md.

---

## 144. Возврат подтверждённой атмосферы, независимая очистка датчиков, SHA-256 публикации (03.12.2026)

- MusicControlPlanner хранит ровно одно предыдущее подтверждённое состояние атмосферы с оригинальным evidenceAt, без аудиоданных и без выдачи несуществующего события. undoAtmosphereChange принимает только актуальные (до 30 секунд) предыдущую и текущую сцены без lock/music-only, очищает предыдущую, сохраняет original timestamp, сбрасывает bird evidence, ставит cooldown от явной команды. Consent/route/expiry отзывают предыдущую сцену. Live controls проверяют текущий capture epoch, видимость, отсутствие pending route; revision отзывает только незапущенную композицию; engine делегирует существующую typed команду, не меняет UI. Это не воспроизведение предыдущего звука и не новая функция Studio.
- stopMic/stopSteps независимы: немедленно отзывают собственный epoch, старые evidence и сохраняют владельца до подтверждения Android. Ambiguous start и ошибочный route освобождают только соответствующую ветку. Явный revokePaceEvidence защищает от одинаковой миллисекунды. stopOwned одновременно освобождает обе ветки и сбрасывает planner при полном останове. Никаких новых разрешений, автоматического открытия датчиков после Stop или изменения готового нативного capture policy.
- publish_apk_release.sh сравнивает GitHub asset.digest SHA-256 с точным локальным содержимым обоих файлов, размером, uploaded, ожидаемыми browser_download_url и уникальным набором двух файлов; при нарушении прежний fail-closed cleanup. publish_codemagic_release.py проверяет также digest upload receipt, повторно сверяет оба assets потоковым SHA-256 через release ID, прежде чем подтверждать публикацию; отсутствие/несовпадение digest не означает успех. Mock tests покрывают digest, ссылки, дубликаты. GitHub APK workflows выполняют тест публикации до загрузки зависимостей/Gradle, основной включает Codemagic контракт; не ослабляют финальную реальную проверку. Release API предыдущего APK №200 подтвердил digest обоих файлов. Это диагностическая доставка; не допуск модели.
- CI предыдущего пакета APK №200 и Fermata №97 success, локальный точный скрипт текущего пакета bash -n + 8/8 mock GH PASS. Остальные новые тесты/сборка не подтверждены до CI. Полный локальный проект не доступен из-за DNS. BLOCKED/generationReady=false/LIVE off/require_music_bundle=false/production Engine UNAVAILABLE, SkyTNT резерв. Оценки, независимые допуски и следующая точка в PROGRESS.md.

---

## 145. Независимые команды датчиков, отзыв музыкального контекста и точный кеш Android CLI (03.12.2026)

- Native-sensors сохраняет serial diagnosticOperations, но liveMicCommand/liveStepCommand имеют независимые fencing epochs. Новая команда микрофона отзывает лишь прежнюю микрофонную команду, новая команда шагомера — лишь шагомерную. Полная диагностика/stopSensorDiagnostics инвалидирует обе ветки и использует прежний полный cleanup; live-операции отзывают pending diagnostics посредством diagnosticEpoch. Неизвестный исход микрофонного запуска очищается через stopAnalysis без stopSteps. Ambient observation epoch изменяется до Stop. Моки проверяют независимость, глобальный Stop и отказ микрофона. Не подмена аппаратной проверки.
- fermata-live-inputs отмечает наличие подтверждённого контекста; явное лишение источника (visibility, route, stopMic/stopSteps) инвалидирует revision при наличии соответствующего evidence. Ordinary observations не меняют revision; полное revokeEvidence очищает оба признака. AdaptiveMidiSource уже отзывает stale unplayed scores через matching revision и bounded replacement, а ранее принятый PCM остаётся неизменным. На повторную потерю уже отозванных данных новая ревизия не начисляется. Это не обещание мгновенного нового звука и не точная пауза.
- SoundWorldPlaybackPlugin.pause/stop проверяет destroyed и при вызове, и в queued lifecycleHandler перед глобальным revokeStartRequests. Сохранены прежние команды актуальной Activity, фоновой службы и MediaSession, без новых permissions. Недоступный старый экземпляр не может отменять новый аудиосеанс.
- android_build.yml и soundworld-android.yml: actions/cache@v4 только архив /tmp/android-cli.zip, точный ключ linux-15859902 + pinned SHA-256, без широкого fallback. Проверка локального архива до reuse, при отсутствии/несовпадении скачать исходный pinned archive; обязательный SHA-256 перед распаковкой, никаких сокращений проверок Gradle и подписей. Реальное ускорение измерять после CI; не заявлять кеш hit заранее. Новый общий Python workflow contract. Модельные кеши и все независимые допуски без изменений.
- APK №201 success с подтверждёнными обоими Release assets, Fermata №97 success. Текущие 9 source/CI сопоставлений PASS, полный проект недоступен локально из-за DNS; новые автотесты/сборка ещё не подтверждены. BLOCKED/generationReady=false/LIVE off/require_music_bundle=false/production Engine UNAVAILABLE, SkyTNT резерв. Pause завершает службу, Resume новый Play. Текущая очередь и прогресс — PROGRESS.md.

---

## 146. Нативная retained pause и безопасная структура AAB (03.12.2026)

- SoundWorldPlaybackService.retainAudioPause(expectedSession) требует current genuine PCM session, initialized playing AudioTrack и playedFrames>0. Выполняет pause без flush, удерживает PCM queue, уже выбранный packet и его cursor, session ID и hardware playback head. retainedPause отдельна от terminal paused. Writer awaitRetainedResume под monitor освобождает lock через wait; проверяет current owner перед продолжением, в hold не принимает новые PCM (BACKPRESSURE). 120 секунд — предел удержания ресурса, затем terminal cleanup; это защитный инженерный лимит, не обещание бесконечной паузы. Stop/focus/noisy/teardown очищают очередь и notifyAll; сохранена прежняя terminal Pause. Resume того же track только по явному вызову и проверенному session/route, не при авто-событии. Предыдущий private output при неизвестном/публичном маршруте приводит к остановке, а не выдаче звука на динамик. SoundWorldPlaybackHead.observePauseRevision сбрасывает stall/playing time fence один раз за hold, не меняет count/unsigned wrap. LIVE только после фактического нового продвижения head.
- SoundWorldPlaybackPlugin retainPause/resumeRetained проверяют destroyed до и внутри queued callback, точный ID, RESUMED Activity для Resume. native-pcm.setNativeRetainedPause захватывает authorized id/generation, запрещает concurrent transition/PCM и START, требует producer quiescence (pendingPcmWrites=0), matching receipt/status retainedPause и inaudible при hold. При неизвестном ответе вызывает terminal Stop только для текущей generation. Поздний ответ не возобновляет старый сеанс. authorizedNativeAudioSessionId дополнительно связывает первый status с реально допущенным native session перед renderer.bindAudioSession.
- **Граница готовности:** retained pause на уровне нативного writer/bridge реализована, но не подключена к active continuous producer/MusicEngine. Следующий пакет должен обеспечить quiescence на packet boundary, согласовать generation/render/PCM deadlines и sensor lifecycle, state/position, Stop/focus/timeout/WAV cleanup. Обычный Pause завершает службу, Resume — новый Play; не выдавать готовность пользовательской точной паузы, не подключать production engine или обходить допуски.
- verified_bundle_entries применяется к проверке unsigned AAB и payload_hashes при локальной проверке/подписи: reject traversal/absolute/empty components/backslash/control characters, duplicate canonical names, file-directory collision, special/symlink/encrypted ZIP entries. Никакие license/ABI/ELF/YAMNet/signer fingerprint проверки не сняты. Тот же существующий CI marker [diagnostic-aab] запрашивает локальную runner build/check unsigned diagnostic AAB без публикации и подписи. Не выдавать build request как успешный AAB. Новый CI не подтверждён.
- APK №202/Fermata №98 success; точные два Java blobs с локальным javac/java PASS, isolated helper 13/13 PASS. Полный проект локально недоступен (DNS); новый CI необходим. Внешние оригинальная 16-bin velocity и независимый полный license clearance неизменны; BLOCKED/generationReady=false/LIVE off/require_music_bundle=false/production Engine UNAVAILABLE, SkyTNT резерв. Очередь и оценки в PROGRESS.md.
