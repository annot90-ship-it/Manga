/**
 * Справочник облаков и системных окон (bubbleDirectory.ts)
 * Автоматически подготовлен для чтения ИИ и маршрутизации озвучки.
 *
 * Дата сборки: 2026-12-20
 * Типов облаков и окон: 30
 * Проанализированных тайтлов (гл. 1–2): 90
 * Включает эталонный разбор: «Некромант! Я — катастрофа!» (Disastrous Necromancer)
 *
 * Маршрутизация голосов:
 * - 'character' — речь, крик, шёпот, мысли, телепатия, толпа (пол подбирает ваша программа)
 * - 'narrator'  — системные окна, статус, карточки навыков, лор, рамки рассказчика
 * - 'skip_sfx'  — звуковые эффекты (БАМ, ДИНЬ!, ВЖУХ) и фоновые вывески
 */

export type VoiceOwner = 'character' | 'narrator' | 'skip_sfx';
export type ContentOrigin = 'JP' | 'KR' | 'CN';
export type PageFormat = 'pages-rtl' | 'webtoon-vertical' | 'hybrid';
export type BubbleGroup = 'dialogue' | 'thought' | 'emotion' | 'system_ui' | 'narration' | 'audio_sfx';

export interface VisualSignature {
  shape: string;
  border: string;
  fill: string;
  tail: string;
  typography: string;
  accentHex?: string;
}

export interface BubbleArchetype {
  id: string;
  nameRu: string;
  nameEn: string;
  voiceOwner: VoiceOwner;
  group: BubbleGroup;
  origins: ContentOrigin[];
  visual: VisualSignature;
  aiIndicators: string[];
  disambiguationRule: string;
  exampleText: string;
  genderAutoDetectNote: string;
  priority: number;
  featuredInNecromancer?: boolean;
}


export interface NecromancerOpeningWindow {
  id: string;
  chapterRef: string;
  orderIndex: number;
  titleRu: string;
  archetypeId: string;
  voiceOwner: VoiceOwner;
  visualDescription: string;
  colorPalette: string[];
  sampleContent: string;
  aiParsingRule: string;
}


export interface TitleBubbleProfile {
  id: string;
  titleRu: string;
  titleOriginal: string;
  origin: ContentOrigin;
  format: PageFormat;
  genre: string;
  readingDirection: 'rtl' | 'vertical' | 'ltr';
  hasSystemWindows: boolean;
  dominantPalette: string;
  ch1ArchetypeIds: string[];
  note: string;
  featured?: boolean;
}


