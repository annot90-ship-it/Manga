/**
 * Built-in compact Russian Manga / Manhwa / Fantasy / LitRPG / Murim / Colloquial Dictionary
 * with dual font-style OCR repair rules:
 *  - 'print'   (печатный шрифт: Latin homoglyphs, stray slash/hyphen/bar splits like П/ЛЕВАТЬ -> ПЛЕВАТЬ)
 *  - 'cursive' (прописной / рукописный / стилизованный шрифт: handwritten Cyrillic confusions like и↔ш, п↔л, т↔м, г↔т)
 *
 * Also seamlessly merges user-learned words from "Обучение" so every manual correction
 * permanently strengthens dictionary verification.
 */

import { flushMangaAiUnifiedStore, readMangaAiData, writeMangaAiData } from './mangaAiUnifiedStore';

export type DetectedFontStyle = 'print' | 'cursive';

const CUSTOM_DICT_DATA_KEY = 'manga-ai-custom-dictionary-v1';
const CUSTOM_DICT_MIGRATED_KEY = 'manga-ai-custom-dictionary-migrated-v1';

const BASE_DICT_RAW: string[] = [
  // --- Разговорные слова, эмоции и междометия ---
  'ах', 'ох', 'эх', 'ух', 'ой', 'ай', 'эй', 'фу', 'хм', 'оу', 'тсс', 'тс', 'брр', 'пфф', 'пф',
  'ого', 'эге', 'ура', 'аха', 'ха', 'хи', 'хе', 'хо', 'гы', 'ахаха', 'хаха', 'хихи', 'ммм', 'ааа',
  'плевать', 'наплевать', 'хватит', 'подожди', 'подождите', 'прости', 'простите', 'извини', 'извините',
  'серьёзно', 'серьезно', 'конечно', 'наконец', 'наконец-то', 'невозможно', 'невероятно', 'немыслимо',
  'безумие', 'безумец', 'сумасшедший', 'сумасшедшая', 'офигеть', 'чёрт', 'черт', 'чёртов', 'чертов',
  'проклятье', 'проклятый', 'проклятая', 'блин', 'дурак', 'дура', 'идиот', 'идиотка', 'глупец', 'тупица',
  'ублюдок', 'тварь', 'подонок', 'мерзавец', 'предатель', 'трус', 'слабак', 'ничтожество', 'мусор',
  'слушай', 'слушайте', 'смотри', 'смотрите', 'глянь', 'держись', 'держитесь', 'осторожно', 'берегись',
  'убирайся', 'проваливай', 'исчезни', 'заткнись', 'молчи', 'успокойся', 'расслабься', 'соберись',
  'почему', 'зачем', 'откуда', 'куда', 'когда', 'сколько', 'неужели', 'разве', 'неужто', 'кстати',
  'вообще', 'действительно', 'правда', 'наверное', 'наверняка', 'кажется', 'похоже', 'видимо', 'значит',
  'ладно', 'хорошо', 'отлично', 'прекрасно', 'великолепно', 'потрясающе', 'ужасно', 'кошмар', 'жутко',
  'понятно', 'ясно', 'верно', 'точно', 'именно', 'естественно', 'очевидно', 'клянусь', 'обещаю',
  'пожалуйста', 'спасибо', 'благодарю', 'привет', 'здравствуй', 'здравствуйте', 'прощай', 'пока',
  'удачи', 'добро', 'пожаловать', 'давай', 'давайте', 'пошли', 'пойдём', 'пойдем', 'побежали', 'бежим',
  'остановись', 'остановитесь', 'стой', 'стойте', 'замри', 'помоги', 'помогите', 'спасите', 'быстрее',
  'скорее', 'медленнее', 'тише', 'громче', 'дальше', 'ближе', 'назад', 'вперёд', 'вперед', 'вверх', 'вниз',
  'прямо', 'налево', 'направо', 'рядом', 'вместе', 'снова', 'опять', 'ещё', 'еще', 'уже', 'всегда',
  'никогда', 'иногда', 'обычно', 'внезапно', 'вдруг', 'сразу', 'теперь', 'сейчас', 'сегодня', 'вчера',
  'завтра', 'потом', 'сначала', 'после', 'прежде', 'пока', 'долго', 'быстро', 'скоро', 'давно', 'недавно',
  'совсем', 'слишком', 'очень', 'чрезвычайно', 'безумно', 'ужасно', 'страшно', 'просто', 'лишь', 'только',
  'даже', 'почти', 'едва', 'совсем', 'абсолютно', 'полностью', 'целиком', 'совершенно', 'немного', 'чуть',
  'больше', 'меньше', 'лучше', 'хуже', 'выше', 'ниже', 'раньше', 'позже', 'чаще', 'реже', 'сильнее', 'слабее',
  'понятия', 'смысл', 'дело', 'проблема', 'вопрос', 'ответ', 'причина', 'цель', 'план', 'шанс', 'выбор',
  'способ', 'случай', 'ошибка', 'ложь', 'обман', 'секрет', 'тайна', 'загадка', 'чудо', 'шутка', 'бред',
  'чушь', 'ерунда', 'вздор', 'бессмыслица', 'позор', 'жаль', 'стыдно', 'обидно', 'больно', 'холодно',
  'жарко', 'тепло', 'темно', 'светло', 'тихо', 'громко', 'трудно', 'сложно', 'легко', 'важно', 'нужно',
  'надо', 'можно', 'нельзя', 'необходимо', 'достаточно', 'хватает', 'безразлично', 'всё', 'все', 'равно',
  'кстати', 'однако', 'впрочем', 'хотя', 'поэтому', 'потому', 'если', 'чтобы', 'будто', 'словно', 'ведь',

  // --- Фэнтези, исекай и переселение душ ---
  'одержимость', 'переселение', 'душ', 'душа', 'души', 'душой', 'душе', 'духом', 'духи', 'дух',
  'реинкарнация', 'реинкарнации', 'перерождение', 'переродился', 'переродилась', 'попаданец', 'исекай',
  'мир', 'мира', 'мире', 'миром', 'миры', 'измерение', 'реальность', 'вселенная', 'континент', 'земля',
  'магия', 'магии', 'магией', 'магический', 'магическая', 'магическое', 'магические', 'волшебство',
  'мана', 'маны', 'ману', 'маной', 'заклинание', 'заклинания', 'чары', 'колдовство', 'ритуал', 'формула',
  'артефакт', 'артефакты', 'реликвия', 'сокровище', 'сокровища', 'талисман', 'амулет', 'кольцо', 'кулон',
  'зелье', 'эликсир', 'лекарство', 'яд', 'противоядие', 'свиток', 'гримуар', 'книга', 'руна', 'руны',
  'проклятие', 'проклятия', 'благословение', 'милость', 'кара', 'возмездие', 'знамение', 'пророчество',
  'судьба', 'судьбы', 'участь', 'рок', 'бог', 'боги', 'богов', 'богиня', 'богини', 'божество', 'божественный',
  'демон', 'демоны', 'демонов', 'дьявол', 'сатана', 'повелитель', 'владыка', 'архидемон', 'ангел', 'серафим',
  'дракон', 'драконы', 'дракона', 'виверна', 'феникс', 'грифон', 'единорог', 'химера', 'монстр', 'монстры',
  'чудовище', 'чудовища', 'зверь', 'звери', 'тварь', 'нежить', 'зомби', 'скелет', 'призрак', 'фантом',
  'вампир', 'оборотень', 'эльф', 'эльфы', 'эльфийка', 'гном', 'гномы', 'дварф', 'орк', 'орки', 'гоблин',
  'тролль', 'огр', 'слизь', 'фамильяр', 'питомец', 'дух', 'элементаль', 'титан', 'гигант', 'король',
  'королева', 'император', 'императрица', 'принц', 'принцесса', 'кронпринц', 'герцог', 'герцогиня',
  'маркиз', 'маркиза', 'граф', 'графиня', 'барон', 'баронесса', 'виконт', 'лорд', 'леди', 'дворянин',
  'аристократ', 'знать', 'вассал', 'рыцарь', 'рыцари', 'паладин', 'тамплиер', 'крестоносец', 'герой',
  'героиня', 'злодей', 'злодейка', 'святой', 'святая', 'жрец', 'жрица', 'целитель', 'лекарь', 'маг',
  'волшебник', 'чародей', 'архимаг', 'чернокнижник', 'некромант', 'шаман', 'алхимик', 'кузнец', 'бард',
  'вор', 'плут', 'разбойник', 'ассасин', 'убийца', 'наёмник', 'наемник', 'лучник', 'арбалетчик', 'мечник',
  'фехтовальщик', 'страж', 'стража', 'гвардия', 'генерал', 'командир', 'капитан', 'маршал', 'адмирал',
  'советник', 'министр', 'канцлер', 'судья', 'посол', 'шпион', 'слуга', 'служанка', 'горничная', 'дворецкий',
  'лакей', 'конюх', 'крестьянин', 'торговец', 'купец', 'гильдия', 'авантюрист', 'авантюристы', 'подземелье',
  'данж', 'лабиринт', 'портал', 'врата', 'разлом', 'призыв', 'призыватель', 'призвал', 'призвали', 'призван',
  'барьер', 'щит', 'печать', 'контракт', 'договор', 'сделка', 'клятва', 'обещание', 'приговор', 'казнь',
  'королевство', 'империя', 'герцогство', 'столица', 'город', 'деревня', 'крепость', 'замок', 'дворец',
  'особняк', 'поместье', 'храм', 'церковь', 'собор', 'академия', 'университет', 'школа', 'факультет',
  'экзамен', 'испытание', 'турнир', 'арена', 'дуэль', 'поединок', 'война', 'битва', 'сражение', 'бой',
  'осада', 'поход', 'армия', 'легион', 'отряд', 'команда', 'группа', 'союзник', 'враг', 'противник',
  'жертва', 'свидетель', 'трон', 'корона', 'скипетр', 'герб', 'титул', 'ранг', 'власть', 'престол',
  'наследник', 'наследница', 'претендент', 'регент', 'изменник', 'бунтарь', 'революция', 'восстание',

  // --- Игровой жанр / Система / LitRPG / Охотники ---
  'система', 'системы', 'системе', 'систему', 'системой', 'системное', 'окно', 'статус', 'статуса',
  'панель', 'меню', 'интерфейс', 'уведомление', 'сообщение', 'предупреждение', 'внимание', 'опасность',
  'поздравляем', 'получено', 'получен', 'получена', 'выполнено', 'выполнен', 'провалено', 'провален',
  'активирован', 'активирована', 'активировано', 'разблокирован', 'разблокирована', 'обнаружен', 'обнаружена',
  'повышен', 'повышена', 'повышение', 'уровень', 'уровня', 'уровни', 'лвл', 'опыт', 'опыта', 'экспа',
  'класс', 'класса', 'подкласс', 'профессия', 'специализация', 'навык', 'навыки', 'навыков', 'умение',
  'умения', 'способность', 'способности', 'талант', 'таланты', 'черта', 'черты', 'особенность', 'пассивный',
  'активный', 'скрытый', 'уникальный', 'редкий', 'обычный', 'необычный', 'эпический', 'легендарный',
  'мифический', 'божественный', 'древний', 'проклятый', 'абсолютный', 'характеристика', 'характеристики',
  'сила', 'силы', 'ловкость', 'ловкости', 'выносливость', 'живучесть', 'интеллект', 'мудрость', 'восприятие',
  'харизма', 'удача', 'удачи', 'магия', 'здоровье', 'выносливости', 'энергия', 'энергии', 'атака', 'защита',
  'скорость', 'точность', 'критический', 'урон', 'урона', 'исцеление', 'лечение', 'восстановление', 'регенерация',
  'перезарядка', 'кулдаун', 'расход', 'затраты', 'длительность', 'радиус', 'дистанция', 'эффект', 'бафф',
  'дебафф', 'усиление', 'ослабление', 'сопротивление', 'иммунитет', 'уязвимость', 'уклонение', 'парирование',
  'блок', 'контратака', 'комбо', 'серия', 'удар', 'рывок', 'телепорт', 'телепортация', 'исчезновение',
  'невидимость', 'маскировка', 'чувство', 'инстинкт', 'аура', 'давление', 'жажда', 'крови', 'квест', 'задание',
  'миссия', 'поручение', 'награда', 'награды', 'штраф', 'наказание', 'очки', 'очко', 'статов', 'монеты',
  'золото', 'серебро', 'кристалл', 'кристаллы', 'камень', 'камни', 'маны', 'ядро', 'эссенция', 'фрагмент',
  'осколок', 'сундук', 'лут', 'добыча', 'трофей', 'инвентарь', 'хранилище', 'склад', 'экипировка', 'снаряжение',
  'оружие', 'броня', 'доспех', 'доспехи', 'шлем', 'перчатки', 'сапоги', 'плащ', 'мантия', 'меч', 'клинок',
  'катана', 'кинжал', 'нож', 'копьё', 'копье', 'алебарда', 'топор', 'молот', 'булава', 'посох', 'жезл',
  'лук', 'стрелы', 'арбалет', 'болт', 'кнут', 'цепь', 'когти', 'кулак', 'щит', 'охотник', 'охотники',
  'ранкер', 'ранкеры', 'игрок', 'игроки', 'пробуждение', 'пробудился', 'пробудилась', 'пробуждённый',
  'пробужденный', 'перепробуждение', 'регрессор', 'регрессия', 'возвращение', 'перерождённый', 'эволюция',
  'мутация', 'поглощение', 'поглотил', 'слияние', 'синтез', 'крафт', 'заточка', 'улучшение', 'модификация',
  'босс', 'минибосс', 'рейд', 'рейдовый', 'башня', 'этаж', 'этажа', 'этажи', 'порталы', 'подземелья',
  'зачистка', 'прохождение', 'соло', 'пати', 'гильдии', 'лидер', 'глава', 'заместитель', 'член', 'участник',
  'контракты', 'приручение', 'тени', 'тень', 'армия', 'монарх', 'некромантия', 'поднимись', 'встань',
  'достижение', 'достижения', 'рейтинг', 'таблица', 'лидеров', 'рекорд', 'сезон', 'арена', 'испытания',

  // --- Боевые искусства / Мурим / Культивация ---
  'культивация', 'культивирование', 'ци', 'чакра', 'даньтянь', 'меридиан', 'меридианы', 'внутренняя',
  'секта', 'секты', 'клан', 'клана', 'род', 'семья', 'орден', 'патриарх', 'матриарх', 'старейшина',
  'мастер', 'гроссмейстер', 'наставник', 'учитель', 'сифу', 'ученик', 'ученица', 'старший', 'младший',
  'брат', 'сестра', 'техника', 'техники', 'стиль', 'школа', 'приём', 'прием', 'связка', 'движение',
  'стойка', 'удар', 'толчок', 'взмах', 'разрез', 'выпад', 'пинок', 'захват', 'бросок', 'защита',
  'прорыв', 'царство', 'ступень', 'стадия', 'ранга', 'уровень', 'предел', 'пик', 'основание', 'заложение',
  'формирование', 'ядра', 'золотое', 'зародыш', 'вознесение', 'бессмертие', 'бессмертный', 'небожитель',
  'небеса', 'небесный', 'карма', 'кармы', 'трибуляция', 'испытание', 'медитация', 'созерцание', 'просветление',
  'пилюля', 'пилюли', 'трава', 'травы', 'корень', 'плод', 'духовный', 'духовная', 'духовное', 'священный',
  'демонический', 'праведный', 'злой', 'темный', 'светлый', 'ауры', 'намерение', 'меча', 'домен', 'область',
  'невесомость', 'поступь', 'шаг', 'тени', 'мурим', 'цзянху', 'клинком', 'копьём', 'ладонь', 'кулаки',

  // --- Частые слова, глаголы, прилагательные и существительные ---
  'человек', 'человека', 'люди', 'людей', 'парень', 'парня', 'девушка', 'девушки', 'мужчина', 'женщина',
  'мальчик', 'девочка', 'ребёнок', 'ребенок', 'дети', 'детей', 'старик', 'старуха', 'отец', 'папа',
  'мать', 'мама', 'родители', 'сын', 'дочь', 'дядя', 'тётя', 'дедушка', 'бабушка', 'муж', 'жена',
  'невеста', 'жених', 'друг', 'друзья', 'подруга', 'товарищ', 'напарник', 'враги', 'знакомый', 'незнакомый',
  'незнакомец', 'незнакомка', 'хозяин', 'хозяйка', 'гость', 'потолок', 'стена', 'пол', 'окно', 'дверь',
  'комната', 'зал', 'коридор', 'лестница', 'крыша', 'дом', 'квартира', 'улица', 'площадь', 'дорога',
  'мост', 'река', 'озеро', 'море', 'океан', 'гора', 'горы', 'лес', 'поле', 'пустыня', 'пещера', 'небо',
  'солнце', 'луна', 'звёзды', 'звезды', 'облака', 'дождь', 'снег', 'буря', 'гроза', 'молния', 'гром',
  'ветер', 'огонь', 'пламя', 'пепел', 'вода', 'лёд', 'лед', 'туман', 'пыль', 'тьма', 'мрак', 'свет',
  'кровь', 'крови', 'кость', 'кости', 'тело', 'тела', 'рука', 'руки', 'палец', 'пальцы', 'плечо', 'спина',
  'грудь', 'живот', 'нога', 'ноги', 'голова', 'лицо', 'глаз', 'глаза', 'взгляд', 'рот', 'губы', 'зубы',
  'волосы', 'шея', 'сердце', 'сердца', 'дыхание', 'голос', 'крик', 'шёпот', 'шепот', 'смех', 'слёзы',
  'слезы', 'боль', 'страх', 'гнев', 'ярость', 'злость', 'радость', 'счастье', 'грусть', 'печаль', 'любовь',
  'ненависть', 'презрение', 'удивление', 'шок', 'надежда', 'отчаяние', 'память', 'воспоминание', 'воспоминания',
  'мысль', 'мысли', 'идея', 'чувство', 'чувства', 'эмоция', 'эмоции', 'желание', 'мечта', 'страсть', 'честь',
  'гордость', 'долг', 'совесть', 'вера', 'доверие', 'сомнение', 'ревность', 'зависть', 'месть', 'намерение',
  'слово', 'слова', 'речь', 'фраза', 'имя', 'имена', 'фамилия', 'прозвище', 'номер', 'число', 'знак',
  'знаки', 'символ', 'письмо', 'записка', 'документ', 'карта', 'договор', 'приказ', 'правило', 'закон',
  'история', 'легенда', 'миф', 'слух', 'новости', 'информация', 'данные', 'факт', 'пример', 'момент',
  'мгновение', 'секунда', 'минута', 'час', 'день', 'ночь', 'утро', 'вечер', 'неделя', 'месяц', 'год',
  'век', 'эпоха', 'вечность', 'время', 'времени', 'место', 'сторона', 'часть', 'конец', 'начало', 'середина',
  'жизнь', 'жизни', 'смерть', 'смерти', 'течение', 'действие', 'движение', 'встреча', 'разговор', 'спор',
  'обед', 'ужин', 'еда', 'вода', 'вино', 'чай', 'кофе', 'хлеб', 'мясо', 'фрукты', 'одежда', 'костюм',
  'знаю', 'знаешь', 'знает', 'знаем', 'знаете', 'знают', 'знал', 'знала', 'знали', 'понимаю', 'понимаешь',
  'понимает', 'понял', 'поняла', 'поняли', 'думаю', 'думаешь', 'думает', 'думал', 'думала', 'думали',
  'подумал', 'подумала', 'говорю', 'говоришь', 'говорит', 'говорил', 'говорила', 'говорили', 'сказал',
  'сказала', 'сказали', 'скажите', 'скажи', 'ответил', 'ответила', 'отвечай', 'спросил', 'спросила', 'спросить',
  'вижу', 'видишь', 'видит', 'видел', 'видела', 'увидел', 'увидела', 'увидели', 'смотрю', 'смотришь',
  'посмотрел', 'посмотрела', 'слышу', 'слышишь', 'слышал', 'слышала', 'услышал', 'услышала', 'хочу', 'хочешь',
  'хочет', 'хотел', 'хотела', 'хотели', 'могу', 'можешь', 'может', 'мог', 'могла', 'могли', 'смогу',
  'сможешь', 'сможет', 'смог', 'смогла', 'буду', 'будешь', 'будет', 'будем', 'будете', 'будут', 'был',
  'была', 'было', 'были', 'есть', 'будет', 'стал', 'стала', 'стало', 'стали', 'станет', 'делать', 'делаю',
  'делаешь', 'делает', 'делал', 'делала', 'сделал', 'сделала', 'сделали', 'сделаю', 'иду', 'идёшь', 'идет',
  'шёл', 'шла', 'шли', 'пошёл', 'пошла', 'пошли', 'пришёл', 'пришла', 'пришли', 'ушёл', 'ушла', 'ушли',
  'вернулся', 'вернулась', 'вернулись', 'вернуть', 'остался', 'осталась', 'останься', 'жди', 'жду', 'ждёт',
  'ждал', 'ждала', 'помню', 'помнишь', 'помнит', 'помнил', 'помнила', 'забыл', 'забыла', 'забыли', 'верю',
  'веришь', 'верит', 'поверил', 'поверила', 'боюсь', 'боишься', 'боится', 'боялся', 'боялась', 'люблю',
  'любишь', 'любит', 'ненавижу', 'ненавидит', 'нравится', 'решил', 'решила', 'решили', 'выбрал', 'выбрала',
  'нашёл', 'нашла', 'нашли', 'потерял', 'потеряла', 'взял', 'взяла', 'отдал', 'отдала', 'получил', 'получила',
  'дал', 'дала', 'дали', 'дать', 'принял', 'приняла', 'создал', 'создала', 'разрушил', 'уничтожил', 'убил',
  'убила', 'убить', 'спасти', 'спас', 'спасла', 'защитил', 'защитить', 'победил', 'победила', 'проиграл',
  'проиграла', 'помочь', 'помог', 'помогла', 'поднял', 'подняла', 'упал', 'упала', 'открыл', 'открыла',
  'закрыл', 'закрыла', 'начал', 'начала', 'началось', 'закончил', 'закончила', 'перестал', 'улыбнулся',
  'улыбнулась', 'рассмеялся', 'рассмеялась', 'закричал', 'закричала', 'прошептал', 'прошептала', 'вздохнул',
  'вздохнула', 'кивнул', 'кивнула', 'подошёл', 'подошла', 'отступил', 'отступила', 'ударил', 'ударила',
  'атаковал', 'выжил', 'выжила', 'умер', 'умерла', 'погиб', 'погибла', 'жить', 'живой', 'живая', 'живые',
  'мёртвый', 'мертвый', 'мёртвая', 'мертвая', 'сильный', 'сильная', 'сильное', 'слабый', 'слабая', 'быстрый',
  'медленный', 'большой', 'маленький', 'огромный', 'крошечный', 'высокий', 'низкий', 'длинный', 'короткий',
  'новый', 'старый', 'молодой', 'древний', 'первый', 'второй', 'третий', 'последний', 'следующий', 'прошлый',
  'другой', 'другом', 'другая', 'другие', 'чужой', 'чужая', 'свой', 'своя', 'свои', 'родной', 'главный',
  'важный', 'обычный', 'странный', 'необычный', 'опасный', 'безопасный', 'страшный', 'ужасный', 'красивый',
  'прекрасный', 'уродливый', 'умный', 'глупый', 'добрый', 'злой', 'хороший', 'плохой', 'чистый', 'грязный',
  'тяжёлый', 'тяжелый', 'лёгкий', 'легкий', 'горячий', 'холодный', 'тёплый', 'теплый', 'тёмный', 'темный',
  'светлый', 'яркий', 'чёрный', 'черный', 'белый', 'красный', 'синий', 'зелёный', 'зеленый', 'жёлтый',
  'желтый', 'золотой', 'серебряный', 'серый', 'фиолетовый', 'розовый', 'пустой', 'полный', 'открытый',
  'закрытый', 'целый', 'сломанный', 'готов', 'готова', 'готовы', 'уверен', 'уверена', 'согласен', 'согласна',
  'прав', 'права', 'виноват', 'виновата', 'обязан', 'обязана', 'способен', 'способна', 'достоин', 'достойна',
  'настоящий', 'настоящая', 'реальный', 'истинный', 'ложный', 'единственный', 'возможный', 'верный', 'точный',

  // --- Местоимения, предлоги, союзы и частицы (для корректной проверки границ слов) ---
  'мне', 'меня', 'мной', 'тебе', 'тебя', 'тобой', 'ему', 'его', 'им', 'ей', 'её', 'ее', 'нам', 'нас',
  'нами', 'вам', 'вас', 'вами', 'им', 'их', 'ими', 'себе', 'себя', 'собой', 'это', 'этот', 'эта', 'эти',
  'этого', 'этой', 'этих', 'тому', 'того', 'той', 'тех', 'тот', 'та', 'те', 'что', 'чего', 'чему', 'чем',
  'кто', 'кого', 'кому', 'кем', 'мой', 'моя', 'моё', 'мое', 'мои', 'твой', 'твоя', 'твоё', 'твое', 'твои',
  'наш', 'наша', 'наше', 'наши', 'ваш', 'ваша', 'ваше', 'ваши', 'сам', 'сама', 'само', 'сами', 'весь',
  'вся', 'все', 'всё', 'всех', 'всем', 'всеми', 'каждый', 'любой', 'кто-то', 'что-то', 'где-то', 'как-то',
  'когда-то', 'кто-нибудь', 'что-нибудь', 'из-за', 'из-под', 'всё-таки', 'все-таки', 'по-моему', 'по-твоему',
  'по-прежнему', 'по-другому', 'по-настоящему', 'никого', 'ничего', 'никому', 'некого', 'нечего', 'где',
  'здесь', 'тут', 'там', 'сюда', 'туда', 'отсюда', 'оттуда', 'почему', 'зачем', 'как', 'так', 'очень',
  'без', 'для', 'под', 'над', 'при', 'про', 'через', 'между', 'перед', 'около', 'возле', 'среди', 'против',
];

