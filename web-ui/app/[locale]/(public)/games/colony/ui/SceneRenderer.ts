// 殖民地全景的播放器：把 SceneModel 畫到 canvas，讓人走路、火會動、天色漸變。
// 只讀 model，不碰遊戲狀態。一格的流程：天空 → 地面與物件（world 層）→ 乘上光線 → 疊火光與記號。

import { MINUTES_PER_TICK, TICK_MS } from '../engine/defs';
import {
    drawBench, drawBush, drawCrate, drawField, drawFirePit, drawFlag, drawFlame, drawGround, drawHorse, drawLeafTree, drawPalisade, drawPerson, drawPine, drawPot,
    drawRaider, drawRock, drawScaffold, drawStorehouse, drawStump, drawTent, drawTower, drawTreeline, drawWagon, drawWheels, seeded,
} from './scene-art';
import { approachMinute, css, lightAt, mix, threaten, type Light, type Rgb } from './scene-light';
import { fieldAt, HORIZON, SCENE_H, SCENE_W, SPOT, tentAt, type Figure, type SceneModel } from './scene';

type Ctx = CanvasRenderingContext2D;

const FRAME_MS = 1000 / 30;
/** 走路速度（場景單位／秒）；路太遠的會走快一點，最久 WALK_MAX_S 秒到 */
const WALK_SPEED = 20;
const WALK_MAX_S = 6;
/** 光線圖不需要細節，用低解析度 */
const LIGHT_SCALE = 0.5;
const TAU = Math.PI * 2;

interface Actor {
    fig: Figure;
    x: number;
    y: number;
    speed: number;
    walk: number | null;
    dir: 1 | -1;
}
interface Sprite { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number }
/** 畫面上的襲擊：progress 跟著遊戲慢慢逼近；flee 0–1 = 結束後正在撤走 */
interface Raid { progress: number; count: number; flee: number }
interface Lamp { x: number; y: number; r: number; power: number; color: Rgb }

const TREES = [
    { x: 12, y: 116, s: 0.8, kind: 'pine' }, { x: 34, y: 112, s: 0.72, kind: 'leaf' }, { x: 55, y: 114, s: 0.76, kind: 'pine' },
    { x: 7, y: 146, s: 1.05, kind: 'leaf' }, { x: 27, y: 134, s: 0.95, kind: 'pine' }, { x: 13, y: 184, s: 1.3, kind: 'pine' },
    { x: 366, y: 108, s: 0.7, kind: 'pine' }, { x: 388, y: 114, s: 0.8, kind: 'leaf' }, { x: 394, y: 190, s: 1.15, kind: 'pine' },
] as const;

/** 襲擊者抵達時站的位置；一路從帳篷後方的地平線走過來（起點避開鐘樓和樹，遠遠就看得到火把） */
const RAIDERS = [{ x: 366, y: 128 }, { x: 391, y: 126 }, { x: 354, y: 144 }, { x: 379, y: 140 }, { x: 338, y: 134 }, { x: 392, y: 152 }] as const;
const RAID_FROM = { x: 284, y: 94, s: 0.36 };
/** 襲擊結束後撤走的秒數 */
const FLEE_S = 5;
/** 商隊停車的位置、畫面外的位置、車速（場景單位／秒） */
const WAGON = { x: 352, y: 191, out: 440, speed: 13 };

const FALLING = ['#c9582d', '#e59a3c', '#b8432a', '#e8bd52'];

/** 0–1 的三角波，畫山脊用 */
const peak = (v: number) => 1 - 2 * Math.abs(v - Math.floor(v) - 0.5);

const layer = () => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d canvas unavailable');
    return { canvas, ctx };
};

/** 站定後面向正在處理的東西 */
function facing(f: Figure): 1 | -1 {
    switch (f.act) {
        case 'wood': return -1;
        case 'stone': return 1;
        case 'cook':
        case 'eat': return f.x > SPOT.fire.x ? -1 : 1;
        case 'research':
        case 'craft':
        case 'build': return f.x > SPOT[f.act].x ? -1 : 1;
        default: return f.id % 2 === 0 ? 1 : -1;
    }
}

export class SceneRenderer {
    private readonly ctx: Ctx;
    private readonly world = layer();
    private readonly mask = layer();
    private readonly glow = layer();
    private readonly sprites = new Map<string, Sprite>();
    private readonly actors = new Map<number, Actor>();
    private model: SceneModel | null = null;
    private scale = 0;
    private minute = 0;
    private time = 0;
    private last = 0;
    private raf = 0;
    private visible = true;
    private raid: Raid | null = null;
    /** 商隊馬車的 x；null = 不在畫面上 */
    private wagon: number | null = null;
    private hovered: number | null = null;
    private readonly motion = matchMedia('(prefers-reduced-motion: reduce)');
    private readonly resize = new ResizeObserver(() => this.fit());
    private readonly seen = new IntersectionObserver(entries => {
        this.visible = entries[entries.length - 1].isIntersecting;
        this.schedule();
    });

