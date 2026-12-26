// 遊戲狀態與規則。step(dt) 只算、不畫，所以測試可以不開畫面直接快轉。
import * as THREE from "three";
import { cyl, inkMat, part, type Gfx, type InkMaterial, type XZ } from "./gfx";
import * as M from "./models";
import { height, rnd, WALL_N, WALL_R } from "./models";
import { setMusic, sfx } from "./audio";
import { CARD_IDS, CARDS, DAY_LEN, ENEMIES, NIGHTS, type CardId, type EnemyKind } from "./rules";
import type { Drop, Enemy, Fire, GameUi, Phase, Player, Projectile, Prompt, Result, Spot, TipKey } from "./types";
import { C, damp } from "./util";
import { stepEnemies } from "./enemies";
import { stepPlayer } from "./player";
import { stepWorld } from "./world";

type Telegraph = THREE.Mesh<THREE.BufferGeometry, InkMaterial> & { dur: number; t: number };

export class Game {
    readonly gfx: Gfx;
    readonly ui: GameUi;
    readonly scene: THREE.Scene;
    readonly world: ReturnType<typeof M.buildWorld>;
    readonly obs: { x: number; z: number; r: number; h: number }[];
    readonly fx: M.Particles;
    readonly flame: ReturnType<typeof M.makeFlame>;
    readonly slash: ReturnType<typeof M.makeSlash>;
    /** 一局結束就整批清掉的物件 */
    readonly dyn: THREE.Group;
    readonly tele: Telegraph[];
    readonly trGeo: THREE.BufferGeometry;
    readonly trMat = inkMat();
    readonly plm = M.makePlayer();
    readonly cam = { yaw: Math.PI, pitch: 0.16, dist: 5.6, shake: 0, kick: 0, D: 5.6 };
    /** 目前按住的鍵（KeyboardEvent.code，加上 fire / aim） */
    keys: Record<string, boolean> = {};
    time = 0;
    nightK = 0;
    /** 打中時的短暫定格 */
    stop = 0;
    en: Enemy[] = [];
    proj!: Projectile[];
    fires!: Fire[];
    drops!: Drop[];
    tracers!: { m: THREE.Object3D; t: number }[];
    flashes!: { x: number; y: number; z: number; t: number }[];
    phase!: Phase;
    phaseT!: number;
    night!: number;
    kills!: number;
    spawnQ!: { t: number; k: EnemyKind; n: number; a: number }[];
    fireHp!: number;
    fireMax!: number;
    slowmo!: number;
    hurt!: number;
    shots!: number;
    hits!: number;
    over!: Result | null;
    marks!: number;
    boss!: Enemy | null;
    elapsed!: number;
    prompt!: Prompt | null;
    tips!: Record<string, boolean>;
    taken!: CardId[];
    offer: readonly CardId[] = [];
    repairT!: number;
    mod!: { axe: number; burn: boolean; quick: number; wall: number; turret: number; bomb: number; fire: number; leech: number; ember: boolean };
    pl!: Player;
    walls!: M.Wall[];
    spots!: Spot[];

