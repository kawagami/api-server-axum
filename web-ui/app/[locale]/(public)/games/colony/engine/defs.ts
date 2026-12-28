// 荒原拓荒：所有可調數值的單一來源。數值的取捨與模擬結果見 web-ui/ARCHITECTURE.md「荒原拓荒」
// （原始企劃 docs/2026-12-06-colony-idle-plan.md 不進版控，只當本機備查）。
// 「每小時」的數值在引擎裡除以 TICKS_PER_HOUR 換成每 tick。

// --- 時間 ---
/** 1 tick 的現實時間 */
export const TICK_MS = 5000;
/** 1 tick 的遊戲時間（分鐘） */
export const MINUTES_PER_TICK = 10;
export const TICKS_PER_HOUR = 60 / MINUTES_PER_TICK;
export const TICKS_PER_DAY = 24 * TICKS_PER_HOUR;
/** tick 0 是第 1 天的 06:00，開局大家剛起床 */
export const START_MINUTE = 6 * 60;
/** 離線最多推算 12 小時現實時間 */
export const OFFLINE_CAP_TICKS = (12 * 60 * 60 * 1000) / TICK_MS;
/** 離開超過這麼久回來才顯示「你不在的時候」 */
export const AWAY_SUMMARY_MS = 5 * 60 * 1000;
export const LOG_LIMIT = 200;

// --- 資源 ---
export const RESOURCES = ['rawFood', 'meal', 'wood', 'stone', 'goods', 'silver'] as const;
export type ResourceId = (typeof RESOURCES)[number];
/** 貨品（等商隊來收）與銀幣不佔倉庫，沒有上限 */
export const UNCAPPED: readonly ResourceId[] = ['goods', 'silver'];
export const BASE_CAP = 100;
/** 目標庫存的「不限」：等於做到上限為止（蓋了倉庫自動跟著變大） */
export const TARGET_UNLIMITED = 99999;
export const START_RESOURCES: Record<ResourceId, number> = { rawFood: 30, meal: 0, wood: 40, stone: 0, goods: 0, silver: 0 };

// --- 工作（陣列順序 = 優先度表的欄位順序，同優先度時左邊先做）---
export const WORKS = ['cook', 'build', 'farm', 'wood', 'stone', 'craft', 'research'] as const;
export type WorkId = (typeof WORKS)[number];
/** 技能 = 每種工作各一個，加上只在襲擊時用到的戰鬥 */
export const SKILLS = [...WORKS, 'combat'] as const;
export type SkillId = (typeof SKILLS)[number];
/** 每人每小時的基礎產出：cook = 份、build = 工時、craft = 貨品、research = 研究點數、其餘 = 資源數 */
export const WORK_RATE: Record<WorkId, number> = { cook: 4, build: 10, farm: 3, wood: 3, stone: 2, craft: 0.5, research: 3 };
/**
 * 工藝：每 1 件貨品消耗的木材或石材（哪個多出來的多就用哪個）。
 * 每人每小時 0.5 件 × 4 份：吃料的速度跟伐木差不多（大家才有事做），銀幣卻不會多到膨脹
 * （1 件 × 2 份的話，線上試玩每離開 12 小時收購 2700–3800 件）
 */
export const CRAFT_COST = 4;
/** 工藝只用倉庫上限這個比例以上的木材石材（或佇列第一個建築要的量，取大的），留給建造 */
export const CRAFT_RESERVE = 0.5;
/** 商隊收購貨品的價格（每件銀幣）：抵達與離開時自動收走全部 */
export const GOODS_PRICE = 1;
/** 每塊農田每小時最多產出的生食（所有種田的人共用） */
export const FIELD_RATE = 1.5;
/** 0 = 不做，1 最優先 */
export const PRIORITY_VALUES = [1, 2, 3, 4, 0] as const;
export type Priority = (typeof PRIORITY_VALUES)[number];
export const DEFAULT_PRIORITY: Priority = 3;
/** 存糧（生食＋料理換算成飽食度）夠在家的人吃這麼多天時，種田在同優先度裡排到伐木／採石之後、工藝之前（秋天要囤過冬的糧，門檻比較高） */
export const FOOD_COMFORT_DAYS = 3;
export const FOOD_COMFORT_DAYS_AUTUMN = 10;

