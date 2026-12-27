import type { Page } from "@playwright/test";
import { expect, loginAdmin, test } from "./fixtures";

// 檔案直傳：同一帳號開兩個分頁，走真的 WebRTC 直連
test("收完還沒下載，對方再傳一批：先前收到的檔案還在，自己按清除才消失", async ({ page: receiver, context }) => {
    await loginAdmin(receiver, "tester");
    const sender = await context.newPage();
    await receiver.goto("/admin/transfer");
    await sender.goto("/admin/transfer");

    const offer = async (from: Page, name: string) => {
        await from.locator('input[type="file"]').setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(`內容 ${name}`) });
        await from.getByRole("button", { name: "傳送", exact: true }).click();
    };
    const file = (name: string) => receiver.getByRole("button", { name: `下載 ${name}` });

    await offer(sender, "a.txt");
    await receiver.getByRole("button", { name: "接受" }).click();
    await expect(file("a.txt")).toBeVisible({ timeout: 20_000 });
    await expect(sender.getByText("傳送完成")).toBeVisible();

    await offer(sender, "b.txt");
    await expect(receiver.getByRole("button", { name: "接受" })).toBeVisible();
    await expect(file("a.txt")).toBeVisible();
    await receiver.getByRole("button", { name: "接受" }).click();
    await expect(file("b.txt")).toBeVisible({ timeout: 20_000 });

    const [download] = await Promise.all([receiver.waitForEvent("download"), file("a.txt").click()]);
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString("utf8")).toBe("內容 a.txt");

    await receiver.getByRole("button", { name: "全部清除" }).click();
    await expect(file("a.txt")).toHaveCount(0);
});

test("送出端讀不到檔案：兩邊都結束並說明，不會一直停在傳輸中", async ({ page: receiver, context }) => {
    await loginAdmin(receiver, "tester");
    const sender = await context.newPage();
    await receiver.goto("/admin/transfer");
    await sender.goto("/admin/transfer");
    // 選完之後檔案被移走
    await sender.evaluate(() => { Blob.prototype.arrayBuffer = () => Promise.reject(new DOMException("gone", "NotFoundError")); });
    await sender.locator('input[type="file"]').setInputFiles({ name: "gone.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await sender.getByRole("button", { name: "傳送", exact: true }).click();
    await receiver.getByRole("button", { name: "接受" }).click();
    await expect(sender.getByText("讀不到檔案")).toBeVisible({ timeout: 20_000 });
    await expect(receiver.getByText("連線中斷，傳輸未完成")).toBeVisible({ timeout: 20_000 });
});
