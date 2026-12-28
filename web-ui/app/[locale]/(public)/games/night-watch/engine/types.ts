// 遊戲物件的型別，以及遊戲對畫面說話的介面（只給代碼與數字，文字在翻譯檔）
import type * as THREE from "three";
import type { CardId, EnemyKind, EnemyType } from "./rules";
import type { Humanoid, Turret, Wall, Wolf } from "./models";

export type Phase = "title" | "day" | "night" | "cards" | "over";
export type SayLine = "start" | "night2" | "night3" | "bossIn" | "bossOut";
export type TipKey = "fire" | "wall" | "ammoOut" | "ammoFound";
export type BannerKey = "day1" | "day2" | "day3" | "night1" | "night2" | "night3" | "boss" | "fireOut" | "down";
export type PromptKey = "build" | "buildShort" | "repair" | "repairShort";
export interface Prompt { key: PromptKey; n: number }

export interface GameUi {
    say(line: SayLine, seconds: number): void;
    tip(key: TipKey, n?: number): void;
    banner(key: BannerKey): void;
    cards(ids: readonly CardId[] | null): void;
}

export interface Result { win: boolean; kills: number; time: number; accuracy: number; walls: number; fire: number; night: number; score: number }

export interface Enemy {
    k: EnemyKind; t: EnemyType; m: Humanoid | Wolf;
    x: number; y: number; z: number; yaw: number; hp: number; max: number;
    /** 被打退的速度 */
    kx: number; kz: number;
    st: "move" | "wind" | "strike" | "recover" | "stun" | "leap";
    /** 目前狀態還剩幾秒 */
    tm: number;
    act?: "hit" | "wall" | "throw" | "charge";
    /** 目標：玩家或營火 */
    tgt?: "p" | "f";
    walk: number; flash: number; aggro: number; dead: number; burn: number; sp: number; seed: number; n: number;
    torch?: boolean; gone?: boolean;
    /** 這個時間點之前不會再硬直（爆頭、重擊除外） */
    poise?: number;
    tl?: THREE.Object3D | null;
    w?: Wall; hx: number; hz: number; hr: number; lx: number; lz: number;
}
export interface Player {
    x: number; y: number; z: number; vx: number; vz: number; yaw: number; hp: number; max: number;
    ammo: number; mag: number; res: number; reload: number; cd: number; bombs: number; scrap: number;
    roll: number; rollCd: number; ra: number; atk: number; adur: number; combo: number; comboT: number; queued: boolean;
    aim: number; hitT: number; walk: number; hop: number; dead: number; throwT: number; work: number;
}
export interface Spot { x: number; z: number; a: number; mark: THREE.Object3D; t: Turret | null; cd: number; yaw: number }
export interface Projectile { m: THREE.Object3D; x: number; y: number; z: number; vx: number; vy: number; vz: number; kind: "bolt" | "bomb" | "foe"; t: number; gone?: boolean }
export interface Fire { x: number; z: number; r: number; t: number; dps: number; foe: boolean; g: THREE.Group; flames: { tick: (t: number, k?: number) => void }[]; tk: number }
export interface Drop { x: number; y: number; z: number; vx: number; vy: number; vz: number; v: number; m: THREE.Object3D; t: number; gone?: boolean }
