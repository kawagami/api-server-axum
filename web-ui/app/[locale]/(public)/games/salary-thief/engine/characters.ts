// 會從各種地方冒出來的人：老闆、打掃阿姨、外送員。
import { BOSS, INK, RED, SKIN, at, box, c, curve, line, oval, pen } from "./pen";

export type Mood = "calm" | "stare" | "rage";
export type Visitor = "boss" | "clean" | "drink";

/** 老闆的頭；mood：calm 笑笑的、stare 盯著看、rage 爆氣 */
export function bossHead(mood: Mood, t: number) {
    const rage = mood === "rage",
        stare = mood !== "calm";
    oval(-70, 8, 15, 21, BOSS);
    oval(70, 8, 15, 21, BOSS);
    c.beginPath();
    c.moveTo(-60, -34);
    c.bezierCurveTo(-56, -98, 56, -98, 60, -34);
    c.bezierCurveTo(88, 34, 66, 84, 0, 86);
    c.bezierCurveTo(-66, 84, -88, 34, -60, -34);
    c.closePath();
    pen(rage ? "#ee6b4e" : BOSS);
    for (let i = 0; i < 4; i++) curve(-58, -44 + i * 5, -10, -112 + i * 11, 52 - i * 3, -58 + i * 2, 4);
    c.beginPath();
    c.ellipse(26, -62, 13, 6, 0.4, 0, 7);
    c.fillStyle = "#fff9";
    c.fill();
    [-1, 1].forEach((s) => {
        oval(s * 27, -8, 23, stare ? 22 : 17, "#fff", 5);
        oval(s * 27, -6, stare ? 5 : 7, stare ? 5 : 7, INK, 0);
        line(
            rage || stare
                ? [
                      [s * 50, -48],
                      [s * 8, -30],
                  ]
                : [
                      [s * 46, -36],
                      [s * 12, -38],
                  ],
            11,
        );
    });
    line(
        [
            [-4, -10],
            [4, -10],
        ],
        5,
    );
    oval(0, 18, 13, 11, rage ? "#d94f36" : "#e0966c", 5);
    if (rage) {
        c.beginPath();
        c.roundRect(-34, 40, 68, 34, 12);
        pen("#5b1410", 6);
        box(-28, 42, 56, 9, 2, "#fff", 0);
    } else if (stare) curve(-20, 58, 0, 48, 20, 58, 6);
    else curve(-22, 50, 0, 66, 22, 50, 6);
    c.beginPath();
    c.moveTo(0, 28);
    c.quadraticCurveTo(-40, 24, -44, 46);
    c.quadraticCurveTo(-20, 48, 0, 38);
    c.quadraticCurveTo(20, 48, 44, 46);
    c.quadraticCurveTo(40, 24, 0, 28);
    pen(INK, 2);
    if (rage) {
        at(48, -66, Math.sin(t * 30) * 0.08, 1, () => {
            [
                [-12, -4, -4, -12],
                [4, -12, 12, -4],
                [-12, 4, -4, 12],
                [4, 12, 12, 4],
            ].forEach(([x0, y0, x1, y1]) => curve(x0, y0, 0, 0, x1, y1, 5, "#8f1d12"));
        });
    }
}
export function bossBody() {
    c.beginPath();
    c.moveTo(-60, 70);
    c.bezierCurveTo(-120, 90, -128, 240, -112, 330);
    c.lineTo(112, 330);
    c.bezierCurveTo(128, 240, 120, 90, 60, 70);
    c.closePath();
    pen("#6b4a35");
    c.beginPath();
    c.moveTo(-30, 72);
    c.lineTo(0, 230);
    c.lineTo(30, 72);
    c.closePath();
    pen("#fff", 5);
    c.beginPath();
    c.moveTo(-9, 84);
    c.lineTo(9, 84);
    c.lineTo(16, 170);
    c.lineTo(0, 190);
    c.lineTo(-16, 170);
    c.closePath();
    pen(RED, 5);
}
/** 門玻璃上的影子：老闆有三根毛和大肚子，阿姨有髮髻和拖把，外送員有帽子和飲料 */
export function shadow(who: Visitor) {
    c.fillStyle = "#23211fb0";
    c.beginPath();
    c.ellipse(0, 0, 46, 52, 0, 0, 7);
    c.fill();
    if (who === "boss") {
        c.beginPath();
        c.ellipse(0, 190, 98, 140, 0, 0, 7);
        c.fill();
        c.strokeStyle = "#23211fb0";
        c.lineWidth = 5;
        for (let i = -1; i < 2; i++) {
            c.beginPath();
            c.moveTo(i * 12, -48);
            c.quadraticCurveTo(i * 22, -72, i * 22 + 14, -76);
            c.stroke();
        }
    } else {
        c.beginPath();
        c.ellipse(0, 180, 52, 130, 0, 0, 7);
        c.fill();
        if (who === "drink") {
            c.fillRect(-50, -44, 116, 14);
            c.fillRect(-90, 90, 44, 66);
            c.fillRect(-72, 62, 6, 30);
        } else {
            c.beginPath();
            c.arc(0, -62, 22, 0, 7);
            c.fill();
            c.fillRect(-84, -70, 9, 330);
            c.beginPath();
            c.ellipse(-80, -76, 30, 20, 0, 0, 7);
            c.fill();
        }
    }
}
export function helper(drink: boolean) {
    c.beginPath();
    c.roundRect(-52, 48, 104, 280, 34);
    pen(drink ? "#3f8f6b" : "#7aa7d9");
    oval(0, 0, 46, 50, SKIN);
    if (drink) {
        c.beginPath();
        c.arc(0, -14, 48, Math.PI, 0);
        c.closePath();
        pen("#3f8f6b");
        line(
            [
                [-10, -14],
                [-66, -10],
            ],
            12,
        );
        box(-104, 96, 46, 60, 6, "#d9905a");
        line(
            [
                [-80, 96],
                [-74, 66],
            ],
            5,
            RED,
        );
    } else {
        oval(0, -58, 22, 18, "#8d8a86");
        c.beginPath();
        c.arc(0, -8, 47, Math.PI, 0);
        c.closePath();
        pen("#8d8a86");
        line(
            [
                [-80, -60],
                [-80, 320],
            ],
            9,
            "#a9713d",
        );
        for (let i = 0; i < 5; i++) curve(-80, -60, -100 + i * 10, -90, -108 + i * 14, -40, 6, "#8d8a86");
    }
    oval(-16, 2, 5, 6, INK, 0);
    oval(16, 2, 5, 6, INK, 0);
    curve(-14, 20, 0, 34, 14, 20, 5);
}
