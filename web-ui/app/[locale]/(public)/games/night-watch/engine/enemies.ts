// 敵人：選目標、出招與動作
import type * as THREE from "three";
import type { Game } from "./game";
import * as M from "./models";
import { height, rnd, WALL_R } from "./models";
import { sfx } from "./audio";
import type { Enemy } from "./types";
import { adiff, C, clamp, damp, easeRotation, lerp } from "./util";

export function stepEnemies(g: Game, dt: number) {
    const p = g.pl;
    let attackers = g.en.filter(e => !e.dead && e.tgt === "p" && (e.st === "wind" || e.st === "strike")).length;
    for (const e of g.en) {
        const t = e.t,
            m = e.m;
        e.flash = Math.max(0, e.flash - dt * 7);
        m.mat.uniforms.uFlash.value = e.flash * 0.85;
        e.x += e.kx * dt;
        e.z += e.kz * dt;
        e.kx = damp(e.kx, 0, 7, dt);
        e.kz = damp(e.kz, 0, 7, dt);
        if (e.dead) {
            e.dead += dt;
            const q = Math.min(1, e.dead * 3);
            if (e.k === "wolf") m.inner.rotation.z = q * 1.5;
            else m.inner.rotation.x = -q * 1.5;
            m.inner.position.y = e.k === "wolf" ? 0.62 - q * 0.4 : q * 0.18;
            if (e.dead > 1.1) m.root.position.y -= dt * (e.t.h * 0.7);
            if (e.dead > 2.3) {
                g.scene.remove(m.root);
                m.root.traverse(o => (o as Partial<THREE.Mesh>).geometry?.dispose());
                m.mat.dispose();
                e.gone = true;
            }
            continue;
        }
        if (e.burn > 0) {
            e.burn -= dt;
            e.hp -= dt * 14;
            if (rnd() < dt * 14)
                g.fx.add(e.x + rnd(-0.3, 0.3), e.y + rnd(0.4, t.h), e.z + rnd(-0.3, 0.3), 0, 2, 0, 0.13, 0.4, C.fire, 1, -2);
            if (e.hp <= 0) {
                g.kill(e, 0, 0);
                continue;
            }
        }
        e.tm -= dt;
        e.aggro = Math.max(0, e.aggro - dt);
        const r = Math.hypot(e.x, e.z),
            inside = r < WALL_R - 0.4,
            pr = Math.hypot(p.x, p.z),
            pin = pr < WALL_R,
            dp = Math.hypot(p.x - e.x, p.z - e.z);
        let slow = 1;
        if (g.mod.ember && r < 6.5) {
            slow = 0.55;
            e.hp -= dt * 7;
            if (e.hp <= 0) {
                g.kill(e, 0, 0);
                continue;
            }
        }
        // 選目標
        let tx = 0,
            tz = 0,
            rad = 1.1;
        e.tgt = "f";
        const see = e.k === "wolf" ? 20 : e.k === "boss" ? 26 : e.aggro > 0 ? 15 : 7.5;
        if (!p.dead && dp < see && (inside === pin || e.k === "wolf" || e.k === "thrower" || dp < 3.2)) {
            tx = p.x;
            tz = p.z;
            rad = 0.4;
            e.tgt = "p";
        }
        const dx = tx - e.x,
            dz = tz - e.z,
            d = Math.hypot(dx, dz) || 0.001,
            gap = d - rad - t.r,
            want = Math.atan2(dx, dz);
        let spd = 0;
        if (e.st === "stun") {
            if (e.tm <= 0) e.st = "move";
        } else if (e.st === "move") {
            const w = g.walls[g.seg(e.x, e.z)],
                atWall = !inside && r < WALL_R + 0.8 + t.r && w.hp > 0 && (e.tgt === "f" || pin);
            e.yaw += adiff(want, e.yaw) * Math.min(1, dt * (t.heavy ? 3.5 : 8));
            if (e.k === "boss" && e.tm <= 0 && g.phase !== "over") {
                e.n++;
                if (e.tgt === "p" && dp > 7 && dp < 24 && e.n % 2 === 0) {
                    e.st = "wind";
                    e.act = "charge";
                    e.tm = 1.05;
                    e.yaw = want;
                    for (let i = 1; i <= 3; i++)
                        g.telegraph(e, e.x + Math.sin(want) * i * 4.2, e.z + Math.cos(want) * i * 4.2, 1.7, 1.05);
                    sfx("roar");
                    continue;
                }
                e.tm = 0.2;
            }
            if (e.k === "thrower") {
                const far = e.tgt === "p" ? dp : r;
                if (far < 16.5) {
                    if (e.tm <= 0) {
                        e.st = "wind";
                        e.tm = t.wind;
                        e.act = "throw";
                    }
                } else spd = 1;
                if (e.tgt === "p" && dp < 6) spd = -0.7;
            } else if (atWall) {
                if (e.k === "wolf") {
                    e.st = "leap";
                    e.tm = 0.75;
                    e.lx = e.x;
                    e.lz = e.z;
                    sfx("roll");
                } else if (e.tm <= 0) {
                    e.st = "wind";
                    e.tm = t.wind;
                    e.act = "wall";
                    e.w = w;
                    e.yaw = w.a + Math.PI;
                }
            } else if (gap < t.reach * 0.62) {
                if (e.tm <= 0 && (e.tgt === "f" || attackers < 4 || t.heavy)) {
                    e.st = "wind";
                    e.tm = t.wind;
                    e.act = "hit";
                    if (e.tgt === "p") attackers++;
                    if (t.heavy) {
                        const R = e.k === "boss" ? 4.4 : 2.7,
                            q = e.k === "boss" ? 3 : 2;
                        e.hx = e.x + Math.sin(want) * q;
                        e.hz = e.z + Math.cos(want) * q;
                        e.hr = R;
                        g.telegraph(e, e.hx, e.hz, R, t.wind);
                    }
                }
            } else spd = 1;
        } else if (e.st === "wind") {
            if (!t.heavy && e.act === "hit") e.yaw += adiff(want, e.yaw) * Math.min(1, dt * 5);
            if (e.k === "wolf" && e.tm < 0.14 && gap > 0.4) spd = 1.5;
            if (e.tm <= 0) {
                e.st = "strike";
                e.tm = e.act === "charge" ? 0.85 : 0.2;
                strike(g, e, gap);
            }
        } else if (e.st === "strike") {
            if (e.act === "charge") {
                spd = 6;
                if (dp < 2.4) g.hurtPlayer(26, e.x, e.z);
                const w = g.walls[g.seg(e.x, e.z)];
                if (Math.abs(r - WALL_R) < 1.6 && w.hp > 0) g.damageWall(w, 999);
                if (r < 3.2) {
                    g.hurtFire(35);
                    e.tm = 0;
                }
                g.fx.add(e.x, e.y + 0.3, e.z, rnd(-2, 2), 2, rnd(-2, 2), 0.35, 0.7, C.dust, 0, 1, 0.4);
                g.shake(0.05);
            }
            if (e.tm <= 0) {
                e.st = "recover";
                e.tm = t.rec * rnd(0.8, 1.3);
            }
        } else if (e.st === "recover") {
            if (e.tm <= 0) {
                e.st = "move";
                e.tm = e.k === "boss" ? 0.5 : 0;
            }
        } else if (e.st === "leap") {
            const q = 1 - e.tm / 0.75,
                a = Math.atan2(e.lx, e.lz),
                rr = lerp(Math.hypot(e.lx, e.lz), WALL_R - 2.2, q);
            e.x = Math.sin(a) * rr;
            e.z = Math.cos(a) * rr;
            e.yaw = a + Math.PI;
            e.y = Math.sin(q * Math.PI) * 2.3;
            if (e.tm <= 0) {
                e.st = "recover";
                e.tm = 0.25;
                e.y = 0;
            }
        }
        const vv = spd * e.sp * slow;
        e.x += Math.sin(e.yaw) * vv * dt;
        e.z += Math.cos(e.yaw) * vv * dt;
        for (const o of g.en)
            if (o !== e && !o.dead) {
                const ox = e.x - o.x,
                    oz = e.z - o.z,
                    q = Math.hypot(ox, oz),
                    mm = t.r + o.t.r + 0.12;
                if (q < mm && q > 0.001) {
                    const k = ((mm - q) / q) * (o.t.heavy && !t.heavy ? 0.9 : t.heavy && !o.t.heavy ? 0.05 : 0.45);
                    e.x += ox * k;
                    e.z += oz * k;
                }
            }
        {
            const q = dp,
                mm = t.r + 0.4;
            if (q < mm && q > 0.001 && !p.dead && p.roll <= 0) {
                p.x += ((p.x - e.x) / q) * (mm - q) * 0.6;
                p.z += ((p.z - e.z) / q) * (mm - q) * 0.6;
            }
        }
        if (e.st !== "leap") {
            g.collide(e, t.r * 0.8);
            const r2 = Math.hypot(e.x, e.z),
                w = g.walls[g.seg(e.x, e.z)];
            if (!inside && w.hp > 0 && r2 < WALL_R + 0.35 + t.r && e.act !== "charge") {
                const q = (WALL_R + 0.35 + t.r) / r2;
                if (r2 > WALL_R - 0.4) {
                    e.x *= q;
                    e.z *= q;
                }
            }
            e.y = height(e.x, e.z);
        }
        animEnemy(g, e, vv, dt);
    }
    g.en = g.en.filter(e => !e.gone);
}

