// 整個辦公室：牆、百葉窗、門、天花板、主角與桌面。遊戲畫面與結果圖用同一支畫。
import { bossBody, bossHead, helper, shadow, type Visitor } from "./characters";
import { BOSS, BOT, HW, INK, RED, SKIN, TOP, YEL, at, box, c, clamp, curve, ease, line, mix, oval, pen, text } from "./pen";
import { lerp, type Visit } from "./rules";

export interface View {
    /** 動畫用的時間（秒），跟遊戲時間無關 */
    time: number;
    /** 這一局過了幾秒 */
    now: number;
    /** 0 上班的冷色 ～ 1 摸魚的暖色 */
    warm: number;
    event: Visit | null;
    level: number;
    slack: boolean;
    caught: boolean;
    /** 系統設定減少動態效果 */
    calm: boolean;
}
/** 畫面裡的東西上寫的字 */
export interface SceneWords {
    meeting: string;
    cheer: string;
    call: string;
    beef: string;
    moist: string;
}

/** 整個辦公室。v 是畫面狀態，結果圖也用同一支畫 */
export function scene(v: View, w: SceneWords) {
    const t = v.time,
        k = v.warm,
        e = v.event,
        u = e ? v.now - e.t : 0,
        caught = v.caught;
    // 牆：上班是冷灰藍，摸魚是暖黃＋放射光
    c.fillStyle = mix("#a9bcc4", "#ffd873", k);
    c.fillRect(-HW, TOP, HW * 2, BOT - TOP);
    if (k > 0.02) {
        c.save();
        c.globalAlpha = k * 0.5;
        c.fillStyle = "#ffb84d";
        c.translate(0, 560);
        c.rotate(v.calm ? 0 : t * 0.25);
        const R = HW + 1000;
        for (let i = 0; i < 14; i++) {
            c.beginPath();
            c.moveTo(0, 0);
            c.arc(0, 0, R, (i * Math.PI) / 7, (i * Math.PI) / 7 + Math.PI / 14);
            c.fill();
        }
        c.restore();
    }
    c.fillStyle = mix("#d7e0e3", "#fff0c4", k);
    c.fillRect(-HW, TOP, HW * 2, 168 - TOP);
    line([
        [-HW, 168],
        [HW, 168],
    ]);
    for (let x = -600; x <= 600; x += 200)
        if (Math.abs(x) < HW + 80)
            line(
                [
                    [x * 1.25, TOP],
                    [x, 168],
                ],
                3,
                "#23211f55",
            );
    // 寬螢幕兩側的同事座位
    for (const s of [-1, 1])
        for (let x = 520; x < HW + 160; x += 260) {
            box(s * x - 105, 470, 210, 330, 8, mix("#8fa3ad", "#f0b45c", k));
            at(s * x, 440 + Math.sin(t * 3 + x) * 3, 0, 1, () => {
                oval(0, 0, 44, 48, "#d9b28c");
                c.beginPath();
                c.arc(0, -8, 46, Math.PI, 0);
                c.closePath();
                pen("#4a3b32");
            });
            box(s * x - 105, 500, 210, 300, 8, mix("#8fa3ad", "#f0b45c", k));
        }

    // 百葉窗
    box(-340, 232, 232, 206, 6, "#5d7480");
    const peek =
        e?.kind === "blinds"
            ? u < e.tel
                ? 0.18 + 0.1 * Math.sin(t * 40) * (u < 0.3 ? 1 : 0)
                : ease((u - e.tel) * 9) * (1 - ease((v.now - e.danger[0][1]) * 6))
            : 0;
    if (e?.kind === "blinds") {
        c.save();
        c.beginPath();
        c.rect(-337, 235, 226, 200);
        c.clip();
        at(-224, 340, 0, 0.98, () => bossHead(caught ? "rage" : "stare", t));
        c.restore();
    }
    for (let i = 0; i < 9; i++) {
        const y = 246 + i * 21.5,
            d = y - 336,
            open = peek * 34 * Math.exp(-(d * d) / 1500) * (d < 0 ? -1 : 1);
        c.beginPath();
        c.moveTo(-336, y);
        c.quadraticCurveTo(-224, y + open * 2, -112, y);
        c.lineTo(-112, y + 17);
        c.quadraticCurveTo(-224, y + 17 + open * 2, -336, y + 17);
        c.closePath();
        pen(mix("#e4ecee", "#fff6da", k), 3);
    }
    if (peek > 0.1)
        [-1, 1].forEach((s) => {
            oval(-224 + s * 62, 336 - peek * 20, 9, 17, BOSS, 4);
            oval(-224 + s * 62, 340 + peek * 20, 9, 17, BOSS, 4);
        });

    // 門
    const DX = 128,
        DW = 208,
        DY = 250,
        DH = 400;
    let open = 0,
        who: Visitor | null = null,
        sx = 0;
    if (e && ["door", "twice", "helper"].includes(e.kind)) {
        const a = e.tel,
            b = e.kind === "helper" ? a + 0.85 : e.danger[0][1] - e.t;
        who = e.kind === "helper" ? (e.drink ? "drink" : "clean") : "boss";
        sx = lerp(210, 0, clamp((u / a) * 1.15));
        open = u < a ? 0 : ease((u - a) * 11) * (1 - ease((u - b) * 6));
        if (e.kind === "twice" && u > b) {
            const [p, q] = e.danger[1].map((x) => x - e.t);
            open = u < p ? Math.max(open, 0.16) : ease((u - p) * 14 + 0.16) * (1 - ease((u - q) * 6));
        }
    }
    box(DX - 12, DY - 12, DW + 24, DH + 12, 4, mix("#6f818a", "#c98739", k));
    c.save();
    c.beginPath();
    c.rect(DX, DY, DW, DH);
    c.clip();
    c.fillStyle = "#39444a";
    c.fillRect(DX, DY, DW, DH);
    if (who && open > 0.02)
        at(DX + 88 + (1 - open) * 60, DY + 118, 0, 1, () => {
            if (who === "boss") {
                bossBody();
                bossHead(caught ? "rage" : open > 0.5 ? "stare" : "calm", t);
            } else helper(who === "drink");
        });
    const dw = DW * (1 - open * 0.86);
    c.beginPath();
    c.rect(DX + DW - dw, DY, dw, DH);
    pen(mix("#93a5ae", "#e6a550", k));
    if (dw > 90) {
        const gx = DX + DW - dw + dw * 0.14,
            gw = dw * 0.72;
        c.beginPath();
        c.rect(gx, DY + 28, gw, 220);
        pen("#dfeaec", 5);
        c.save();
        c.beginPath();
        c.rect(gx, DY + 28, gw, 220);
        c.clip();
        if (who && open < 0.5) at(gx + gw / 2 + sx, DY + 124, Math.sin(u * 14) * 0.03, 0.86, () => shadow(who));
        c.restore();
        text(w.meeting, gx + gw / 2, DY + 274, 20, { fill: "#23211f99", max: gw });
    }
    oval(DX + DW - dw + 18, DY + 222, 9, 9, YEL, 4);
    c.restore();

    // 天花板
    if (e?.kind === "ceiling") {
        const d = u < e.tel ? 0 : ease((u - e.tel) * 8) * (1 - ease((v.now - e.danger[0][1]) * 6)),
            lift = clamp(u * 4);
        c.save();
        c.translate(30, 0);
        c.beginPath();
        c.moveTo(-110, 168);
        c.lineTo(110, 168);
        c.lineTo(96, 146);
        c.lineTo(-96, 146);
        c.closePath();
        pen("#2c2a28");
        if (u < e.tel) {
            c.fillStyle = "#6d6256";
            for (let i = 0; i < 9; i++) {
                const f = (u * 1.6 + i * 0.37) % 1;
                c.fillRect(-70 + i * 17, 170 + f * 200, 6, 6);
            }
        }
        at(-104, 160, -lift * 0.35 + Math.sin(t * 30) * 0.03, 1, () => box(0, -8, 150, 14, 2, "#d7e0e3"));
        if (d > 0.01) {
            line(
                [
                    [0, 100],
                    [0, 150 + d * 60],
                ],
                8,
                "#8a6b45",
            );
            c.save();
            c.beginPath();
            c.rect(-150, 165, 300, 500);
            c.clip();
            at(0, 85 + d * 190, Math.PI + Math.sin(t * 5) * 0.05, 1, () => {
                bossBody();
                bossHead(caught ? "rage" : "stare", t);
            });
            c.restore();
        }
        c.restore();
    }
    // 從隔板後面升起
    if (e?.kind === "rise") {
        const d = u < e.tel ? ease(u / e.tel) * 0.24 : 0.24 + 0.76 * ease((u - e.tel) * 8);
        at(-215, 690 - d * 178 * (1 - ease((v.now - e.danger[0][1]) * 6)), 0, 1, () => {
            bossBody();
            bossHead(caught ? "rage" : "stare", t);
        });
    }
    // 隔板
    box(-HW - 20, 602, HW * 2 + 40, 240, 0, mix("#7f939d", "#f0a848", k));
    line(
        [
            [-HW, 622],
            [HW, 622],
        ],
        4,
        "#23211f66",
    );
    at(268, 700, 0.06, 1, () => {
        box(-42, -36, 84, 72, 2, "#fff59a", 4);
        text("KPI", 0, -10, 24);
        text(w.cheer, 0, 16, 20, { fill: RED, max: 76 });
    });

    person(v);
    desk(v, w);
}