    constructor(private readonly canvas: HTMLCanvasElement) {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2d canvas unavailable');
        this.ctx = ctx;
        this.resize.observe(canvas);
        this.seen.observe(canvas);
        this.motion.addEventListener('change', this.onMotion);
    }

    dispose() {
        cancelAnimationFrame(this.raf);
        this.raf = 0;
        this.visible = false;
        this.resize.disconnect();
        this.seen.disconnect();
        this.motion.removeEventListener('change', this.onMotion);
    }

    setModel(model: SceneModel) {
        const first = this.model === null;
        this.model = model;
        if (first) this.settle(model);
        const ids = new Set(model.figures.map(f => f.id));
        for (const id of this.actors.keys()) if (!ids.has(id)) this.actors.delete(id);
        for (const fig of model.figures) {
            const a = this.actors.get(fig.id);
            if (!a) {
                // 開頁時大家已經在位子上；之後才出現的（加入、遠征回來）從左邊走進來
                const x = first ? fig.x : -8;
                const y = first ? fig.y : 176;
                this.actors.set(fig.id, { fig, x, y, speed: this.speedTo(fig, x, y), walk: null, dir: facing(fig) });
            } else {
                if (a.fig.x !== fig.x || a.fig.y !== fig.y) a.speed = this.speedTo(fig, a.x, a.y);
                a.fig = fig;
            }
        }
        if (this.motion.matches) this.drawStill();
        else this.schedule();
    }

    /** 指到（或點到）誰就顯示名字；座標是相對 canvas 的 CSS px，null = 離開 */
    point(px: { x: number; y: number } | null) {
        let best: number | null = null;
        if (px && this.canvas.clientWidth > 0) {
            const k = SCENE_W / this.canvas.clientWidth;
            let near = 14;
            for (const a of this.actors.values()) {
                const d = Math.hypot(a.x - px.x * k, a.y - 8 - px.y * k);
                if (d < near) { near = d; best = a.fig.id; }
            }
        }
        if (best === this.hovered) return;
        this.hovered = best;
        if (this.motion.matches) this.drawStill();
    }

    private speedTo(f: Figure, x: number, y: number) {
        return Math.max(WALK_SPEED, Math.hypot(f.x - x, f.y - y) / WALK_MAX_S);
    }

    private onMotion = () => {
        if (this.motion.matches) this.drawStill();
        else this.schedule();
    };

    private fit() {
        const width = this.canvas.clientWidth;
        if (width === 0) return;
        const scale = (width * Math.min(2, window.devicePixelRatio || 1)) / SCENE_W;
        if (Math.abs(scale - this.scale) < 0.001) return;
        this.scale = scale;
        for (const c of [this.canvas, this.world.canvas, this.mask.canvas]) {
            c.width = Math.round(SCENE_W * scale);
            c.height = Math.round(SCENE_H * scale);
        }
        this.glow.canvas.width = SCENE_W * LIGHT_SCALE;
        this.glow.canvas.height = SCENE_H * LIGHT_SCALE;
        this.sprites.clear();
        // 改尺寸會清空畫布，馬上補一格才不會閃白
        this.drawStill(this.motion.matches);
    }

    private schedule() {
        if (this.raf !== 0 || !this.visible || !this.model || this.motion.matches) return;
        this.last = performance.now();
        this.raf = requestAnimationFrame(this.frame);
    }

    private frame = (now: number) => {
        this.raf = 0;
        if (!this.visible || this.motion.matches) return;
        this.raf = requestAnimationFrame(this.frame);
        const elapsed = now - this.last;
        if (elapsed < FRAME_MS - 2) return;
        this.last = now;
        this.update(Math.min(elapsed, 250) / 1000);
        this.draw();
    };

    /** 只畫一格；settle = 所有人直接到定位、時間直接到位（減少動態時） */
    private drawStill(settle = true) {
        if (settle && this.model) {
            this.settle(this.model);
            for (const a of this.actors.values()) this.arrive(a);
        }
        this.draw();
    }

    /** 時間、襲擊、商隊直接到位（開頁、減少動態）：不補演進場 */
    private settle(m: SceneModel) {
        this.minute = m.minute;
        this.raid = m.raid && { ...m.raid, flee: 0 };
        this.wagon = m.caravan ? WAGON.x : null;
    }