// --- 建築 ---
export const BUILDINGS = ['bed', 'field', 'campfire', 'storehouse', 'workbench', 'researchBench', 'palisade', 'bellTower'] as const;
export type BuildingId = (typeof BUILDINGS)[number];
export interface BuildingDef {
    cost: Partial<Record<ResourceId, number>>;
    /** 需要的工時 */
    work: number;
    /** 最多幾座，沒寫 = 不限 */
    max?: number;
    /** 要先完成的研究 */
    requires?: ResearchId;
}
export const BUILDING_DEFS: Record<BuildingId, BuildingDef> = {
    bed: { cost: { wood: 15 }, work: 20 },
    field: { cost: { wood: 10 }, work: 15 },
    campfire: { cost: { wood: 25 }, work: 30, max: 1 },
    storehouse: { cost: { wood: 40, stone: 30 }, work: 80 },
    workbench: { cost: { wood: 30 }, work: 40, max: 1 },
    researchBench: { cost: { wood: 40, stone: 20 }, work: 60, max: 1 },
    palisade: { cost: { wood: 30, stone: 10 }, work: 40, max: 4 },
    // 後期大工程：一座 = 一層，蓋滿 5 層是最後一個目標
    bellTower: { cost: { wood: 150, stone: 150, silver: 50 }, work: 200, max: 5, requires: 'masonry' },
};
export const START_BUILDINGS: Record<BuildingId, number> = { bed: 0, field: 2, campfire: 0, storehouse: 0, workbench: 0, researchBench: 0, palisade: 0, bellTower: 0 };
/** 每座倉庫讓每種資源上限 +100 */
export const STOREHOUSE_CAP = 100;
/** 已開工的建築取消時退回的材料比例 */
export const CANCEL_REFUND = 0.5;

// --- 殖民者 ---
export const START_COLONISTS = 3;
export const START_FOOD = 70;
export const START_REST = 100;
export const START_SKILL_MAX = 6;
export const MAX_SKILL = 10;
/** 從 level 升到 level+1 需要的經驗值（工作 1 小時 = 1） */
export const xpToNext = (level: number) => (level + 1) * 8;
/** 技能產出倍率：0 級 ×0.5、10 級 ×1.5 */
export const skillMultiplier = (level: number) => 0.5 + 0.1 * level;

// --- 需求（每小時）---
export const FOOD_DECAY = 4;
export const EAT_BELOW = 35;
/** 夜裡要去睡時飽食低於這個值就先吃一頓（睡 8 小時會掉 32，不吃半夜就歸零） */
export const EAT_BEFORE_SLEEP = 45;
/** 睡著時飽食低於這個值、又有東西吃，就醒來吃一頓再睡（傍晚累倒會一路睡到隔天早上） */
export const WAKE_TO_EAT = 10;
export const MEAL_FOOD = 50;
export const RAW_FOOD = 30;
export const HUNGRY_BELOW = 20;
/** 餓到虛弱的人還是會勉強去種田（不看優先度）的效率；不然全員虛弱時沒人種田，殖民地永遠爬不起來 */
export const WEAK_FARM_MULT = 0.5;
export const REST_DECAY = 5;
export const REST_BED = 12;
export const REST_FLOOR = 9;
/** 22:00–06:00 睡覺 */
export const SLEEP_FROM = 22 * 60;
export const SLEEP_UNTIL = 6 * 60;
/** 白天精力低於這個值會直接倒下睡，睡到 COLLAPSE_WAKE 才醒 */
export const COLLAPSE_BELOW = 10;
export const COLLAPSE_WAKE = 60;