const PROTECTED_SLASH_TOKENS = new Set([
  'м/с', 'км/ч', 'и/или', 'м/ж', 'в/о', 'т/д', 'т/п', 'б/у', 'н/д', 'х/ф',
]);

// Common Russian lowercase pairs that must NEVER be glued together accidentally
const NEVER_MERGE_LEFT = new Set([
  'не', 'ни', 'же', 'ли', 'бы', 'в', 'к', 'с', 'о', 'у', 'и', 'а', 'я', 'мы', 'ты', 'вы', 'он',
  'мне', 'вам', 'нам', 'ему', 'ей', 'их', 'его', 'её', 'то', 'ну', 'да', 'но', 'на', 'по', 'за',
  'из', 'от', 'до', 'ко', 'во', 'со', 'об', 'обо', 'что', 'кто', 'как', 'так', 'где', 'тут', 'там',
]);

// Handwritten/cursive Cyrillic OCR confusion pairs (applied when fontStyle === 'cursive')
const CURSIVE_CONFUSION_GROUPS: Record<string, string[]> = {
  и: ['й', 'н', 'ш', 'ц', 'п', 'у'],
  й: ['и', 'н'],
  н: ['и', 'п', 'к', 'ы'],
  п: ['л', 'н', 'и', 'т'],
  л: ['п', 'д', 'а'],
  т: ['г', 'м', 'п'],
  м: ['т', 'ш', 'н'],
  г: ['т', 'р', 'п'],
  ш: ['и', 'щ', 'м'],
  щ: ['ш', 'ц'],
  с: ['е', 'о'],
  е: ['ё', 'с', 'о'],
  ё: ['е'],
  о: ['а', 'с', 'е'],
  а: ['о', 'д', 'л', 'я'],
  д: ['а', 'л'],
  р: ['в', 'ь', 'г'],
  в: ['р', 'б', 'з'],
  ь: ['ъ', 'р', 'ы'],
  ъ: ['ь'],
  з: ['э', 'в', 'о'],
  э: ['з', 'е'],
  у: ['ч', 'и'],
  ч: ['у', 'г'],
  б: ['в', 'о'],
};

