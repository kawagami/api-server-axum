// 弩砲、投擲物、火焰、掉落物與特效
import type { Game } from "./game";
import * as M from "./models";
import { height, rnd } from "./models";
import { sfx } from "./audio";
import type { Enemy } from "./types";
import { adiff, C, damp } from "./util";

export function stepWorld(g: Game, dt: number) {
    const p = g.pl;
    for (const s of g.spots)
        if (s.t) {
            s.cd -= dt * g.mod.turret;
            let best: Enemy | null = null,
                bd = 25;
            for (const e of g.en)
                if (!e.dead) {
                    const d = Math.hypot(e.x - s.x, e.z - s.z);
                    if (d < bd) {
                        bd = d;
                        best = e;
                    }
                }
            s.t.bolt.visible = s.cd < 0.8;
            if (best) {
                const a = Math.atan2(best.x - s.x, best.z - s.z);
                s.yaw += adiff(a, s.yaw) * Math.min(1, dt * 7);
                s.t.top.rotation.y = s.yaw;
                if (s.cd <= 0 && Math.abs(adiff(a, s.yaw)) < 0.15) {
                    s.cd = 1.7;
                    sfx("bolt");
                    const v = 34,
                        ty = best.y + best.t.h * 0.55;
                    g.launch(
                        M.makeBolt(),
                        s.x,
                        1.3,
                        s.z,
                        ((best.x - s.x) / bd) * v,
                        ((ty - 1.3) / bd) * v,
                        ((best.z - s.z) / bd) * v,
                        "bolt",
                    );
                }
            } else s.t.top.rotation.y = s.yaw;
        }
    for (const o of g.proj) {
        o.t += dt;
        if (o.kind !== "bolt") o.vy -= 14 * dt;
        o.x += o.vx * dt;
        o.y += o.vy * dt;
        o.z += o.vz * dt;
        o.m.position.set(o.x, o.y, o.z);
        let boom = o.y < height(o.x, o.z) + 0.1;
        if (o.kind === "bolt") {
            o.m.rotation.y = Math.atan2(o.vx, o.vz);
            o.m.rotation.x = -Math.atan2(o.vy, Math.hypot(o.vx, o.vz));
            for (const e of g.en)
                if (!e.dead && Math.hypot(e.x - o.x, e.z - o.z) < e.t.r + 0.45 && o.y < e.y + e.t.h + 0.3) {
                    g.hit(e, 22, o.vx / 34, o.vz / 34, 3);
                    sfx("hit");
                    boom = true;
                    break;
                }
            if (o.t > 1.4 || boom) o.gone = true;
        } else {
            o.m.rotation.x += dt * 9;
            if (rnd() < dt * 40) g.fx.add(o.x, o.y, o.z, 0, 0.6, 0, 0.1, 0.35, C.fire, 1, -1);
            if (o.kind === "bomb")
                for (const e of g.en)
                    if (!e.dead && Math.hypot(e.x - o.x, e.z - o.z) < e.t.r + 0.4 && o.y < e.y + e.t.h) boom = true;
            if (boom) {
                o.gone = true;
                const foe = o.kind === "foe";
                if (foe) {
                    g.addFire(o.x, o.z, 1.9, 3.2, 10, true);
                    if (Math.hypot(p.x - o.x, p.z - o.z) < 1.9) g.hurtPlayer(9, o.x, o.z);
                    if (Math.hypot(o.x, o.z) < 2.8) g.hurtFire(6);
                } else {
                    g.addFire(o.x, o.z, 3.1, 5, 24);
                    g.shake(0.3);
                    for (const e of g.en)
                        if (!e.dead) {
                            const d = Math.hypot(e.x - o.x, e.z - o.z);
                            if (d < 3.4 * g.mod.fire + e.t.r) {
                                g.hit(e, 45, (e.x - o.x) / (d || 1), (e.z - o.z) / (d || 1), 8);
                                e.burn = 3;
                            }
                        }
                }
            }
        }
        if (o.gone) g.dyn.remove(o.m);
    }
    g.proj = g.proj.filter(o => !o.gone);
    for (const f of g.fires) {
        f.t -= dt;
        f.tk -= dt;
        const k = Math.min(1, f.t * 1.5);
        f.flames.forEach(c => c.tick(g.time, k));
        if (f.t <= 0) {
            g.dyn.remove(f.g);
            continue;
        }
        if (f.tk <= 0) {
            f.tk = 0.4;
            if (f.foe) {
                if (Math.hypot(p.x - f.x, p.z - f.z) < f.r * 0.9 && p.y < 0.6 + height(p.x, p.z)) g.hurtPlayer(6, f.x, f.z);
            } else
                for (const e of g.en)
                    if (!e.dead && Math.hypot(e.x - f.x, e.z - f.z) < f.r + e.t.r) {
                        e.hp -= f.dps * 0.4;
                        e.burn = Math.max(e.burn, 1);
                        if (e.hp <= 0) g.kill(e, 0, 0);
                    }
        }
    }
    g.fires = g.fires.filter(f => f.t > 0);
    for (const o of g.drops) {
        o.t += dt;
        o.m.rotation.y += dt * 3;
        const d = Math.hypot(p.x - o.x, p.z - o.z);
        if (o.t > 0.5 && (d < 4.5 || o.t > 6) && !p.dead) {
            const v = (dt * (o.t > 6 ? 26 : 13)) / (d || 1);
            o.x += (p.x - o.x) * Math.min(1, v);
            o.z += (p.z - o.z) * Math.min(1, v);
            if (d < 0.8) {
                p.scrap += o.v;
                o.gone = true;
                sfx("pick");
                g.dyn.remove(o.m);
            }
        } else {
            o.vy -= 14 * dt;
            o.x += o.vx * dt;
            o.z += o.vz * dt;
            o.y += o.vy * dt;
        }
        const ground = height(o.x, o.z) + 0.35;
        if (o.y < ground) {
            o.y = ground;
            o.vy = 0;
            o.vx = damp(o.vx, 0, 8, dt);
            o.vz = damp(o.vz, 0, 8, dt);
        }
        o.m.position.set(o.x, o.y, o.z);
    }
    g.drops = g.drops.filter(o => !o.gone);
    for (const o of g.tracers) {
        o.t -= dt;
        if (o.t <= 0) g.dyn.remove(o.m);
    }
    g.tracers = g.tracers.filter(o => o.t > 0);
    for (const o of g.flashes) o.t -= dt;
    g.flashes = g.flashes.filter(o => o.t > 0);
    for (const m of g.tele)
        if (m.visible) {
            m.t += dt;
            m.material.uniforms.uTele.value = m.t / m.dur;
            if (m.t >= m.dur) m.visible = false;
        }
    for (const w of g.walls) {
        w.flash = Math.max(0, w.flash - dt * 6);
        w.mat.uniforms.uFlash.value = w.flash * 0.6;
        w.g.rotation.x = w.flash * -0.05;
    }
    const s = g.slash;
    if (s.visible) {
        s.t += dt;
        const h = p.adur * 0.32,
            t = (s.t - h) / 0.15,
            on = t > 0 && t < 1;
        if (t >= 1 || p.atk <= 0) s.visible = false;
        else {
            s.position.set(p.x, p.y + 1.1, p.z);
            s.rotation.order = "YXZ";
            if (on) {
                if (s.combo === 2) s.rotation.set(0, p.yaw - Math.PI / 2, 1.0 - t * 1.9);
                else {
                    s.rotation.set(
                        -Math.PI / 2 + 0.12,
                        p.yaw + (s.combo ? 0.8 - t * 0.9 : -0.8 + t * 0.9) - 1.15 - Math.PI / 2 + Math.PI / 2 - 0.0,
                        0,
                    );
                    s.rotation.set(-Math.PI / 2, 0, p.yaw - Math.PI / 2 - 1.15 + (s.combo ? -0.6 + t * 1.2 : 0.6 - t * 1.2));
                }
                s.scale.setScalar(1 - Math.abs(t - 0.4) * 0.25);
            } else s.scale.setScalar(0.0001);
        }
    }
    if (rnd() < dt * 9)
        g.fx.add(
            rnd(-0.4, 0.4),
            1.3,
            rnd(-0.4, 0.4),
            rnd(-0.4, 0.4),
            rnd(1.5, 3),
            rnd(-0.4, 0.4),
            0.05,
            rnd(0.8, 1.6),
            C.spark,
            1,
            -0.5,
        );
    if (rnd() < dt * 2.2) g.fx.add(0, 1.9, 0, 0.35, 1.1, 0.15, 0.12, 2.2, C.smoke, 0, -0.25, 0.07);
    g.flame.tick(g.time, 0.45 + (0.65 * g.fireHp) / g.fireMax);
}