    constructor(gfx: Gfx, ui: GameUi) {
        this.gfx = gfx;
        this.ui = ui;
        const s = (this.scene = gfx.scene);
        this.world = M.buildWorld(s);
        this.obs = this.world.obs;
        this.fx = new M.Particles(s);
        this.flame = M.makeFlame(1.15);
        this.flame.position.y = 0.25;
        s.add(this.flame);
        this.slash = M.makeSlash();
        s.add(this.slash);
        this.dyn = new THREE.Group();
        s.add(this.dyn);
        this.tele = Array.from({ length: 6 }, () => {
            const m = new THREE.Mesh(
                part(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), "#c8402f"),
                inkMat({ tele: 0, side: THREE.DoubleSide }),
            );
            m.layers.set(1);
            m.visible = false;
            s.add(m);
            return Object.assign(m, { dur: 1, t: 0 });
        });
        this.trGeo = part(
            cyl(0.018, 0.018, 1, 5)
                .rotateX(Math.PI / 2)
                .translate(0, 0, 0.5),
            "#ffe9a8",
            { em: 1 },
        );
        this.scene.add(this.plm.root, this.plm.scarfG);
        this.reset();
    }

    reset() {
        this.dyn.clear();
        this.en.forEach(e => this.scene.remove(e.m.root)); // 上一局還站著的敵人
        this.tele.forEach(m => {
            m.visible = false;
        });
        this.stop = 0;
        Object.assign(this, {
            en: [],
            proj: [],
            fires: [],
            drops: [],
            tracers: [],
            flashes: [],
            phase: "title",
            phaseT: 0,
            night: 0,
            kills: 0,
            spawnQ: [],
            fireHp: 300,
            fireMax: 300,
            slowmo: 0,
            hurt: 0,
            shots: 0,
            hits: 0,
            over: null,
            marks: 0,
            boss: null,
            elapsed: 0,
            prompt: null,
            tips: {},
            taken: [],
            repairT: 0,
        });
        this.mod = { axe: 1, burn: false, quick: 1, wall: 1, turret: 1, bomb: 0, fire: 1, leech: 0, ember: false };
        const m = this.plm;
        m.inner.rotation.set(0, 0, 0);
        m.inner.position.set(0, 0, 0);
        this.pl = {
            x: 0,
            z: 3.2,
            y: 0,
            vx: 0,
            vz: 0,
            yaw: Math.PI,
            hp: 120,
            max: 120,
            ammo: 6,
            mag: 6,
            res: 18,
            reload: 0,
            cd: 0,
            bombs: 3,
            scrap: 40,
            roll: 0,
            rollCd: 0,
            ra: 0,
            atk: 0,
            adur: 0.36,
            combo: 0,
            comboT: 0,
            queued: false,
            aim: 0,
            hitT: 0,
            walk: 0,
            hop: 0,
            dead: 0,
            throwT: 0,
            work: 0,
        };
        m.scarfP = m.scarf.map((_, i) => new THREE.Vector3(0, 1.5 - i * 0.1, 3.5 + i * 0.15));
        this.walls = Array.from({ length: WALL_N }, (_, i) => {
            const w: M.Wall = Object.assign(M.makeWall(i), { hp: 100, max: 100, flash: 0, show: () => {} });
            this.dyn.add(w.g);
            w.show = () => {
                const n = Math.ceil((w.hp / w.max) * w.pcs.length);
                w.order.forEach((k, j) => {
                    w.pcs[k].visible = j < n;
                });
                w.rail.visible = w.hp > 0;
            };
            return w;
        });
        this.spots = [0, 1, 2, 3].map(i => {
            const a = (i * Math.PI) / 2 + Math.PI / 4,
                x = Math.sin(a) * 9.3,
                z = Math.cos(a) * 9.3,
                mark = M.makeSpot();
            mark.position.set(x, 0, z);
            mark.rotation.y = a;
            this.dyn.add(mark);
            return { x, z, a, mark, t: null, cd: 0, yaw: a };
        });
    }

    start() {
        this.reset();
        this.beginDay();
        this.ui.say("start", 6);
    }


    /** 同一局只提醒一次 */
    tipOnce(id: string, key: TipKey) {
        if (this.tips[id]) return;
        this.tips[id] = true;
        this.ui.tip(key);
    }

    beginDay() {
        this.phase = "day";
        this.phaseT = DAY_LEN[this.night];
        setMusic("day");
        this.pl.bombs = 3 + this.mod.bomb;
        this.pl.ammo = this.pl.mag;
        if (this.night) this.pl.res += 18;
        if (this.night === 0) {
            this.walls[2].hp = 35;
            this.walls[7].hp = 50;
            this.walls[9].hp = 0;
        }
        this.walls.forEach(w => w.show());
        this.ui.banner((["day1", "day2", "day3"] as const)[this.night]);
    }

    beginNight() {
        this.phase = "night";
        this.phaseT = 0;
        setMusic("night");
        sfx("horn");
        const off = rnd();
        this.spawnQ = NIGHTS[this.night].map(([t, k, n, a]) => ({ t, k, n, a: a < 0 ? -1 : (a + off) % 1 }));
        this.ui.banner((["night1", "night2", "night3"] as const)[this.night]);
    }

    endNight() {
        this.night++;
        sfx("dawn");
        setMusic("day");
        this.pl.scrap += 25;
        this.pl.hp = Math.min(this.pl.max, this.pl.hp + 40);
        this.fireHp = Math.min(this.fireMax, this.fireHp + 60);
        if (this.night >= 3) return this.finish(true);
        this.phase = "cards";
        this.fires.forEach(f => {
            f.t = Math.min(f.t, 0.5);
        });
        const ids = CARD_IDS.filter(k => !this.taken.includes(k))
            .sort(() => rnd() - 0.5)
            .slice(0, 3);
        this.offer = ids;
        this.ui.cards(ids);
    }

    pick(i: number) {
        if (this.phase !== "cards" || !this.offer[i]) return;
        const k = this.offer[i];
        this.taken.push(k);
        CARDS[k](this);
        sfx("build");
        this.ui.cards(null);
        this.beginDay();
        this.ui.say(this.night === 1 ? "night2" : "night3", 6);
    }

    finish(win: boolean) {
        this.phase = "over";
        const p = this.pl,
            time = this.elapsed,
            fire = Math.max(0, this.fireHp) / this.fireMax,
            bonus = win ? 1000 + fire * 300 + p.hp * 2 + Math.max(0, 480 - time) : 0;
        this.over = {
            win,
            time,
            fire,
            kills: this.kills,
            accuracy: this.shots ? this.hits / this.shots : 0,
            walls: this.walls.filter(w => w.hp > 0).length,
            night: this.night,
            score: Math.round(this.night * 300 + this.kills * 10 + bonus),
        };
        this.phaseT = 0;
        if (!win) {
            setMusic("none");
            sfx("lose");
        }
    }

    seg(x: number, z: number) {
        return Math.floor(((((Math.atan2(x, z) / (Math.PI * 2)) % 1) + 1) % 1) * WALL_N);
    }

    shake(k: number) {
        this.cam.shake = Math.min(1, this.cam.shake + k);
    }

    burstAt(e: Enemy, n = 8, col = C.ink) {
        this.fx.burst(n, e.x, e.y + e.t.h * 0.6, e.z, 4.5, 0.12, 0.6, col);
    }

    addFire(x: number, z: number, r: number, t: number, dps: number, foe = false) {
        r *= foe ? 1 : this.mod.fire;
        const g = new THREE.Group(),
            flames: Fire["flames"] = [];
        for (let i = 0; i < 4; i++) {
            const f = M.makeFlame(r * (i ? 0.34 : 0.55)),
                a = i * 2.1;
            f.position.set(i ? Math.sin(a) * r * 0.62 : 0, 0, i ? Math.cos(a) * r * 0.62 : 0);
            flames.push({ tick: (time, k) => f.tick(time + i * 3.3, k) });
            g.add(f);
        }
        g.position.set(x, height(x, z), z);
        this.dyn.add(g);
        this.fires.push({ x, z, r, t: foe ? t : t * this.mod.fire, dps, foe, g, flames, tk: 0 });
        sfx("boom");
        this.fx.burst(14, x, 0.4 + height(x, z), z, 5, 0.22, 0.8, C.fire, 1, 4);
        this.fx.burst(6, x, 0.8, z, 2, 0.24, 1.1, C.smoke, 0, -1.5, 0.15);
    }

    damageWall(w: M.Wall, d: number) {
        if (w.hp <= 0) return;
        w.hp = Math.max(0, w.hp - d);
        w.flash = 1;
        w.show();
        const x = Math.sin(w.a) * WALL_R,
            z = Math.cos(w.a) * WALL_R;
        this.fx.burst(w.hp ? 5 : 20, x, 1, z, w.hp ? 3 : 6, 0.12, 0.8, C.wood);
        sfx(w.hp ? "wood" : "crack");
        if (!w.hp) {
            this.shake(0.3);
            this.ui.tip("wall");
        }
    }

    hurtFire(d: number) {
        this.fireHp -= d;
        this.tipOnce("fire", "fire");
        this.fx.burst(6, 0, 0.8, 0, 4, 0.12, 0.7, C.fire, 1);
        if (this.fireHp <= 0 && this.phase !== "over") {
            this.fireHp = 0;
            this.ui.banner("fireOut");
            this.finish(false);
        }
    }

    hurtPlayer(d: number, sx: number, sz: number) {
        const p = this.pl;
        if (p.roll > 0.12 || p.hitT > 0 || p.dead || this.phase === "over") return false;
        p.hp -= d;
        p.hitT = 0.55;
        this.hurt = 1;
        this.shake(0.35);
        sfx("hurt");
        const a = Math.atan2(p.x - sx, p.z - sz);
        p.vx += Math.sin(a) * 6;
        p.vz += Math.cos(a) * 6;
        this.fx.burst(6, p.x, p.y + 1.1, p.z, 3.5, 0.09, 0.5, C.red);
        if (p.hp <= 0) {
            p.hp = 0;
            p.dead = 0.01;
            this.slowmo = 1.2;
            this.ui.banner("down");
            this.finish(false);
        }
        return true;
    }

    hit(e: Enemy, d: number, dx: number, dz: number, kb = 5, crit = false) {
        if (e.dead) return;
        e.hp -= d;
        e.flash = 1;
        const k = e.t.heavy ? 0.12 : 1;
        e.kx += dx * kb * k;
        e.kz += dz * kb * k;
        this.fx.burst(crit ? 9 : 5, e.x, e.y + e.t.h * 0.65, e.z, 4, 0.1, 0.5, crit ? C.spark : C.ink, crit ? 1 : 0);
        e.aggro = 5;
        if (!e.t.heavy && e.st !== "leap" && (d < 30 || d > 40) && (crit || this.time > (e.poise ?? 0))) {
            e.st = "stun";
            e.tm = 0.32;
            e.poise = this.time + 1.5;
        }
        if (e.hp <= 0) this.kill(e, dx, dz);
    }

    kill(e: Enemy, dx: number, dz: number) {
        e.dead = 0.001;
        e.kx += dx * 4;
        e.kz += dz * 4;
        this.kills++;
        sfx("die");
        this.burstAt(e, e.t.heavy ? 24 : 12);
        if (e.tl) e.tl.visible = false;
        for (let i = 0; i < Math.ceil(e.t.scrap / 2); i++) this.drop(e.x, e.z, 2);
        const p = this.pl;
        if (rnd() < 0.22 || e.t.heavy) {
            const n = e.t.heavy ? 6 : 2;
            p.res += n;
            this.ui.tip("ammoFound", n);
        }
        if (this.mod.leech && !p.dead) p.hp = Math.min(p.max, p.hp + this.mod.leech);
        if (e === this.boss) {
            this.boss = null;
            this.slowmo = 1.6;
            this.shake(1);
            sfx("roar");
            sfx("slam");
            this.addFire(e.x, e.z, 3, 3, 0);
            this.spawnQ = [];
            this.en.forEach(o => {
                if (!o.dead) {
                    o.hp = 0;
                    this.kill(o, 0, 0);
                }
            });
            this.ui.say("bossOut", 5);
        }
    }

    drop(x: number, z: number, v: number) {
        const m = M.makeScrap();
        this.dyn.add(m);
        const a = rnd(6.28);
        this.drops.push({ x, z, y: 1, vx: Math.sin(a) * 2.5, vz: Math.cos(a) * 2.5, vy: 4, v, m, t: 0 });
    }

    spawn(k: EnemyKind, a: number, i = 0) {
        const t = ENEMIES[k],
            an = a * Math.PI * 2 + rnd(-0.28, 0.28),
            r = 42 + i * 1.6,
            m = t.make(),
            e: Enemy = {
                k,
                t,
                m,
                x: Math.sin(an) * r,
                z: Math.cos(an) * r,
                y: 0,
                yaw: an + Math.PI,
                hp: t.hp,
                max: t.hp,
                kx: 0,
                kz: 0,
                st: "move",
                tm: 0,
                walk: rnd(6),
                flash: 0,
                aggro: 0,
                dead: 0,
                burn: 0,
                sp: t.sp * rnd(0.92, 1.08),
                seed: rnd(100),
                n: 0,
                hx: 0,
                hz: 0,
                hr: 0,
                lx: 0,
                lz: 0,
            };
        if (!m.wolf && k === "raider" && i % 3 === 0) {
            M.addTorch(m);
            e.torch = true;
        }
        if (k === "boss") {
            this.boss = e;
            setMusic("boss");
            sfx("roar");
            this.ui.banner("boss");
            this.ui.say("bossIn", 4);
        }
        this.scene.add(m.root);
        this.en.push(e);
        return e;
    }

    telegraph(e: Pick<Enemy, "tl">, x: number, z: number, r: number, dur: number) {
        const m = this.tele.find(q => !q.visible);
        if (!m) return;
        m.visible = true;
        m.position.set(x, height(x, z) + 0.07, z);
        m.scale.set(r, 1, r);
        m.material.uniforms.uTele.value = 0;
        m.dur = dur;
        m.t = 0;
        e.tl = m;
    }

    step(real: number) {
        real = Math.min(real, 0.05);
        if (this.slowmo > 0) this.slowmo -= real;
        const dt = this.stop > 0 ? 0 : real * (this.slowmo > 0 ? 0.3 : 1);
        this.stop = Math.max(0, this.stop - real);
        this.time += real;
        if (this.phase === "day" || this.phase === "night") this.elapsed += real;
        this.nightK = damp(
            this.nightK,
            this.phase === "night" || (this.over && !this.over.win) ? 1 : this.phase === "day" && this.phaseT < 7 ? 0.55 : 0,
            0.7,
            real,
        );
        this.hurt = Math.max(0, this.hurt - real * 2.2);
        this.cam.shake = Math.max(0, this.cam.shake - real * 2.4);
        this.cam.kick = damp(this.cam.kick, 0, 12, real);
        this.marks = Math.max(0, this.marks - real * 5);
        if (this.phase === "day") {
            this.phaseT -= dt;
            if (this.phaseT <= 0 || this.keys.KeyF) {
                this.keys.KeyF = false;
                this.beginNight();
            }
        }
        if (this.phase === "night") {
            this.phaseT += dt;
            for (let s = this.spawnQ[0]; s && s.t <= this.phaseT; s = this.spawnQ[0]) {
                this.spawnQ.shift();
                if (s.k === "wolf") sfx("howl");
                for (let i = 0; i < s.n; i++) this.spawn(s.k, s.a < 0 ? rnd() : s.a, i);
            }
            if (!this.spawnQ.length && !this.en.some(e => !e.dead)) this.endNight();
        }
        if (this.phase === "over") this.phaseT += real;
        if (dt > 0) {
            if (this.phase !== "title") stepPlayer(this, dt);
            stepEnemies(this, dt);
            stepWorld(this, dt);
            this.fx.step(dt);
        }
    }

    collide(o: XZ, r: number) {
        for (const c of this.obs) {
            const dx = o.x - c.x,
                dz = o.z - c.z,
                d = Math.hypot(dx, dz),
                m = c.r + r;
            if (d < m && d > 0.001) {
                o.x = c.x + (dx / d) * m;
                o.z = c.z + (dz / d) * m;
            }
        }
        const R = Math.hypot(o.x, o.z);
        if (R > 58) {
            o.x *= 58 / R;
            o.z *= 58 / R;
        }
    }

    launch(m: THREE.Object3D, x: number, y: number, z: number, vx: number, vy: number, vz: number, kind: Projectile["kind"]) {
        this.dyn.add(m);
        m.position.set(x, y, z);
        this.proj.push({ m, x, y, z, vx, vy, vz, kind, t: 0 });
    }
}