const PRINT_CONFUSION_PAIRS: Record<string, string[]> = {
  н: ['и', 'п'],
  и: ['н', 'й'],
  й: ['и'],
  е: ['ё', 'с'],
  ё: ['е'],
  о: ['а', '0'],
  с: ['е'],
  з: ['3', 'э'],
  б: ['6', 'в'],
  в: ['8', 'р'],
  ь: ['ъ'],
  ъ: ['ь'],
  п: ['л', 'н'],
  л: ['п', 'д', 'а'],
  д: ['л', 'а'],
  а: ['д', 'л'],
  г: ['т'],
  т: ['г'],
};

// Strict visual-only OCR pairs allowed on protected Russian word endings
// (last 2 chars when len >= 5, last char when len === 4).
// Prevents mutating real grammatical endings into a wrong case, gender, or tense.
const ENDING_SAFE_PAIRS: Record<string, string> = {
  е: 'ёс',
  ё: 'е',
  ь: 'ъ',
  ъ: 'ь',
  и: 'й',
  й: 'и',
  с: 'е',
  о: '0',
  з: '3',
};

const CYRILLIC_ALPHABET = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
const MAX_CUSTOM_DICT_WORDS = 350_000;

const BASE_DICT_SET = new Set<string>(BASE_DICT_RAW.map((w) => w.toLowerCase()));
const customDictWords = new Set<string>();
const ACTIVE_DICT_SET = new Set<string>(BASE_DICT_SET);

