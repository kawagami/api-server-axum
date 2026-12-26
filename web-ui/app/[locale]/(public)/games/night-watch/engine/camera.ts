// 鏡頭與光源；每幀算完規則後呼叫一次
import * as THREE from "three";
import type { Game } from "./game";
import { height } from "./models";
import { clamp, damp, lerp } from "./util";

export function view(g: Game, dt: number) {
    const c = g.gfx.cam,
        p = g.pl,
        k = g.cam,
        t = g.time;
    g.world.tick(t);
    g.fx.draw();
    g.gfx.setNight(g.nightK);
    const L = (...a: Parameters<typeof g.gfx.light>) => g.gfx.light(...a),
        fl = 0.9 + Math.sin(Math.floor(t * 9) * 5.7) * 0.1;
    L(0, 1.7, 0, 17, (0.5 + 0.85 * g.nightK) * fl * (0.35 + (0.65 * g.fireHp) / g.fireMax));
    if (g.phase !== "title") L(p.x, p.y + 1.2, p.z, 7.5, 0.5 * g.nightK, [1, 0.8, 0.5]);
    for (const f of g.fires) L(f.x, 1.2, f.z, f.r * 4, 1.1 * fl * Math.min(1, f.t));
    for (const f of g.flashes) L(f.x, f.y, f.z, 13, 1.6, [1, 0.9, 0.6]);
    for (const e of g.en)
        if (!e.dead) {
            if (e.torch) L(e.x + Math.cos(e.yaw) * 0.4, e.y + 2.1, e.z - Math.sin(e.yaw) * 0.4, 7, 0.85 * fl);
            if (e.k === "boss") L(e.x + Math.sin(e.yaw) * 1.8, e.y + 3.2, e.z + Math.cos(e.yaw) * 1.8, 10, 1.1 * fl, [1, 0.5, 0.2]);
        }
    for (const o of g.proj) if (o.kind !== "bolt") L(o.x, o.y, o.z, 5, 0.8);
    if (g.phase === "title") {
        const a = t * 0.07 + 2.4;
        c.position.set(Math.sin(a) * 15.5, 4.2, Math.cos(a) * 15.5);
        c.lookAt(0, 2.4, 0);
        c.fov = 58;
        c.updateProjectionMatrix();
        g.gfx.render({ x: 0, z: 0 }, t);
        return;
    }
    const A = p.aim,
        dist = lerp(k.dist, 3.1, A),
        side = lerp(0.55, 0.95, A),
        pit = clamp(k.pitch - k.kick, -0.75, 1.15),
        cp = Math.cos(pit),
        f = new THREE.Vector3(Math.sin(k.yaw) * cp, -Math.sin(pit), Math.cos(k.yaw) * cp),
        rx = -Math.cos(k.yaw),
        rz = Math.sin(k.yaw),
        by = height(p.x, p.z) + (p.y - height(p.x, p.z)) * 0.35,
        base = new THREE.Vector3(p.x + rx * side, by + lerp(1.95, 1.72, A), p.z + rz * side);
    let D = dist;
    for (const o of g.obs) {
        if (o.h < 1.2) continue;
        for (let q = 0.6; q < D; q += 0.25) {
            const x = base.x - f.x * q,
                z = base.z - f.z * q,
                y = base.y - f.y * q;
            if (Math.hypot(x - o.x, z - o.z) < o.r + 0.25 && y < height(o.x, o.z) + o.h + 0.4) {
                D = q;
                break;
            }
        }
    }
    k.D = D < (k.D ?? D) ? D : damp(k.D ?? D, D, 5, dt);
    if (A > 0.01) k.D = Math.min(k.D, dist);
    c.position.copy(base).addScaledVector(f, -k.D);
    c.position.y = Math.max(c.position.y, height(c.position.x, c.position.z) + 0.35);
    const sh = k.shake ** 2 * 0.35;
    c.position.x += Math.sin(t * 71) * sh;
    c.position.y += Math.sin(t * 83 + 1) * sh;
    c.lookAt(c.position.clone().add(f));
    c.rotateZ(Math.sin(t * 61) * sh * 0.12);
    const run = clamp(Math.hypot(p.vx, p.vz) / 11, 0, 1);
    c.fov = lerp(64 + run * 5, 46, A);
    c.updateProjectionMatrix();
    const u = g.gfx.post.uniforms;
    u.uHurt.value = g.hurt;
    u.uLow.value = p.hp > 0 && p.hp / p.max < 0.3 ? 0.55 : 0;
    g.gfx.render(p, t);
}