function strike(g: Game, e: Enemy, gap: number) {
    const t = e.t,
        p = g.pl;
    if (e.act === "wall" && e.w) {
        g.damageWall(e.w, t.wall);
        if (t.heavy) g.shake(0.2);
        return;
    }
    if (e.act === "throw") {
        const tp = e.tgt === "p",
            x = tp ? p.x + p.vx * 0.6 : rnd(-2, 2),
            z = tp ? p.z + p.vz * 0.6 : rnd(-2, 2),
            T = 1.15,
            y0 = e.y + 1.9;
        g.launch(M.makeBottle(), e.x, y0, e.z, (x - e.x) / T, (0 - y0 + 0.5 * 14 * T * T) / T, (z - e.z) / T, "foe");
        g.telegraph({}, x, z, 1.9, T);
        sfx("swing");
        return;
    }
    if (e.act === "charge") {
        sfx("slam");
        return;
    }
    if (t.heavy) {
        sfx("slam");
        g.shake(e.k === "boss" ? 0.6 : 0.4);
        g.fx.burst(18, e.hx, height(e.hx, e.hz) + 0.2, e.hz, 7, 0.24, 0.8, C.dust, 0, 5, 0.3);
        if (Math.hypot(p.x - e.hx, p.z - e.hz) < e.hr + 0.2) g.hurtPlayer(t.dmg, e.hx, e.hz);
        if (Math.hypot(e.hx, e.hz) < e.hr + 1.3) g.hurtFire(t.dmg * 1.1);
        for (const w of g.walls)
            if (w.hp > 0 && Math.hypot(Math.sin(w.a) * WALL_R - e.hx, Math.cos(w.a) * WALL_R - e.hz) < e.hr) g.damageWall(w, t.wall);
        return;
    }
    sfx("swing");
    if (gap < t.reach) {
        if (e.tgt === "p") g.hurtPlayer(t.dmg, e.x, e.z);
        else g.hurtFire(t.dmg * 0.75);
    }
}