    private updateVisitors(m: SceneModel, dt: number) {
        if (m.raid) {
            if (!this.raid || this.raid.flee > 0) this.raid = { progress: 0, count: m.raid.count, flee: 0 };
            // 遊戲每 5 秒才跳一次，慢慢追上去才不會一頓一頓
            this.raid.progress += (m.raid.progress - this.raid.progress) * Math.min(1, dt * 0.4);
        } else if (this.raid) {
            this.raid.flee += dt / FLEE_S;
            if (this.raid.flee >= 1) this.raid = null;
        }

        const step = WAGON.speed * dt;
        if (m.caravan) this.wagon = Math.max(WAGON.x, (this.wagon ?? WAGON.out) - step);
        else if (this.wagon !== null) {
            this.wagon += step;
            if (this.wagon >= WAGON.out) this.wagon = null;
        }
    }

    /** 襲擊的壓迫感 0–1：一預警就有一點，越近越重 */
    private threat(): number {
        return this.raid ? (0.3 + 0.7 * this.raid.progress) * (1 - this.raid.flee) : 0;
    }

    private raiders(): { x: number; y: number; s: number; fleeing: boolean; walk: number }[] {
        const r = this.raid;
        if (!r) return [];
        return RAIDERS.slice(0, r.count).map((to, i) => {
            const from = { x: RAID_FROM.x + ((i * 17) % 44), y: RAID_FROM.y + (i % 2) };
            // 近大遠小：前段在遠方看起來走得慢
            const k = r.progress ** 1.4;
            const s = RAID_FROM.s + (1 - RAID_FROM.s) * k;
            const fleeing = r.flee > 0;
            return {
                x: from.x + (to.x - from.x) * k + r.flee * 85,
                y: from.y + (to.y - from.y) * k,
                s,
                fleeing,
                walk: this.time * (fleeing ? 11 : 3.4) + i * 1.3,
            };
        });
    }

    private arrive(a: Actor) {
        a.x = a.fig.x;
        a.y = a.fig.y;
        a.walk = null;
        a.dir = facing(a.fig);
    }

    private update(dt: number) {
        if (!this.model) return;
        this.time += dt;
        // 比遊戲時間快一點點，才不會越落越後面
        this.minute = approachMinute(this.minute, this.model.minute, (dt * 1000 * MINUTES_PER_TICK * 1.05) / TICK_MS);
        this.updateVisitors(this.model, dt);
        for (const a of this.actors.values()) {
            const dx = a.fig.x - a.x;
            const dy = a.fig.y - a.y;
            const d = Math.hypot(dx, dy);
            const step = a.speed * dt;
            if (d <= step) { this.arrive(a); continue; }
            a.x += (dx / d) * step;
            a.y += (dy / d) * step;
            a.walk = (a.walk ?? 0) + step * 0.42;
            if (Math.abs(dx) > 0.5) a.dir = dx > 0 ? 1 : -1;
        }
    }

    /** 不會動的圖先畫成貼圖（依目前解析度），x / y / w / h 是相對原點的範圍 */
    private sprite(key: string, x: number, y: number, w: number, h: number, draw: (c: Ctx) => void): Sprite {
        const hit = this.sprites.get(key);
        if (hit) return hit;
        const { canvas, ctx } = layer();
        canvas.width = Math.ceil(w * this.scale);
        canvas.height = Math.ceil(h * this.scale);
        ctx.scale(this.scale, this.scale);
        ctx.translate(-x, -y);
        draw(ctx);
        const made = { canvas, x, y, w: canvas.width / this.scale, h: canvas.height / this.scale };
        this.sprites.set(key, made);
        return made;
    }

    private draw() {
        const m = this.model;
        if (!m || this.scale === 0) return;
        const light = threaten(lightAt(this.minute), this.threat());
        const lamps = this.lamps(m, light);

        const c = this.ctx;
        c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
        this.drawSky(c, m, light);

        const w = this.world.ctx;
        w.setTransform(1, 0, 0, 1, 0, 0);
        w.clearRect(0, 0, this.world.canvas.width, this.world.canvas.height);
        w.setTransform(this.scale, 0, 0, this.scale, 0, 0);
        this.drawWorld(w, m, light);
        this.applyLight(light, lamps);
        c.drawImage(this.world.canvas, 0, 0, SCENE_W, SCENE_H);

        this.drawGlow(c, m, light, lamps);
        this.drawOverlay(c, m);
    }

