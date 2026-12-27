// 一次遊玩的外殼：主迴圈、觸控與鍵盤、音效時機。每一幀都畫在畫布上，只有結局才通知 React。
import { speakText, stopSpeaking, unlockSpeech } from "@/libs/speech";
import { isAudioMuted } from "@/libs/audio";
import { Sound } from "./audio";
import { drawCard } from "./card";
import { POP_LIFE, drawAlarm, drawPlay, drawPop, drawSay, popOf, type GameWords, type Pop } from "./hud";
import { BOT, HW, TOP, YEL, c, ease, setCanvas, setFont } from "./pen";
import { Game, type BossKind, type GameEvent, type Outcome, type Visit } from "./rules";
import { scene, type View } from "./scene";

export interface Finish { seed: number; outcome: Outcome; card: Blob }
/** 被抓到後讓人看清楚畫面，再跳出結果（秒） */
const ENDING = 1.9;
const newSeed = () => Math.floor(Math.random() * 2 ** 31);

export class Session {
    private game: Game;
    private readonly sound = new Sound();
    private readonly ctx: CanvasRenderingContext2D;
    private readonly off = new AbortController();
    private readonly calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    private raf = 0;
    private last = 0;
    private time = 0;
    private warm = 0;
    private shake = 0;
    /** 結局演了幾秒 */
    private ending = 0;
    private shown = false;
    private runs = 0;
    private pops: Pop[] = [];
    /** 已經放過前兆音效的那一次 */
    private cued: Visit | null = null;
    private foot = 0;
    private scale = 1;

