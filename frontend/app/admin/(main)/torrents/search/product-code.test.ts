import { describe, expect, it } from "vitest";
import { extractProductCode } from "./product-code";

describe("extractProductCode", () => {
    it.each([
        ["ONED-293 タイトル", "ONED-293"],
        ["+++ [HD] IPX-760 タイトル 2021", "IPX-760"],
        ["[FHD/1080p]pppd-568 タイトル", "PPPD-568"],
        ["example800.com@IPX-760.mp4", "IPX-760"],
        ["IPX-760-C 中文字幕", "IPX-760"],
        ["IPX-760C", "IPX-760"],
        ["番号IPX-760タイトル", "IPX-760"],
        ["300MIUM-1234 タイトル", "300MIUM-1234"],
        ["HEVC-1080p ONED-293", "ONED-293"],
        ["FC2-PPV-1234567 タイトル", "FC2-PPV-1234567"],
        ["FC2PPV 1234567", "FC2-PPV-1234567"],
    ])("%s → %s", (title, code) => {
        expect(extractProductCode(title)).toBe(code);
    });

    it.each(["タイトルだけ", "Some Video 1080p x264-GROUP", "WEB-DL H-264 2024-01-15", "HEVC-1080p"])(
        "沒有番號：%s",
        title => expect(extractProductCode(title)).toBeNull(),
    );
});