    private drawSky(c: Ctx, m: SceneModel, light: Light) {
        const g = c.createLinearGradient(0, 0, 0, HORIZON + 6);
        g.addColorStop(0, css(light.skyTop));
        g.addColorStop(1, css(light.skyBottom));
        c.fillStyle = g;
        c.fillRect(0, 0, SCENE_W, SCENE_H);

        if (light.dark > 0.3) {
            const rand = seeded(3);
            c.fillStyle = '#fff';
            for (let i = 0; i < 90; i++) {
                const x = rand() * SCENE_W;
                const y = rand() * 74;
                const size = 0.25 + rand() * 0.45;
                c.globalAlpha = (light.dark - 0.3) * (0.55 + 0.45 * Math.sin(this.time * (0.6 + rand()) + i)) * (1 - y / 95);
                c.beginPath();
                c.arc(x, y, size, 0, TAU);
                c.fill();
            }
            c.globalAlpha = 1;
        }

        // 太陽 5:30–19:00、月亮 19:00–5:30，沿弧線由左往右
        const h = this.minute / 60;
        const day = h >= 5.5 && h < 19;
        const k = day ? (h - 5.5) / 13.5 : ((h + 5) % 24) / 10.5;
        const x = 24 + k * 352;
        const y = HORIZON + 4 - Math.sin(k * Math.PI) * 66;
        const halo = c.createRadialGradient(x, y, 0, x, y, day ? 66 : 38);
        halo.addColorStop(0, day ? 'rgba(255,240,190,.75)' : 'rgba(190,210,255,.35)');
        halo.addColorStop(1, day ? 'rgba(255,220,150,0)' : 'rgba(190,210,255,0)');
        c.fillStyle = halo;
        c.fillRect(0, 0, SCENE_W, HORIZON + 10);
        c.fillStyle = day ? '#fff6d8' : '#eef2fb';
        c.beginPath();
        c.arc(x, y, day ? 8 : 6.5, 0, TAU);
        c.fill();
        if (!day) {
            c.fillStyle = 'rgba(170,184,214,.55)';
            for (const [dx, dy, r] of [[-2, -1.6, 1.5], [1.8, 1.4, 1.9], [2.2, -2.6, 0.9]]) { c.beginPath(); c.arc(x + dx, y + dy, r, 0, TAU); c.fill(); }
        }

        // 雲：慢慢飄，顏色跟著天色
        const cloud = css(mix(light.skyBottom, [255, 255, 255], 0.55 * (1 - light.dark) + 0.06));
        const shade = css(mix(light.skyBottom, light.skyTop, 0.35));
        for (const [ox, oy, s, v] of [[40, 22, 1, 1.1], [170, 36, 0.7, 0.8], [290, 16, 1.2, 1.4], [390, 44, 0.6, 0.6]]) {
            const cx = ((ox + this.time * v) % (SCENE_W + 100)) - 50;
            for (const [col, dy] of [[shade, 1.6], [cloud, 0]] as const) {
                c.fillStyle = col;
                c.globalAlpha = 0.8 - light.dark * 0.45;
                c.beginPath();
                for (const [dx, r] of [[-15, 4], [-8, 6.4], [1, 8.4], [10, 6], [17, 3.8]]) {
                    c.moveTo(cx + dx * s + r * s, oy + dy);
                    c.ellipse(cx + dx * s, oy + dy, r * s * 1.25, r * s * 0.72, 0, 0, TAU);
                }
                c.fill();
            }
        }
        c.globalAlpha = 1;

        // 三層遠山：越遠越接近天色
        const rock: Rgb = m.season === 'winter' ? [186, 202, 222] : m.season === 'autumn' ? [128, 108, 108] : [82, 116, 122];
        for (const [base, amp, f, fade] of [[64, 26, 0.0085, 0.66], [73, 17, 0.013, 0.44], [81, 9, 0.021, 0.22]]) {
            const lit: Rgb = [rock[0] * light.ambient[0] / 255, rock[1] * light.ambient[1] / 255, rock[2] * light.ambient[2] / 255];
            c.fillStyle = css(mix(lit, light.skyBottom, fade));
            c.beginPath();
            c.moveTo(0, HORIZON + 12);
            for (let px = 0; px <= SCENE_W; px += 2) {
                const ridge = peak(px * f + base * 0.37) * 0.62 + peak(px * f * 2.3 + base * 0.71) * 0.26 + peak(px * f * 6.7) * 0.12;
                c.lineTo(px, base + amp * 0.35 - ridge * amp);
            }
            c.lineTo(SCENE_W, HORIZON + 12);
            c.fill();
        }
    }