export const BUBBLE_ARCHETYPES: readonly BubbleArchetype[] = [
  {
    "id": "char_speech_oval",
    "nameRu": "Обычная речь (овал с хвостиком)",
    "nameEn": "Standard Oval Speech Bubble",
    "voiceOwner": "character",
    "group": "dialogue",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Гладкий овал, круг или скруглённый прямоугольник",
      "border": "Тонкий сплошной чёрный контур 1.5–2.5px",
      "fill": "Чистый белый (#FFFFFF), иногда мягкий кремовый",
      "tail": "Острый треугольный хвостик к рту или телу говорящего",
      "typography": "Ровный прямой гротеск или комикс-шрифт"
    },
    "aiIndicators": [
      "Замкнутый белый овал с чётким контуром",
      "Есть выраженный хвостик к персонажу в кадре",
      "Нет иконок статов, угловых скобок и рамок интерфейса"
    ],
    "disambiguationRule": "Если внутри белый фон и есть хвостик — всегда character, даже если рядом тёмный фон или панель.",
    "exampleText": "Подожди, экзамен на пробуждение начинается прямо сейчас.",
    "genderAutoDetectNote": "Программа сопоставляет хвостик с ближайшим персонажем и назначает мужской или женский голос.",
    "priority": 100,
    "featuredInNecromancer": true
  },
  {
    "id": "char_speech_merged",
    "nameRu": "Сдвоенное / связное облако речи",
    "nameEn": "Connected Double Speech Bubble",
    "voiceOwner": "character",
    "group": "dialogue",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Два или три перетекающих друг в друга овала",
      "border": "Единый непрерывный чёрный контур",
      "fill": "Белый (#FFFFFF)",
      "tail": "Один хвостик только у первого или крайнего сегмента",
      "typography": "Стандартный шрифт диалога"
    },
    "aiIndicators": [
      "Общий контур без разделяющей черты между пузырями",
      "Один говорящий произносит несколько коротких фраз подряд"
    ],
    "disambiguationRule": "Озвучивать единым персонажем без смены пола голоса между сегментами.",
    "exampleText": "Не может быть... У него правда скрытый класс?",
    "genderAutoDetectNote": "Весь кластер наследует голос персонажа, на которого указывает общий хвостик.",
    "priority": 95,
    "featuredInNecromancer": true
  },
  {
    "id": "char_speech_offpanel",
    "nameRu": "Речь за кадром (хвостик к краю)",
    "nameEn": "Off-Panel Speech Bubble",
    "voiceOwner": "character",
    "group": "dialogue",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Обычный овал у границы панели",
      "border": "Тонкий чёрный контур, иногда разорван у края",
      "fill": "Белый (#FFFFFF)",
      "tail": "Короткий хвостик наружу за пределы фрейма или внутрь без лица",
      "typography": "Стандартный шрифт диалога"
    },
    "aiIndicators": [
      "Хвостик указывает в пустоту или за рамку панели",
      "Упоминание следующего спикера в соседней панели"
    ],
    "disambiguationRule": "НЕ отдавать рассказчику автоматически — это живая реплика персонажа вне текущего ракурса.",
    "exampleText": "Следующий! Линь Моюй, подойди к камню пробуждения!",
    "genderAutoDetectNote": "Если спикер не виден, использовать контекст предыдущей/следующей панели.",
    "priority": 90,
    "featuredInNecromancer": true
  },
  {
    "id": "char_speech_crowd",
    "nameRu": "Реплики толпы / фон массовки",
    "nameEn": "Crowd Chatter Micro-Bubbles",
    "voiceOwner": "character",
    "group": "dialogue",
    "origins": [
      "KR",
      "CN",
      "JP"
    ],
    "visual": {
      "shape": "Мелкие овалы без хвостика или полупрозрачный текст сбоку от толпы",
      "border": "Очень тонкий серый/чёрный контур или лёгкая обводка букв",
      "fill": "Белый 85–95% непрозрачности",
      "tail": "Отсутствует или направлен в группу людей",
      "typography": "Уменьшенный кегль, часто слегка наклонный"
    },
    "aiIndicators": [
      "Несколько коротких восклицаний рядом с силуэтами учеников/зрителей",
      "Фразы вроде «Ого!», «Это же...», «Смотрите!»"
    ],
    "disambiguationRule": "Читать как character (голоса массовки), НЕ как системного рассказчика.",
    "exampleText": "Это же S-ранг! Какой невероятный талант!",
    "genderAutoDetectNote": "Чередовать нейтральные голоса массовки (муж./жен.) при наличии нескольких мини-облаков.",
    "priority": 80,
    "featuredInNecromancer": true
  },
  {
    "id": "char_thought_cloud",
    "nameRu": "Облако мыслей (пузырьки-цепочка)",
    "nameEn": "Thought Cloud Bubble",
    "voiceOwner": "character",
    "group": "thought",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Волнистый контур облака или лепестков",
      "border": "Сплошной или мягкий серый/чёрный контур",
      "fill": "Белый или слегка голубоватый (#F8FAFC)",
      "tail": "Цепочка из 2–4 уменьшающихся кружков к голове персонажа",
      "typography": "Стандартный или слегка более мягкий шрифт"
    },
    "aiIndicators": [
      "Есть хвост из кружков-пузырей вместо треугольника",
      "Фестончатый («облачный») внешний контур"
    ],
    "disambiguationRule": "Внутренний монолог героя — это character (с фильтром «мысли»), НЕ narrator.",
    "exampleText": "Сестра уже давно ждёт моего пробуждения. Я не подведу.",
    "genderAutoDetectNote": "Обязательно совпадает с голосом мыслящего персонажа.",
    "priority": 98,
    "featuredInNecromancer": true
  },
  {
    "id": "char_thought_radial",
    "nameRu": "Внутренний монолог (лучистый овал)",
    "nameEn": "Radiating Inner Monologue (Flash Bubble)",
    "voiceOwner": "character",
    "group": "thought",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Овал без жёсткого контура с расходящимися чёрными линиями по краю",
      "border": "Серия тонких радиальных штрихов («вспышка мыслей»)",
      "fill": "Белый градиент к прозрачному",
      "tail": "Без хвостика",
      "typography": "Обычный или чуть крупнее обычного, центрированный"
    },
    "aiIndicators": [
      "По периметру видны короткие лучи/реснички (speedlines)",
      "Находится рядом с крупным планом глаз или лица героя",
      "Текст от первого лица («я», «мой», «почему?»)"
    ],
    "disambiguationRule": "Классический приём манги/манхвы для мыслей, НЕ путать с криком и НЕ путать с диктором.",
    "exampleText": "Моя сила духа... она растёт сама по себе!",
    "genderAutoDetectNote": "Назначать голос того персонажа, чей крупный план показан в кадре.",
    "priority": 92,
    "featuredInNecromancer": true
  },
  {
    "id": "char_thought_soft_box",
    "nameRu": "Мысль в мягкой рамке (вебтун)",
    "nameEn": "Webtoon Floating Thought Box",
    "voiceOwner": "character",
    "group": "thought",
    "origins": [
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Прямоугольник со скруглёнными или размытыми краями",
      "border": "Без рамки или очень тонкая серая линия 1px",
      "fill": "Полупрозрачный белый или мягкий градиент",
      "tail": "Отсутствует",
      "typography": "Ровный шрифт от 1-го лица"
    },
    "aiIndicators": [
      "Похоже на подпись, но текст строго от 1-го лица и выражает личную эмоцию",
      "Часто стоит поверх лица/спины главного героя"
    ],
    "disambiguationRule": "КРИТИЧНО: проверять местоимения («я», «мне», «мой») и контекст. Личное размышление — character, описание мира — narrator.",
    "exampleText": "Если я ошибусь сейчас, второго шанса больше не будет.",
    "genderAutoDetectNote": "Обычно голос главного героя (или POV-персонажа текущей сцены).",
    "priority": 86
  },
  {
    "id": "char_shout_starburst",
    "nameRu": "Крик / взрывная эмоция (шипастое)",
    "nameEn": "Jagged Shout / Starburst Bubble",
    "voiceOwner": "character",
    "group": "emotion",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Звёздчатый многоугольник с острыми шипами",
      "border": "Толстый чёрный контур (2.5–5px) или красный/чёрный с заливкой",
      "fill": "Белый, бледно-жёлтый или градиентный всплеск",
      "tail": "Резкий длинный шип к кричащему персонажу",
      "typography": "Жирный крупный шрифт, часто восклицательные знаки"
    },
    "aiIndicators": [
      "Острые неровные углы/шипы по всему периметру",
      "Крупный жирный текст, восклицательные знаки (!, !!, ?!)"
    ],
    "disambiguationRule": "Всегда character с повышенной экспрессией/громкостью. Исключение: если внутри явные цифры урона/SFX («БАМ!»).",
    "exampleText": "Скрытый уникальный класс! Это невозможно!!",
    "genderAutoDetectNote": "Подбирать голос говорящего с пометкой emotion=\"shout\".",
    "priority": 96,
    "featuredInNecromancer": true
  },
  {
    "id": "char_whisper_dashed",
    "nameRu": "Шёпот / тихая реплика (пунктир)",
    "nameEn": "Whisper Dashed Bubble",
    "voiceOwner": "character",
    "group": "emotion",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Сплюснутый овал",
      "border": "Пунктирная или точечная линия",
      "fill": "Белый или слегка полупрозрачный",
      "tail": "Короткий пунктирный хвостик",
      "typography": "Уменьшенный тонкий шрифт, многоточия"
    },
    "aiIndicators": [
      "Прерывистая (dashed/dotted) граница пузыря",
      "Мелкий размер шрифта относительно соседних облаков"
    ],
    "disambiguationRule": "Character с тихой подачей/шёпотом.",
    "exampleText": "Тише... кажется, оно смотрит прямо на нас.",
    "genderAutoDetectNote": "Голос персонажа, пониженная громкость и спокойный тембр.",
    "priority": 90
  },
  {
    "id": "char_dark_aura",
    "nameRu": "Тёмная / зловещая речь (чёрное облако)",
    "nameEn": "Dark Menacing / Aura Bubble",
    "voiceOwner": "character",
    "group": "emotion",
    "origins": [
      "KR",
      "CN",
      "JP"
    ],
    "visual": {
      "shape": "Рваный, дымчатый или острый овал с тёмным свечением",
      "border": "Неровный чёрный, тёмно-фиолетовый или багровый контур",
      "fill": "Чёрный (#0B0D14) или тёмно-графитовый",
      "tail": "Острый или дымящийся хвостик к персонажу",
      "typography": "Белый, бледно-голубой или красный контрастный шрифт",
      "accentHex": "#7C3AED"
    },
    "aiIndicators": [
      "Тёмная заливка с органическими/дымчатыми краями (НЕ строгий прямоугольник)",
      "Рядом лицо героя, злодея или нежити с подавляющей аурой"
    ],
    "disambiguationRule": "ВАЖНО: отличать от тёмного системного окна! У зловещего облака неровные/рваные края и хвостик — это character, а не system_ui.",
    "exampleText": "Умри. Твоя душа теперь принадлежит мне.",
    "genderAutoDetectNote": "Голос персонажа с низким тоном / реверберацией угрозы.",
    "priority": 94,
    "featuredInNecromancer": true
  },
  {
    "id": "char_tremble_wavy",
    "nameRu": "Страх / дрожь / слабость (волнистое)",
    "nameEn": "Trembling / Shaky Bubble",
    "voiceOwner": "character",
    "group": "emotion",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Деформированный дрожащий овал",
      "border": "Дрожащая волнистая («стекающая») линия",
      "fill": "Белый или бледно-серый",
      "tail": "Кривой тонкий хвостик",
      "typography": "Пляшущий, неровный или ослабленный шрифт"
    },
    "aiIndicators": [
      "Волнистая неровная линия границы (не ровный овал и не острые шипы)",
      "Часто заикание в тексте («Н-не может...»)"
    ],
    "disambiguationRule": "Эмоциональная речь персонажа — character.",
    "exampleText": "Э-это... армия скелетов?! Их же сотни!",
    "genderAutoDetectNote": "Голос персонажа с тремором/паникой.",
    "priority": 88
  },
  {
    "id": "char_comedy_pastel",
    "nameRu": "Комедийное / чиби-облако",
    "nameEn": "Chibi / Comedic Bubble",
    "voiceOwner": "character",
    "group": "emotion",
    "origins": [
      "CN",
      "KR",
      "JP"
    ],
    "visual": {
      "shape": "Мягкая «клякса», слегка перекошенный прямоугольник или сердечко",
      "border": "Тонкая цветная или нарисованная от руки линия",
      "fill": "Светло-розовый, жёлтый, голубой или белый",
      "tail": "Короткий округлый хвостик",
      "typography": "Округлый игривый шрифт"
    },
    "aiIndicators": [
      "Чиби-стиль персонажа в кадре",
      "Пастельный тон пузыря, смешной/саркастичный комментарий"
    ],
    "disambiguationRule": "Всегда character, шутливая интонация.",
    "exampleText": "Эй, не смотри на меня так, я всего лишь скелет!",
    "genderAutoDetectNote": "Определять по чиби-персонажу рядом.",
    "priority": 75
  },
  {
    "id": "char_telepathy_glow",
    "nameRu": "Телепатия / голос души / эхо",
    "nameEn": "Telepathy / Spirit Link Bubble",
    "voiceOwner": "character",
    "group": "emotion",
    "origins": [
      "CN",
      "KR"
    ],
    "visual": {
      "shape": "Овал или ромбовидное облако с двойным светящимся ореолом",
      "border": "Голубая, золотая или сиреневая неоновая обводка",
      "fill": "Белый с мягким внутренним свечением",
      "tail": "Волнистый «молниевидный» хвостик или без хвоста",
      "typography": "Светлый или цветной курсив/чистый гротеск",
      "accentHex": "#06B6D4"
    },
    "aiIndicators": [
      "Двойное мягкое цветное свечение вокруг овала (чаще в культивации/сянься)",
      "Зигзаг/волна-хвостик к голове или талисману"
    ],
    "disambiguationRule": "Если говорит дух, система с личностью или культиватор через передачу голоса — character (не сухой диктор).",
    "exampleText": "Малыш, твоё тело идеально подходит для моего наследия.",
    "genderAutoDetectNote": "Если голос древнего духа/артефакта — использовать характерный мужской/женский тембр с лёгким эхом.",
    "priority": 87
  },
  {
    "id": "char_electronic_device",
    "nameRu": "Телефон / рация / динамик / ТВ",
    "nameEn": "Electronic / Radio Speech Bubble",
    "voiceOwner": "character",
    "group": "dialogue",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Прямоугольник со скошенными углами или жёсткий овал",
      "border": "Угловатый контур с зигзагообразным хвостиком",
      "fill": "Белый, светло-серый или бледно-голубой",
      "tail": "Хвостик в виде молнии к телефону/микрофону/динамику",
      "typography": "Слегка угловатый или моноширинный шрифт"
    },
    "aiIndicators": [
      "Хвостик в форме молнии (zigzag)",
      "Рядом нарисован смартфон, рация, громкоговоритель или экран"
    ],
    "disambiguationRule": "Если передаёт живую речь человека — character с радио-фильтром; если автоматическое объявление без человека — narrator.",
    "exampleText": "Алло? Собрание гильдии перенесли на полдень.",
    "genderAutoDetectNote": "Определять по имени абонента/контексту звонка.",
    "priority": 84
  },
  {
    "id": "char_floating_unbordered",
    "nameRu": "Свободная реплика без рамки (возле лица)",
    "nameEn": "Unbordered Side-Remark Text",
    "voiceOwner": "character",
    "group": "dialogue",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Текст без пузыря, иногда с тонкой белой обводкой букв",
      "border": "Отсутствует",
      "fill": "Отсутствует (на фоне кадра)",
      "tail": "Отсутствует",
      "typography": "Рукописный или мелкий аккуратный шрифт рядом с героем"
    },
    "aiIndicators": [
      "Короткая фраза-реакция рядом с головой/плечом персонажа",
      "Не похоже на звукоподражание и не похоже на заголовок локации"
    ],
    "disambiguationRule": "Тихая ремарка («Хм?», «Понял», «Вот оно как») — это character, НЕ narrator и НЕ SFX.",
    "exampleText": "Хм... даже не пошевелился.",
    "genderAutoDetectNote": "Привязывать к персонажу, расположенному ближе всего к тексту.",
    "priority": 72,
    "featuredInNecromancer": true
  },
  {
    "id": "char_colored_speaker_bubble",
    "nameRu": "Именное цветное облако персонажа",
    "nameEn": "Signature Colored Character Bubble",
    "voiceOwner": "character",
    "group": "dialogue",
    "origins": [
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Обычный овал, но с фирменной цветной заливкой или рамкой",
      "border": "Цветной контур (например, золотой, алый, бирюзовый)",
      "fill": "Светло-тонированный или насыщенный тёмный цвет персонажа",
      "tail": "Стандартный хвостик",
      "typography": "Белый или контрастный шрифт",
      "accentHex": "#2563EB"
    },
    "aiIndicators": [
      "Постоянный уникальный цвет пузырей, закреплённый за конкретным героем/духом/питомцем",
      "Овальная форма с хвостиком"
    ],
    "disambiguationRule": "Цвет используется автором для быстрого узнавания спикера (часто дух/дракон/система-личность). Это character.",
    "exampleText": "Не волнуйся, хозяин, эти мелочи я возьму на себя!",
    "genderAutoDetectNote": "Хранить маппинг colorHex -> speakerId для стабильного голоса.",
    "priority": 89
  },
  {
    "id": "sys_status_glass_blue",
    "nameRu": "Системное окно статуса (тёмное стекло / неон)",
    "nameEn": "Holographic Status Panel (Dark Blue / Cyan)",
    "voiceOwner": "narrator",
    "group": "system_ui",
    "origins": [
      "CN",
      "KR"
    ],
    "visual": {
      "shape": "Строгий прямоугольник или панель со срезанными углами (HUD)",
      "border": "Светящаяся неоновая голубая/синяя рамка + угловые скобки",
      "fill": "Полупрозрачный тёмно-синий или чёрный (#0A192F / rgba 88%)",
      "tail": "Отсутствует",
      "typography": "Чёткий техно-гротеск, выровненные строки «Параметр: Значение»",
      "accentHex": "#0EA5E9"
    },
    "aiIndicators": [
      "Наличие строгих HUD-углов, сетки, тонких разделителей",
      "Ключевые слова: Уровень, Класс, Имя, Сила, Ловкость, Дух, Здоровье, Навык",
      "Символы [ ], « », :, %, +, Ур."
    ],
    "disambiguationRule": "100% системное окно — ВСЕГДА narrator (нейтральный диктор/голос системы). Никогда не путать с мужским или женским персонажем.",
    "exampleText": "Имя: Линь Моюй | Класс: Некромант (Уникальный) | Уровень: 1 | Дух: 20",
    "genderAutoDetectNote": "Игнорировать пол персонажей в кадре — читать единым системным голосом.",
    "priority": 100,
    "featuredInNecromancer": true
  },
  {
    "id": "sys_awakening_gold",
    "nameRu": "Окно пробуждения / редкого класса (золотое)",
    "nameEn": "Class Awakening / Hidden Class Window (Gold)",
    "voiceOwner": "narrator",
    "group": "system_ui",
    "origins": [
      "CN",
      "KR"
    ],
    "visual": {
      "shape": "Парадный прямоугольник с декоративным верхом и лучами",
      "border": "Двойная светящаяся золотая, янтарная или фиолетово-золотая рамка",
      "fill": "Глубокий тёмно-золотой, тёмно-фиолетовый или чёрный градиент",
      "tail": "Отсутствует",
      "typography": "Крупный акцентный заголовок по центру + подзаголовок ранга",
      "accentHex": "#D97706"
    },
    "aiIndicators": [
      "Золотое или фиолетово-золотое сияние вокруг карточки уведомления",
      "Слова: «Поздравляем», «Пробуждение», «Уникальный класс», «Скрытый», «Божественный талант»"
    ],
    "disambiguationRule": "Окно глобального системного объявления — narrator (торжественный голос системы).",
    "exampleText": "Поздравляем! Пробуждение завершено. Получен единственный скрытый класс: Некромант!",
    "genderAutoDetectNote": "Единый голос системы/рассказчика.",
    "priority": 99,
    "featuredInNecromancer": true
  },
  {
    "id": "sys_quest_alert_red",
    "nameRu": "Предупреждение / квест / штраф (красное окно)",
    "nameEn": "Alert / Danger / Quest Window (Crimson)",
    "voiceOwner": "narrator",
    "group": "system_ui",
    "origins": [
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Строгий прямоугольник с полосой заголовка «ВНИМАНИЕ / !»",
      "border": "Ярко-красная или оранжевая светящаяся рамка",
      "fill": "Тёмно-бордовый / чёрный с красным свечением (#1F0A0E)",
      "tail": "Отсутствует",
      "typography": "Контрастный белый или красный капс-заголовок + описание",
      "accentHex": "#DC2626"
    },
    "aiIndicators": [
      "Значок восклицательного знака (!), слово «ВНИМАНИЕ», «ТРЕВОГА», «ЗАДАНИЕ», «ШТРАФ»",
      "Красная или алая рамка HUD"
    ],
    "disambiguationRule": "Всегда narrator (тревожная интонация системы).",
    "exampleText": "Внимание! Срок выполнения задания истекает. Награда: +1000 опыта.",
    "genderAutoDetectNote": "Единый голос системы, НЕ привязан к герою.",
    "priority": 97
  },
  {
    "id": "sys_skill_item_card",
    "nameRu": "Карточка навыка / таланта / предмета",
    "nameEn": "Skill / Talent / Item Tooltip Card",
    "voiceOwner": "narrator",
    "group": "system_ui",
    "origins": [
      "CN",
      "KR",
      "JP"
    ],
    "visual": {
      "shape": "Компактная карточка с иконкой слева/сверху и блоком описания",
      "border": "Тонкая рамка по редкости (белая, синяя, фиолетовая, золотая)",
      "fill": "Тёмно-сланцевый или пергаментный блок с разделительной чертой",
      "tail": "Отсутствует",
      "typography": "Название жирным + ранг/Ур. + строки эффектов и перезарядки",
      "accentHex": "#6366F1"
    },
    "aiIndicators": [
      "Слот под мини-иконку или эмблему",
      "Поля: «Эффект:», «Расход маны:», «Откат:», «Уровень:», «Божественный ранг»"
    ],
    "disambiguationRule": "Всегда narrator (информационный голос диктора/системы).",
    "exampleText": "Призыв скелета-воина (Ур. 1). Расход духа: 10. Призывает нежить по характеристикам мага.",
    "genderAutoDetectNote": "Единый нейтральный диктор.",
    "priority": 95,
    "featuredInNecromancer": true
  },
  {
    "id": "sys_floating_brackets",
    "nameRu": "Строка системного лога в скобках",
    "nameEn": "Floating System Prompt / Bracket Log",
    "voiceOwner": "narrator",
    "group": "system_ui",
    "origins": [
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Плавающая строка без коробки или тонкая полоска-подложка",
      "border": "Отсутствует или 1px линия сверху/снизу",
      "fill": "Прозрачный фон или слабая дымка",
      "tail": "Отсутствует",
      "typography": "Текст в квадратных [ ] или угловых « » скобках, голубой/белый/золотой",
      "accentHex": "#0284C7"
    },
    "aiIndicators": [
      "Квадратные скобки [ ] или тире перед уведомлением",
      "Фразы: «[Уровень повышен!]», «[Получен опыт +15]», «[Убит волк 2 ур.]»"
    ],
    "disambiguationRule": "Быстрые логи прокачки — narrator.",
    "exampleText": "[Убит: Гоблин-разведчик. Получено опыта: +25]",
    "genderAutoDetectNote": "Короткий чёткий голос системы.",
    "priority": 93,
    "featuredInNecromancer": true
  },
  {
    "id": "sys_classic_system_white",
    "nameRu": "Светлое системное окно (веб-роман / игра)",
    "nameEn": "Light Translucent System Window",
    "voiceOwner": "narrator",
    "group": "system_ui",
    "origins": [
      "KR",
      "JP",
      "CN"
    ],
    "visual": {
      "shape": "Аккуратный прямоугольник с лёгким скруглением",
      "border": "Тонкая синяя, серебряная или голубая рамка 1–2px",
      "fill": "Светло-белый/ледяной полупрозрачный (#F0F9FF / #FFFFFF 90%)",
      "tail": "Отсутствует",
      "typography": "Чёрный или тёмно-синий строгий шрифт без засечек",
      "accentHex": "#3B82F6"
    },
    "aiIndicators": [
      "Есть системная шапка «SYSTEM», «СИСТЕМА», «СООБЩЕНИЕ»",
      "Светлое окно отличается от речевого облака прямоугольной геометрией и отсутствием хвостика"
    ],
    "disambiguationRule": "Светлый фон не означает речь персонажа! Проверять отсутствие хвостика, прямоугольную рамку и системные маркеры.",
    "exampleText": "Сообщение: Вы впервые открыли доступ к магазину очков.",
    "genderAutoDetectNote": "Единый системный голос narrator.",
    "priority": 91
  },
  {
    "id": "nar_box_classic_rect",
    "nameRu": "Классическая рамка рассказчика (прямоугольник)",
    "nameEn": "Classic Narration Caption Box",
    "voiceOwner": "narrator",
    "group": "narration",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Строгий прямоугольник, прижатый к углу или краю кадра",
      "border": "Чёткая чёрная рамка 1.5–2px (иногда двойная)",
      "fill": "Белый, светло-серый или чёрный с белым текстом",
      "tail": "Отсутствует",
      "typography": "Аккуратный ровный книжный шрифт (иногда с засечками)"
    },
    "aiIndicators": [
      "Ровные 90° углы, прилегание к краю панели",
      "Повествование от 3-го лица («В тот год...», «Сотню лет назад...»)"
    ],
    "disambiguationRule": "Основной блок экспозиции и сюжета — ВСЕГДА narrator.",
    "exampleText": "Сто лет назад игры слились с реальностью, и мир изменился навсегда.",
    "genderAutoDetectNote": "Диктор/рассказчик (не зависит от персонажей в кадре).",
    "priority": 98,
    "featuredInNecromancer": true
  },
  {
    "id": "nar_webtoon_floating_band",
    "nameRu": "Атмосферный текст на тёмной полосе (вебтун)",
    "nameEn": "Webtoon Atmospheric Floating Narration",
    "voiceOwner": "narrator",
    "group": "narration",
    "origins": [
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Текст без рамки в широком вертикальном промежутке между кадрами",
      "border": "Отсутствует",
      "fill": "Фон страницы: чистый чёрный, тёмный градиент или чистый белый",
      "tail": "Отсутствует",
      "typography": "Крупный шрифт с увеличенным межстрочным интервалом, по центру"
    },
    "aiIndicators": [
      "Широкая пустая полоса прокрутки в вебтуне",
      "Поэтичное или вводное предложение пролога, без лиц рядом"
    ],
    "disambiguationRule": "Всегда narrator — создаёт кинематографичную паузу в начале главы.",
    "exampleText": "Монстры хлынули из подземелий. Человечество вступило в эпоху профессий.",
    "genderAutoDetectNote": "Плавный голос рассказчика.",
    "priority": 94,
    "featuredInNecromancer": true
  },
  {
    "id": "nar_time_location_banner",
    "nameRu": "Плашка времени / локации / названия главы",
    "nameEn": "Time, Location & Chapter Banner",
    "voiceOwner": "narrator",
    "group": "narration",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Горизонтальная лента или лаконичная подпись в углу кадра",
      "border": "Тонкая линия снизу или полупрозрачная тёмная подложка",
      "fill": "Тёмный скрим 60–80% или белый квадрат",
      "tail": "Отсутствует",
      "typography": "Широкий трекинг, жирный заголовок места или даты"
    },
    "aiIndicators": [
      "Даты, время, названия городов/школ/подземелий («Школа №1», «Через 3 дня», «Глава 1»)"
    ],
    "disambiguationRule": "Короткая дикторская отбивка — narrator (или настраиваемый пропуск заголовков).",
    "exampleText": "Школа №1 города Сихай. День всеобщего пробуждения.",
    "genderAutoDetectNote": "Спокойный голос диктора.",
    "priority": 85,
    "featuredInNecromancer": true
  },
  {
    "id": "nar_scroll_parchment",
    "nameRu": "Свиток / хроника / окно культивации (уся)",
    "nameEn": "Cultivation / Murim Parchment Scroll Box",
    "voiceOwner": "narrator",
    "group": "narration",
    "origins": [
      "CN",
      "KR"
    ],
    "visual": {
      "shape": "Горизонтальная или вертикальная панель со стилистикой свитка",
      "border": "Узорная золотая, бронзовая или чернильная рамка",
      "fill": "Тёплый пергамент (#F5EFE0) или тёмная тушь с золотом",
      "tail": "Отсутствует",
      "typography": "Каллиграфический или антиквенный шрифт (с засечками)",
      "accentHex": "#92400E"
    },
    "aiIndicators": [
      "Китае-/корейско-стилизованный орнамент в углах",
      "Названия техник, рангов ци, эпох, сект («Секта Горы Хуа»)"
    ],
    "disambiguationRule": "Лор, титулы и описания техник — narrator.",
    "exampleText": "Высшая техника: Искусство десяти тысяч мечей. Ступень: Великий Мастер.",
    "genderAutoDetectNote": "Эпический голос рассказчика.",
    "priority": 88
  },
  {
    "id": "nar_editorial_note",
    "nameRu": "Примечание переводчика / редактора",
    "nameEn": "Translator / Editor Footnote",
    "voiceOwner": "narrator",
    "group": "narration",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Мелкая строка на полях страницы или со звёздочкой *",
      "border": "Отсутствует или тонкая рамка с пометкой «П/п:»",
      "fill": "Прозрачный или светлый",
      "tail": "Отсутствует",
      "typography": "Очень мелкий курсив или сноска"
    },
    "aiIndicators": [
      "Начинается с «*», «П/п:», «Прим.:», «Т/н:»"
    ],
    "disambiguationRule": "Можно озвучивать как narrator либо отключить в настройках озвучки (флаг optionalFootnote).",
    "exampleText": "*П/п: Небожитель — высший ранг среди боевых профессий.",
    "genderAutoDetectNote": "Опционально пропускать в режиме погружения.",
    "priority": 55
  },
  {
    "id": "sfx_impact_art",
    "nameRu": "Звуковой эффект / ономатопея (SFX)",
    "nameEn": "Stylized Sound Effect (SFX)",
    "voiceOwner": "skip_sfx",
    "group": "audio_sfx",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Деформированный рисованный текст, встроенный в сцену",
      "border": "Жирная контрастная обводка самих букв (белая/чёрная/цветная)",
      "fill": "Градиент или сплошной цвет под настроение удара/вспышки",
      "tail": "Отсутствует",
      "typography": "Искривлённый, наклонный, рукописный или 3D-экструзия",
      "accentHex": "#B45309"
    },
    "aiIndicators": [
      "Короткие звукоподражания: «БАМ», «ВЖУХ», «ХРЯСЬ», «ШШШ», «ВСПЫШКА», «ТУК-ТУК», «グオオ», «콰광», «轰»",
      "Буквы нарисованы поверх оружия, вспышек, земли или дыма"
    ],
    "disambiguationRule": "Пропускать при озвучке диалогов (skip_sfx), чтобы диктор не перебивал актёров и не читал «Х-Х-ХРЯСЬ».",
    "exampleText": "ВСПЫШКА! / ГРОХОТ! / Ш-Ш-Ш!",
    "genderAutoDetectNote": "Не требует подбора пола — отправляется в пропуск или отдельный канал SFX.",
    "priority": 100,
    "featuredInNecromancer": true
  },
  {
    "id": "sfx_system_ding",
    "nameRu": "Системный звук / дзинь (всплывашка)",
    "nameEn": "System Chime / Ding SFX",
    "voiceOwner": "skip_sfx",
    "group": "audio_sfx",
    "origins": [
      "CN",
      "KR"
    ],
    "visual": {
      "shape": "Мелкая светящаяся надпись возле окна уведомления",
      "border": "Без рамки, тонкое голубое/золотое свечение",
      "fill": "Нет",
      "tail": "Отсутствует",
      "typography": "Короткое слово «Динь!», «Дзинь!», «叮!»",
      "accentHex": "#0EA5E9"
    },
    "aiIndicators": [
      "Расположено прямо в углу системного окна",
      "Ровно одно короткое слово со звуком уведомления"
    ],
    "disambiguationRule": "Вместо чтения словом «Динь» лучше подставить аудио-эффект колокольчика или пропустить.",
    "exampleText": "Динь!",
    "genderAutoDetectNote": "Канал SFX / пропуск речи.",
    "priority": 82,
    "featuredInNecromancer": true
  },
  {
    "id": "sfx_environment_label",
    "nameRu": "Фоновый шум окружения / вывески",
    "nameEn": "Ambient Noise / In-World Sign Text",
    "voiceOwner": "skip_sfx",
    "group": "audio_sfx",
    "origins": [
      "JP",
      "KR",
      "CN"
    ],
    "visual": {
      "shape": "Перспективный текст на зданиях, одежде, экранах фона или толпы",
      "border": "Отсутствует",
      "fill": "Вписано в перспективу сцены",
      "tail": "Отсутствует",
      "typography": "Любой шрифт с искажением перспективы"
    },
    "aiIndicators": [
      "Слова расположены на вывесках, плакатах, стенах («АКАДЕМИЯ», «ВХОД», «МАГАЗИН»)",
      "Повторяющиеся тихие фоновые звуки («гул», «шаги», «ветер»)"
    ],
    "disambiguationRule": "Не перегружать озвучку вывесками с фона, если они не являются важным центром кадра.",
    "exampleText": "Гул толпы... / Вывеска: Зал Пробуждения",
    "genderAutoDetectNote": "Пропускать по умолчанию.",
    "priority": 60
  }
] as const;