// --- 心情 ---
export const MOOD_BASE = 50;
export const MOOD_LOW = 20;
export const MOOD_LOW_MULT = 0.8;
export const MOOD_HIGH = 80;
export const MOOD_HIGH_MULT = 1.1;
/** 心情低於這個值時，每小時有 BREAK_CHANCE 機率罷工 BREAK_HOURS 小時 */
export const BREAK_BELOW = 15;
export const BREAK_CHANCE = 0.04;
export const BREAK_HOURS = 8;

/** 有到期時間的想法（記在殖民者身上） */
export const THOUGHTS = {
    ateRaw: { mood: -5, hours: 6 },
    ateMeal: { mood: 4, hours: 6 },
    sleptFloor: { mood: -6, hours: 12 },
    catharsis: { mood: 15, hours: 24 },
    newcomer: { mood: 5, hours: 24 },
    raided: { mood: -8, hours: 48 },
    victory: { mood: 6, hours: 24 },
} as const;
export type ThoughtId = keyof typeof THOUGHTS;

/** 依目前狀態即時算的想法（不存檔） */
export const HUNGRY_MOOD = -10;
export const STARVING_MOOD = -20;
export const SICK_MOOD = -8;
export const INJURED_MOOD = -6;
/** 鐘樓每層讓所有人心情 +2 */
export const BELL_TOWER_MOOD = 2;
export const COLD_MOOD = -5;
export const HARVEST_MOOD = 5;

// --- 特質（每人 1–2 個，互斥的不會同時出現）---
export const TRAITS = ['diligent', 'lazy', 'optimist', 'pessimist', 'glutton', 'fastLearner'] as const;
export type TraitId = (typeof TRAITS)[number];
export interface TraitDef {
    /** 產出倍率 */
    output?: number;
    /** 心情常駐加減 */
    mood?: number;
    /** 飽食下降倍率 */
    hunger?: number;
    /** 經驗值倍率 */
    xp?: number;
}
export const TRAIT_DEFS: Record<TraitId, TraitDef> = {
    diligent: { output: 1.15 },
    lazy: { output: 0.85, mood: 5 },
    optimist: { mood: 10 },
    pessimist: { mood: -10 },
    glutton: { hunger: 1.5 },
    fastLearner: { xp: 1.5 },
};
export const TRAIT_CONFLICTS: readonly (readonly [TraitId, TraitId])[] = [['diligent', 'lazy'], ['optimist', 'pessimist']];
/** 擁有第二個特質的機率 */
export const SECOND_TRAIT_CHANCE = 0.5;

// --- 隨機事件（每天 EVENT_HOUR 點抽一次）---
export const MAX_COLONISTS = 8;
export const EVENT_HOUR = 8;
export const EVENT_CHANCE = 0.4;
export const EVENTS = ['wanderer', 'harvest', 'coldSnap', 'sickness', 'caravan', 'raid'] as const;
export type EventId = (typeof EVENTS)[number];
export const EVENT_WEIGHT: Record<EventId, number> = { wanderer: 2, harvest: 3, coldSnap: 3, sickness: 1, caravan: 3, raid: 3 };
/** 持續型事件 */
export const EFFECTS = ['harvest', 'coldSnap'] as const;
export type EffectId = (typeof EFFECTS)[number];
export const EFFECT_DAYS = 2;
/** 持續型事件期間的農田產能倍率 */
export const EFFECT_FARM: Record<EffectId, number> = { harvest: 1.5, coldSnap: 0.5 };
/** 生病 24–48 小時：照樣吃睡、不能工作 */
export const SICK_HOURS_MIN = 24;
export const SICK_HOURS_MAX = 48;
/** 流浪者加入時的狀態 */
export const WANDERER_FOOD = 50;
export const WANDERER_REST = 70;