    private drawWorld(c: Ctx, m: SceneModel, light: Light) {
        const { season } = m;
        const snow = season === 'winter';
        const put = (s: Sprite, x = 0, y = 0) => c.drawImage(s.canvas, x + s.x, y + s.y, s.w, s.h);
        put(this.sprite(`line-${season}`, 0, 60, SCENE_W, 34, k => drawTreeline(k, season)));
        put(this.sprite(`ground-${season}`, 0, HORIZON - 6, SCENE_W, SCENE_H - HORIZON + 6, k => drawGround(k, season)));
        for (let i = 0; i < m.fields; i++) {
            const f = fieldAt(i);
            put(this.sprite(`field-${season}-${i % 3}`, -1, -5, 28, 24, k => drawField(k, season, 40 + (i % 3))), f.x, f.y);
        }

        // 影子：早晚拉長，方向跟太陽相反
        const sun = Math.max(-1, Math.min(1, (this.minute / 60 - 12.25) / 6.75));
        const shadow = (x: number, y: number, r: number) => {
            c.fillStyle = `rgba(28,32,58,${0.26 - light.dark * 0.1})`;
            c.beginPath();
            c.ellipse(x - sun * r * 0.7, y, r * (1 + Math.abs(sun) * 0.5), r * 0.28, 0, 0, TAU);
            c.fill();
        };

        // 有前後關係的東西依腳底 y 排序，近的蓋住遠的
        const items: { y: number; draw: () => void }[] = [];
        const add = (x: number, y: number, r: number, draw: () => void) => items.push({ y, draw: () => { if (r > 0) shadow(x, y, r); draw(); } });
        const at = (x: number, y: number, draw: () => void) => { c.save(); c.translate(x, y); draw(); c.restore(); };

        TREES.forEach((t, i) => {
            const s = t.kind === 'pine'
                ? this.sprite(`pine-${season}-${i}`, -16, -56, 32, 58, k => drawPine(k, season, i + 1))
                : this.sprite(`leaf-${season}-${i}`, -20, -46, 40, 48, k => drawLeafTree(k, season, i + 1));
            add(t.x, t.y, 9 * t.s, () => at(t.x, t.y, () => {
                c.transform(t.s, 0, Math.sin(this.time * 0.9 + i * 1.7) * 0.022, t.s, 0, 0);
                put(s);
            }));
        });
        for (const [x, y] of [[62, 126], [330, 128], [72, 176], [386, 164]]) add(x, y, 6, () => put(this.sprite(`bush-${season}`, -10, -12, 20, 14, k => drawBush(k, season)), x, y));
        for (const [x, y] of [[24, 158], [52, 160]]) add(x, y, 4, () => put(this.sprite('stump', -5, -7, 10, 8, drawStump), x, y));
        for (const [x, y, s] of [[372, 134, 1], [388, 146, 1.15], [374, 156, 0.6]]) add(x, y, 11 * s, () => put(this.sprite(`rock-${s}-${snow}`, -14, -16, 28, 18, k => drawRock(k, s, snow)), x, y));

        for (let i = 0; i < m.storehouses; i++) {
            const x = 92 + i * 30;
            add(x, 110, 14, () => put(this.sprite(`store-${snow}`, -16, -25, 32, 26, k => drawStorehouse(k, snow)), x, 110));
        }
        if (m.bellTower > 0) {
            const levels = Math.min(5, m.bellTower);
            add(346, 124, 13, () => put(this.sprite(`tower-${levels}-${snow}`, -14, -79, 28, 81, k => drawTower(k, levels, snow)), 346, 124));
        }
        for (let i = 0; i < m.beds; i++) {
            const p = tentAt(i);
            add(p.x, p.y, 11, () => put(this.sprite(`tent-${i % 4}-${snow}`, -15, -21, 30, 23, k => drawTent(k, i, snow)), p.x, p.y));
        }
        if (m.researchBench) add(204, 121, 9, () => put(this.sprite('research', -11, -14, 22, 16, k => drawBench(k, 'research')), 204, 121));
        if (m.workbench) add(204, 141, 9, () => put(this.sprite('craft', -11, -14, 22, 16, k => drawBench(k, 'craft')), 204, 141));
        for (let i = 0; i < m.crates; i++) {
            const x = 184 + (i % 2) * 9.5 - (i === 2 ? -4.5 : 0);
            const lift = i === 2 ? 7.6 : 0;
            add(x, 160 + i * 0.1, lift ? 0 : 5, () => put(this.sprite('crate', -5, -10, 11, 11, drawCrate), x, 160 - lift));
        }
        if (m.building) add(318, 166, 16, () => put(this.sprite('scaffold', -18, -24, 36, 26, drawScaffold), 318, 166));

        if (m.campfire) {
            const { x, y } = SPOT.fire;
            add(x, y - 6, 0, () => at(x, y - 6, () => {
                put(this.sprite('pit', -12, -17, 24, 22, drawFirePit));
                if (m.fireLit) drawFlame(c, this.time);
                put(this.sprite('pot', -5, -16, 10, 11, drawPot));
            }));
        }
        if (this.wagon !== null) {
            const x = this.wagon;
            const leaving = !m.caravan;
            const moving = leaving || x > WAGON.x;
            add(x, WAGON.y, 17, () => at(x, WAGON.y, () => {
                // 圖是朝左畫的，離開時掉頭往右
                if (leaving) c.scale(-1, 1);
                if (moving) c.translate(0, Math.sin(this.time * 9) * 0.25);
                drawHorse(c, moving ? x * 0.55 : null, this.time);
                c.translate(22, 0);
                put(this.sprite('wagon', -19, -27, 38, 30, drawWagon));
                drawWheels(c, (leaving ? -x : x) / 5);
            }));
        }
        for (const r of this.raiders()) add(r.x, r.y, 4 * r.s, () => at(r.x, r.y, () => {
            c.scale(r.fleeing ? -r.s : r.s, r.s);
            drawRaider(c, this.time + r.s, r.walk);
        }));
        if (m.away > 0) add(12, 192, 2, () => at(12, 192, () => drawFlag(c, this.time)));

        for (const a of this.actors.values()) {
            const lying = a.fig.pose === 'lie' && a.walk === null;
            add(a.x, a.y, lying ? 0 : 4, () => at(a.x, a.y, () => drawPerson(c, { id: a.fig.id, color: a.fig.color, pose: a.fig.pose, act: a.fig.act, walk: a.walk, dir: a.dir }, this.time)));
        }
        for (let i = 0; i < m.palisades; i++) add(0, SCENE_H, 0, () => put(this.sprite(`fence-${snow}`, 0, -15, 73, 18, k => drawPalisade(k, snow)), 56 + i * 72, SCENE_H - 1));

        items.sort((a, b) => a.y - b.y);
        for (const it of items) it.draw();
    }

