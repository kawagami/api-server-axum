import { count, expect, test } from "./fixtures";

// web-server 轉送前的大小上限（src/admin.rs 的 max_body、read_body）
test("一般請求超過 2 MB 回 413；不轉送的路徑與跨站請求照樣收得到狀態碼", async ({ request, baseURL }) => {
    const before = count("messages");
    const data = JSON.stringify({ content: "a".repeat(3 * 1024 * 1024) });
    const post = async (path: string, origin = baseURL!) =>
        (await request.post(`/api/backend${path}`, { data, headers: { "content-type": "application/json", origin } })).status();
    expect(await post("/messages")).toBe(413);
    expect(await post("/nope")).toBe(404);
    expect(await post("/messages", "https://evil.example")).toBe(403);
    expect(await post("/admin/images"), "登入過期時上傳要拿得到 401，才會導去登入頁").toBe(401);
    expect(count("messages")).toBe(before);
});
