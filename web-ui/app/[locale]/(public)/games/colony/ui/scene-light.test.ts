import { describe, expect, it } from 'vitest';
import { approachMinute, lightAt, threaten } from './scene-light';

describe('天色', () => {
    it('深夜最暗、中午全亮，午夜前後接得起來', () => {
        expect(lightAt(0).dark).toBe(1);
        expect(lightAt(12 * 60).dark).toBe(0);
        expect(lightAt(24 * 60 - 0.001).ambient[0]).toBeCloseTo(lightAt(0).ambient[0], 1);
    });

    it('襲擊越近越暗，沒有襲擊就不變', () => {
        const noon = lightAt(12 * 60);
        expect(threaten(noon, 0)).toBe(noon);
        expect(threaten(noon, 1).dark).toBeGreaterThan(threaten(noon, 0.5).dark);
        expect(threaten(lightAt(0), 1).dark).toBe(1);
    });

    it('時間慢慢追上，跨午夜往前走，差太多直接跳', () => {
        expect(approachMinute(600, 610, 2)).toBe(602);
        expect(approachMinute(609, 610, 2)).toBe(610);
        expect(approachMinute(1435, 5, 2)).toBe(1437);
        expect(approachMinute(1439, 5, 2)).toBe(1);
        expect(approachMinute(600, 900, 2)).toBe(900);
    });
});
