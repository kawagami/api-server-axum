"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Link2, Pencil, Save, Trash2, X } from "lucide-react";
import Modal from "@/components/modal";
import { cn } from "@/libs/cn";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import AtlasImg from "./atlas-img";
import { FRONT_SLOTS, type PlannerState } from "./planner-model";
import { MAX_TEAM_NAME, MAX_TEAMS, newTeamId, readTeams, sameTeam, teamFromPlanner, writeTeams, type TeamPreset } from "./team-presets";
import { fetchServantIndex } from "./_atlas/client";

type Notify = (kind: "success" | "error", message: string) => void;

export default function TeamPresetsModal({
    planner,
    mysticCodes,
    onApply,
    onShare,
    notify,
    onClose,
}: {
    planner: PlannerState;
    mysticCodes: readonly { id: number; name: string }[] | null | undefined;
    onApply: (team: TeamPreset) => void;
    onShare: (team: TeamPreset) => void;
    notify: Notify;
    onClose: () => void;
}) {
    const t = useTranslations("FgoPlanner");
    const [teams, setTeams] = useState<TeamPreset[]>(readTeams);
    // 頭像與預設名稱用索引資料（含日服，日服限定從者也查得到）；載不到只是顯示灰框
    const [faces, setFaces] = useState<Map<number, { face: string; name: string }>>(new Map());
    const [name, setName] = useState("");
    const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
    // 覆蓋／刪除／套用都「按兩次」：第一次只上膛，3 秒沒再按自動取消（前台慣例）。
    // 以前用 window.confirm —— 瀏覽器停用原生對話框時直接回 false，按了完全沒反應；
    // 而且這裡本身就是對話框，再疊一層確認框不好用（Esc 也會一起關掉兩層）
    const [armed, setArmed] = useState<{ id: string; action: "overwrite" | "delete" | "apply" } | null>(null);
    useEffect(() => {
        if (!armed) return;
        const id = setTimeout(() => setArmed(null), 3000);
        return () => clearTimeout(id);
    }, [armed]);
    const isArmed = (team: TeamPreset, action: "overwrite" | "delete" | "apply") => armed?.id === team.id && armed.action === action;
    /** 第一次按回 false（只上膛），第二次按回 true（真的執行） */
    const fire = (team: TeamPreset, action: "overwrite" | "delete" | "apply") => {
        if (isArmed(team, action)) {
            setArmed(null);
            return true;
        }
        setArmed({ id: team.id, action });
        return false;
    };

    useEffect(() => {
        let alive = true;
        fetchServantIndex(true)
            .then((list) => {
                if (!alive) return;
                const map = new Map(list.map((s) => [s.id, { face: s.face, name: s.name }]));
                setFaces(map);
                // 預設名稱＝前排從者名；使用者已經開始打字就不蓋掉
                const front = planner.slots.slice(0, FRONT_SLOTS).flatMap((s) => (s && map.get(s.svtId) ? [map.get(s.svtId)!.name] : []));
                setName((cur) => cur || front.join("／").slice(0, MAX_TEAM_NAME));
            })
            .catch(() => {});
        return () => {
            alive = false;
        };
    }, [planner.slots]);

    const hasServant = planner.slots.some(Boolean);
    const full = teams.length >= MAX_TEAMS;
    const needsApplyConfirm = hasServant && !teams.some((x) => sameTeam(planner, x));
    const mcName = useMemo(() => new Map(mysticCodes?.map((m) => [m.id, m.name])), [mysticCodes]);

    // 每次都重讀再寫：另一個分頁可能剛改過
    const commit = (change: (list: TeamPreset[]) => TeamPreset[], ok?: string): boolean => {
        const next = change(readTeams()).sort((a, b) => b.savedAt - a.savedAt);
        if (!writeTeams(next)) {
            notify("error", t("teamStorageFailed"));
            return false;
        }
        setTeams(next);
        if (ok) notify("success", ok);
        return true;
    };

    const save = () => {
        const trimmed = name.trim();
        if (!trimmed || !hasServant || full) return;
        if (commit((list) => [teamFromPlanner(planner, trimmed, newTeamId(), Date.now()), ...list].slice(0, MAX_TEAMS), t("teamSaved"))) setName("");
    };

    const overwrite = (team: TeamPreset) => {
        if (!hasServant || !fire(team, "overwrite")) return;
        commit((list) => list.map((x) => (x.id === team.id ? teamFromPlanner(planner, x.name, x.id, Date.now()) : x)), t("teamSaved"));
    };

    const rename = () => {
        if (!editing) return;
        const trimmed = editing.name.trim();
        if (!trimmed) return;
        if (commit((list) => list.map((x) => (x.id === editing.id ? { ...x, name: trimmed.slice(0, MAX_TEAM_NAME) } : x)))) setEditing(null);
    };

    const remove = (team: TeamPreset) => {
        if (!fire(team, "delete")) return;
        commit((list) => list.filter((x) => x.id !== team.id));
    };

    const apply = (team: TeamPreset) => {
        // 目前隊伍沒存成任何一組才要按兩次，免得來回切換每次都要確認
        if (needsApplyConfirm && !fire(team, "apply")) return;
        onApply(team);
    };

    /** 上膛中的圖示鈕：展開成「圖示＋再按一次…」的實心鈕 */
    const armedBtn = (tone: "primary" | "danger") =>
        cn("flex items-center gap-1 rounded px-2 py-1 text-xs text-white", tone === "danger" ? "bg-red-600 hover:bg-red-700" : "bg-primary-700 hover:bg-primary-800");
    const iconBtn = "rounded p-1.5 text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 hover:text-primary-700 disabled:opacity-40 dark:hover:bg-neutral-700 dark:hover:text-primary-400";

    return (
        <Modal label={t("teams")} onClose={onClose} size="xl" surface="public" className="flex max-h-[85svh] flex-col gap-3 p-4 sm:p-6">
            <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{t("teams")}</h2>
                <button type="button" onClick={onClose} aria-label={t("close")} className="rounded p-1 hover:bg-neutral-100 dark:hover:bg-neutral-700">
                    <X size={18} />
                </button>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{t("teamsHint")}</p>

            <form
                className="flex gap-2"
                onSubmit={(e) => {
                    e.preventDefault();
                    save();
                }}
            >
                <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={MAX_TEAM_NAME}
                    placeholder={t("teamName")}
                    aria-label={t("teamName")}
                    disabled={!hasServant || full}
                    className={cn(PUBLIC_INPUT, "min-w-0 flex-1")}
                />
                <button
                    type="submit"
                    disabled={!hasServant || full || !name.trim()}
                    className="flex shrink-0 items-center gap-1 rounded bg-primary-700 px-3 py-1.5 text-sm text-white hover:bg-primary-800 disabled:opacity-50"
                >
                    <Save size={14} />
                    {t("teamSave")}
                </button>
            </form>
            {!hasServant && <p className="text-xs text-amber-700 dark:text-amber-400">{t("teamNoServant")}</p>}
            {full && <p className="text-xs text-amber-700 dark:text-amber-400">{t("teamLimit", { max: MAX_TEAMS })}</p>}

            <div className="-mx-1 flex min-h-0 flex-col gap-2 overflow-y-auto px-1">
                {teams.length === 0 ? (
                    <p className="py-8 text-center text-sm text-neutral-500 dark:text-neutral-400">{t("teamEmpty")}</p>
                ) : (
                    teams.map((team) => (
                        <div key={team.id} className="flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700">
                            <div className="flex items-center gap-2">
                                {editing?.id === team.id ? (
                                    <form
                                        className="flex flex-1 gap-1"
                                        onSubmit={(e) => {
                                            e.preventDefault();
                                            rename();
                                        }}
                                    >
                                        <input
                                            autoFocus
                                            value={editing.name}
                                            onChange={(e) => setEditing({ id: team.id, name: e.target.value })}
                                            onKeyDown={(e) => {
                                                // Esc 只取消改名，不要把整個對話框關掉。useDialog 聽的是 document，
                                                // 而 App Router 的 React root 也掛在 document（同一節點、React 先註冊），
                                                // 所以 stopPropagation 擋不住，要 stopImmediatePropagation
                                                if (e.key === "Escape") {
                                                    e.nativeEvent.stopImmediatePropagation();
                                                    setEditing(null);
                                                }
                                            }}
                                            maxLength={MAX_TEAM_NAME}
                                            aria-label={t("teamName")}
                                            className={cn(PUBLIC_INPUT, "min-w-0 flex-1 px-2 py-1 text-sm")}
                                        />
                                        <button type="submit" aria-label={t("teamRename")} disabled={!editing.name.trim()} className={iconBtn}>
                                            <Check size={16} />
                                        </button>
                                        <button type="button" aria-label={t("close")} onClick={() => setEditing(null)} className={iconBtn}>
                                            <X size={16} />
                                        </button>
                                    </form>
                                ) : (
                                    <>
                                        <p className="min-w-0 flex-1 truncate text-sm font-medium">{team.name}</p>
                                        <button type="button" aria-label={t("teamRename")} title={t("teamRename")} onClick={() => setEditing({ id: team.id, name: team.name })} className={iconBtn}>
                                            <Pencil size={14} />
                                        </button>
                                        <button
                                            type="button"
                                            aria-label={isArmed(team, "overwrite") ? t("teamOverwriteArmed") : t("teamOverwrite")}
                                            title={isArmed(team, "overwrite") ? t("teamOverwriteArmed") : t("teamOverwrite")}
                                            disabled={!hasServant}
                                            onClick={() => overwrite(team)}
                                            className={isArmed(team, "overwrite") ? armedBtn("primary") : iconBtn}
                                        >
                                            <Save size={14} />
                                            {isArmed(team, "overwrite") && t("teamOverwriteArmed")}
                                        </button>
                                        <button type="button" aria-label={t("share")} title={t("share")} onClick={() => onShare(team)} className={iconBtn}>
                                            <Link2 size={14} />
                                        </button>
                                        <button
                                            type="button"
                                            aria-label={isArmed(team, "delete") ? t("teamDeleteArmed") : t("teamDelete")}
                                            title={isArmed(team, "delete") ? t("teamDeleteArmed") : t("teamDelete")}
                                            onClick={() => remove(team)}
                                            className={isArmed(team, "delete") ? armedBtn("danger") : cn(iconBtn, "hover:text-red-600")}
                                        >
                                            <Trash2 size={14} />
                                            {isArmed(team, "delete") && t("teamDeleteArmed")}
                                        </button>
                                    </>
                                )}
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                                <div className="flex items-center gap-1">
                                    {team.slots.map((s, i) => (
                                        <span key={i} className={cn("flex", i === FRONT_SLOTS && "ml-2 border-l border-neutral-300 pl-3 dark:border-neutral-600", i >= FRONT_SLOTS && "opacity-70")}>
                                            {s ? (
                                                <AtlasImg src={faces.get(s.svtId)?.face} alt={faces.get(s.svtId)?.name ?? ""} size={36} />
                                            ) : (
                                                <span aria-hidden className="inline-block size-9 rounded border border-dashed border-neutral-300 dark:border-neutral-600" />
                                            )}
                                        </span>
                                    ))}
                                </div>
                                {team.mc && <span className="text-xs text-neutral-500 dark:text-neutral-400">{mcName.get(team.mc.id) ?? `#${team.mc.id}`}</span>}
                                <button
                                    type="button"
                                    onClick={() => apply(team)}
                                    className={cn(
                                        "ml-auto rounded border px-3 py-1 text-sm",
                                        isArmed(team, "apply")
                                            ? "border-primary-700 bg-primary-700 text-white hover:bg-primary-800"
                                            : "border-primary-600 text-primary-700 hover:bg-primary-50 dark:text-primary-300 dark:hover:bg-primary-900/30",
                                    )}
                                >
                                    {isArmed(team, "apply") ? t("teamApplyArmed") : sameTeam(planner, team) ? t("teamCurrent") : t("teamApply")}
                                </button>
                            </div>
                            {/* 上膛時說明為什麼要按兩次（目前隊伍沒存過，套用就沒了）；role=status 讓螢幕閱讀器念出來 */}
                            {isArmed(team, "apply") && (
                                <p role="status" className="text-right text-xs text-amber-700 dark:text-amber-400">{t("teamApplyUnsaved")}</p>
                            )}
                        </div>
                    ))
                )}
            </div>
        </Modal>
    );
}