    /** seed：挑戰連結指定的那一天；null 是每局都換 */
    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly words: GameWords,
        private readonly seed: number | null,
        private readonly onFinish: (f: Finish) => void,
    ) {
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("no 2d canvas");
        this.ctx = ctx;
        this.game = new Game(seed ?? newSeed());
        this.listen();
        this.start();
        this.raf = requestAnimationFrame(this.frame);
    }
    start() {
        this.sound.unlock();
        unlockSpeech();
        stopSpeaking();
        this.game = new Game(this.seed ?? newSeed());
        this.pops = [];
        this.cued = null;
        this.ending = 0;
        this.shown = false;
        this.runs++;
        this.canvas.focus();
    }
    toggleMute() {
        const muted = this.sound.toggleMute();
        if (muted) stopSpeaking();
        return muted;
    }
    dispose() {
        cancelAnimationFrame(this.raf);
        this.off.abort();
        this.sound.close();
        stopSpeaking();
    }

    private listen() {
        const opt = { signal: this.off.signal };
        const down = () => {
            this.sound.unlock();
            this.game.press();
        };
        const up = () => {
            if (this.game.held) this.sound.unlock();
            this.game.release();
        };
        this.canvas.addEventListener("pointerdown", (e) => {
            if (e.button) return;
            this.canvas.setPointerCapture(e.pointerId);
            down();
        }, opt);
        for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) this.canvas.addEventListener(name, up, opt);
        this.canvas.addEventListener("contextmenu", (e) => e.preventDefault(), opt);
        addEventListener("keydown", (e) => {
            // 焦點在按鈕上時，空白鍵留給按鈕
            if (e.code !== "Space" || this.game.over || e.target instanceof HTMLButtonElement) return;
            e.preventDefault();
            if (!e.repeat) down();
        }, opt);
        addEventListener("keyup", (e) => { if (e.code === "Space") up(); }, opt);
        addEventListener("blur", up, opt);
        document.addEventListener("visibilitychange", () => { if (document.hidden) up(); }, opt);
    }

    private readonly frame = (now: number) => {
        this.raf = requestAnimationFrame(this.frame);
        // 切到別的分頁再回來，只當作過了一幀
        const dt = Math.min(0.05, Math.max(0, (now - (this.last || now)) / 1000));
        this.last = now;
        const resized = this.resize();
        // 結果出來後畫面不動，不必一直重畫
        if (this.shown && !resized) return;
        this.time += dt;
        this.shake = Math.max(0, this.shake - dt * 1.4);
        for (const p of this.pops) p.age += dt;
        this.pops = this.pops.filter((p) => p.age < POP_LIFE);

        const g = this.game;
        if (!g.over) {
            g.step(dt);
            this.cues(dt);
            if (g.started && !g.over) this.sound.tick(g.held, g.level);
        }
        for (const e of g.events.splice(0)) this.react(e);
        this.warm += ((g.held || g.over ? 1 : 0) - this.warm) * Math.min(1, dt * 16);
        if (g.over && !this.shown && (this.ending += dt) > ENDING) this.finish(g.over);
        this.draw();
    };

    private react(e: GameEvent) {
        const { sound, game, words } = this;
        if (e === "press" || e === "release") sound.cut();
        else if (e === "level") {
            sound.level(game.level);
            this.pops = [popOf(words.levels[game.level].up, 60, YEL)];
        } else if (e === "look") {
            sound.look();
            this.shake = 0.25;
        } else if (e === "close") {
            sound.closeCall();
            this.pops = [popOf(words.closeCall, 56)];
        } else if (e === "win") {
            sound.win();
            this.shake = 0.6;
        } else {
            sound.caught();
            this.shake = 0.6;
            if (!isAudioMuted()) speakText(this.say(), words.speechLang, 1.05, { pitch: 0.4 });
        }
    }
    /** 前兆的音效：每次只放一遍，腳步聲例外 */
    private cues(dt: number) {
        const g = this.game, e = g.current;
        if (!e) return;
        if (this.cued !== e) {
            this.cued = e;
            this.foot = 0;
            if (e.kind === "blinds") this.sound.rattle();
            if (e.kind === "call") this.sound.ring();
            if (e.kind === "ceiling" || e.kind === "rise") this.sound.creak();
        }
        const u = g.t - e.t;
        const walks = e.kind === "door" || e.kind === "twice" || e.kind === "helper";
        if (walks && u < e.tel && (this.foot -= dt) <= 0) {
            this.sound.step(Math.round(u * 5));
            // 不是老闆的腳步比較快，聽得出來
            this.foot = e.kind === "helper" ? 0.17 : 0.27;
        }
    }

    private say() {
        const by = this.game.over?.by;
        return by ? this.words.bosses[by.kind as BossKind].say : this.words.winSay;
    }
    private view(): View {
        const g = this.game, over = g.over;
        return {
            time: this.time,
            now: g.t,
            warm: this.warm,
            event: over?.by ?? g.current,
            level: !over ? g.level : over.by ? over.level : over.best,
            slack: over ? true : g.held,
            caught: !!over?.by,
            calm: this.calm,
        };
    }
    /** 畫布大小跟著視窗；有變回傳 true */
    private resize() {
        const ratio = Math.min(devicePixelRatio || 1, 2);
        const w = Math.round(innerWidth * ratio), h = Math.round(innerHeight * ratio);
        this.scale = Math.min(w / 720, h / 1000);
        if (this.canvas.width === w && this.canvas.height === h) return false;
        this.canvas.width = w;
        this.canvas.height = h;
        return true;
    }
    private draw() {
        const { width, height } = this.canvas, s = this.scale, g = this.game;
        const extra = (height / s - 1000) / 2;
        setFont(this.words.font);
        setCanvas(this.ctx, { hw: width / 2 / s, top: -extra, bottom: 1000 + extra });
        c.setTransform(s, 0, 0, s, width / 2, extra * s);
        c.save();
        if (this.shake > 0 && !this.calm) c.translate((Math.random() - 0.5) * this.shake * 40, (Math.random() - 0.5) * this.shake * 40);
        if (g.over?.by) {
            const zoom = 1 + ease(this.ending * 3) * 0.12;
            c.translate(0, 560);
            c.scale(zoom, zoom);
            c.translate(0, -560);
        }
        // 晃動時邊緣不要露出底色
        c.fillStyle = "#23211f";
        c.fillRect(-HW - 40, TOP - 40, HW * 2 + 80, BOT - TOP + 80);
        scene(this.view(), this.words.scene);
        if (!g.over && g.danger) drawAlarm(this.time, this.calm);
        c.restore();
        if (g.over) drawSay(this.say(), !!g.over.by, this.ending);
        else drawPlay(g, this.words, this.time, this.runs <= 2);
        this.pops.forEach(drawPop);
    }
    private finish(outcome: Outcome) {
        this.shown = true;
        const { seed } = this.game;
        drawCard(outcome, this.view(), this.words).toBlob((card) => {
            if (card && !this.off.signal.aborted) this.onFinish({ seed, outcome, card });
        }, "image/png");
    }
}