// --- 季節（每季 SEASON_DAYS 天，第 1 天是春天）---
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type SeasonId = (typeof SEASONS)[number];
export const SEASON_DAYS = 7;
/** 農田產能倍率 */
export const SEASON_FARM: Record<SeasonId, number> = { spring: 1, summer: 1.25, autumn: 1, winter: 0.25 };
/** 研究溫室後的冬季倍率 */
export const GREENHOUSE_WINTER_FARM = 0.6;
/** 這些季節不會發生的事件 */
export const EVENT_SEASON_BLOCK: Partial<Record<EventId, readonly SeasonId[]>> = { harvest: ['winter'], coldSnap: ['summer'] };

// --- 商隊（停留到隔天同一時間，以 10 個為一份交易）---
export const CARAVAN_HOURS = 24;
export const TRADE_BUNDLE = 10;
export type TradeGood = Exclude<ResourceId, 'silver' | 'goods'>;
export const TRADE_GOODS: readonly TradeGood[] = ['rawFood', 'meal', 'wood', 'stone'];
/** 每次商隊來可以花銀幣招募一人（一次停留限一人） */
export const RECRUIT_PRICE = 60;
/** 每份的價格（銀幣）：sell = 賣給商隊拿到的、buy = 跟商隊買要付的 */
export const TRADE_PRICE: Record<TradeGood, { sell: number; buy: number }> = {
    rawFood: { sell: 3, buy: 6 },
    meal: { sell: 6, buy: 12 },
    wood: { sell: 4, buy: 8 },
    stone: { sell: 5, buy: 10 },
};

// --- 研究（一次研究一個，需要研究台）---
export const RESEARCH = ['fertilizer', 'stove', 'woodcraft', 'masonry', 'medicine', 'greenhouse', 'weapons', 'scouting'] as const;
export type ResearchId = (typeof RESEARCH)[number];
export interface ResearchDef {
    /** 需要的研究點數 */
    cost: number;
    requires?: ResearchId;
}
/**
 * 前三項便宜（「完成第一項研究」目標幾分鐘就達成），後五項貴：
 * 全部一樣貴（560 點）的話，研究台蓋好後一次回來就全做完、研究分頁從此沒事；這樣分散到好幾次回來，遠征也晚一點解鎖
 */
export const RESEARCH_DEFS: Record<ResearchId, ResearchDef> = {
    fertilizer: { cost: 60 },
    stove: { cost: 50 },
    woodcraft: { cost: 60 },
    masonry: { cost: 500 },
    medicine: { cost: 400 },
    greenhouse: { cost: 600, requires: 'fertilizer' },
    weapons: { cost: 500 },
    scouting: { cost: 600 },
};
/** 研究完成後的效果 */
export const FERTILIZER_FARM = 1.25;
export const STOVE_COOK = 1.5;
export const WOODCRAFT_WOOD = 1.25;
export const MASONRY_STONE = 1.25;
/** 醫術：生病與受傷的時間都減半 */
export const MEDICINE_SICK = 0.5;
/** 武器：殖民者的防禦力倍率 */
export const WEAPONS_DEFENSE = 1.5;

