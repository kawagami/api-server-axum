// 疊在辦公室上面的字：金額、時鐘、倍率、提示與老闆的台詞。
import { BOT, CREAM, HW, INK, RED, TOP, YEL, at, box, c, clamp, ease, text } from "./pen";
import { DAY, HEAT, LEVELS, type BossKind, type Game, type Outcome } from "./rules";
import type { SceneWords } from "./scene";

/** 畫在畫布上的所有文字，由 ui/words.ts 依語系準備 */
export interface GameWords {
    font: string;
    speechLang: string;
    scene: SceneWords;
    levels: { name: string; up: string; dead: string[] }[];
    bosses: Record<BossKind, { by: string; say: string }>;
    titles: string[];
    hold: string;
    holdKey: string;
    letGo: string;
    offWork: string;
    closeCall: string;
    winSay: string;
    resume: (times: number) => string;
    money: (n: number) => string;
    card: {
        head: string;
        /** 死因或全身而退 */
        fate: (o: Outcome) => string;
        detail: (o: Outcome) => string;
        name: string;
        site: string;
    };
}
export interface Pop { text: string; size: number; color: string; age: number }
export const POP_LIFE = 1.1;

const WHITE = "#fff";

/** calm：減少動態效果時外框不閃 */
export function drawAlarm(time: number, calm: boolean) {
    c.strokeStyle = RED;
    c.lineWidth = 26;
    // 閃爍壓在每秒 3 次以下，避免誘發光敏感
    c.globalAlpha = calm ? 0.7 : 0.6 + 0.25 * Math.sin(time * 15);
    c.strokeRect(-HW, TOP, HW * 2, BOT - TOP);
    c.globalAlpha = 1;
}

export function drawPlay(g: Game, w: GameWords, time: number, teach: boolean) {
    // 直式手機上方有空間，往下讓出離開與聲音按鈕的位置
    const y = TOP + Math.min(-TOP, 90);
    text(w.money(g.score), 0, y + 62, 82, { fill: g.held ? YEL : WHITE, edge: 14 });
    const minutes = 540 + Math.floor((g.t / DAY) * 540);
    const clock = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
    text(clock, -300, y + 92, 28, { fill: WHITE, edge: 7, align: "left" });
    text(w.offWork, 300, y + 92, 28, { fill: WHITE, edge: 7, align: "right", max: 130 });
    box(-300, y + 118, 600, 26, 13, WHITE, 5);
    c.save();
    c.beginPath();
    c.roundRect(-297, y + 121, 594, 20, 10);
    c.clip();
    c.fillStyle = RED;
    c.fillRect(-297, y + 121, (594 * g.t) / DAY, 20);
    c.restore();

    if (g.held) {
        const n = g.level, part = g.heat % HEAT;
        at(-215, 200, -0.02, part < 0.15 && n ? 1.25 : 1, () => {
            box(-125, -26, 250, 52, 26, INK, 0);
            text(`${w.levels[n].name}  ×${n + 1}`, 0, 2, 30, { fill: YEL, max: 226 });
        });
        if (n < LEVELS - 1) {
            box(-325, 230, 220, 12, 6, INK, 0);
            box(-325, 230, (220 * part) / HEAT, 12, 6, YEL, 0);
        }
    } else if (!g.started) {
        at(0, 392, 0, 1 + Math.sin(time * 6) * 0.05, () => text(w.hold, 0, 0, 68, { fill: YEL, edge: 14, max: 640 }));
        if (w.holdKey) text(w.holdKey, 0, 446, 28, { fill: WHITE, edge: 8, max: 640 });
    } else if (g.keep) {
        text(w.resume(Math.floor(g.keep / HEAT) + 1), -215, 200, 27, { fill: YEL, edge: 8, max: 270 });
    }
    if (teach && g.held && g.current && g.current === g.plan[0]) text(w.letGo, 0, 470, 58, { fill: WHITE, edge: 14, edgeColor: RED, max: 660 });
}

/** 結局的台詞泡泡 */
export function drawSay(say: string, caught: boolean, age: number) {
    at(0, 440, -0.05, ease(age * 5), () => {
        c.font = c.font.replace(/[\d.]+px/, "62px");
        const half = Math.min(345, c.measureText(say).width / 2 + 40);
        box(-half, -56, half * 2, 112, 18, caught ? WHITE : YEL, 9);
        text(say, 0, 4, 62, { fill: caught ? RED : INK, max: half * 2 - 50 });
    });
}

export function drawPop(p: Pop) {
    const scale = p.age < 0.12 ? (p.age / 0.12) * 1.2 : 1;
    c.globalAlpha = clamp((POP_LIFE - p.age) * 3);
    at(0, 400 - p.age * 40, -0.05, scale, () => text(p.text, 0, 0, p.size, { fill: p.color, edge: 14, max: 660 }));
    c.globalAlpha = 1;
}
export const popOf = (s: string, size: number, color = CREAM): Pop => ({ text: s, size, color, age: 0 });