export const RUSSIAN_MANGA_DICT_COUNT = BASE_DICT_SET.size;

let customDictUpdatedAt = 0;
const dictListeners = new Set<() => void>();

export interface DictionaryStats {
  baseCount: number;
  customCount: number;
  totalCount: number;
  updatedAt: number;
}

export function getDictionaryStats(): DictionaryStats {
  return {
    baseCount: BASE_DICT_SET.size,
    customCount: customDictWords.size,
    totalCount: ACTIVE_DICT_SET.size,
    updatedAt: customDictUpdatedAt,
  };
}

export function getActiveDictionaryCount(): number {
  return ACTIVE_DICT_SET.size;
}

export function subscribeDictionary(cb: () => void): () => void {
  dictListeners.add(cb);
  return () => {
    dictListeners.delete(cb);
  };
}

function emitDictionaryChange(): void {
  dictListeners.forEach((cb) => cb());
}

function rebuildActiveDictSet(): void {
  ACTIVE_DICT_SET.clear();
  for (const w of BASE_DICT_SET) ACTIVE_DICT_SET.add(w);
  for (const w of customDictWords) ACTIVE_DICT_SET.add(w);
}

export function checkWordInDictionary(
  word: string,
  userWords?: Iterable<string>
): 'user' | 'base' | 'custom' | null {
  const clean = word.trim().toLowerCase();
  if (!clean) return null;
  if (userWords) {
    for (const u of userWords) {
      if (u.trim().toLowerCase() === clean) return 'user';
    }
  }
  if (BASE_DICT_SET.has(clean)) return 'base';
  if (customDictWords.has(clean)) return 'custom';
  return null;
}

