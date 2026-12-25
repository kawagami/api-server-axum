// FC2 的寫法不統一（FC2-PPV-123 / FC2PPV 123 / FC2-123），統一輸出成 FC2-PPV-123
const FC2 = /(?<![a-z0-9])FC2[-_ ]?(?:PPV)?[-_ ]?(\d{5,8})(?!\d)/i;

// 一般番號：可帶數字前綴（300MIUM-123），後面可直接黏版本字母（IPX-760C）；
// 排除接著 p / i 的解析度（HEVC-1080p）
const GENERAL = /(?<![a-z0-9])(\d{0,3}[a-z]{2,6}-\d{3,5})(?!\d|[pi](?![a-z0-9]))/i;

/** 從 torrent 標題抽出第一個番號（大寫，如 `IPX-760`）；抽不到回 null */
export function extractProductCode(title: string): string | null {
    const fc2 = FC2.exec(title);
    if (fc2) return `FC2-PPV-${fc2[1]}`;
    return GENERAL.exec(title)?.[1].toUpperCase() ?? null;
}