function person(v: View) {
    const t = v.time,
        lv = v.level,
        slack = v.slack,
        caught = v.caught,
        work = !slack && !caught;
    const bob = work ? Math.sin(t * 34) * 2 : Math.sin(t * (lv === 4 ? 9 : 4)) * 5,
        sleep = slack && lv === 3 && !caught;
    // 身體
    c.beginPath();
    c.moveTo(-46, 676);
    c.bezierCurveTo(-128, 694, -138, 760, -142, 860);
    c.lineTo(142, 860);
    c.bezierCurveTo(138, 760, 128, 694, 46, 676);
    c.closePath();
    pen("#fff");
    box(-24, 640, 48, 54, 10, SKIN);
    c.beginPath();
    c.moveTo(-28, 682);
    c.lineTo(0, 706);
    c.lineTo(28, 682);
    pen(null);
    c.beginPath();
    c.moveTo(-10, 706);
    c.lineTo(10, 706);
    c.lineTo(16, 780);
    c.lineTo(0, 800);
    c.lineTo(-16, 780);
    c.closePath();
    pen("#3b78c4", 5);
    at(sleep ? 26 : 0, 566 + bob + (sleep ? 26 : 0), sleep ? 0.3 : work ? 0.02 * Math.sin(t * 20) : 0.05 * Math.sin(t * 3), 1.12, () => {
        oval(-72, 8, 13, 18, SKIN);
        oval(72, 8, 13, 18, SKIN);
        c.beginPath();
        c.moveTo(-66, -30);
        c.bezierCurveTo(-66, -84, 66, -84, 66, -30);
        c.bezierCurveTo(74, 44, 50, 80, 0, 82);
        c.bezierCurveTo(-50, 80, -74, 44, -66, -30);
        c.closePath();
        const mask = slack && lv === 2;
        pen(mask ? "#fbfdfd" : caught ? "#dfe6ea" : SKIN);
        c.beginPath();
        c.moveTo(-74, -6);
        c.bezierCurveTo(-92, -112, 92, -112, 74, -6);
        c.lineTo(58, -30);
        c.lineTo(34, -18);
        c.lineTo(12, -40);
        c.lineTo(-18, -20);
        c.lineTo(-44, -38);
        c.closePath();
        pen("#3a2c27");
        curve(-8, -84, 4, -116, 26, -108, 7);
        if (mask) {
            oval(-28, 8, 19, 12, SKIN, 3);
            oval(28, 8, 19, 12, SKIN, 3);
            oval(0, 50, 20, 10, SKIN, 3);
            curve(-6, 30, 0, 34, 6, 30, 3);
        }
        if (caught) {
            [-1, 1].forEach((s) => {
                oval(s * 28, 6, 21, 23, "#fff", 5);
                oval(s * 28, 6, 4, 4, INK, 0);
                line(
                    [
                        [s * 14, -32],
                        [s * 42, -28],
                    ],
                    6,
                );
            });
            oval(0, 54, 15, 21, "#5b1410", 5);
            for (let i = 0; i < 3; i++)
                line(
                    [
                        [-54 + i * 9, -10],
                        [-54 + i * 9, 10],
                    ],
                    3,
                    "#4f7f9c",
                );
        } else if (work) {
            [-1, 1].forEach((s) => {
                oval(s * 27, 14, 12, 9, "#fff", 4);
                oval(s * 27 + Math.sin(t * 9) * 4, 18, 5, 5, INK, 0);
                line(
                    [
                        [s * 44, -12],
                        [s * 14, -2],
                    ],
                    7,
                );
            });
            line(
                [
                    [-14, 50],
                    [14, 50],
                ],
                6,
            );
            at(60, -14 + ((t * 40) % 26), 0, 1, () => {
                c.beginPath();
                c.moveTo(0, -10);
                c.quadraticCurveTo(10, 6, 0, 8);
                c.quadraticCurveTo(-10, 6, 0, -10);
                pen("#8fd3f0", 3);
            });
        } else if (lv === 0) {
            [-1, 1].forEach((s) => oval(s * 26 + 4, 12, 7, 10, INK, 0));
            curve(-18, 40, 4, 66, 26, 38, 6, INK, "#8f2d22");
            oval(-44, 34, 11, 7, "#f39c86", 0);
            oval(48, 34, 11, 7, "#f39c86", 0);
        } else if (lv === 1) {
            [-1, 1].forEach((s) => curve(s * 28 - 13, 12, s * 28, -4, s * 28 + 13, 12, 6));
            oval(-38, 44, 20, 17, "#f9b99a", 4);
            oval(38, 44, 20, 17, "#f9b99a", 4);
            for (let i = 0; i < 4; i++) curve(-9 + i * 6, 48, -14 + i * 8 + Math.sin(t * 16 + i) * 4, 84, -9 + i * 6, 118, 5, "#e9b949");
        } else if (lv === 2) {
            [-1, 1].forEach((s) => oval(s * 28, 8, 17, 15, "#8cc56b", 4));
            [-1, 1].forEach((s) => oval(s * 28, 8, 9, 8, "#cbe8a9", 0));
            curve(-10, 50, 0, 56, 10, 50, 4);
        } else if (lv === 3) {
            [-1, 1].forEach((s) => curve(s * 28 - 14, 10, s * 28, 22, s * 28 + 14, 10, 6));
            oval(0, 50, 11, 9 + Math.sin(t * 4) * 4, "#8f2d22", 5);
            const b = 14 + Math.sin(t * 4) * 9;
            oval(18 + b * 0.7, 32, b, b, "#bfe8f7aa", 4);
        } else {
            [-1, 1].forEach((s) => {
                c.save();
                c.translate(s * 28, 8);
                c.scale(0.9 + Math.sin(t * 12) * 0.1, 0.9 + Math.sin(t * 12) * 0.1);
                c.beginPath();
                for (let i = 0; i < 10; i++) {
                    const r = i % 2 ? 8 : 19,
                        a = (i * Math.PI) / 5 - Math.PI / 2;
                    c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
                }
                c.closePath();
                pen(YEL, 4);
                c.restore();
            });
            c.beginPath();
            c.arc(0, 38, 28, 0, Math.PI);
            c.closePath();
            pen("#8f2d22", 6);
            box(-74, -46, 148, 20, 4, "#fff", 5);
            oval(0, -36, 9, 9, RED, 0);
        }
    });
    if (sleep)
        for (let i = 0; i < 3; i++) {
            const f = (t * 0.5 + i / 3) % 1;
            c.globalAlpha = 1 - f;
            text("Z", 120 + f * 70, 520 - f * 150, 34 + f * 40, { fill: "#fff", edge: 8 });
            c.globalAlpha = 1;
        }
}

