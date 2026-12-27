// 一次遊玩的外殼：主迴圈、鍵盤滑鼠、暫停，並把要顯示的數字整理成 HudState 交給 React。
// 每幀都在動的東西（準星、命中記號、小地圖）直接寫 DOM，不經過 React。
import { closeAudio, initAudio, suspendAudio, toggleMute } from "./audio";
import { view } from "./camera";
import { Game } from "./game";
import { Gfx } from "./gfx";
import { WALL_R } from "./models";
import type { CardId } from "./rules";
import type { BannerKey, Phase, Prompt, Result, SayLine, TipKey } from "./types";
import { clamp } from "./util";

export interface HudState {
    phase: Phase;
    paused: boolean;
    /** 夜晚畫面暗，文字要換成淺色 */
    dark: boolean;
    hp: number; hpMax: number; fire: number; fireMax: number;
    ammo: number; reserve: number; reloading: boolean; bombs: number; scrap: number;
    night: number; dayLeft: number; enemies: number;
    /** 首領剩餘血量 0～100；沒出現是 null */
    boss: number | null;
    prompt: Prompt["key"] | null; promptN: number;
    aiming: boolean;
    say: SayLine | null;
    tip: TipKey | null; tipN: number;
    banner: BannerKey | null;
    cards: readonly CardId[] | null;
    /** 結束畫面；等倒下的動作演完才出現 */
    result: Result | null;
}
export interface HudElements { cross: HTMLElement; marker: HTMLElement; map: HTMLCanvasElement }

const PREVENT = new Set(["Space", "Tab", "ArrowUp", "ArrowDown", "Quote", "Slash"]);
/** 這些鍵點一下就放開時多留一會（毫秒），翻滾還在冷卻時早一點按也算數 */
const TAP = new Set(["Space", "KeyQ", "KeyR", "KeyF", "KeyE"]);

export class Session {
    readonly game: Game;
    private readonly gfx: Gfx;
    private readonly canvas: HTMLCanvasElement;
    private readonly el: HudElements;
    private readonly onHud: (h: HudState) => void;
    private readonly off = new AbortController();
    /** 已經放開、等遊戲至少跑過一幀才真的清掉的鍵：電腦卡住的那一幀按下又放開，也不會漏 */
    private readonly releasing = new Map<string, number>();
    private readonly map: CanvasRenderingContext2D;
    private hud: HudState | null = null;
    private paused = false;
    private raf = 0;
    private last = 0;
    private slow = 0;
    private say: SayLine | null = null;
    private sayT = 0;
    private tip: TipKey | null = null;
    private tipN = 0;
    private tipT = 0;
    private banner: BannerKey | null = null;
    private bannerT = 0;
    private cards: readonly CardId[] | null = null;
    sensitivity = 1;

    /** 瀏覽器不支援 WebGL2 時會丟錯 */
    constructor(canvas: HTMLCanvasElement, el: HudElements, onHud: (h: HudState) => void) {
        this.canvas = canvas;
        this.el = el;
        this.onHud = onHud;
        this.map = el.map.getContext("2d")!;
        this.gfx = new Gfx(canvas);
        this.game = new Game(this.gfx, {
            say: (line, seconds) => { this.say = line; this.sayT = seconds; },
            tip: (key, n = 0) => { this.tip = key; this.tipN = n; this.tipT = 3; },
            banner: (key) => { this.banner = key; this.bannerT = 3; },
            cards: (ids) => {
                this.cards = ids;
                if (ids) document.exitPointerLock();
                else this.lock();
            },
        });
        this.listen();
    }

    /** 開新的一局；要在使用者按下按鈕時呼叫（聲音與滑鼠鎖定都需要） */
    start() {
        initAudio();
        suspendAudio(false);
        this.paused = false;
        this.game.keys = {};
        this.game.start();
        this.lock();
        if (!this.raf) {
            this.last = performance.now();
            this.raf = requestAnimationFrame(this.frame);
        }
    }
    pick(i: number) { this.game.pick(i); }
    toggleMute() { return toggleMute(); }
    setPaused(on: boolean) {
        if (on && !this.playing) return;
        this.paused = on;
        suspendAudio(on);
        this.game.keys = {};
        if (on) document.exitPointerLock();
        else this.lock();
        this.emit();
    }
    dispose() {
        cancelAnimationFrame(this.raf);
        this.off.abort();
        if (this.locked) document.exitPointerLock();
        closeAudio();
        this.gfx.dispose();
    }