    /** 會發光的東西 */
    private lamps(m: SceneModel, light: Light): Lamp[] {
        const out: Lamp[] = [];
        if (light.dark < 0.08) return out;
        const flick = (k: number) => 1 + Math.sin(this.time * 8 + k) * 0.04 + Math.sin(this.time * 13 + k * 3) * 0.03;
        const warm: Rgb = [255, 146, 82];
        if (m.fireLit) out.push({ x: SPOT.fire.x, y: SPOT.fire.y - 11, r: 112 * flick(0), power: light.dark, color: warm });
        for (let i = 0; i < m.storehouses; i++) out.push({ x: 99.5 + i * 30, y: 102, r: 24, power: light.dark * 0.6, color: warm });
        for (let i = 1; i < Math.min(4, m.bellTower); i++) out.push({ x: 346, y: 124 - i * 12 - 6.5, r: 17, power: light.dark * 0.55, color: warm });
        const busy = (act: 'research' | 'craft') => m.figures.some(f => f.act === act);
        if (m.researchBench && busy('research')) out.push({ x: 204, y: 110, r: 36 * flick(4), power: light.dark * 0.7, color: warm });
        if (m.workbench && busy('craft')) out.push({ x: 204, y: 130, r: 36 * flick(5), power: light.dark * 0.7, color: warm });
        this.raiders().forEach((r, i) => out.push({
            x: r.x + (r.fleeing ? 6.6 : -6.6) * r.s, y: r.y - 20 * r.s, r: 34 * r.s * flick(i * 2), power: light.dark * 0.8, color: [255, 112, 60],
        }));
        return out;
    }

    /** world 層乘上「環境光＋燈火」，再用原本的形狀裁回去（乘法會把透明處也填滿） */
    private applyLight(light: Light, lamps: Lamp[]) {
        const g = this.glow.ctx;
        g.setTransform(LIGHT_SCALE, 0, 0, LIGHT_SCALE, 0, 0);
        g.globalCompositeOperation = 'source-over';
        g.fillStyle = css(light.ambient);
        g.fillRect(0, 0, SCENE_W, SCENE_H);
        g.globalCompositeOperation = 'lighter';
        for (const l of lamps) this.radial(g, l, l.r, l.power);

        const { ctx: k, canvas: maskCanvas } = this.mask;
        k.globalCompositeOperation = 'copy';
        k.drawImage(this.world.canvas, 0, 0);
        const w = this.world.ctx;
        w.save();
        w.setTransform(1, 0, 0, 1, 0, 0);
        w.globalCompositeOperation = 'multiply';
        w.drawImage(this.glow.canvas, 0, 0, maskCanvas.width, maskCanvas.height);
        w.globalCompositeOperation = 'destination-in';
        w.drawImage(maskCanvas, 0, 0);
        w.restore();
    }

