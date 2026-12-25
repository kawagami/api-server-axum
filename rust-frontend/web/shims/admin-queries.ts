// `frontend/libs/admin-queries.ts` 是為了避開 Server Action 排隊才另開端點；這裡的讀取本來就彼此平行，直接用原本的
export { getGamesOverview } from "@/api/games";
export { getWsConnections } from "@/api/ws";
export { getSystemMetrics } from "@/api/metrics";
export { getVisitorStats } from "@/api/stats";
export { getAuditLogs, getLogs } from "@/api/logs";
export { getImages } from "@/api/images";
export { getTorrents, getTorrentStorage, searchTorrents } from "@/api/torrents";
