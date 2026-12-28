import { expect, loginMember, redis, sql, test } from "./fixtures";
import type { APIRequestContext } from "@playwright/test";

// 單字對局：後端規則直接打 API（重送、中途結束複習）；最後一條走畫面
const API = process.env.API_URL;
const MEMBER = "(select id from members where name = '會員甲')";

/** 正解只存在 Redis，不會下發；`right = false` 給一個錯的答案 */
function answerFor(runId: string, right: boolean) {
    const { current } = JSON.parse(redis("get", `vocab:run:${runId}`));
    if (current.kind === "spelling") return { text: right ? current.answer_text : "zzzz" };
    return { choice_index: right ? current.answer_index : (current.answer_index + 1) % 4 };
}

async function start(request: APIRequestContext, mode: string, headers = {}) {
    const res = await request.post(`${API}/member/vocab/runs`, { data: { mode }, headers });
    expect(res.status()).toBe(201);
    return res.json();
}

test("重送同一題：回原本的結果、不會拿去判下一題；題號對不上 409；沒帶題號照舊", async ({ request }) => {
    const { run_id: id, question } = await start(request, "survival");
    const send = (data: object) => request.post(`${API}/member/vocab/runs/${id}/answer`, { data });

    const answer = { ...answerFor(id, true), number: question.number };
    const first = await (await send(answer)).json();
    expect(first).toMatchObject({ correct: true, answered: 1, finished: false });

    const again = await send(answer);
    expect(again.status()).toBe(200);
    expect(await again.json()).toEqual(first);
    expect((await send({ ...answer, number: 9 })).status()).toBe(409);
    expect(JSON.parse(redis("get", `vocab:run:${id}`)).answered, "都沒有多算一題").toBe(1);

    expect(await (await send(answerFor(id, true))).json()).toMatchObject({ correct: true, answered: 2 });
});

test("複習局中途結束：回畢業字數，不寫成計分局", async ({ request, context }) => {
    await loginMember(context);
    const token = (await context.cookies()).find((c) => c.name === "access_token")!.value;
    const headers = { Authorization: `Bearer ${token}` };
    const finish = async (id: string) =>
        (await (await request.post(`${API}/member/vocab/runs/${id}/finish`, { headers })).json()).result;
    const runs = () => sql(`select count(*) from vocab_runs where member_id = ${MEMBER}`);
    try {
        // 先答錯一題，才有字可以複習
        const { run_id: scored } = await start(request, "survival", headers);
        await request.post(`${API}/member/vocab/runs/${scored}/answer`, { data: answerFor(scored, false), headers });
        expect((await finish(scored)).graduated).toBeUndefined();
        const before = runs();

        const { run_id: review } = await start(request, "review", headers);
        expect(await finish(review)).toMatchObject({ graduated: 0, new_best: false, exp_gained: 0 });
        expect(runs()).toBe(before);
    } finally {
        for (const table of ["vocab_runs", "member_word_stats", "member_vocab_exp"]) {
            sql(`delete from ${table} where member_id = ${MEMBER}`);
        }
    }
});

test("結算沒送達：可以再結算一次，成績不會丟", async ({ page }) => {
    await page.goto("/zh-TW/vocab");
    await page.getByRole("button", { name: /^生存/ }).click();
    await page.getByRole("button", { name: "結束", exact: true }).click();
    await page.route("**/vocab/runs/*/finish", (route) => route.abort());
    await page.getByRole("button", { name: "再按一次結束" }).click();

    const retry = page.getByRole("button", { name: "再結算一次" });
    await expect(retry).toBeVisible();
    await retry.click();
    await expect(retry, "還是失敗就留著").toBeEnabled();

    await page.unroute("**/vocab/runs/*/finish");
    await retry.click();
    await expect(page.getByRole("heading", { name: "挑戰結束" })).toBeVisible();
});

test("每日挑戰結算後今日榜重抓：立刻看到自己的名次", async ({ page, context }) => {
    await loginMember(context);
    await page.goto("/zh-TW/vocab");
    await page.getByRole("button", { name: "開始", exact: true }).click();
    await page.getByRole("button", { name: "結束", exact: true }).click();
    await page.getByRole("button", { name: "再按一次結束" }).click();
    await expect(page.getByText("第 1 名", { exact: true })).toBeVisible();
    sql(`delete from vocab_runs where member_id = ${MEMBER}`);
});