    private radial(c: Ctx, l: Lamp, r: number, alpha: number) {
        // 壓扁一點，像照在地上
        c.save();
        c.translate(l.x, l.y);
        c.scale(1, 0.72);
        const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
        g.addColorStop(0, css(l.color, alpha));
        g.addColorStop(0.35, css(l.color, alpha * 0.5));
        g.addColorStop(1, css(l.color, 0));
        c.fillStyle = g;
        c.fillRect(-r, -r, r * 2, r * 2);
        c.restore();
    }

    private drawGlow(c: Ctx, m: SceneModel, light: Light, lamps: Lamp[]) {
        const { x, y } = SPOT.fire;
        if (m.fireLit) {
            // 炊煙
            for (let i = 0; i < 9; i++) {
                const k = (this.time * 0.13 + i / 9) % 1;
                const r = 4 + k * 13;
                const sx = x + Math.sin(k * 5 + i) * 3 + k * k * 24;
                const sy = y - 20 - k * 76;
                const smoke = mix([226, 224, 220], light.ambient, 0.4 + light.dark * 0.4);
                const g = c.createRadialGradient(sx, sy, 0, sx, sy, r);
                g.addColorStop(0, css(smoke, 0.42 * Math.sin(k * Math.PI)));
                g.addColorStop(1, css(smoke, 0));
                c.fillStyle = g;
                c.fillRect(sx - r, sy - r, r * 2, r * 2);
            }
        }
        c.globalCompositeOperation = 'lighter';
        for (const l of lamps) this.radial(c, l, l.r * 0.42, l.power * 0.34);
        if (m.fireLit && light.dark > 0.2) {
            for (let i = 0; i < 10; i++) {
                const k = (this.time * (0.28 + (i % 3) * 0.07) + i * 0.37) % 1;
                c.fillStyle = `rgba(255,${150 + (i % 4) * 22},70,${(1 - k) * light.dark})`;
                c.beginPath();
                c.arc(x + Math.sin(k * 7 + i * 2) * (2 + k * 8), y - 14 - k * 36, 0.65 * (1 - k * 0.5), 0, TAU);
                c.fill();
            }
        }
        c.globalCompositeOperation = 'source-over';

        if (m.season === 'winter') {
            const rand = seeded(11);
            c.fillStyle = '#fff';
            for (let i = 0; i < 70; i++) {
                const v = 7 + rand() * 9;
                const sx = rand() * SCENE_W;
                const sy = (rand() * SCENE_H + this.time * v) % SCENE_H;
                c.globalAlpha = 0.85 - light.dark * 0.35;
                c.beginPath();
                c.arc((sx + Math.sin(this.time * 0.7 + i) * 5 + SCENE_W) % SCENE_W, sy, 0.45 + rand() * 0.65, 0, TAU);
                c.fill();
            }
            c.globalAlpha = 1;
        }
        if (m.season === 'autumn') this.drawLeaves(c, light);
        // 春夏的深夜才有螢火蟲，襲擊時躲起來
        if ((m.season === 'spring' || m.season === 'summer') && light.dark > 0.7 && !this.raid) this.drawFireflies(c, (light.dark - 0.7) / 0.3);

        const threat = this.threat();
        if (threat > 0) {
            const g = c.createLinearGradient(SCENE_W, 0, SCENE_W - 150, 0);
            g.addColorStop(0, `rgba(200,40,30,${threat * (0.24 + Math.sin(this.time * 2) * 0.05)})`);
            g.addColorStop(1, 'rgba(200,40,30,0)');
            c.fillStyle = g;
            c.fillRect(SCENE_W - 150, 0, 150, SCENE_H);
        }
    }