// --- 襲擊（每日事件之一；殖民者一樣不會死，代價是被搶、受傷、心情差）---
/** 前 10 天是保護期，不會有襲擊 */
export const RAID_GRACE_DAYS = 10;
/** 兩次襲擊至少隔幾天（從預警那天算） */
export const RAID_COOLDOWN_DAYS = 5;
/** 預警到襲擊抵達的時間：08:00 預警、14:00 抵達 */
export const RAID_WARNING_HOURS = 6;
/** 襲擊強度 = BASE + GROWTH × 保護期後的天數，上下浮動 SPREAD，最多 MAX */
export const RAID_BASE = 1.5;
export const RAID_GROWTH = 0.1;
export const RAID_SPREAD = 0.2;
export const RAID_MAX = 12;
/** 「襲擊常輸」提醒：最近這麼多次迎戰裡輸了 RAID_ALERT_LOST 次以上就提醒 */
export const RAID_RECORD_SPAN = 3;
export const RAID_ALERT_LOST = 2;
export const RAID_CHOICES = ['fight', 'hide', 'pay'] as const;
export type RaidChoice = (typeof RAID_CHOICES)[number];
/** 每座木柵的防禦力（要至少有一個人能迎戰才算） */
export const PALISADE_DEFENSE = 1;
/** 打贏的戰利品、付錢打發的價格：每 1 強度幾個銀幣 */
export const RAID_LOOT = 5;
export const RAID_TRIBUTE = 8;
/** 被搶走的比例（每種資源都算，銀幣也是）：打輸 30%、躲起來 50% */
export const RAID_STEAL_LOST = 0.3;
export const RAID_STEAL_HIDE = 0.5;
/** 每個迎戰的人受傷的機率：打輸 50%；打贏 20% × 強度／防禦（最多 50%） */
export const RAID_INJURY_LOST = 0.5;
export const RAID_INJURY_WON = 0.2;
/** 受傷 24–72 小時：照樣吃睡、不能工作 */
export const INJURY_HOURS_MIN = 24;
export const INJURY_HOURS_MAX = 72;
/** 沒事做的人、輪到工藝但戰鬥還沒練滿的人會練武：每 tick 得到的戰鬥經驗（工作 1 tick = 1），閒著的時間也算進度 */
export const TRAIN_XP = 0.5;
/** 每次迎戰得到的戰鬥經驗（相當於工作幾小時） */
export const RAID_XP_HOURS = 4;

// --- 遠征（研究偵察後解鎖；一次一隊。出門的人不在殖民地：不吃不睡不工作、不能迎戰襲擊；殖民者一樣不會死）---
export const EXPEDITIONS = ['near', 'far', 'deep'] as const;
export type ExpeditionId = (typeof EXPEDITIONS)[number];
export interface ExpeditionDef {
    /** 出門幾天（遊戲時間） */
    days: number;
    /** 危險度：跟隊伍戰力比，算法同襲擊（戰力² ／（戰力² + 危險²）） */
    danger: number;
    /** 成功帶回的銀幣（範圍內隨機） */
    silver: readonly [number, number];
    /** 成功帶回的遺物期望值：整數部分一定有，小數部分是再多一個的機率 */
    relics: number;
    /** 雇嚮導的銀幣 */
    guide: number;
}
export const EXPEDITION_DEFS: Record<ExpeditionId, ExpeditionDef> = {
    near: { days: 2, danger: 1.5, silver: [15, 30], relics: 0.25, guide: 10 },
    far: { days: 5, danger: 3.5, silver: [40, 80], relics: 0.75, guide: 25 },
    deep: { days: 12, danger: 6, silver: [100, 180], relics: 2, guide: 60 },
};
/** 嚮導加的戰力（不吃武器、護甲倍率） */
export const EXPEDITION_GUIDE_POWER = 2;
export const EXPEDITION_TEAM_MAX = 3;
/** 乾糧：每人每天幾份料理（出發時一次扣） */
export const EXPEDITION_MEALS_PER_DAY = 2;
/** 每個隊員受傷的機率：成功 15%、失敗 60% */
export const EXPEDITION_INJURY_WON = 0.15;
export const EXPEDITION_INJURY_LOST = 0.6;
/** 每出門一天得到的戰鬥經驗（相當於工作幾小時） */
export const EXPEDITION_XP_HOURS_PER_DAY = 3;

// --- 遺物（遠征帶回，每種最多 RELIC_MAX 個，效果疊加；全部收齊後多的換成銀幣）---
export const RELICS = ['seeds', 'saw', 'pickaxe', 'cookbook', 'manuscript', 'loom', 'musicBox', 'armor'] as const;
export type RelicId = (typeof RELICS)[number];
export const RELIC_MAX = 3;
/** 每個加成的工作產出（種子加的是農田產能） */
export const RELIC_WORK: Partial<Record<RelicId, WorkId>> = { seeds: 'farm', saw: 'wood', pickaxe: 'stone', cookbook: 'cook', manuscript: 'research', loom: 'craft' };
export const RELIC_WORK_BONUS = 0.1;
/** 音樂盒：每個讓所有人心情 +2 */
export const RELIC_MOOD = 2;
/** 舊式護甲：每個讓防禦力（襲擊與遠征都算）+15% */
export const RELIC_DEFENSE = 0.15;
/** 遺物全部收齊後，遠征抽到遺物改給的銀幣 */
export const RELIC_DUPLICATE_SILVER = 40;