// IndexedDB persistence for large custom dictionaries (handles 40,000 - 200,000+ words cleanly)
const DICT_IDB_NAME = 'mangareader_dictionary_db_v1';
const DICT_IDB_STORE = 'dictionary';
const DICT_IDB_KEY = 'custom_words_txt';

function openDictDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DICT_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DICT_IDB_STORE)) {
          db.createObjectStore(DICT_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readCustomDictFromIdb(): Promise<string | null> {
  const db = await openDictDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const finish = (value: string | null) => {
      db.close();
      resolve(value);
    };
    try {
      const tx = db.transaction(DICT_IDB_STORE, 'readonly');
      const req = tx.objectStore(DICT_IDB_STORE).get(DICT_IDB_KEY);
      req.onsuccess = () => finish(typeof req.result === 'string' ? req.result : '');
      req.onerror = () => finish(null);
      tx.onabort = () => finish(null);
      tx.onerror = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

async function deleteLegacyCustomDictFromIdb(): Promise<void> {
  const db = await openDictDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DICT_IDB_STORE, 'readwrite');
      tx.objectStore(DICT_IDB_STORE).delete(DICT_IDB_KEY);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); resolve(); };
    } catch { db.close(); resolve(); }
  });
}

/**
 * Parses Russian words from either a plain TXT/CSV wordlist (one word per line,
 * or whitespace/comma/semicolon separated, ignoring # comments) or a JSON file
 * (string[] or { words: string[] } / { dictionary: string[] }).
 */
