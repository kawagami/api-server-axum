"use server";

import { adminApi } from "@/libs/backend";
import type { GameOverview } from "@/types";

export async function getGamesOverview(): Promise<GameOverview[]> {
    return adminApi.get("/admin/games");
}