function desk(v: View, w: SceneWords) {
    const t = v.time,
        lv = v.level,
        slack = v.slack,
        caught = v.caught,
        e = v.event,
        k = v.warm,
        u = e ? v.now - e.t : 0,
        on = slack || caught;
    // 桌面
    c.beginPath();
    c.rect(-HW - 20, 826, HW * 2 + 40, BOT - 826 + 20);
    pen(mix("#9c7a5b", "#c98a4b", k), 7);
    line(
        [
            [-HW, 856],
            [HW, 856],
        ],
        4,
        "#23211f55",
    );
    // 左邊螢幕：平常是報表，摸魚是貓片，視訊時是老闆
    const call = e?.kind === "call";
    box(-262, 800, 44, 40, 2, "#4a5257");
    box(-336, 660, 190, 148, 10, "#33393d");
    c.save();
    c.beginPath();
    c.rect(-324, 672, 166, 122);
    c.clip();
    if (call) {
        const live = u >= e.tel;
        c.fillStyle = live ? "#5b7f94" : "#17344a";
        c.fillRect(-324, 672, 166, 122);
        if (live) at(-241, 736, 0, 0.72, () => bossHead(caught ? "rage" : "stare", t));
        else {
            text(w.call, -241, 700, 27, { fill: "#fff", max: 150 });
            text(String(Math.max(1, Math.ceil(((e.tel - u) / e.tel) * 3))), -241, 752, 62, { fill: YEL, edge: 8 });
        }
    } else if (on) {
        c.fillStyle = "#ffb3c7";
        c.fillRect(-324, 672, 166, 122);
        at(-241, 748 + Math.abs(Math.sin(t * 7)) * -14, Math.sin(t * 7) * 0.15, 1, () => {
            c.beginPath();
            c.moveTo(-32, -6);
            c.lineTo(-30, -40);
            c.lineTo(-10, -24);
            c.lineTo(10, -24);
            c.lineTo(30, -40);
            c.lineTo(32, -6);
            c.bezierCurveTo(34, 34, -34, 34, -32, -6);
            pen("#fff", 5);
            oval(-13, -2, 4, 6, INK, 0);
            oval(13, -2, 4, 6, INK, 0);
            curve(-7, 10, 0, 16, 7, 10, 4);
        });
    } else {
        c.fillStyle = "#fff";
        c.fillRect(-324, 672, 166, 122);
        c.fillStyle = "#2e8b57";
        c.fillRect(-324, 672, 166, 18);
        [44, 70, 52, 88, 62, 96].forEach((h, i) => {
            c.fillStyle = i % 2 ? "#6aa9d8" : "#e79a58";
            c.fillRect(-312 + i * 25, 794 - h * (0.9 + 0.1 * Math.sin(t * 5 + i)), 17, h);
        });
    }
    c.restore();
    if (call && u >= e.tel) oval(-241, 666, 5, 5, "#ff3b30", 0);
    // 筆電背面
    if (!(on && lv === 4)) {
        at(0, 880, 0, 1, () => {
            c.beginPath();
            c.moveTo(-128, 0);
            c.lineTo(-116, -118);
            c.lineTo(116, -118);
            c.lineTo(128, 0);
            c.closePath();
            pen("#c3cbd0");
            oval(0, -58, 15, 15, "#eef2f4", 4);
            box(-140, -4, 280, 16, 6, "#99a4aa");
        });
    }
    // 手和道具
    const hand = (x: number, y: number) => oval(x, y, 23, 20, SKIN, 6);
    if (!on) {
        hand(-84 + Math.sin(t * 40) * 9, 886 + Math.cos(t * 46) * 7);
        hand(84 + Math.cos(t * 43) * 9, 886 + Math.sin(t * 38) * 7);
        at(236, 868, 0, 1, () => {
            for (let i = 0; i < 5; i++) box(-62 + (i % 2) * 5, -i * 13, 122, 14, 2, i % 2 ? "#fff" : "#f1ead8", 4);
        });
    } else if (lv === 0) {
        hand(-90, 884);
        at(146, 766 + Math.sin(t * 5) * 4, 0.16, 1, () => {
            box(-35, -62, 70, 124, 11, "#2f3438");
            box(-28, -52, 56, 100, 4, "#7fe0ff", 0);
            const y = (t * 90) % 50;
            c.save();
            c.beginPath();
            c.rect(-28, -52, 56, 100);
            c.clip();
            for (let i = -1; i < 3; i++) box(-22, -48 + i * 50 + 50 - y, 44, 38, 4, i % 2 ? "#fff" : "#ff9db5", 0);
            c.restore();
            oval(30, 34, 15, 20, SKIN, 5);
        });
    } else if (lv === 1) {
        at(0, 806, 0, 1, () => {
            c.beginPath();
            c.moveTo(-66, -44);
            c.lineTo(66, -44);
            c.lineTo(48, 64);
            c.lineTo(-48, 64);
            c.closePath();
            pen(RED);
            box(-72, -56, 144, 18, 8, "#fff");
            text(w.beef, 0, 8, 46, { fill: YEL, edge: 7, max: 90 });
        });
        hand(-66, 818);
        hand(70, 776);
        line(
            [
                [74, 780],
                [2, 700],
            ],
            7,
            "#b0793f",
        );
        line(
            [
                [84, 774],
                [14, 694],
            ],
            7,
            "#b0793f",
        );
        steam(0, 740, t);
    } else if (lv === 2) {
        hand(-96, 880);
        hand(96, 880);
        at(214, 846, 0, 1, () => {
            box(-36, -66, 72, 92, 12, "#b7e3d2");
            box(-26, -86, 52, 22, 5, "#fff");
            text(w.moist, 0, -20, 24, { max: 64 });
        });
        [0, 1, 2].forEach((i) => {
            const f = (t * 0.7 + i / 3) % 1;
            c.globalAlpha = 1 - f;
            text("✦", -130 + i * 130, 560 - f * 90, 38, { fill: "#fff", edge: 6 });
            c.globalAlpha = 1;
        });
    } else if (lv === 3) {
        at(36, 812, 0.08, 1, () => {
            c.beginPath();
            c.moveTo(-130, -26);
            c.quadraticCurveTo(0, -48, 130, -26);
            c.quadraticCurveTo(150, 10, 130, 46);
            c.quadraticCurveTo(0, 62, -130, 46);
            c.quadraticCurveTo(-150, 10, -130, -26);
            pen("#9cc7f2");
        });
        hand(-70, 828);
        hand(150, 836);
    } else {
        steam(-60, 700, t);
        steam(60, 690, t + 1);
        at(0, 826, 0, 1, () => {
            box(-70, 58, 140, 30, 6, "#4a5257");
            c.beginPath();
            c.moveTo(-138, -22);
            c.lineTo(138, -22);
            c.quadraticCurveTo(128, 64, 70, 64);
            c.lineTo(-70, 64);
            c.quadraticCurveTo(-128, 64, -138, -22);
            pen("#8d979c");
            oval(0, -22, 138, 34, "#d8512f");
            ["#fff", "#8cc56b", "#f7a08c", "#ffe08a"].forEach((col, i) =>
                oval(-78 + i * 48, -26 + Math.sin(t * 9 + i * 2) * 5, 22, 13, col, 4),
            );
        });
        hand(-150, 812);
        at(150, 770 + Math.sin(t * 9) * 12, 0, 1, () => {
            line(
                [
                    [0, 0],
                    [-62, 34],
                ],
                7,
                "#b0793f",
            );
            line(
                [
                    [8, 6],
                    [-52, 44],
                ],
                7,
                "#b0793f",
            );
            hand(6, 4);
        });
        at(262, 868, 0, 1, () => {
            oval(0, 0, 70, 22, "#fff");
            for (let i = 0; i < 4; i++) oval(-36 + i * 24, -8, 20, 9, "#ef7d74", 4, 0.3);
        });
    }
}
function steam(x: number, y: number, t: number) {
    for (let i = 0; i < 3; i++) {
        const f = (t * 0.6 + i / 3) % 1;
        c.globalAlpha = (1 - f) * 0.75;
        oval(x + Math.sin(f * 7 + i) * 18, y - f * 130, 16 + f * 26, 14 + f * 20, "#fff", 0);
    }
    c.globalAlpha = 1;
}