export function parseDictionaryFileText(rawText: string): string[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  const unique = new Set<string>();
  const addToken = (tok: string) => {
    const matches = tok.match(/[\p{Script=Cyrillic}]+(?:-[\p{Script=Cyrillic}]+)*/gu);
    if (!matches) return;
    for (const m of matches) {
      const clean = m.toLowerCase();
      if (clean.length >= 2 && clean.length <= 42) {
        unique.add(clean);
        if (unique.size >= MAX_CUSTOM_DICT_WORDS) return;
      }
    }
  };

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      let list: unknown[] | null = null;
      if (Array.isArray(parsed)) list = parsed;
      else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.words)) list = obj.words;
        else if (Array.isArray(obj.dictionary)) list = obj.dictionary;
      }
      if (list) {
        for (const item of list) {
          if (typeof item === 'string') addToken(item);
          if (unique.size >= MAX_CUSTOM_DICT_WORDS) break;
        }
        return Array.from(unique);
      }
    } catch {
      // Fallback to plain-text parsing if JSON is malformed
    }
  }

  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const s = line.trim();
    if (!s || s.startsWith('#') || s.startsWith('//')) continue;
    addToken(s);
    if (unique.size >= MAX_CUSTOM_DICT_WORDS) break;
  }
  return Array.from(unique);
}

export async function persistCustomDictionaryToServer(words?: Iterable<string>): Promise<boolean> {
  const source = words ? Array.from(words) : Array.from(customDictWords);
  const sorted = source.sort((a, b) => a.localeCompare(b, 'ru'));
  const textPayload = sorted.join('\n');
  if (!writeMangaAiData(CUSTOM_DICT_DATA_KEY, textPayload)) return false;
  if (!writeMangaAiData(CUSTOM_DICT_MIGRATED_KEY, true)) return false;
  return await flushMangaAiUnifiedStore();
}

export async function setCustomDictionaryWords(
  words: string[],
  options?: { mode?: 'merge' | 'replace'; persistToServer?: boolean }
): Promise<{ added: number; stats: DictionaryStats; savedToServer: boolean }> {
  const mode = options?.mode ?? 'merge';
  const prevSize = customDictWords.size;
  if (mode === 'replace') {
    customDictWords.clear();
  }
  let added = 0;
  for (const raw of words) {
    const clean = raw.trim().toLowerCase();
    if (clean.length < 2 || clean.length > 42) continue;
    if (BASE_DICT_SET.has(clean)) continue;
    if (!customDictWords.has(clean)) {
      customDictWords.add(clean);
      added++;
      if (customDictWords.size >= MAX_CUSTOM_DICT_WORDS) break;
    }
  }
  if (mode === 'replace') {
    added = customDictWords.size;
  } else if (customDictWords.size === prevSize) {
    added = 0;
  }

  rebuildActiveDictSet();
  customDictUpdatedAt = Date.now();
  emitDictionaryChange();

  const savedToServer = await persistCustomDictionaryToServer(customDictWords);

  return {
    added,
    stats: getDictionaryStats(),
    savedToServer,
  };
}

export async function clearCustomDictionary(): Promise<DictionaryStats> {
  customDictWords.clear();
  rebuildActiveDictSet();
  customDictUpdatedAt = Date.now();
  emitDictionaryChange();
  await persistCustomDictionaryToServer([]);
  return getDictionaryStats();
}

let customDictLoadedOnce = false;

export async function loadCustomDictionaryOnce(): Promise<DictionaryStats> {
  if (customDictLoadedOnce || typeof window === 'undefined') return getDictionaryStats();
  try {
    const canonicalRaw = readMangaAiData<string>(CUSTOM_DICT_DATA_KEY, '');
    const migrated = readMangaAiData<boolean>(CUSTOM_DICT_MIGRATED_KEY, false);
    for (const word of parseDictionaryFileText(canonicalRaw)) {
      if (!BASE_DICT_SET.has(word)) customDictWords.add(word);
    }

    if (!migrated) {
      const [idbRaw, serverRaw] = await Promise.all([
        readCustomDictFromIdb(),
        (async () => {
          try {
            const response = await fetch('/api/dictionary?migration=1', { cache: 'no-cache' });
            return response.ok ? await response.text() : '';
          } catch { return ''; }
        })(),
      ]);
      if (idbRaw === null) throw new Error('Не удалось прочитать старый словарь; исходные данные оставлены без изменений.');
      for (const chunk of [idbRaw, serverRaw]) {
        if (!chunk) continue;
        for (const word of parseDictionaryFileText(chunk)) {
          if (!BASE_DICT_SET.has(word)) customDictWords.add(word);
          if (customDictWords.size >= MAX_CUSTOM_DICT_WORDS) break;
        }
      }
      const sorted = Array.from(customDictWords).sort((a, b) => a.localeCompare(b, 'ru'));
      const saved = writeMangaAiData(CUSTOM_DICT_DATA_KEY, sorted.join('\n')) &&
        writeMangaAiData(CUSTOM_DICT_MIGRATED_KEY, true) &&
        await flushMangaAiUnifiedStore();
      if (saved) await deleteLegacyCustomDictFromIdb();
    }

    rebuildActiveDictSet();
    customDictUpdatedAt = Date.now();
    emitDictionaryChange();
    customDictLoadedOnce = true;
  } catch {
    // Keep legacy sources intact and allow retry if durable migration fails.
  }
  return getDictionaryStats();
}

if (typeof window !== 'undefined') {
  window.addEventListener('manga-ai-unified-store-imported', () => {
    const raw = readMangaAiData<string>(CUSTOM_DICT_DATA_KEY, '');
    customDictWords.clear();
    for (const word of parseDictionaryFileText(raw)) {
      if (!BASE_DICT_SET.has(word)) customDictWords.add(word);
      if (customDictWords.size >= MAX_CUSTOM_DICT_WORDS) break;
    }
    rebuildActiveDictSet();
    customDictUpdatedAt = Date.now();
    emitDictionaryChange();
  });
}