    /** 落葉：邊飄邊翻面 */
    private drawLeaves(c: Ctx, light: Light) {
        const rand = seeded(17);
        const [r, g, b] = light.ambient;
        for (let i = 0; i < 34; i++) {
            const v = 7 + rand() * 7;
            const size = 1 + rand() * 0.9;
            const y = ((rand() * SCENE_H + this.time * v) % (SCENE_H + 10)) - 5;
            const x = (rand() * SCENE_W + this.time * (4 + rand() * 5) + Math.sin(this.time * 0.9 + i) * 9) % (SCENE_W + 10);
            const flip = Math.sin(this.time * (1.6 + rand()) + i);
            c.save();
            c.translate(x, y);
            c.rotate(this.time * 0.7 + i);
            c.fillStyle = FALLING[i % FALLING.length];
            c.beginPath();
            c.ellipse(0, 0, size * 1.5, size * (0.25 + 0.6 * Math.abs(flip)), 0, 0, TAU);
            c.fill();
            // 晚上跟著變暗
            c.fillStyle = `rgba(12,14,34,${0.6 * (1 - (r + g + b) / 765)})`;
            c.fill();
            c.restore();
        }
    }

    /** 螢火蟲：慢慢繞圈，一明一滅 */
    private drawFireflies(c: Ctx, strength: number) {
        const rand = seeded(29);
        c.save();
        c.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 26; i++) {
            const x = rand() * SCENE_W + Math.sin(this.time * (0.25 + rand() * 0.3) + i) * 11;
            const y = HORIZON + 22 + rand() * 84 + Math.sin(this.time * (0.35 + rand() * 0.4) + i * 2) * 6;
            const alpha = strength * Math.max(0, Math.sin(this.time * (0.7 + rand() * 0.7) + i * 1.9)) ** 1.5;
            if (alpha < 0.02) continue;
            const glow = c.createRadialGradient(x, y, 0, x, y, 5);
            glow.addColorStop(0, `rgba(205,255,120,${alpha * 0.6})`);
            glow.addColorStop(1, 'rgba(160,230,80,0)');
            c.fillStyle = glow;
            c.fillRect(x - 5, y - 5, 10, 10);
            c.fillStyle = `rgba(240,255,190,${alpha})`;
            c.beginPath();
            c.arc(x, y, 0.75, 0, TAU);
            c.fill();
        }
        c.restore();
    }

    /** 記號與名字：不受光線影響，晚上也看得清楚 */
    private drawOverlay(c: Ctx, m: SceneModel) {
        c.textAlign = 'center';
        c.lineJoin = 'round';
        const text = (s: string, x: number, y: number, size: number, alpha = 1) => {
            c.globalAlpha = alpha;
            c.font = `700 ${size}px system-ui, sans-serif`;
            c.lineWidth = size * 0.28;
            c.strokeStyle = 'rgba(20,24,44,.75)';
            c.strokeText(s, x, y);
            c.fillStyle = '#fff';
            c.fillText(s, x, y);
            c.globalAlpha = 1;
        };
        for (const a of this.actors.values()) {
            if (a.walk !== null) continue;
            const { x, y } = a;
            switch (a.fig.mark) {
                case 'zzz':
                    for (let i = 0; i < 2; i++) {
                        const k = (this.time * 0.35 + a.fig.id * 0.3 + i * 0.5) % 1;
                        text('z', x + a.dir * 7 + k * 5, y - 7 - k * 11, 4 + k * 2.5, Math.sin(k * Math.PI));
                    }
                    break;
                case 'hurt':
                    c.fillStyle = '#fff';
                    c.beginPath();
                    c.arc(x, y - 11, 4, 0, TAU);
                    c.fill();
                    c.fillStyle = '#d6403a';
                    c.fillRect(x - 0.8, y - 13.6, 1.6, 5.2);
                    c.fillRect(x - 2.6, y - 11.8, 5.2, 1.6);
                    break;
                case 'cloud': {
                    c.fillStyle = 'rgba(66,70,88,.92)';
                    const bob = Math.sin(this.time * 2) * 0.6;
                    c.beginPath();
                    for (const [dx, dy, r] of [[-3.4, 0, 2.4], [0, -1.4, 3.2], [3.6, 0, 2.4]]) { c.moveTo(x + dx + r, y - 20 + dy + bob); c.arc(x + dx, y - 20 + dy + bob, r, 0, TAU); }
                    c.fill();
                    break;
                }
                case 'weak':
                    text('…', x, y - 8, 8);
                    break;
                case null:
            }
        }
        if (m.away > 0) text(`×${m.away}`, 22, 192, 8);
        const who = this.hovered === null ? undefined : this.actors.get(this.hovered);
        if (who) {
            // 名字固定約 12 CSS px，手機上才看得到
            const size = Math.max(6, (12 * SCENE_W) / Math.max(1, this.canvas.clientWidth));
            c.font = `700 ${size}px system-ui, sans-serif`;
            const half = c.measureText(who.fig.name).width / 2 + 3;
            text(who.fig.name, Math.max(half, Math.min(SCENE_W - half, who.x)), who.y - 23, size);
        }
    }
}