export const DISASTROUS_NECROMANCER_CH1_2_GUIDE: readonly NecromancerOpeningWindow[] = [
  {
    "id": "necro_1",
    "chapterRef": "Глава 1 · Стр. 1",
    "orderIndex": 1,
    "titleRu": "Атмосферный пролог мира («Игры слились с реальностью»)",
    "archetypeId": "nar_webtoon_floating_band",
    "voiceOwner": "narrator",
    "visualDescription": "Тёмный фон с дымом, руинами и парящими фигурами монстров. Текст экспозиции расположен широкими белыми строками без рамок прямо поверх тёмного градиента или в межпанельной пустоте.",
    "colorPalette": [
      "#0B0F19",
      "#F8FAFC",
      "#38BDF8"
    ],
    "sampleContent": "Много лет назад мир игры слился с реальностью. В мир пришли чудовища и подземелья, а люди начали пробуждать профессии...",
    "aiParsingRule": "Нет хвостика, нет прямоугольной рамки, нет лица крупным планом → маршрутизировать на narrator (спокойный вводный голос диктора)."
  },
  {
    "id": "necro_2",
    "chapterRef": "Глава 1 · Стр. 1–2",
    "orderIndex": 2,
    "titleRu": "Подпись локации и события (день пробуждения)",
    "archetypeId": "nar_time_location_banner",
    "voiceOwner": "narrator",
    "visualDescription": "Прямоугольная белая или полупрозрачная тёмная плашка в углу широкого кадра со школьной площадью и толпой старшеклассников.",
    "colorPalette": [
      "#0F172A",
      "#E2E8F0",
      "#94A3B8"
    ],
    "sampleContent": "Школа №1 города Сихай. Ежегодная церемония пробуждения профессий.",
    "aiParsingRule": "Строгая горизонтальная плашка у края фрейма → narrator (информационная пауза перед диалогами)."
  },
  {
    "id": "necro_3",
    "chapterRef": "Глава 1 · Стр. 2",
    "orderIndex": 3,
    "titleRu": "Речь ведущего учителя и учеников (белые овалы)",
    "archetypeId": "char_speech_oval",
    "voiceOwner": "character",
    "visualDescription": "Чёткие цифровые белые овалы с тонким чёрным контуром и острым треугольным хвостиком прямо к спикеру — классика Kuaikan Manhua (Heiniao She).",
    "colorPalette": [
      "#FFFFFF",
      "#111827"
    ],
    "sampleContent": "Следующий класс, стройтесь! Не волнуйтесь, каждый получит свой шанс!",
    "aiParsingRule": "Белый овал + острый хвостик → character. Программа автоматически определяет пол по учителю/ученику в кадре."
  },
  {
    "id": "necro_4",
    "chapterRef": "Глава 1 · Стр. 2–3",
    "orderIndex": 4,
    "titleRu": "Гул толпы и мелкие реакции одноклассников",
    "archetypeId": "char_speech_crowd",
    "voiceOwner": "character",
    "visualDescription": "Каскад из 2–3 компактных белых овалов без длинного хвостика (или со сходящимися хвостиками к группе учеников) при появлении редкого класса.",
    "colorPalette": [
      "#FFFFFF",
      "#334155"
    ],
    "sampleContent": "Ого! Редкая боевая профессия! Везёт же!",
    "aiParsingRule": "Мини-облака вокруг массовки → character (второстепенные голоса), не путать с диктором."
  },
  {
    "id": "necro_5",
    "chapterRef": "Глава 1 · Стр. 3–4",
    "orderIndex": 5,
    "titleRu": "Внутренние мысли Линь Моюя",
    "archetypeId": "char_thought_radial",
    "voiceOwner": "character",
    "visualDescription": "Облако без замкнутой рамки с тонкими лучистыми штрихами вокруг текста или цепочка мягких пузырьков возле сдержанного лица Линь Моюя.",
    "colorPalette": [
      "#FFFFFF",
      "#1E293B"
    ],
    "sampleContent": "Нужно стать сильнее. Только так я смогу позаботиться о старшей сестре.",
    "aiParsingRule": "1-е лицо + радиальные линии / цепочка кружков → character (внутренний голос главного героя)."
  },
  {
    "id": "necro_6",
    "chapterRef": "Глава 1 · Финал / Гл. 2 · Начало",
    "orderIndex": 6,
    "titleRu": "Золотое окно камня пробуждения (Скрытый класс Некромант)",
    "archetypeId": "sys_awakening_gold",
    "voiceOwner": "narrator",
    "visualDescription": "Яркое торжественное окно с тёмным полупрозрачным фоном, золотистым/фиолетово-золотым неоновым свечением и акцентом на редкости единственного класса.",
    "colorPalette": [
      "#1E1B4B",
      "#F59E0B",
      "#FDE68A",
      "#7C3AED"
    ],
    "sampleContent": "Пробуждение успешно! Обнаружен единственный скрытый класс: Некромант! (Недоступен для повторения)",
    "aiParsingRule": "КЛЮЧЕВОЕ ОКНО: золотая/фиолетовая светящаяся рамка, заголовок пробуждения → narrator (торжественный голос системы)."
  },
  {
    "id": "necro_7",
    "chapterRef": "Глава 2 · Стр. 1–2",
    "orderIndex": 7,
    "titleRu": "Звук срабатывания системы («Динь!»)",
    "archetypeId": "sfx_system_ding",
    "voiceOwner": "skip_sfx",
    "visualDescription": "Короткая светящаяся голубая/золотая надпись в углу системного уведомления в момент активации камня пробуждения.",
    "colorPalette": [
      "#38BDF8",
      "#FEF08A"
    ],
    "sampleContent": "Динь!",
    "aiParsingRule": "Короткое звуковое слово рядом с углом HUD-панели → skip_sfx (или короткий аудио-сигнал)."
  },
  {
    "id": "necro_8",
    "chapterRef": "Глава 2 · Стр. 2",
    "orderIndex": 8,
    "titleRu": "Окно характеристик и статуса (тёмно-синий HUD)",
    "archetypeId": "sys_status_glass_blue",
    "voiceOwner": "narrator",
    "visualDescription": "Полупрозрачная тёмно-синяя/чёрная прямоугольная панель со светящейся голубой рамкой, угловыми акцентами и аккуратной таблицей параметров героя.",
    "colorPalette": [
      "#071426",
      "#0EA5E9",
      "#E0F2FE"
    ],
    "sampleContent": "Имя: Линь Моюй | Класс: Некромант (единственный) | Уровень: 1 | Сила: 10 | Ловкость: 10 | Дух: 20 | Телосложение: 10",
    "aiParsingRule": "Таблица «Параметр: число» в синей неоновой рамке → narrator (ровный системный голос, паузы между полями)."
  },
  {
    "id": "necro_9",
    "chapterRef": "Глава 2 · Стр. 2–3",
    "orderIndex": 9,
    "titleRu": "Карточка навыка и божественного таланта",
    "archetypeId": "sys_skill_item_card",
    "voiceOwner": "narrator",
    "visualDescription": "Структурированное всплывающее окно с названием навыка/таланта сверху, пометкой ранга («Божественный» / «Ур. 1») и подробным описанием эффекта.",
    "colorPalette": [
      "#0F172A",
      "#6366F1",
      "#F59E0B",
      "#F8FAFC"
    ],
    "sampleContent": "Навык: Призыв скелета-воина (Ур. 1). Расход духа: 10. Призывает воина-нежить. Талант: Многократное усиление.",
    "aiParsingRule": "Блок с заголовком навыка, уровнем и описанием механики → narrator (диктор-энциклопедия)."
  },
  {
    "id": "necro_10",
    "chapterRef": "Глава 2 · Стр. 3",
    "orderIndex": 10,
    "titleRu": "Шок и крик наблюдателей (взрывной пузырь)",
    "archetypeId": "char_shout_starburst",
    "voiceOwner": "character",
    "visualDescription": "Резкий шипастый пузырь с жирным чёрным контуром и крупными буквами при осознании экзаменаторов и студентов, что вспыхнул уникальный класс.",
    "colorPalette": [
      "#FFFFFF",
      "#000000",
      "#DC2626"
    ],
    "sampleContent": "Невозможно!! Небо потемнело — это же скрытый класс!!",
    "aiParsingRule": "Острые шипы + крупный восклицательный текст → character с повышенной громкостью (shout)."
  }
] as const;


