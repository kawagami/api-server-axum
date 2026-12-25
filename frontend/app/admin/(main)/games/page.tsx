import { getGamesOverview } from "@/api/games";
import GamesOverview from "./games-overview";
import { requirePermission } from "@/libs/admin-permissions";
import type { Metadata } from "@/types";

export const metadata: Metadata = {
    title: "對局總覽",
    description: "即時各款遊戲對局狀況",
};

export default async function GamesOverviewPage() {
    await requirePermission("game:read");
    const initial = await getGamesOverview();

    return (
        <div className="w-full">
            <GamesOverview initial={initial} />
        </div>
    );
}