// --- 新一輪拓荒（傳承）：鐘樓蓋好後可以到新的荒地重開，這一局換成傳承點數買永久加成 ---
export const PERKS = ['settlers', 'supplies', 'diligence', 'storage', 'veterans', 'heirloom'] as const;
export type PerkId = (typeof PERKS)[number];
/** cost = 每一級的點數，max = 最多幾級 */
export const PERK_DEFS: Record<PerkId, { cost: number; max: number }> = {
    /** 開局多 1 人，帶著自己的帳篷（床 +1）和 PERK_SETTLER_FOOD 生食，不然多的只是張嘴 */
    settlers: { cost: 15, max: 2 },
    /** 開局木材、石材、料理各多 PERK_SUPPLIES（不超過倉庫上限） */
    supplies: { cost: 5, max: 3 },
    /** 所有工作產出（含農田產能）+PERK_DILIGENCE */
    diligence: { cost: 10, max: 4 },
    /** 倉庫上限 +PERK_STORAGE */
    storage: { cost: 8, max: 2 },
    /** 開局殖民者所有技能 +1 */
    veterans: { cost: 8, max: 3 },
    /** 開局帶 1 件隨機遺物 */
    heirloom: { cost: 12, max: 3 },
};
export const PERK_SETTLER_FOOD = 20;
export const PERK_SUPPLIES = 40;
export const PERK_DILIGENCE = 0.05;
export const PERK_STORAGE = 50;
/** 傳承點數：鐘樓完工固定給、每件遺物給、每 LEGACY_SILVER_PER_POINT 銀幣給 1 點（最多 LEGACY_SILVER_MAX） */
export const LEGACY_BELL_TOWER = 10;
export const LEGACY_PER_RELIC = 1;
export const LEGACY_SILVER_PER_POINT = 100;
export const LEGACY_SILVER_MAX = 20;
/** 商隊帶來賣的遺物價格 */
export const RELIC_PRICE = 150;

// --- 目標（各自判定，先達成的先給獎勵；畫面依這個順序顯示還沒完成的；最後一個是鐘樓落成）---
export const GOALS = ['campfire', 'beds', 'storehouse', 'workbench', 'research', 'raid', 'colonists', 'winter', 'expedition', 'allResearch', 'bellTower'] as const;
export type GoalId = (typeof GOALS)[number];
export const GOAL_BEDS = 3;
/** 撐過第一個冬天 = 活到第 29 天（第二年春天） */
export const GOAL_WINTER_DAY = 4 * 7 + 1;
export const GOAL_COLONISTS = 6;
/** 獎勵：資源（會被倉庫上限截掉，銀幣不會）或一位新夥伴（人數滿了改給 WANDERER_FALLBACK_SILVER 銀幣） */
export type GoalReward = { kind: 'resources'; resources: Partial<Record<ResourceId, number>> } | { kind: 'colonist' } | { kind: 'none' };
export const GOAL_REWARD: Record<GoalId, GoalReward> = {
    campfire: { kind: 'resources', resources: { wood: 30 } },
    beds: { kind: 'colonist' },
    storehouse: { kind: 'resources', resources: { stone: 30 } },
    research: { kind: 'resources', resources: { silver: 20 } },
    workbench: { kind: 'resources', resources: { wood: 40 } },
    winter: { kind: 'colonist' },
    raid: { kind: 'resources', resources: { silver: 50 } },
    colonists: { kind: 'resources', resources: { stone: 60 } },
    expedition: { kind: 'resources', resources: { silver: 30 } },
    allResearch: { kind: 'resources', resources: { silver: 100 } },
    bellTower: { kind: 'none' },
};
export const WANDERER_FALLBACK_SILVER = 40;