export const TITLE_BUBBLE_PROFILES: readonly TitleBubbleProfile[] = [
  {
    "id": "cn_01_disastrous_necromancer",
    "titleRu": "Некромант! Я — катастрофа!",
    "titleOriginal": "全民转职：死灵法师！我即是天灾 / Necromancer, the Ultimate Scourge!",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Игровая система · Фэнтези",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Тёмно-синий неон · Золото · Фиолетовый",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_speech_crowd",
      "char_thought_radial",
      "sys_awakening_gold",
      "sfx_system_ding",
      "sys_status_glass_blue",
      "sys_skill_item_card",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Эталонный набор гл. 1–2: тёмный пролог без рамок, золотое окно камня пробуждения (уникальный класс), синий HUD статуса Линь Моюя, карточки навыков и «Динь!».",
    "featured": true
  },
  {
    "id": "cn_02_magic_emperor",
    "titleRu": "Демонический император / Волшебный император",
    "titleOriginal": "魔皇大管家 / Demonic Emperor",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Культивация · Тёмное фэнтези",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Тёмно-багровый · Золото · Белый",
    "ch1ArchetypeIds": [
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_dark_aura",
      "char_thought_radial",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Выраженная разница между рваным чёрно-красным облаком демонической ауры (character) и свитками лора (narrator)."
  },
  {
    "id": "cn_03_martial_peak",
    "titleRu": "Пик боевых искусств",
    "titleOriginal": "武炼巅峰 / Martial Peak",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Культивация · Уся",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Пергамент · Синий · Чёрный",
    "ch1ArchetypeIds": [
      "nar_scroll_parchment",
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_cloud",
      "char_comedy_pastel",
      "sfx_impact_art"
    ],
    "note": "Частое чередование свитков рангов ци и комедийных облаков учеников."
  },
  {
    "id": "cn_04_tales_of_demons",
    "titleRu": "Сказания о демонах и богах",
    "titleOriginal": "妖神记 / Tales of Demons and Gods",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Реинкарнация · Культивация",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Пергамент · Янтарь · Белый",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_cloud",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Чёткая подача воспоминаний через прямоугольные рамки рассказчика и плотные диалоги."
  },
  {
    "id": "cn_05_apotheosis",
    "titleRu": "Возвышение до бога",
    "titleOriginal": "百炼成神 / Apotheosis",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Культивация · Экшен",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Золото · Бирюза · Тёмный графит",
    "ch1ArchetypeIds": [
      "nar_scroll_parchment",
      "sys_skill_item_card",
      "char_speech_oval",
      "char_telepathy_glow",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Использует светящиеся рамки описаний древних техник и телепатию духа."
  },
  {
    "id": "cn_06_i_am_the_fated_villain",
    "titleRu": "Я — судьбоносный злодей",
    "titleOriginal": "我！天命大反派 / I Am the Fated Villain",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Злодей · Сянься",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Неоновый циан · Тёмно-синий · Золото",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_floating_brackets",
      "sfx_system_ding",
      "char_speech_oval",
      "char_thought_soft_box",
      "char_dark_aura"
    ],
    "note": "Полупрозрачные системные сообщения о судьбе героя соседствуют с тёмными облаками мыслей Гу Чанге."
  },
  {
    "id": "cn_07_all_hail_sect_leader",
    "titleRu": "Слава главе секты!",
    "titleOriginal": "史上最强掌门 / All Hail the Sect Leader",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Комедия · Уся",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Золотой · Голубой · Пастель",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_awakening_gold",
      "sfx_system_ding",
      "char_comedy_pastel",
      "char_speech_oval",
      "char_thought_cloud"
    ],
    "note": "Яркий контраст между серьёзным HUD системы и комичными чиби-облаками."
  },
  {
    "id": "cn_08_logging_10000_years",
    "titleRu": "Вход на 10 000 лет в будущее",
    "titleOriginal": "高武：登陆未来一万年 / Apex Future Martial Arts",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Фантастика · Боевые искусства",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Электрический синий · Чёрный · Красный",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_quest_alert_red",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_thought_radial",
      "sfx_impact_art"
    ],
    "note": "Синие футуристичные панели статов и тревожные красные предупреждения."
  },
  {
    "id": "cn_09_global_freeze",
    "titleRu": "Глобальный ледниковый период: я построил убежище",
    "titleOriginal": "全球冰封：我打造了末日安全屋 / Global Freeze",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Выживание · Система · Постапокалипсис",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Ледяной голубой · Тёмный сланец · Красный",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "nar_time_location_banner",
      "sys_status_glass_blue",
      "char_speech_oval",
      "char_dark_aura",
      "char_tremble_wavy"
    ],
    "note": "Дрожащие облака холода/страха и системные карточки запасов убежища."
  },
  {
    "id": "cn_10_im_an_evil_god",
    "titleRu": "Я — злой бог",
    "titleOriginal": "我为邪帝 / I’m an Evil God",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Путешествие между мирами",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Алый · Чёрный · Золото",
    "ch1ArchetypeIds": [
      "sys_skill_item_card",
      "sys_floating_brackets",
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_thought_soft_box",
      "char_dark_aura"
    ],
    "note": "Смешанная система: красные и золотые системные таблички очков эмоций."
  },
  {
    "id": "cn_11_versatile_mage",
    "titleRu": "Маг на полную ставку",
    "titleOriginal": "全职法师 / Versatile Mage",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Магия · Школа · Экшен",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Синий · Фиолетовый · Белый",
    "ch1ArchetypeIds": [
      "nar_time_location_banner",
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_speech_crowd",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Сцены школьного пробуждения стихий очень близки по подаче к «Некромант! Я — катастрофа!»."
  },
  {
    "id": "cn_12_soul_land",
    "titleRu": "Боевой континент",
    "titleOriginal": "斗罗大陆 / Soul Land (Douluo Dalu)",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Фэнтези · Пробуждение духа",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Золотой · Изумрудный · Белый",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_thought_cloud",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Свитки названий боевых духов и рангов силы в сочетании с классическим овалом."
  },
  {
    "id": "cn_13_battle_through_heavens",
    "titleRu": "Расколотая битвой синева небес",
    "titleOriginal": "斗破苍穹 / Battle Through the Heavens",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Культивация · Приключения",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Огненно-оранжевый · Пергамент · Белый",
    "ch1ArchetypeIds": [
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_speech_crowd",
      "char_telepathy_glow",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Голос мастера из кольца выделяется светящейся телепатией (character)."
  },
  {
    "id": "cn_14_library_of_heavens_path",
    "titleRu": "Библиотека Небесного Пути",
    "titleOriginal": "天道图书馆 / Library of Heaven’s Path",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Академия · Комедия",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Пергамент · Золотой · Небесно-синий",
    "ch1ArchetypeIds": [
      "sys_classic_system_white",
      "sys_skill_item_card",
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_comedy_pastel",
      "char_shout_starburst"
    ],
    "note": "Карточки «ошибок и изъянов» стилизованы под книжную страницу/карточку навыка."
  },
  {
    "id": "cn_15_super_god_gene",
    "titleRu": "Супер-ген Бога",
    "titleOriginal": "超级神基因 / Super Gene",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Фантастика · Система генов",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Неоновый голубой · Тёмный · Янтарный",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_floating_brackets",
      "sfx_system_ding",
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "sfx_impact_art"
    ],
    "note": "Короткие системные логи начисления очков генов в скобках."
  },
  {
    "id": "cn_16_starting_from_today_city_lord",
    "titleRu": "Начиная с сегодняшнего дня я городской лорд",
    "titleOriginal": "从今天开始当城主 / Starting From Today I’ll Work as a City Lord",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Строительство · Исекай",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Светло-синий · Золото · Пергамент",
    "ch1ArchetypeIds": [
      "sys_classic_system_white",
      "sys_skill_item_card",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_thought_cloud"
    ],
    "note": "Светлые карточки интерфейса строительства и меню ресурсов."
  },
  {
    "id": "cn_17_strongest_anti_meta",
    "titleRu": "Сильнейшая система анти-меты",
    "titleOriginal": "最强反套路系统 / Ultimate Scheming System",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Пародия · Уся",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Золото · Голубой · Ярко-красный",
    "ch1ArchetypeIds": [
      "sys_floating_brackets",
      "sys_quest_alert_red",
      "sfx_system_ding",
      "char_comedy_pastel",
      "char_speech_oval",
      "char_shout_starburst"
    ],
    "note": "Множество всплывающих уведомлений о «начислении очков крутизны»."
  },
  {
    "id": "cn_18_evolution_from_a_tree",
    "titleRu": "Эволюция, начиная с дерева",
    "titleOriginal": "重生成树 / Evolution Begins With a Big Tree",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Необычный ГГ · Фэнтези",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Изумрудно-зелёный · Тёмно-синий · Золото",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_skill_item_card",
      "sfx_system_ding",
      "nar_webtoon_floating_band",
      "char_thought_soft_box",
      "sfx_impact_art"
    ],
    "note": "Необычно много мыслей ГГ-дерева (character) в мягких рамках, чередующихся с HUD."
  },
  {
    "id": "cn_19_top_tier_providence",
    "titleRu": "Незаметное совершенствование тысячи лет",
    "titleOriginal": "顶级气运，悄悄修炼千年 / Top Tier Providence",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Комедия · Сянься",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Лазурный · Золотой · Чёрный",
    "ch1ArchetypeIds": [
      "sys_awakening_gold",
      "sys_status_glass_blue",
      "sfx_system_ding",
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_comedy_pastel"
    ],
    "note": "Золотые окна броска удачи при старте и компактные синие строки характеристик."
  },
  {
    "id": "cn_20_my_disciples_are_all_big_villains",
    "titleRu": "Все мои ученики — великие злодеи",
    "titleOriginal": "我的徒弟都是大反派 / My Disciples Are All Big Villains",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Сянься · Комедия",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Золото · Тёмный графит · Бирюза",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_quest_alert_red",
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_dark_aura",
      "char_thought_cloud"
    ],
    "note": "Карточки статуса учеников и зловещая аура персонажей четко разведены по форме."
  },
  {
    "id": "cn_21_catastrophic_priest",
    "titleRu": "Пастырь катастроф / Проклятый целитель",
    "titleOriginal": "灾厄牧师 / Disastrous Priest archetype",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Игровая система · Фэнтези",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Фиолетовый · Золотой · Тёмно-синий",
    "ch1ArchetypeIds": [
      "sys_awakening_gold",
      "sys_status_glass_blue",
      "sys_skill_item_card",
      "char_speech_oval",
      "char_speech_crowd",
      "sfx_system_ding"
    ],
    "note": "Родственная ветка китайских «全職»-маньхуа со схожими окнами пробуждения класса."
  },
  {
    "id": "cn_22_rebirth_urban_immortal",
    "titleRu": "Возрождение городского бессмертного культиватора",
    "titleOriginal": "重生之都市修仙 / Rebirth of the Urban Immortal Cultivator",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Городская культивация",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Небесно-синий · Белый · Золото",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_speech_offpanel",
      "char_thought_radial",
      "char_shout_starburst"
    ],
    "note": "Минимум системных окон, акцент на репликах, флешбэках и подписях локаций."
  },
  {
    "id": "cn_23_keep_a_low_profile_sect_leader",
    "titleRu": "Скромный глава секты",
    "titleOriginal": "低调做掌门 / Keep a Low Profile, Sect Leader",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Система · Игровой мир",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Циан · Белый · Золотой",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_quest_alert_red",
      "sys_floating_brackets",
      "sfx_system_ding",
      "char_speech_oval",
      "char_thought_soft_box"
    ],
    "note": "Микс уведомлений NPC-квестов и стандартных игровых окон статуса."
  },
  {
    "id": "cn_24_spirit_sword_sovereign",
    "titleRu": "Повелитель духовного меча",
    "titleOriginal": "灵剑尊 / Spirit Sword Sovereign",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Культивация · Месть",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Багровый · Пергамент · Белый",
    "ch1ArchetypeIds": [
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_shout_starburst",
      "char_thought_cloud",
      "char_tremble_wavy",
      "sfx_impact_art"
    ],
    "note": "Традиционные свитки экспозиции и резкие эмоциональные облака."
  },
  {
    "id": "cn_25_nan_hao_shang_feng",
    "titleRu": "Нань Хао и Шан Фэн",
    "titleOriginal": "南号尚风 / Nan Hao & Shang Feng",
    "origin": "CN",
    "format": "webtoon-vertical",
    "genre": "Комедия · Повседневность",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Чистый белый · Чёрный",
    "ch1ArchetypeIds": [
      "char_speech_oval",
      "char_floating_unbordered",
      "char_comedy_pastel",
      "char_thought_cloud",
      "sfx_impact_art"
    ],
    "note": "Чистый пример маньхуа без системы: множество ремарок без рамки рядом с героями."
  },
  {
    "id": "kr_01_solo_leveling",
    "titleRu": "Поднятие уровня в одиночку",
    "titleOriginal": "나 혼자만 레벨업 / Solo Leveling",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Охотники · Система",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Ледяной синий · Чёрный · Красный",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_quest_alert_red",
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_thought_soft_box",
      "char_dark_aura",
      "sfx_impact_art"
    ],
    "note": "Главный эталон синих голографических окон и красного окна экстренного задания."
  },
  {
    "id": "kr_02_orv",
    "titleRu": "Всеведущий читатель",
    "titleOriginal": "전지적 독자 시점 / Omniscient Reader’s Viewpoint",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Апокалипсис · Сценарии · Система",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Светло-голубой · Белый · Чёрный",
    "ch1ArchetypeIds": [
      "sys_classic_system_white",
      "sys_floating_brackets",
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_thought_soft_box",
      "char_electronic_device"
    ],
    "note": "Светлые системные окна с заголовками сценариев и постоянный внутренний монолог читателя."
  },
  {
    "id": "kr_03_tbate",
    "titleRu": "Начало после конца",
    "titleOriginal": "The Beginning After the End",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Исекай · Магия · Драма",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Чистый белый · Золото · Графит",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_soft_box",
      "char_colored_speaker_bubble",
      "sfx_impact_art"
    ],
    "note": "Классическая вебтун-режиссура без игрового HUD; именные цвета для духов/зверей."
  },
  {
    "id": "kr_04_tower_of_god",
    "titleRu": "Башня Бога",
    "titleOriginal": "신의 탑 / Tower of God",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Фэнтези · Приключения",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Белый · Чёрный · Тёмно-синий",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_speech_offpanel",
      "char_whisper_dashed",
      "char_shout_starburst"
    ],
    "note": "Длинные атмосферные вставки текста в чёрных вертикальных паузах пролога."
  },
  {
    "id": "kr_05_nano_machine",
    "titleRu": "Наномашина",
    "titleOriginal": "나노마신 / Nano Machine",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Мурим · Кибер-система",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Неоновый бирюзовый · Чёрный · Красный",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_floating_brackets",
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_telepathy_glow",
      "sfx_impact_art"
    ],
    "note": "Уникальное сочетание мурим-свитков и голографических окон ИИ «Нано»."
  },
  {
    "id": "kr_06_mount_hua_sect",
    "titleRu": "Возвращение секты горы Хуа",
    "titleOriginal": "화산귀환 / Return of the Mount Hua Sect",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Мурим · Комедия · Экшен",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Розовая сакура · Белый · Чёрный",
    "ch1ArchetypeIds": [
      "nar_scroll_parchment",
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_comedy_pastel",
      "char_dark_aura",
      "char_shout_starburst"
    ],
    "note": "Резкие переходы от серьёзных свитков прошлого к комедийным облакам Чхон Мёна."
  },
  {
    "id": "kr_07_sss_suicide_hunter",
    "titleRu": "Охотник-самоубийца SSS-класса",
    "titleOriginal": "SSS급 죽어야 사는 헌터 / SSS-Class Revival Hunter",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Башня · Система · Драма",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Фиолетовый · Золотой · Чёрный",
    "ch1ArchetypeIds": [
      "sys_awakening_gold",
      "sys_skill_item_card",
      "sys_quest_alert_red",
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_thought_soft_box"
    ],
    "note": "Красивые карточки навыков с ранговыми рамками и сильными текстовыми прологами."
  },
  {
    "id": "kr_08_greatest_estate_developer",
    "titleRu": "Лучший инженер в мире",
    "titleOriginal": "역대급 영지 설계사 / The Greatest Estate Developer",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Комедия · Система · Фэнтези",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Голубой · Белый · Ярко-жёлтый",
    "ch1ArchetypeIds": [
      "sys_classic_system_white",
      "sys_quest_alert_red",
      "sfx_system_ding",
      "char_speech_oval",
      "char_comedy_pastel",
      "char_dark_aura"
    ],
    "note": "Комическое злоупотребление «зловещими» чёрными облаками для обычного шантажа."
  },
  {
    "id": "kr_09_return_of_disaster_class_hero",
    "titleRu": "Возвращение героя класса Бедствие",
    "titleOriginal": "재앙급 영웅님이 귀환하셨다",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Охотники · Система · Экшен",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Золотой · Синий · Чёрный",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_awakening_gold",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Яркие золотые плашки достижений и плотные системные уведомления."
  },
  {
    "id": "kr_10_eleceed",
    "titleRu": "Элисед",
    "titleOriginal": "일렉시드 / Eleceed",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Сверхспособности · Комедия",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Чистый белый · Голубой · Жёлтый",
    "ch1ArchetypeIds": [
      "char_speech_oval",
      "char_comedy_pastel",
      "char_thought_cloud",
      "char_whisper_dashed",
      "char_floating_unbordered",
      "sfx_impact_art"
    ],
    "note": "Классические диалоги без системных окон; обилие тёплых комедийных облаков."
  },
  {
    "id": "kr_11_lookism",
    "titleRu": "Лукизм",
    "titleOriginal": "외모지상주의 / Lookism",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Школа · Экшен · Драма",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Белый · Чёрный · Красный",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_speech_crowd",
      "char_electronic_device",
      "char_tremble_wavy",
      "char_shout_starburst"
    ],
    "note": "Реалистичные облака переписки/телефона и панические волнистые пузыри."
  },
  {
    "id": "kr_12_wind_breaker",
    "titleRu": "Ветролом (KR)",
    "titleOriginal": "윈드브레이커 / Wind Breaker",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Спорт · Школа · Драма",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Белый · Графит · Оранжевый",
    "ch1ArchetypeIds": [
      "nar_time_location_banner",
      "char_speech_oval",
      "char_floating_unbordered",
      "char_thought_soft_box",
      "sfx_impact_art"
    ],
    "note": "Энергичная вёрстка ремарок и звуков скорости."
  },
  {
    "id": "kr_13_god_of_high_school",
    "titleRu": "Бог старшей школы",
    "titleOriginal": "갓 오브 하이스쿨 / The God of High School",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Боевые искусства · Экшен",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Красный · Синий · Чёрный",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Ранние главы содержат карточки «Уровня силы» через сканер."
  },
  {
    "id": "kr_14_sweet_home",
    "titleRu": "Милый дом",
    "titleOriginal": "스위트홈 / Sweet Home",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Хоррор · Триллер",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Тёмно-серый · Белый · Багровый",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_electronic_device",
      "char_whisper_dashed",
      "char_tremble_wavy",
      "char_dark_aura"
    ],
    "note": "Частое использование экранов смартфона, шёпота и тревожных дрожащих пузырей."
  },
  {
    "id": "kr_15_bastard",
    "titleRu": "Ублюдок",
    "titleOriginal": "후레자식 / Bastard",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Психологический триллер",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрный · Белый · Красный",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "char_thought_soft_box",
      "char_speech_oval",
      "char_dark_aura",
      "char_tremble_wavy",
      "char_whisper_dashed"
    ],
    "note": "Хрестоматийный пример разграничения внутренних мыслей и холодной тёмной речи."
  },
  {
    "id": "kr_16_noblesse",
    "titleRu": "Дворянство",
    "titleOriginal": "노블레스 / Noblesse",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Фэнтези · Школа · Экшен",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Белый · Бордовый · Чёрный",
    "ch1ArchetypeIds": [
      "nar_time_location_banner",
      "char_speech_oval",
      "char_speech_offpanel",
      "char_thought_cloud",
      "char_telepathy_glow"
    ],
    "note": "Плавные диалоги и телепатическая связь благородных."
  },
  {
    "id": "kr_17_player_who_returned_10000",
    "titleRu": "Игрок, вернувшийся спустя 10 000 лет",
    "titleOriginal": "만 년 만에 귀환한 플레이어",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Демоны · Система · Охотники",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Алый · Чёрный · Золотой",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_quest_alert_red",
      "nar_webtoon_floating_band",
      "char_dark_aura",
      "char_speech_oval",
      "char_comedy_pastel"
    ],
    "note": "Хороший тест для ИИ: и красные системные окна, и чёрные облака речи ГГ на одном экране."
  },
  {
    "id": "kr_18_pick_me_up",
    "titleRu": "Выбери меня! (Бесконечная гача)",
    "titleOriginal": "픽 미 업! / Pick Me Up, Infinite Gacha",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Выживание · Гача · Система",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Тёмный графит · Голубой · Янтарный",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_awakening_gold",
      "sys_quest_alert_red",
      "char_speech_oval",
      "char_thought_soft_box",
      "sfx_system_ding"
    ],
    "note": "Высокая плотность игровых карточек героев, звёзд редкости и системных уведомлений."
  },
  {
    "id": "kr_19_revenge_iron_blooded_hound",
    "titleRu": "Месть железнокровного пса",
    "titleOriginal": "철혈검가 사냥개의 회귀",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Регрессия · Месть · Фэнтези",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Багровый · Графит · Белый",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_dark_aura",
      "char_thought_radial",
      "sfx_impact_art"
    ],
    "note": "Мрачный пролог и насыщенные зловещие реплики без системных панелей."
  },
  {
    "id": "kr_20_damn_reincarnation",
    "titleRu": "Чёртова реинкарнация",
    "titleOriginal": "빌어먹을 환생 / Damn Reincarnation",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Реинкарнация · Фэнтези",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Золотой · Индиго · Белый",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_thought_soft_box",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Чёткие вертикальные фреймы воспоминаний и контрастные крики в бою."
  },
  {
    "id": "kr_21_doom_breaker",
    "titleRu": "Реинкарнация бога битвы",
    "titleOriginal": "투신전생기 / Doom Breaker",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Регрессия · Боги · Экшен",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Золотой · Синий · Багровый",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_awakening_gold",
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_dark_aura",
      "sfx_impact_art"
    ],
    "note": "Парадные золотые окна даров богов и редкий чистый белый текст рассказчика."
  },
  {
    "id": "kr_22_academys_undercover_professor",
    "titleRu": "Тайный профессор академии",
    "titleOriginal": "아카데미에 위장취업당했다",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Магия · Детектив · Академия",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Тёплый сепия · Тёмный · Белый",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_thought_soft_box",
      "char_whisper_dashed"
    ],
    "note": "Аристократический шрифт в рамках повествования и мягкие внутренние рассуждения."
  },
  {
    "id": "kr_23_novel_extra",
    "titleRu": "Экстра в новелле",
    "titleOriginal": "소설 속 엑스트라 / The Novel’s Extra",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Система · Академия · Исекай",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Небесно-синий · Белый · Графит",
    "ch1ArchetypeIds": [
      "sys_classic_system_white",
      "sys_skill_item_card",
      "char_speech_oval",
      "char_electronic_device",
      "char_thought_soft_box"
    ],
    "note": "Светлый оконный интерфейс «настроек автора» и чат-экраны ноутбука."
  },
  {
    "id": "kr_24_overgeared",
    "titleRu": "Вооружённый до зубов",
    "titleOriginal": "템빨 / Overgeared",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "VRMMO · Система · Крафт",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Золотой · Синий · Чёрный",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_skill_item_card",
      "sys_awakening_gold",
      "sys_quest_alert_red",
      "sfx_system_ding",
      "char_speech_oval"
    ],
    "note": "Огромное количество карточек предметов, рецептов и легендарных уведомлений."
  },
  {
    "id": "kr_25_hardcore_leveling_warrior",
    "titleRu": "Хардкорный воин прокачки",
    "titleOriginal": "열렙전사 / Hardcore Leveling Warrior",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "VRMMO · Экшен · Система",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Янтарный · Чёрный · Неоновый голубой",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_floating_brackets",
      "char_speech_oval",
      "char_shout_starburst",
      "char_comedy_pastel",
      "sfx_impact_art"
    ],
    "note": "Динамичные игровые окна с крупными цифрами урона и характеристик."
  },
  {
    "id": "kr_26_leveling_with_gods",
    "titleRu": "Прокачка с богами",
    "titleOriginal": "신과 함께 레벨업 / Leveling With the Gods",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Башня · Регрессия · Система",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Тёмно-синий · Голубой · Золото",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_skill_item_card",
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_thought_soft_box"
    ],
    "note": "Сдержанные, аккуратные системные окна без лишнего визуального шума."
  },
  {
    "id": "kr_27_second_life_ranker",
    "titleRu": "Ранкер, который живёт второй раз",
    "titleOriginal": "두 번 사는 랭커 / Second Life Ranker",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Башня · Месть · Система",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Бирюзовый · Чёрный · Золото",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_floating_brackets",
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_dark_aura"
    ],
    "note": "Карманные записи брата (прямоугольные рамки) + синяя система Башни."
  },
  {
    "id": "kr_28_legend_of_northern_blade",
    "titleRu": "Легенда о Северном Клинке",
    "titleOriginal": "북검전기 / Legend of the Northern Blade",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Мурим · Самурайский нуар",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Тушь · Белый · Охра",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_whisper_dashed",
      "sfx_impact_art"
    ],
    "note": "Минималистичная работа с текстом, огромная роль пауз и кинематографичных подписей."
  },
  {
    "id": "kr_29_murim_login",
    "titleRu": "Вход в Мурим",
    "titleOriginal": "무림 로그인 / Murim Login",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Охотники · Мурим · Система",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Синий неон · Пергамент · Красный",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_quest_alert_red",
      "nar_scroll_parchment",
      "char_speech_oval",
      "char_comedy_pastel"
    ],
    "note": "Два разных стиля окон внутри одной главы: современный HUD и свитки Мурима."
  },
  {
    "id": "kr_30_s_classes_that_i_raised",
    "titleRu": "S-классы, которых я воспитал",
    "titleOriginal": "내가 키운 S급들 / The S-Classes That I Raised",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Охотники · Система · Комедия",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Золотой · Небесный · Розовый",
    "ch1ArchetypeIds": [
      "sys_awakening_gold",
      "sys_skill_item_card",
      "sys_classic_system_white",
      "char_speech_oval",
      "char_thought_soft_box"
    ],
    "note": "Частые окна оценки ранга и ключевых слов навыков."
  },
  {
    "id": "kr_31_mercenary_enrollment",
    "titleRu": "Зачисление наёмника",
    "titleOriginal": "입학용병 / Teenager Mercenary",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Школа · Боевик · Драма",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Белый · Чёрный",
    "ch1ArchetypeIds": [
      "nar_time_location_banner",
      "char_speech_oval",
      "char_speech_offpanel",
      "char_electronic_device",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Лаконичная речь без лишних рамок; идеален для калибровки обычных диалогов."
  },
  {
    "id": "kr_32_villains_are_destined_to_die",
    "titleRu": "Единственный исход злодейки — смерть",
    "titleOriginal": "악역의 엔딩은 죽음뿐",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Отомэ-игра · Система · Фэнтези",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Розовое золото · Сиреневый · Чёрный",
    "ch1ArchetypeIds": [
      "sys_classic_system_white",
      "sys_quest_alert_red",
      "sys_floating_brackets",
      "char_speech_oval",
      "char_thought_soft_box",
      "char_colored_speaker_bubble"
    ],
    "note": "Яркий пример женской отомэ-системы: окна выбора реплик и шкала симпатии — narrator."
  },
  {
    "id": "kr_33_who_made_me_a_princess",
    "titleRu": "Однажды я стала принцессой",
    "titleOriginal": "어느 날 공주가 되어버렸다",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Фэнтези · Романтика · Драма",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Пастельно-золотой · Белый · Голубой",
    "ch1ArchetypeIds": [
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_thought_cloud",
      "char_comedy_pastel",
      "char_whisper_dashed"
    ],
    "note": "Обилие декоративных мыслей и мягких цветных пузырей в романтическом фэнтези."
  },
  {
    "id": "kr_34_return_of_frozen_player",
    "titleRu": "Возвращение замороженного игрока",
    "titleOriginal": "얼어붙은 플레이어의 귀환",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Охотники · Лёд · Система",
    "readingDirection": "vertical",
    "hasSystemWindows": true,
    "dominantPalette": "Ледяной циан · Белый · Тёмно-синий",
    "ch1ArchetypeIds": [
      "sys_status_glass_blue",
      "sys_floating_brackets",
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_thought_soft_box"
    ],
    "note": "Кристаллическая голубая палитра системных уведомлений."
  },
  {
    "id": "kr_35_infinite_mage",
    "titleRu": "Бесконечный маг",
    "titleOriginal": "무한 마법사 / Infinite Mage",
    "origin": "KR",
    "format": "webtoon-vertical",
    "genre": "Магия · Академия · Драма",
    "readingDirection": "vertical",
    "hasSystemWindows": false,
    "dominantPalette": "Лазурный · Белый · Сепия",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "nar_webtoon_floating_band",
      "char_speech_oval",
      "char_thought_radial",
      "char_speech_offpanel"
    ],
    "note": "Научно-магическая подача без HUD: формулы заклинаний идут как обычная экспозиция."
  },
  {
    "id": "jp_01_one_piece",
    "titleRu": "Ван Пис",
    "titleOriginal": "ONE PIECE",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Приключения · Сёнэн",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_speech_merged",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Эталон классической сёнэн-манги: связные овалы и крупные рукописные крики."
  },
  {
    "id": "jp_02_naruto",
    "titleRu": "Наруто",
    "titleOriginal": "NARUTO -ナルト-",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Ниндзя · Сёнэн",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_radial",
      "char_shout_starburst",
      "char_speech_crowd",
      "sfx_impact_art"
    ],
    "note": "Чёткие вертикальные облака под японский шрифт и лучистые мысли героя."
  },
  {
    "id": "jp_03_bleach",
    "titleRu": "Блич",
    "titleOriginal": "BLEACH",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Сверхъестественное · Экшен",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_dark_aura",
      "char_shout_starburst",
      "char_floating_unbordered",
      "sfx_impact_art"
    ],
    "note": "Частые чёрные контрастные фреймы для сверхъестественных существ и духов."
  },
  {
    "id": "jp_04_attack_on_titan",
    "titleRu": "Атака титанов",
    "titleOriginal": "進撃の巨人 / Shingeki no Kyojin",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Тёмное фэнтези · Драма",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_tremble_wavy",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Прямоугольные плашки года/стены и выраженные дрожащие облака страха."
  },
  {
    "id": "jp_05_jujutsu_kaisen",
    "titleRu": "Магическая битва",
    "titleOriginal": "呪術廻戦 / Jujutsu Kaisen",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Тёмный сёнэн · Мистика",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_dark_aura",
      "char_thought_radial",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Рваные чёрные облака проклятий (character) легко спутать со вставками, но у них есть хвостик."
  },
  {
    "id": "jp_06_chainsaw_man",
    "titleRu": "Человек-бензопила",
    "titleOriginal": "チェンソーマン / Chainsaw Man",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Экшен · Тёмное фэнтези",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_speech_offpanel",
      "char_whisper_dashed",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Минимальное число мыслей и активные перебивки речи за кадром."
  },
  {
    "id": "jp_07_demon_slayer",
    "titleRu": "Клинок, рассекающий демонов",
    "titleOriginal": "鬼滅の刃 / Kimetsu no Yaiba",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Историческое фэнтези · Сёнэн",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_cloud",
      "char_tremble_wavy",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Классические рамки рассказчика в зимнем прологе и живая эмоциональная мимика облаков."
  },
  {
    "id": "jp_08_my_hero_academia",
    "titleRu": "Моя геройская академия",
    "titleOriginal": "僕のヒーローアカデミア",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Супергерои · Школа",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_speech_merged",
      "char_thought_cloud",
      "sfx_impact_art"
    ],
    "note": "Плотный текст в сдвоенных облаках и характерные плашки-карточки способностей."
  },
  {
    "id": "jp_09_death_note",
    "titleRu": "Тетрадь смерти",
    "titleOriginal": "DEATH NOTE",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Детектив · Триллер",
    "readingDirection": "rtl",
    "hasSystemWindows": true,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "sys_classic_system_white",
      "char_speech_oval",
      "char_thought_radial",
      "char_electronic_device",
      "char_dark_aura"
    ],
    "note": "Вставки правил Тетради работают как строгие системные карточки (narrator)."
  },
  {
    "id": "jp_10_tokyo_ghoul",
    "titleRu": "Токийский гуль",
    "titleOriginal": "東京喰種 / Tokyo Ghoul",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Сэйнэн · Хоррор · Драма",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_radial",
      "char_dark_aura",
      "char_whisper_dashed",
      "char_tremble_wavy"
    ],
    "note": "Сильный контраст между тихими монологами и рваной чёрной речью гулей."
  },
  {
    "id": "jp_11_berserk",
    "titleRu": "Берсерк",
    "titleOriginal": "ベルセルク / Berserk",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Тёмное фэнтези · Сэйнэн",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_dark_aura",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Грубые выразительные контуры криков и плотная графика звуков."
  },
  {
    "id": "jp_12_fullmetal_alchemist",
    "titleRu": "Стальной алхимик",
    "titleOriginal": "鋼の錬金術師",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Фэнтези · Приключения",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_speech_merged",
      "char_comedy_pastel",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Идеально читаемый классический стандарт японской печати."
  },
  {
    "id": "jp_13_hunter_x_hunter",
    "titleRu": "Охотник х Охотник",
    "titleOriginal": "HUNTER×HUNTER",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Приключения · Сёнэн",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_cloud",
      "char_speech_offpanel",
      "char_floating_unbordered"
    ],
    "note": "Местами высокая текстовая плотность описательных рамок (narrator)."
  },
  {
    "id": "jp_14_one_punch_man",
    "titleRu": "Ванпанчмен",
    "titleOriginal": "ワンパンマン / One-Punch Man",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Экшен · Комедия · Сэйнэн",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_time_location_banner",
      "char_speech_oval",
      "char_shout_starburst",
      "char_comedy_pastel",
      "char_electronic_device",
      "sfx_impact_art"
    ],
    "note": "Телевизионные экстренные новости в зигзаг-рамке и резкие перепады стиля речи."
  },
  {
    "id": "jp_15_spy_x_family",
    "titleRu": "Семья шпиона",
    "titleOriginal": "SPY×FAMILY",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Комедия · Шпионаж",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_cloud",
      "char_telepathy_glow",
      "char_comedy_pastel"
    ],
    "note": "Важный кейс чтения чужих мыслей Аней: двойной уровень cloud/telepathy."
  },
  {
    "id": "jp_16_frieren",
    "titleRu": "Провожающая в последний путь Фрирен",
    "titleOriginal": "葬送のフリーレン",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Фэнтези · Драма",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_time_location_banner",
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_speech_offpanel",
      "char_thought_cloud"
    ],
    "note": "Спокойные плашки времени («Спустя 50 лет...») и сдержанные диалоги."
  },
  {
    "id": "jp_17_kagurabachi",
    "titleRu": "Кагурабати",
    "titleOriginal": "カグラバチ / Kagurabachi",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Экшен · Катаны",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_dark_aura",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Чёткая кинематографичная разбивка речи и контрастных звуковых эффектов."
  },
  {
    "id": "jp_18_dandadan",
    "titleRu": "Дандадан",
    "titleOriginal": "ダンダダン / Dandadan",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Мистика · Комедия · Экшен",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "char_speech_oval",
      "char_speech_merged",
      "char_shout_starburst",
      "char_dark_aura",
      "char_floating_unbordered",
      "sfx_impact_art"
    ],
    "note": "Сверхбыстрая перепалка героев и призрачные чёрные реплики с жирным контуром."
  },
  {
    "id": "jp_19_blue_lock",
    "titleRu": "Синяя тюрьма: Блю Лок",
    "titleOriginal": "ブルーロック / Blue Lock",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Спорт · Триллер",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_radial",
      "char_dark_aura",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Очень яркие лучистые мысли и подавляющие чёрные облака мотивации."
  },
  {
    "id": "jp_20_vinland_saga",
    "titleRu": "Сага о Винланде",
    "titleOriginal": "ヴィンランド・サガ",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Исторический · Сэйнэн",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_speech_crowd",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Классические прямоугольники исторической хроники и боевые крики."
  },
  {
    "id": "jp_21_vagabond",
    "titleRu": "Бродяга",
    "titleOriginal": "バガボンド / Vagabond",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Исторический · Философия",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Тушь и кисть",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_floating_unbordered",
      "char_whisper_dashed",
      "sfx_impact_art"
    ],
    "note": "Каллиграфические SFX легко отличать от ровной речи."
  },
  {
    "id": "jp_22_kingdom",
    "titleRu": "Царство",
    "titleOriginal": "キングダム / Kingdom",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Война · История · Сэйнэн",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "nar_time_location_banner",
      "char_speech_oval",
      "char_speech_crowd",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Огромное количество плашек армий, полководцев и дат сражений (narrator)."
  },
  {
    "id": "jp_23_haikyuu",
    "titleRu": "Волейбол!!",
    "titleOriginal": "ハイキュー!! / Haikyuu!!",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Спорт · Сёнэн",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_time_location_banner",
      "char_speech_oval",
      "char_speech_crowd",
      "char_thought_radial",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Резкие спортивные возгласы и реплики болельщиков на трибунах."
  },
  {
    "id": "jp_24_kaiju_no_8",
    "titleRu": "Кайдзю №8",
    "titleOriginal": "怪獣8号 / Kaiju No. 8",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Экшен · Фантастика",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_time_location_banner",
      "char_speech_oval",
      "char_electronic_device",
      "char_shout_starburst",
      "sfx_impact_art"
    ],
    "note": "Сводки и приказы по рации/динамику чередуются с простыми овалами."
  },
  {
    "id": "jp_25_mushoku_tensei",
    "titleRu": "Реинкарнация безработного",
    "titleOriginal": "無職転生 / Mushoku Tensei",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Исекай · Фэнтези",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_cloud",
      "char_thought_radial",
      "char_comedy_pastel"
    ],
    "note": "Два голоса в голове: взрослые мысли и внешние детские реплики (всё character)."
  },
  {
    "id": "jp_26_tensura_slime",
    "titleRu": "О моём перерождении в слизь",
    "titleOriginal": "転生したらスライムだった件",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Исекай · Система · Фэнтези",
    "readingDirection": "rtl",
    "hasSystemWindows": true,
    "dominantPalette": "Чёрно-белая тушь + скринтоны",
    "ch1ArchetypeIds": [
      "sys_classic_system_white",
      "sys_floating_brackets",
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_thought_cloud",
      "char_telepathy_glow"
    ],
    "note": "Знаменитые «уведомления Великого Мудреца» в двойных угловых скобках « » — narrator."
  },
  {
    "id": "jp_27_shangri_la_frontier",
    "titleRu": "Рубеж Шангри-Ла",
    "titleOriginal": "シャングリラ・フロンティア",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "VRMMO · Экшен · Система",
    "readingDirection": "rtl",
    "hasSystemWindows": true,
    "dominantPalette": "Чёрно-белая тушь · Игровой UI",
    "ch1ArchetypeIds": [
      "sys_classic_system_white",
      "sys_skill_item_card",
      "sys_quest_alert_red",
      "char_speech_oval",
      "char_electronic_device",
      "sfx_impact_art"
    ],
    "note": "Игровые меню и квестовые окна внутри классической чёрно-белой манги."
  },
  {
    "id": "jp_28_kumo_desu_ga",
    "titleRu": "Да, я паук, и что же?",
    "titleOriginal": "蜘蛛ですが、なにか？",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Исекай · Выживание · Система",
    "readingDirection": "rtl",
    "hasSystemWindows": true,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "sys_floating_brackets",
      "sys_skill_item_card",
      "char_thought_radial",
      "char_speech_oval",
      "char_tremble_wavy"
    ],
    "note": "Один из лучших тестов для разделения монолога ГГ и коротких системных логов прокачки."
  },
  {
    "id": "jp_29_shield_hero",
    "titleRu": "Восхождение Героя Щита",
    "titleOriginal": "盾の勇者の成り上がり",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Исекай · Фэнтези · Система",
    "readingDirection": "rtl",
    "hasSystemWindows": true,
    "dominantPalette": "Чёрно-белая тушь · UI-рамки",
    "ch1ArchetypeIds": [
      "sys_classic_system_white",
      "sys_skill_item_card",
      "nar_box_classic_rect",
      "char_speech_oval",
      "char_speech_crowd"
    ],
    "note": "Светлые RPG-окна характеристик щита в формате стандартных страниц."
  },
  {
    "id": "jp_30_gintama",
    "titleRu": "Гинтама",
    "titleOriginal": "銀魂 / Gintama",
    "origin": "JP",
    "format": "pages-rtl",
    "genre": "Комедия · Самураи · Пародия",
    "readingDirection": "rtl",
    "hasSystemWindows": false,
    "dominantPalette": "Чёрно-белая тушь",
    "ch1ArchetypeIds": [
      "nar_box_classic_rect",
      "nar_editorial_note",
      "char_speech_oval",
      "char_speech_merged",
      "char_shout_starburst",
      "char_floating_unbordered"
    ],
    "note": "Очень много длинных реплик, сносок переводчика и неформальных ремарок на полях."
  }
] as const;