function animEnemy(g: Game, e: Enemy, v: number, dt: number) {
    const m = e.m,
        t = g.time,
        W = e.st === "wind",
        S = e.st === "strike";
    m.root.position.set(e.x, e.y, e.z);
    m.root.rotation.y = e.yaw;
    e.walk += Math.abs(v) * dt * (e.t.heavy ? 1.1 / (e.k === "boss" ? 1.5 : 1) : e.k === "wolf" ? 1.9 : 2.4);
    const s = Math.sin(e.walk),
        c = Math.cos(e.walk),
        run = clamp(Math.abs(v) / 2.4, 0, 1),
        q = easeRotation(dt, 16);
    if (m.wolf) {
        const L = e.st === "leap";
        m.legs.forEach(([a, b], i) => {
            const ph = i < 2 ? s : -s,
                sg = i % 2 ? 0.75 : 1;
            q(a, L ? (i < 2 ? -1.1 : 1.1) : ph * 0.9 * run * sg);
            q(b, L ? 0.3 : clamp(i < 2 ? c : -c, 0, 1) * 1.1 * run);
        });
        m.inner.position.y = 0.62 + Math.abs(c) * 0.09 * run - (W ? 0.14 : 0);
        q(m.inner, W ? 0.12 : S ? -0.3 : s * 0.09 * run);
        q(m.jaw, W || S ? 0.75 : 0.12, 0, 0, 25);
        q(m.head, W ? 0.3 : -0.1);
        q(m.tail, 0.4, Math.sin(t * 6 + e.seed) * 0.4);
        return;
    }
    const st = e.st === "stun";
    q(m.legR, s * 0.75 * run);
    q(m.legL, -s * 0.75 * run);
    q(m.shinR, clamp(c, 0, 1) * 0.9 * run);
    q(m.shinL, clamp(-c, 0, 1) * 0.9 * run);
    m.inner.position.y = Math.abs(c) * 0.05 * run;
    if (W) {
        if (e.act === "charge") {
            q(m.body, 0.55, 0);
            q(m.armR, 0.7);
            q(m.armL, 0.7);
            m.inner.position.x = Math.sin(t * 50) * 0.05;
        } else {
            q(m.armR, -2.95, 0, 0, 9);
            q(m.foreR, -0.5);
            q(m.armL, e.t.heavy ? -2.6 : -0.6, 0, 0, 9);
            q(m.body, -0.25, 0.3);
        }
    } else if (S) {
        m.inner.position.x = 0;
        q(m.armR, e.act === "charge" ? 0.8 : -0.45, 0, 0, 38);
        q(m.foreR, 0);
        q(m.armL, e.t.heavy ? -0.5 : 0.3, 0, 0, 30);
        q(m.body, 0.5, -0.2, 0, 30);
    } else {
        m.inner.position.x = 0;
        const up = m.torch ? -1.9 : 0;
        q(m.armR, st ? 0.6 : -s * 0.6 * run - 0.5, 0, -0.12);
        q(m.foreR, -0.7);
        q(m.armL, up || (st ? 0.7 : s * 0.6 * run - 0.1), 0, 0.12);
        q(m.foreL, m.torch ? -0.2 : -0.5);
        q(m.body, st ? -0.45 : 0.15 + 0.08 * run, s * 0.12 * run);
    }
    q(m.head, st ? -0.4 : -0.1, Math.sin(t * 1.3 + e.seed) * 0.15);
    if (m.bottle) m.bottle.visible = !(S || e.st === "recover");
}
