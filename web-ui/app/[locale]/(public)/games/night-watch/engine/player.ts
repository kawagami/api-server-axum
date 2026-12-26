// 玩家：移動、攻擊、修牆與動作
import * as THREE from "three";
import type { Game } from "./game";
import * as M from "./models";
import { height, WALL_R } from "./models";
import { sfx } from "./audio";
import type { Enemy } from "./types";
import { adiff, C, clamp, damp, easeRotation } from "./util";

export function stepPlayer(g: Game, dt: number) {
    const p = g.pl,
        k = g.keys,
        c = g.cam,
        m = g.plm;
    if (p.dead) {
        p.dead += dt;
        m.inner.rotation.x = -Math.min(1.5, p.dead * 3.2);
        m.inner.position.y = Math.min(0.15, p.dead * 0.3);
        return;
    }
    const busy = g.phase === "cards" || g.phase === "over";
    let f = busy ? 0 : (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0),
        s = busy ? 0 : (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
    const fl = Math.hypot(f, s) || 1;
    f /= fl;
    s /= fl;
    const sy = Math.sin(c.yaw),
        cy = Math.cos(c.yaw);
    let mx = sy * f - cy * s,
        mz = cy * f + sy * s;
    const moving = f || s;
    for (const q of ["rollCd", "cd", "hitT", "throwT"] as const) p[q] = Math.max(0, p[q] - dt);
    p.aim = damp(p.aim, k.aim && !busy && p.roll <= 0 ? 1 : 0, 16, dt);
    const aiming = k.aim && !busy;
    if (p.reload > 0) {
        p.reload -= dt;
        if (p.reload <= 0) {
            const n = Math.min(p.mag - p.ammo, p.res);
            p.ammo += n;
            p.res -= n;
        }
    }
    if (k.KeyR && p.ammo < p.mag && p.reload <= 0) reload(g);
    if (k.Space && p.rollCd <= 0 && !busy) {
        k.Space = false;
        p.roll = 0.42;
        p.rollCd = 0.75;
        p.atk = 0;
        const a = moving ? Math.atan2(mx, mz) : p.yaw;
        p.ra = a;
        p.yaw = a;
        sfx("roll");
        g.fx.burst(6, p.x, p.y + 0.15, p.z, 2, 0.16, 0.5, C.dust, 0, 1);
    }
    let sp = aiming ? 2.9 : 5.6;
    if (p.atk > 0) sp *= 0.35;
    if (p.work > 0) sp *= 0.2;
    if (p.roll > 0) {
        p.roll -= dt;
        const v = 11.5 * (0.35 + (p.roll / 0.42) * 0.75);
        p.vx = Math.sin(p.ra) * v;
        p.vz = Math.cos(p.ra) * v;
    } else {
        p.vx = damp(p.vx, mx * sp, 13, dt);
        p.vz = damp(p.vz, mz * sp, 13, dt);
    }
    // 攻擊
    p.comboT -= dt;
    if (k.fire && !busy && p.roll <= 0) {
        if (aiming) {
            if (p.cd <= 0 && p.reload <= 0) {
                if (p.ammo > 0) shoot(g);
                else reload(g);
            }
        } else if (p.atk <= 0) swing(g);
        else if (p.atk < 0.2) p.queued = true;
    }
    if (p.atk > 0) {
        const was = p.atk;
        p.atk -= dt;
        const hitAt = p.adur * 0.55;
        if (was > hitAt && p.atk <= hitAt) meleeHit(g);
        if (p.atk <= 0) {
            p.comboT = 0.45;
            if (p.queued && !aiming) {
                p.queued = false;
                swing(g);
            }
        }
    }
    if (k.KeyQ && !busy) {
        k.KeyQ = false;
        throwBomb(g);
    }
    // 位移與翻牆
    const r0 = Math.hypot(p.x, p.z);
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    g.collide(p, 0.38);
    const r1 = Math.hypot(p.x, p.z),
        w = g.walls[g.seg(p.x, p.z)];
    if (w.hp > 0 && Math.abs(r1 - WALL_R) < 0.9 && p.hop <= 0 && Math.abs(r1 - r0) > 0.4 * dt) p.hop = 0.5;
    if (p.hop > 0) {
        p.hop -= dt;
        if (Math.abs(r1 - WALL_R) < 0.45 && w.hp > 0) p.hop = Math.max(p.hop, 0.24);
    }
    p.y = height(p.x, p.z) + (p.hop > 0 ? Math.sin(clamp(p.hop / 0.5, 0, 1) * Math.PI) * 1.75 : 0);
    if (aiming) p.yaw += adiff(c.yaw, p.yaw) * Math.min(1, dt * 18);
    else if (moving && p.atk <= 0 && p.roll <= 0) p.yaw += adiff(Math.atan2(mx, mz), p.yaw) * Math.min(1, dt * 13);
    interact(g, dt, busy);
    animPlayer(g, dt);
}

export function reload(g: Game) {
    const p = g.pl;
    if (p.reload > 0) return;
    if (p.res <= 0) {
        if (p.ammo <= 0) {
            sfx("dry", 0.4);
            g.tipOnce(`ammo${g.night}`, "ammoOut");
        }
        return;
    }
    p.reload = 1.5 / g.mod.quick;
    sfx("reload");
}

function swing(g: Game) {
    const p = g.pl;
    p.combo = p.comboT > 0 ? (p.combo + 1) % 3 : 0;
    p.adur = p.atk = p.combo === 2 ? 0.52 : 0.36;
    p.queued = false;
    let best: Enemy | null = null,
        bd = 4.2;
    for (const e of g.en) {
        if (e.dead) continue;
        const d = Math.hypot(e.x - p.x, e.z - p.z) - e.t.r,
            a = Math.abs(adiff(Math.atan2(e.x - p.x, e.z - p.z), g.cam.yaw));
        if (d < bd && a < 1.5) {
            bd = d;
            best = e;
        }
    }
    p.yaw = best ? Math.atan2(best.x - p.x, best.z - p.z) : g.cam.yaw;
    const lunge = best ? clamp(bd * 3.2, 0, 7) : 3;
    p.vx += Math.sin(p.yaw) * lunge;
    p.vz += Math.cos(p.yaw) * lunge;
    sfx("swing");
    const s = g.slash;
    s.visible = true;
    s.t = 0;
    s.combo = p.combo;
}

function meleeHit(g: Game) {
    const p = g.pl,
        big = p.combo === 2;
    let n = 0;
    for (const e of g.en) {
        if (e.dead) continue;
        const dx = e.x - p.x,
            dz = e.z - p.z,
            d = Math.hypot(dx, dz);
        if (d - e.t.r > (big ? 2.7 : 2.35) || Math.abs(adiff(Math.atan2(dx, dz), p.yaw)) > (big ? 1.5 : 1.15)) continue;
        n++;
        g.hit(e, (big ? 44 : 24) * g.mod.axe, dx / d, dz / d, big ? 10 : 2.5, big);
    }
    if (n) {
        sfx(big ? "crit" : "hit");
        g.stop = big ? 0.075 : 0.04;
        g.shake(big ? 0.25 : 0.12);
        g.marks = 1;
    }
}

function ray(g: Game) {
    const c = g.gfx.cam,
        d = new THREE.Vector3();
    c.getWorldDirection(d);
    return [c.position.clone(), d] as const;
}

function shoot(g: Game) {
    const p = g.pl,
        [o, d] = ray(g);
    p.ammo--;
    p.cd = 0.5 / g.mod.quick;
    g.shots++;
    sfx("shot");
    g.shake(0.16);
    g.cam.kick = 0.045;
    let best = 70,
        he: Enemy | null = null,
        crit = false;
    const skip = (p.x - o.x) * d.x + (p.y + 1.4 - o.y) * d.y + (p.z - o.z) * d.z;
    const sphere = (x: number, y: number, z: number, r: number) => {
        const ox = x - o.x,
            oy = y - o.y,
            oz = z - o.z,
            t = ox * d.x + oy * d.y + oz * d.z;
        if (t < skip) return -1;
        const q = ox * ox + oy * oy + oz * oz - t * t;
        return q < r * r ? t - Math.sqrt(r * r - q) : -1;
    };
    for (const e of g.en) {
        if (e.dead) continue;
        const h = e.t.h,
            boss = e.k === "boss",
            wolf = e.k === "wolf";
        let t;
        if (boss) {
            const fx = Math.sin(e.yaw),
                fz = Math.cos(e.yaw);
            t = sphere(e.x + fx * 1.0, e.y + 3.25, e.z + fz * 1.0, 0.75);
        } else if (wolf) t = sphere(e.x + Math.sin(e.yaw) * 0.6, e.y + 0.8, e.z + Math.cos(e.yaw) * 0.6, 0.28);
        else t = sphere(e.x, e.y + h * 0.92, e.z, h * 0.13);
        if (t > 0 && t < best) {
            best = t;
            he = e;
            crit = true;
        }
        const n = 4;
        for (let i = 0; i < n; i++) {
            t = sphere(e.x, e.y + h * (0.15 + 0.2 * i), e.z, e.t.r * (wolf ? 1.15 : 0.95));
            if (t > 0 && t < best - (he === e && crit ? 0.8 : 0)) {
                best = t;
                he = e;
                crit = false;
            }
        }
    }
    for (const ob of g.obs) {
        for (let y = 0.4; y < ob.h; y += 0.8) {
            const t = sphere(ob.x, height(ob.x, ob.z) + y, ob.z, ob.r * 0.9);
            if (t > 0 && t < best) {
                best = t;
                he = null;
            }
        }
    }
    const floor = d.y < 0 ? o.y / -d.y : 99;
    if (!he && floor < best) best = floor;
    const e = o.clone().addScaledVector(d, best),
        mz = muzzle(g);
    tracer(g, mz, e, 0.07);
    g.flashes.push({ x: mz.x, y: mz.y, z: mz.z, t: 0.07 });
    g.fx.burst(5, mz.x, mz.y, mz.z, 2, 0.12, 0.2, C.spark, 1, 0);
    if (he) {
        g.hits++;
        g.marks = crit ? 2 : 1;
        const l = Math.hypot(d.x, d.z) || 1;
        g.hit(he, crit ? (he.t.heavy ? 62 : 84) : 34, d.x / l, d.z / l, 6, crit);
        if (g.mod.burn && !he.dead) he.burn = 3;
        sfx(crit ? "crit" : "hit");
    } else g.fx.burst(6, e.x, Math.max(0.1, e.y), e.z, 2.5, 0.1, 0.5, C.dust);
    if (p.ammo <= 0) reload(g);
}

function muzzle(g: Game) {
    const p = g.pl,
        s = Math.sin(p.yaw),
        c = Math.cos(p.yaw);
    return new THREE.Vector3(p.x + s * 1.25 - c * 0.2, p.y + 1.45, p.z + c * 1.25 + s * 0.2);
}

function tracer(g: Game, a: THREE.Vector3, b: THREE.Vector3, t: number) {
    const m = new THREE.Mesh(g.trGeo, g.trMat);
    m.layers.set(1);
    m.position.copy(a);
    m.lookAt(b);
    m.scale.z = a.distanceTo(b);
    g.dyn.add(m);
    g.tracers.push({ m, t });
}

function throwBomb(g: Game) {
    const p = g.pl;
    if (p.bombs <= 0 || p.throwT > 0) {
        sfx("dry");
        return;
    }
    p.bombs--;
    p.throwT = 0.45;
    const c = g.cam;
    p.yaw = c.yaw;
    const v = 13.5,
        up = 5.2 - c.pitch * 9;
    g.launch(M.makeBottle(), p.x, p.y + 1.6, p.z, Math.sin(c.yaw) * v, up, Math.cos(c.yaw) * v, "bomb");
    sfx("swing");
}

function interact(g: Game, dt: number, busy: boolean) {
    const p = g.pl,
        k = g.keys;
    g.prompt = null;
    p.work = Math.max(0, p.work - dt);
    if (busy) return;
    const r = Math.hypot(p.x, p.z);
    for (const s of g.spots)
        if (!s.t && Math.hypot(s.x - p.x, s.z - p.z) < 1.9) {
            g.prompt = { key: p.scrap >= 30 ? "build" : "buildShort", n: p.scrap };
            if (k.KeyE && p.scrap >= 30) {
                k.KeyE = false;
                p.scrap -= 30;
                s.t = M.makeTurret();
                s.t.root.position.copy(s.mark.position);
                s.mark.visible = false;
                g.dyn.add(s.t.root);
                sfx("build");
                g.fx.burst(16, s.x, 0.6, s.z, 4, 0.15, 0.7, C.dust);
            }
            return;
        }
    const w = g.walls[g.seg(p.x, p.z)];
    if (Math.abs(r - WALL_R) < 2.6 && w.hp < w.max - 0.5) {
        if (p.scrap <= 0) {
            g.prompt = { key: "repairShort", n: 0 };
            return;
        }
        g.prompt = { key: "repair", n: Math.round((w.hp / w.max) * 100) };
        if (k.KeyE && p.atk <= 0 && p.roll <= 0) {
            p.work = 0.2;
            p.yaw = w.a;
            w.hp = Math.min(w.max, w.hp + dt * 55);
            g.repairT += dt;
            if (g.repairT > 0.24) {
                g.repairT = 0;
                p.scrap--;
                sfx("hammer");
                w.show();
                g.fx.burst(2, Math.sin(w.a) * WALL_R, 1, Math.cos(w.a) * WALL_R, 2, 0.08, 0.4, C.spark, 1);
            }
        }
    }
}

function animPlayer(g: Game, dt: number) {
    const p = g.pl,
        m = g.plm,
        v = Math.hypot(p.vx, p.vz),
        run = clamp(v / 5.6, 0, 1);
    p.walk += v * dt * 2.15;
    const s = Math.sin(p.walk),
        c = Math.cos(p.walk),
        A = p.aim,
        q = easeRotation(dt, 24);
    m.root.position.set(p.x, p.y, p.z);
    m.root.rotation.y = p.yaw;
    m.rifle.visible = p.aim > 0.4 || p.reload > 0;
    m.axe.visible = !m.rifle.visible;
    m.back.visible = !m.rifle.visible;
    m.inner.position.y = Math.abs(c) * 0.07 * run;
    if (p.roll > 0) {
        const t = 1 - p.roll / 0.42;
        m.inner.rotation.x = t * Math.PI * 2;
        m.inner.position.y = Math.sin(t * Math.PI) * 0.3 + (1 - Math.cos(t * Math.PI * 2)) * 0.42;
    } else m.inner.rotation.x = 0;
    q(m.legR, s * 0.85 * run);
    q(m.legL, -s * 0.85 * run);
    q(m.shinR, clamp(c, 0, 1) * 1.1 * run);
    q(m.shinL, clamp(-c, 0, 1) * 1.1 * run);
    let bx = 0.14 * run,
        by = 0;
    if (p.atk > 0) {
        const t = 1 - p.atk / p.adur,
            sw = t < 0.35 ? -t / 0.35 : -1 + 2.6 * Math.min(1, (t - 0.35) / 0.25),
            d = p.combo === 1 ? -1 : 1;
        if (p.combo === 2) {
            q(m.armR, -2.9 + (sw + 1) * 0.95, 0, 0);
            q(m.armL, -2.8 + (sw + 1) * 0.9, 0, 0);
            bx = 0.1 + sw * 0.32;
        } else {
            q(m.armR, -1.5, d * sw * 1.1, 0);
            q(m.armL, -0.5, 0, 0.5);
            by = d * sw * 0.75;
            bx = 0.18;
        }
        q(m.foreR, -0.15);
        q(m.foreL, -0.5);
    } else if (p.throwT > 0.05) {
        const t = 1 - p.throwT / 0.45;
        q(m.armR, -3 + t * 3.2);
        q(m.foreR, -0.6 + t * 0.5);
        q(m.armL, -1.1);
        by = 0.5 - t;
    } else if (A > 0.4) {
        const L = -g.cam.pitch * 0.9;
        q(m.armR, -1.5 - L * 0.0 + g.cam.pitch * 0.9 - g.cam.kick * 6, 0.12, 0);
        q(m.foreR, -0.05);
        q(m.armL, -1.35 + g.cam.pitch * 0.9, -0.62, 0);
        q(m.foreL, -0.35);
        by = 0;
        bx = 0.05;
        if (p.reload > 0) {
            q(m.armR, -0.9, -0.4);
            q(m.armL, -1.0 + Math.sin(g.time * 14) * 0.18, -0.7);
        }
    } else if (p.work > 0) {
        q(m.armR, -1.7 + Math.sin(g.time * 24) * 0.7);
        q(m.foreR, -0.5);
        q(m.armL, -1.2);
    } else {
        q(m.armR, -s * 0.8 * run - 0.15, 0, -0.1);
        q(m.armL, s * 0.8 * run - 0.05, 0, 0.1);
        q(m.foreR, -0.35 - run * 0.7);
        q(m.foreL, -0.25 - run * 0.8);
    }
    q(m.body, bx + (p.hitT > 0.35 ? -0.35 : 0), by + s * 0.1 * run);
    q(m.head, A * g.cam.pitch * 0.7 - bx * 0.6, -by * 0.7);
    m.mat.uniforms.uFlash.value = p.hitT > 0.42 ? 0.8 : 0;
    const a = new THREE.Vector3();
    m.body.localToWorld(a.set(0.16, 0.62, -0.42));
    const back = new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    let prev = a;
    m.scarfP.forEach((q, i) => {
        q.y -= dt * 3.6;
        q.addScaledVector(back, dt * 0.8);
        q.x += Math.sin(g.time * 5 + i) * dt * 0.5;
        q.y += Math.cos(g.time * 7 + i * 0.9) * dt * (0.4 + run * 1.4);
        const d = q.clone().sub(prev),
            l = d.length() || 1;
        q.copy(prev).addScaledVector(d, Math.min(1, 0.17 / l));
        const o = m.scarf[i];
        o.position.copy(prev).lerp(q, 0.5);
        o.lookAt(q);
        prev = q;
    });
}