export const AI_CLASSIFICATION_PROMPT = "Ты — классификатор текстовых блоков (облачков речи, мыслей, системных окон и подписей) для страниц манги, манхвы и маньхуа.\nТвоя задача — для каждого найденного текстового блока вернуть строго один тип voiceOwner:\n1. \"character\" — ЛЮБАЯ живая речь, крик, шёпот, телефон, мысли героя, внутренний монолог, тёмная/зловещая реплика, телепатия, реплики толпы. НЕ пытайся сам выбирать актёра — программа озвучки автоматически определит пол персонажа (мужчина/женщина) по визуальному контексту и хвостику пузыря.\n2. \"narrator\" — Системные окна статуса (тёмно-синие/золотые/красные HUD-панели), карточки навыков и талантов, окна пробуждения класса (например, как в «Некромант! Я — катастрофа!»), логи [в скобках], классические прямоугольные рамки рассказчика, атмосферный текст вебтуна, плашки даты/места и свитки лора. Читает единый голос рассказчика/системы.\n3. \"skip_sfx\" — Звуковые эффекты (БАМ, ВЖУХ, ДИНЬ!), фоновый шум и вывески на заднем плане.\n\nПравила разрешения конфликтов:\n- Тёмная заливка != система: если у чёрного облака рваные/дымчатые края и есть хвостик к персонажу — это \"character\" (char_dark_aura).\n- Белая/светлая заливка != персонаж: если это ровный прямоугольник без хвостика со словами «СИСТЕМА», «Уровень», «Класс», «Навык» или повествованием в 3-м лице — это \"narrator\".\n- Внутренние мысли от 1-го лица («Я...», «Мой...») в облаке с цепочкой кружков, лучами или в мягкой рамке вебтуна — ВСЕГДА \"character\", а не \"narrator\".\n- В «Некромант! Я — катастрофа!» (Disastrous Necromancer): золотое окно камня пробуждения, синий полупрозрачный HUD статуса, карточки призыва/талантов и тёмный пролог — строго \"narrator\"; «Динь!» — \"skip_sfx\"; белые овалы, толпа, крики и мысли Линь Моюя — строго \"character\".";


