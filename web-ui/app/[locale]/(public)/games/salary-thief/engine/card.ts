// 結果圖：1080×1350（4:5），貼到社群不會被裁。
import { CREAM, INK, RED, YEL, box, c, pen, setCanvas, text } from "./pen";
import type { GameWords } from "./hud";
import { titleIndex, type Outcome } from "./rules";
import { scene, type View } from "./scene";

export function drawCard(o: Outcome, view: View, w: GameWords): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext("2d")!;
    setCanvas(ctx, { hw: 570, top: 0, bottom: 1000 });
    c.fillStyle = o.by ? RED : "#2e8b57";
    c.fillRect(0, 0, 1080, 1350);
    text(w.card.head, 540, 92, 60, { fill: CREAM, max: 960 });
    text(w.money(o.score), 540, 214, 170, { fill: YEL, edge: 24, max: 980 });

    const frame = () => {
        c.beginPath();
        c.roundRect(60, 330, 960, 590, 24);
    };
    c.save();
    frame();
    c.clip();
    c.translate(540, 188);
    c.scale(0.86, 0.86);
    scene({ ...view, warm: 1, time: 1.3 }, w.scene);
    c.restore();
    frame();
    pen(null, 12);

    box(60, 960, 960, 250, 24, CREAM, 10);
    text(w.titles[titleIndex(o.score)], 540, 1022, 66, { max: 900 });
    text(w.card.fate(o), 540, 1100, 42, { fill: RED, max: 900 });
    text(w.card.detail(o), 540, 1165, 34, { fill: "#5a534d", max: 900 });
    const name = text(w.card.name, 60, 1280, 58, { fill: CREAM, align: "left", max: 460 });
    text(w.card.site, 1020, 1282, 34, { fill: CREAM, edgeColor: INK, align: "right", max: 920 - name });
    return canvas;
}