function downloadBlobFile(content: string, filename: string, mime: string): void {
  if (typeof window === 'undefined') return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportDictionaryTxtFile(scope: 'all' | 'custom' = 'all'): number {
  const src = scope === 'custom' ? customDictWords : ACTIVE_DICT_SET;
  const sorted = Array.from(src).sort((a, b) => a.localeCompare(b, 'ru'));
  downloadBlobFile(
    sorted.join('\n'),
    scope === 'custom' ? 'russian-manga-dictionary-custom.txt' : 'russian-manga-dictionary.txt',
    'text/plain;charset=utf-8'
  );
  return sorted.length;
}

export function exportDictionaryJsonFile(scope: 'all' | 'custom' = 'all'): number {
  const src = scope === 'custom' ? customDictWords : ACTIVE_DICT_SET;
  const sorted = Array.from(src).sort((a, b) => a.localeCompare(b, 'ru'));
  const payload = JSON.stringify(
    {
      format: 'mangareader-dictionary',
      version: 1,
      updatedAt: Date.now(),
      count: sorted.length,
      baseCount: BASE_DICT_SET.size,
      customCount: customDictWords.size,
      words: sorted,
    },
    null,
    2
  );
  downloadBlobFile(
    payload,
    scope === 'custom' ? 'russian-manga-dictionary-custom.json' : 'russian-manga-dictionary.json',
    'application/json;charset=utf-8'
  );
  return sorted.length;
}

/**
 * Strips stray slashes / backslashes / vertical bars that italic OCR sometimes
 * inserts INSIDE a Russian word (e.g. "П/ЛЕВАТЬ" -> "ПЛЕВАТЬ", "П / ЛЕВАТЬ" -> "ПЛЕВАТЬ").
 * Preserves legitimate abbreviations like "м/с", "км/ч", "и/или", "м/ж".
 */
export function stripStraySlashesInsideWords(text: string): string {
  if (!text || (!text.includes('/') && !text.includes('\\') && !text.includes('|'))) {
    return text;
  }
  return text.replace(
    /([\p{Script=Cyrillic}]+)\s*[/\\|]+\s*([\p{Script=Cyrillic}]+)/gu,
    (full, left: string, right: string) => {
      const pairKey = `${left.toLowerCase()}/${right.toLowerCase()}`;
      if (PROTECTED_SLASH_TOKENS.has(pairKey)) return full;
      // Always join if one side is 1-2 letters (e.g. "П/ЛЕВАТЬ", "РЕ/ИНКАРНАЦИЯ")
      // OR the joined word exists in the dictionary
      const merged = (left + right).toLowerCase();
      if (ACTIVE_DICT_SET.has(merged) || left.length <= 2 || right.length <= 2) {
        return `${left}${right}`;
      }
      return full;
    }
  );
}

function applySourceCasing(template: string, replacement: string): string {
  const letters = template.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return replacement;
  const isAllUpper = letters.every((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase());
  if (isAllUpper) return replacement.toUpperCase();
  const firstLetter = letters[0];
  if (
    firstLetter &&
    firstLetter === firstLetter.toUpperCase() &&
    firstLetter !== firstLetter.toLowerCase()
  ) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/**
 * Fast heuristic classifier detecting whether a cropped manga text bubble uses
 * standard printed lettering ('print') or slanted/connected cursive/handwritten lettering ('cursive').
 */
export function detectFontStyleFromCanvas(canvas: HTMLCanvasElement): DetectedFontStyle {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx || w < 24 || h < 18) return 'print';

  const data = ctx.getImageData(0, 0, w, h).data;
  const step = Math.max(1, Math.floor(Math.min(w, h) / 72));
  let vertEdges = 0;
  let diagEdges = 0;
  let horizEdges = 0;

  const lumaAt = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    return data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114;
  };

  for (let y = step; y < h - step; y += step) {
    for (let x = step; x < w - step; x += step) {
      const gx = lumaAt(x + step, y) - lumaAt(x - step, y);
      const gy = lumaAt(x, y + step) - lumaAt(x, y - step);
      const mag = Math.hypot(gx, gy);
      if (mag < 55) continue;
      const absX = Math.abs(gx);
      const absY = Math.abs(gy);
      if (absX > absY * 2.1) vertEdges++;
      else if (absY > absX * 2.1) horizEdges++;
      else diagEdges++;
    }
  }

  const total = vertEdges + diagEdges + horizEdges;
  if (total < 25) return 'print';
  const diagRatio = diagEdges / total;
  // Handwritten / cursive / brush fonts have noticeably more diagonal & curved stroke edges
  return diagRatio >= 0.44 ? 'cursive' : 'print';
}

function findSingleSubstitutionMatch(
  lowerWord: string,
  fontStyle: DetectedFontStyle,
  userSet?: Set<string>
): string | null {
  const len = lowerWord.length;
  if (len < 4) return null;

  const confusionMap =
    fontStyle === 'cursive' ? CURSIVE_CONFUSION_GROUPS : PRINT_CONFUSION_PAIRS;

  // 1. Check user-learned words first (highest priority, fast when compact)
  if (userSet && userSet.size > 0 && userSet.size <= 1200) {
    for (const uWord of userSet) {
      if (uWord.length !== len) continue;
      let diffs = 0;
      for (let i = 0; i < len; i++) {
        if (lowerWord[i] !== uWord[i]) diffs++;
        if (diffs > 1) break;
      }
      if (diffs === 1) return uWord;
    }
  }

  // 2. O(L * K) hash lookup against ACTIVE_DICT_SET (fast even with 275,000+ words!)
  // Pass A: strict visual OCR confusion pairs on stem/root positions (fixes internal л↔п/д/а etc.)
  //         and ONLY ENDING_SAFE_PAIRS on the protected ending (last 2 chars for len >= 5, last 1 for len === 4).
  const isEndingPos = (idx: number) => (len >= 5 ? idx >= len - 2 : idx === len - 1);

  const scanPass = (allowFullAlphabetOnStem: boolean): string | null => {
    let matched: string | null = null;
    let matchCount = 0;

    for (let i = 0; i < len; i++) {
      const origCh = lowerWord[i];
      if (!origCh) continue;
      const ending = isEndingPos(i);
      // Never iterate full alphabet on endings — protect Russian grammatical endings!
      if (allowFullAlphabetOnStem && ending) continue;

      const candidateChars = ending
        ? (ENDING_SAFE_PAIRS[origCh] ?? '')
        : allowFullAlphabetOnStem
          ? CYRILLIC_ALPHABET
          : (confusionMap[origCh] ?? []).join('');
      if (!candidateChars) continue;

      const prefix = lowerWord.slice(0, i);
      const suffix = lowerWord.slice(i + 1);

      for (let k = 0; k < candidateChars.length; k++) {
        const altCh = candidateChars[k];
        if (!altCh || altCh === origCh) continue;
        const cand = `${prefix}${altCh}${suffix}`;
        if (ACTIVE_DICT_SET.has(cand)) {
          if (cand !== matched) {
            matched = cand;
            matchCount++;
            if (matchCount > 1) return null; // Ambiguous — do NOT guess!
          }
        }
      }
    }

    return matchCount === 1 ? matched : null;
  };

  const visualHit = scanPass(false);
  if (visualHit) return visualHit;

  // Pass B: only for long words (len >= 8) and strictly on non-ending root/internal positions
  if (len >= 8) {
    return scanPass(true);
  }

  return null;
}

/**
 * Safely repairs broken wide Cyrillic glyphs split by OCR into two narrow fragments:
 *   "ік" / "iк" / "чк" -> "ж"
 *   "шч" -> "щ"
 * ONLY runs on words NOT present in the dictionary/userSet, and ONLY accepts an
 * unambiguous exact hit in ACTIVE_DICT_SET or userSet (never touches valid words like
 * "ручка", "очки", "точка", "бочка").
 */
function findBrokenWideGlyphMatch(
  lowerWord: string,
  userSet?: Set<string>
): string | null {
  if (lowerWord.length < 4) return null;
  const patterns: Array<[string, string]> = [
    ['ік', 'ж'],
    ['iк', 'ж'],
    ['чк', 'ж'],
    ['шч', 'щ'],
  ];
  const hits = new Set<string>();
  const hasAnyDict = (w: string) => ACTIVE_DICT_SET.has(w) || Boolean(userSet?.has(w));

  for (const [from, to] of patterns) {
    let idx = lowerWord.indexOf(from);
    while (idx !== -1) {
      const cand = lowerWord.slice(0, idx) + to + lowerWord.slice(idx + from.length);
      if (cand.length >= 3 && hasAnyDict(cand)) {
        hits.add(cand);
      }
      idx = lowerWord.indexOf(from, idx + 1);
    }
    if (lowerWord.includes(from)) {
      const allReplaced = lowerWord.split(from).join(to);
      if (allReplaced !== lowerWord && allReplaced.length >= 3 && hasAnyDict(allReplaced)) {
        hits.add(allReplaced);
      }
    }
  }

  return hits.size === 1 ? Array.from(hits)[0] : null;
}

/**
 * Verifies OCR text against the built-in Russian Manga/Manhwa/Fantasy/Gaming dictionary
 * plus any user-learned words from "Обучение".
 * - Removes stray slashes inside Cyrillic words ("П/ЛЕВАТЬ" -> "ПЛЕВАТЬ")
 * - Merges falsely split dictionary words ("П ЛЕВАТЬ" -> "ПЛЕВАТЬ", "ПЛЕ ВАТЬ" -> "ПЛЕВАТЬ", "РЕ ИНКАРНАЦИЯ" -> "РЕИНКАРНАЦИЯ")
 * - Safely fixes unambiguous 1-character OCR confusions using the 'print' or 'cursive' confusion table
 * - Preserves original casing (ALL CAPS / Title Case / lowercase) and all punctuation.
 */
export function verifyAndRepairTextWithDictionary(
  text: string,
  options?: {
    fontStyle?: DetectedFontStyle;
    userWords?: Iterable<string>;
  }
): { text: string; repairedCount: number; fontStyle: DetectedFontStyle } {
  const fontStyle = options?.fontStyle ?? 'print';
  if (!text.trim()) return { text, repairedCount: 0, fontStyle };

  const userSet = new Set<string>();
  if (options?.userWords) {
    for (const w of options.userWords) {
      const clean = w.trim().toLowerCase();
      if (clean.length >= 2) userSet.add(clean);
    }
  }
  const hasWord = (w: string) => ACTIVE_DICT_SET.has(w) || userSet.has(w);

  let repairedCount = 0;
  let s = stripStraySlashesInsideWords(text);
  if (s !== text) repairedCount += 1;

  // Tokenize preserving whitespace and punctuation separators
  const parts = s.split(/(\s+)/);
  const outParts: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const cur = parts[i];
    if (!cur || /^\s+$/.test(cur)) {
      outParts.push(cur);
      continue;
    }

    // Check if current word + next word form a single known dictionary word (e.g. "П" + "ЛЕВАТЬ" -> "ПЛЕВАТЬ", "ПО" + "ТОЛОК" -> "ПОТОЛОК")
    if (i + 2 < parts.length && /^\s+$/.test(parts[i + 1])) {
      const m1 = cur.match(/^([^\p{L}]*)(\p{L}+)([-‐‑‒–—−]*)$/u);
      const m2 = parts[i + 2].match(/^(\p{L}+)([^\p{L}]*)$/u);
      if (m1 && m2) {
        const leftLead = m1[1];
        const leftCore = m1[2];
        const leftTrailDash = m1[3];
        const rightCore = m2[1];
        const rightTrail = m2[2];
        const leftLower = leftCore.toLowerCase();
        const rightLower = rightCore.toLowerCase();
        const mergedLower = leftLower + rightLower;

        const leftIsTinyFragment =
          leftCore.length <= 2 || leftTrailDash.length > 0 || !hasWord(leftLower);
        const allowMerge =
          mergedLower.length >= 4 &&
          hasWord(mergedLower) &&
          (leftTrailDash.length > 0 ||
            (!NEVER_MERGE_LEFT.has(leftLower) &&
              (leftIsTinyFragment || !hasWord(rightLower))));

        if (allowMerge) {
          const casedMerged = applySourceCasing(leftCore + rightCore, mergedLower);
          outParts.push(`${leftLead}${casedMerged}${rightTrail}`);
          repairedCount += 1;
          i += 2; // Skip whitespace + merged right token
          continue;
        }
      }
    }

    // Single-word dictionary verification (pure Cyrillic >= 4 letters, or Cyrillic with broken "iк"/"ік")
    const wm = cur.match(/^([^\p{L}]*)([\p{Script=Cyrillic}iIіІ]+)([^\p{L}]*)$/u);
    if (wm) {
      const lead = wm[1];
      const core = wm[2];
      const trail = wm[3];
      const lower = core.toLowerCase();
      const isPureCyr = /^[\p{Script=Cyrillic}]+$/u.test(core);
      const hasBrokenLatinIK = lower.includes('iк');
      if (core.length >= 4 && !hasWord(lower) && (isPureCyr || hasBrokenLatinIK)) {
        const wideFixed = findBrokenWideGlyphMatch(lower, userSet);
        if (wideFixed && wideFixed !== lower) {
          outParts.push(`${lead}${applySourceCasing(core, wideFixed)}${trail}`);
          repairedCount += 1;
          continue;
        }
        if (isPureCyr) {
          const fixed = findSingleSubstitutionMatch(lower, fontStyle, userSet);
          if (fixed && fixed !== lower) {
            outParts.push(`${lead}${applySourceCasing(core, fixed)}${trail}`);
            repairedCount += 1;
            continue;
          }
        }
      }
    }

    outParts.push(cur);
  }

  return {
    text: outParts.join(''),
    repairedCount,
    fontStyle,
  };
}