export interface ClassificationInput {
  text: string;
  hasTail?: boolean;
  isRectangular?: boolean;
  hasDarkFill?: boolean;
  hasNeonOrGoldBorder?: boolean;
  hasJaggedSpikes?: boolean;
  hasDashedBorder?: boolean;
  hasThoughtDots?: boolean;
  hasBracketFormat?: boolean;
}

export interface ClassificationResult {
  archetypeId: string;
  voiceOwner: VoiceOwner;
  shouldAutoDetectGender: boolean;
  reason: string;
}

const SYSTEM_KEYWORDS_RE =
  /(уровень|ур\.|класс|навык|талант|система|пробуждени|получено опыта|поздравляем|внимание!|расход духа|расход маны|квест|задание|характеристик|статус|имя:|сила:|ловкость:|дух:|hp:|mp:)/i;

const SFX_RE =
  /^(динь|дзинь|бам|бах|бум|хрясь|вжух|ш-?ш-?ш|тук-тук|грохот|вспышка|краш|클릭|콰광|轰|叮|グオオ)[!.…\s]*$/i;

const FIRST_PERSON_THOUGHT_RE = /(^|\s)(я|мой|моя|моё|мои|мне|меня|мной)(\s|,|\.|$)/i;

export function isSystemWindow(text: string, hasTail = false): boolean {
  if (hasTail) return false;
  return SYSTEM_KEYWORDS_RE.test(text) || /^\s*(\[.*\]|«.*»)\s*$/.test(text);
}