    private get playing() { return this.game.phase === "day" || this.game.phase === "night"; }
    private get locked() { return document.pointerLockElement === this.canvas; }

    /** 剛按 Esc 解除鎖定的一秒多內瀏覽器會拒絕再次鎖定，所以重試幾次 */
    private lock(retries = 5) {
        if (this.off.signal.aborted) return;
        // 舊瀏覽器的 requestPointerLock 不回傳 Promise
        void Promise.resolve(this.canvas.requestPointerLock()).catch(() => {});
        setTimeout(() => {
            if (retries > 0 && !this.locked && this.playing && !this.paused) this.lock(retries - 1);
        }, 400);
    }
    private press(k: string) {
        this.releasing.delete(k);
        this.game.keys[k] = true;
    }
    private release(k: string, delay: number) {
        this.releasing.set(k, performance.now() + delay);
    }
    private listen() {
        const opt = { signal: this.off.signal };
        addEventListener("resize", () => this.gfx.resize(), opt);
        document.addEventListener("pointerlockchange", () => {
            if (!this.locked && this.playing && !this.paused) this.setPaused(true);
        }, opt);
        addEventListener("blur", () => {
            if (this.paused) return;
            if (this.playing) this.setPaused(true);
            else suspendAudio(true); // 選卡或結算畫面沒有暫停選單，只停聲音
        }, opt);
        addEventListener("focus", () => {
            if (!this.paused) suspendAudio(false);
        }, opt);
        addEventListener("keydown", (e) => {
            const active = this.playing && !this.paused;
            // 選單開著時不攔：空白鍵要能按按鈕、Tab 要能移動焦點
            if (active && PREVENT.has(e.code)) e.preventDefault();
            if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.code === "KeyP" && this.playing) this.setPaused(!this.paused);
            else if (this.cards && /^(Digit|Numpad)[123]$/.test(e.code)) this.pick(Number(e.code.at(-1)) - 1);
            else if (active) this.press(e.code);
        }, opt);
        addEventListener("keyup", (e) => this.release(e.code, TAP.has(e.code) ? 130 : 0), opt);
        this.canvas.addEventListener("mousedown", (e) => {
            if (!this.playing || this.paused) return;
            if (!this.locked) this.lock();
            if (e.button === 0) this.press("fire");
            if (e.button === 2) this.press("aim");
        }, opt);
        addEventListener("mouseup", (e) => {
            if (e.button === 0) this.release("fire", 90);
            if (e.button === 2) this.release("aim", 0);
        }, opt);
        this.canvas.addEventListener("contextmenu", (e) => e.preventDefault(), opt);
        addEventListener("mousemove", (e) => {
            if (!this.playing || this.paused || !this.locked) return;
            const { cam, pl } = this.game;
            const s = 0.0023 * this.sensitivity * (1 - 0.45 * pl.aim);
            // 鎖定瞬間有些瀏覽器會送出一次很大的位移
            cam.yaw -= clamp(e.movementX, -250, 250) * s;
            cam.pitch = clamp(cam.pitch + clamp(e.movementY, -250, 250) * s, -0.6, 1.1);
        }, opt);
    }

    private readonly frame = (now: number) => {
        this.raf = requestAnimationFrame(this.frame);
        const raw = (now - this.last) / 1000;
        this.last = now;
        if (this.paused) return;
        const dt = Math.min(raw, 0.1);
        for (let left = dt; left > 0.0001; left -= 0.034) this.game.step(Math.min(left, 0.034));
        for (const [k, at] of this.releasing) {
            if (now < at) continue;
            this.game.keys[k] = false;
            this.releasing.delete(k);
        }
        view(this.game, dt);
        this.sayT -= dt;
        this.tipT -= dt;
        this.bannerT -= dt;
        this.emit();
        this.paint();
        this.adapt(raw);
    };
    /** 連續跟不上就降解析度；切分頁回來的那一幀不算 */
    private adapt(raw: number) {
        if (raw > 0.2) return;
        this.slow = raw > 0.024 ? this.slow + raw : Math.max(0, this.slow - raw * 0.5);
        if (this.slow > 1.5 && this.gfx.quality > 0.5) {
            this.gfx.quality -= 0.15;
            this.gfx.resize();
            this.slow = 0;
        }
    }

    /** 數字有變才通知 React */
    private emit() {
        const g = this.game, p = g.pl;
        const next: HudState = {
            phase: g.phase,
            paused: this.paused,
            dark: g.nightK > 0.5,
            hp: Math.ceil(p.hp), hpMax: p.max, fire: Math.ceil(g.fireHp), fireMax: g.fireMax,
            ammo: p.ammo, reserve: p.res, reloading: p.reload > 0, bombs: p.bombs, scrap: p.scrap,
            night: g.night, dayLeft: g.phase === "day" ? Math.ceil(g.phaseT) : 0,
            enemies: g.en.filter((e) => !e.dead).length + g.spawnQ.reduce((n, s) => n + s.n, 0),
            boss: g.boss ? Math.ceil((Math.max(0, g.boss.hp) / g.boss.max) * 100) : null,
            prompt: g.prompt?.key ?? null, promptN: g.prompt?.n ?? 0,
            aiming: p.aim > 0.5,
            say: this.sayT > 0 ? this.say : null,
            tip: this.tipT > 0 ? this.tip : null, tipN: this.tipN,
            banner: this.bannerT > 0 ? this.banner : null,
            cards: this.cards,
            result: g.phase === "over" && g.phaseT > 2.4 ? g.over : null,
        };
        const prev = this.hud;
        if (prev && (Object.keys(next) as (keyof HudState)[]).every((k) => prev[k] === next[k])) return;
        if (next.result && !prev?.result) document.exitPointerLock();
        this.hud = next;
        this.onHud(next);
    }

    private paint() {
        const g = this.game, { cross, marker } = this.el;
        cross.style.setProperty("--gap", `${g.pl.aim > 0.5 ? 5 + g.cam.kick * 300 : 13}px`);
        cross.style.opacity = this.playing ? (g.pl.aim > 0.5 ? "1" : "0.45") : "0";
        marker.style.opacity = String(Math.min(1, g.marks));
        marker.style.color = g.marks > 1 ? "#ff8a35" : "#fff8e6";
        this.paintMap();
    }
    /** 小地圖永遠以營火為中心、面向玩家看的方向 */
    private paintMap() {
        const g = this.game, c = this.map, size = this.el.map.width, k = 62 / 30;
        const s = Math.sin(g.cam.yaw), co = Math.cos(g.cam.yaw);
        const at = (x: number, z: number): [number, number] => {
            const px = (z * s - x * co) * k, py = -(x * s + z * co) * k, f = Math.min(1, 74 / (Math.hypot(px, py) || 1));
            return [px * f, py * f];
        };
        const dot = (x: number, z: number, r: number, color: string) => {
            c.fillStyle = color;
            c.beginPath();
            c.arc(...at(x, z), r, 0, 7);
            c.fill();
        };
        c.clearRect(0, 0, size, size);
        c.save();
        c.translate(size / 2, size / 2);
        c.fillStyle = "rgba(243,230,200,.82)";
        c.strokeStyle = "#2c2320";
        c.lineWidth = 2.5;
        c.beginPath();
        c.arc(0, 0, 80, 0, 7);
        c.fill();
        c.stroke();
        for (const w of g.walls) {
            const q = w.hp / w.max;
            c.strokeStyle = q <= 0 ? "rgba(200,64,47,.35)" : q < 0.4 ? "#c8402f" : q < 0.8 ? "#d2932c" : "#5b4a3a";
            c.lineWidth = q <= 0 ? 2 : 5;
            c.beginPath();
            c.moveTo(...at(Math.sin(w.a - 0.22) * WALL_R, Math.cos(w.a - 0.22) * WALL_R));
            c.lineTo(...at(Math.sin(w.a + 0.22) * WALL_R, Math.cos(w.a + 0.22) * WALL_R));
            c.stroke();
        }
        dot(0, 0, 5, "#f0642a");
        for (const p of g.spots) dot(p.x, p.z, 3, p.t ? "#5b4a3a" : "rgba(210,162,60,.9)");
        for (const e of g.en) if (!e.dead) dot(e.x, e.z, e.t.heavy ? 6 : 3.5, "#c8402f");
        c.translate(...at(g.pl.x, g.pl.z));
        c.fillStyle = "#2d6a73";
        c.beginPath();
        c.moveTo(0, -8);
        c.lineTo(5.5, 6);
        c.lineTo(-5.5, 6);
        c.fill();
        c.restore();
    }
}