export function resolveVoiceOwner(archetypeId: string): VoiceOwner {
  const found = BUBBLE_ARCHETYPES.find((item) => item.id === archetypeId);
  return found ? found.voiceOwner : 'character';
}

export function classifyBubbleByVisualHints(input: ClassificationInput): ClassificationResult {
  const trimmed = input.text.trim();

  if (SFX_RE.test(trimmed)) {
    const isDing = /^(динь|дзинь|叮)/i.test(trimmed);
    return {
      archetypeId: isDing ? 'sfx_system_ding' : 'sfx_impact_art',
      voiceOwner: 'skip_sfx',
      shouldAutoDetectGender: false,
      reason: 'Короткий звуковой эффект (SFX) — не требует озвучки голосом.',
    };
  }

  if (!input.hasTail && (input.hasNeonOrGoldBorder || input.hasBracketFormat || SYSTEM_KEYWORDS_RE.test(trimmed))) {
    if (/(пробуждени|уникальный класс|скрытый класс|божественный талант)/i.test(trimmed)) {
      return {
        archetypeId: 'sys_awakening_gold',
        voiceOwner: 'narrator',
        shouldAutoDetectGender: false,
        reason: 'Окно пробуждения / редкого класса (эталон «Некромант! Я — катастрофа!»).',
      };
    }
    if (/(внимание|тревога|штраф|экстрен|смерт)/i.test(trimmed)) {
      return {
        archetypeId: 'sys_quest_alert_red',
        voiceOwner: 'narrator',
        shouldAutoDetectGender: false,
        reason: 'Системное предупреждение или опасное задание.',
      };
    }
    if (input.hasBracketFormat || /^\s*\[.+\]\s*$/.test(trimmed)) {
      return {
        archetypeId: 'sys_floating_brackets',
        voiceOwner: 'narrator',
        shouldAutoDetectGender: false,
        reason: 'Краткий системный лог в квадратных скобках.',
      };
    }
    if (/(навык:|талант:|расход|откат|эффект:)/i.test(trimmed)) {
      return {
        archetypeId: 'sys_skill_item_card',
        voiceOwner: 'narrator',
        shouldAutoDetectGender: false,
        reason: 'Карточка навыка, таланта или предмета.',
      };
    }
    return {
      archetypeId: input.hasDarkFill ? 'sys_status_glass_blue' : 'sys_classic_system_white',
      voiceOwner: 'narrator',
      shouldAutoDetectGender: false,
      reason: 'Системная панель статуса без хвостика спикера.',
    };
  }

  if (input.hasDarkFill && input.hasTail) {
    return {
      archetypeId: 'char_dark_aura',
      voiceOwner: 'character',
      shouldAutoDetectGender: true,
      reason: 'Тёмное облако с хвостиком — зловещая речь персонажа, а не системное окно.',
    };
  }

  if (input.hasThoughtDots) {
    return {
      archetypeId: 'char_thought_cloud',
      voiceOwner: 'character',
      shouldAutoDetectGender: true,
      reason: 'Облако мыслей с цепочкой кружков.',
    };
  }

  if (input.hasJaggedSpikes && input.hasTail) {
    return {
      archetypeId: 'char_shout_starburst',
      voiceOwner: 'character',
      shouldAutoDetectGender: true,
      reason: 'Шипастое облако крика или сильной эмоции.',
    };
  }

  if (input.hasDashedBorder) {
    return {
      archetypeId: 'char_whisper_dashed',
      voiceOwner: 'character',
      shouldAutoDetectGender: true,
      reason: 'Пунктирная граница — шёпот персонажа.',
    };
  }

  if (input.isRectangular && !input.hasTail) {
    if (FIRST_PERSON_THOUGHT_RE.test(trimmed) && !/(в тот год|много лет назад|сто лет)/i.test(trimmed)) {
      return {
        archetypeId: 'char_thought_soft_box',
        voiceOwner: 'character',
        shouldAutoDetectGender: true,
        reason: 'Прямоугольная мысль от первого лица — относится к персонажу.',
      };
    }
    return {
      archetypeId: 'nar_box_classic_rect',
      voiceOwner: 'narrator',
      shouldAutoDetectGender: false,
      reason: 'Прямоугольная рамка рассказчика / экспозиция без хвостика.',
    };
  }

  return {
    archetypeId: 'char_speech_oval',
    voiceOwner: 'character',
    shouldAutoDetectGender: true,
    reason: 'Обычная реплика персонажа — пол определяет программа озвучки.',
  };
}

export function getArchetypesForTitle(titleId: string): BubbleArchetype[] {
  const title = TITLE_BUBBLE_PROFILES.find((item) => item.id === titleId);
  if (!title) return [];
  return title.ch1ArchetypeIds
    .map((id) => BUBBLE_ARCHETYPES.find((arch) => arch.id === id))
    .filter((item): item is BubbleArchetype => Boolean(item));
}
