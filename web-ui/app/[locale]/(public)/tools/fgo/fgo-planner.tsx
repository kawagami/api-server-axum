import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { BookMarked, CheckCircle2, Download, Loader2, Plus, RotateCcw, Share2, X } from "lucide-react";
import Toast, { useToast } from "@/components/toast";
import ConfirmDialog from "@/components/confirm-dialog";
import { cn } from "@/libs/cn";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import EnemyWaves from "./enemy-waves";
import FieldPicker from "./field-picker";
import PartySlot from "./party-slot";
import PickerModal, { type PickerItem, type TagFilter } from "./picker-modal";
import QuestImportModal from "./quest-import-modal";
import TeamPresetsModal from "./team-presets-modal";
import { applyTeam, teamToPlanner } from "./team-presets";
import { decodePlanner, encodePlanner, readShareHash, SHARE_PARAM } from "./share";
import TurnCard from "./turn-card";
import WarningList from "./warning-list";
import { useFgoData } from "./useFgoData";
import {
    defaultSlotConfig,
    dropSlotRefs,
    duplicateTags,
    emptyPlanner,
    FRONT_SLOTS,
    parsePlanner,
    runPlanner,
    slotLabels,
    STORAGE_KEY,
    toEnemySpec,
    toUnitConfig,
    type PlannerState,
    type SlotConfig,
} from "./planner-model";
import { fetchEquipIndex, fetchEquipTags, fetchServantIndex } from "./_atlas/client";
import { EQUIP_KINDS, EQUIP_TAGS, equipKind } from "./_atlas/equip-tags";
import { buildMysticCode, buildUnit } from "./_atlas/normalize";
import type { UnitSpec } from "./_engine/types";

type Picker = { kind: "servant" | "ce"; slot: number };

const loadServants = (includeJp: boolean): Promise<PickerItem[]> => fetchServantIndex(includeJp);
const loadEquips = (includeJp: boolean): Promise<PickerItem[]> => fetchEquipIndex(includeJp).then((l) => l.map((e) => ({ ...e, kind: equipKind(e) })));
const equipTagFilter: TagFilter = { tags: EQUIP_TAGS, load: fetchEquipTags };

export default function FgoPlanner() {
    const t = useTranslations("FgoPlanner");
    const [planner, setPlanner] = useState<PlannerState>(emptyPlanner);
    const [picker, setPicker] = useState<Picker | null>(null);
    // 用 state 而不是 ref：讀檔那一輪 commit 裡它還是 false，存檔 effect 才不會先把空白狀態寫回去
    // （ref 版本在 StrictMode 的 effect 重跑下，第二次讀檔會讀到剛被覆寫的空白存檔）
    const [restored, setRestored] = useState(false);
    // 開分享連結時目前已有隊伍：等使用者在確認框決定要不要取代
    const [pendingShare, setPendingShare] = useState<PlannerState | null>(null);
    // 「全部重設」按兩次：第一次只上膛，3 秒沒再按自動取消（前台慣例，見 ARCHITECTURE）
    const [resetArmed, setResetArmed] = useState(false);
    useEffect(() => {
        if (!resetArmed) return;
        const id = setTimeout(() => setResetArmed(false), 3000);
        return () => clearTimeout(id);
    }, [resetArmed]);

    const { toast, showToast } = useToast();
    const [importOpen, setImportOpen] = useState(false);
    const [teamsOpen, setTeamsOpen] = useState(false);

    // 給 hashchange 用：頁面已開著時貼上分享連結，要拿「當下」的狀態判斷是否詢問
    const plannerRef = useRef(planner);
    useEffect(() => {
        plannerRef.current = planner;
    });

    // 開頁：分享連結（#p=…）優先，否則讀 localStorage。mount 後才讀得到。
    // 頁面已開著時貼上分享連結只會觸發 hashchange（同頁不重新載入），所以也要聽
    useEffect(() => {
        let alive = true;
        const applyShared = (payload: string, current: PlannerState | null) =>
            decodePlanner(payload).then((shared) => {
                if (!alive) return;
                // 拿掉 hash：重新整理不會再匯入一次，之後編輯時網址也不會和內容對不上
                history.replaceState(null, "", window.location.pathname + window.location.search);
                if (!shared) {
                    showToast("error", t("shareInvalid"));
                    if (current) setPlanner(current);
                } else if (current && current.slots.some(Boolean)) {
                    // 先保留目前的設定，確認框按「取代」才換成分享內容（不用 window.confirm：
                    // 瀏覽器停用原生對話框時直接回 false，分享連結等於永遠打不開）
                    setPlanner(current);
                    setPendingShare(shared);
                } else {
                    setPlanner(shared);
                }
                setRestored(true);
            });

        let saved: PlannerState | null = null;
        try {
            saved = parsePlanner(localStorage.getItem(STORAGE_KEY));
        } catch {
            // 私密瀏覽等讀不到：用預設值
        }
        const payload = readShareHash(window.location.hash);
        if (payload) {
            applyShared(payload, saved);
        } else {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            if (saved) setPlanner(saved);
            setRestored(true);
        }

        const onHashChange = () => {
            const next = readShareHash(window.location.hash);
            if (next) applyShared(next, plannerRef.current);
        };
        window.addEventListener("hashchange", onHashChange);
        return () => {
            alive = false;
            window.removeEventListener("hashchange", onHashChange);
        };
        // 只在 mount 跑一次；t / showToast 每次 render 都是新的，放進依賴會重複匯入
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const share = async (state: PlannerState = planner) => {
        const url = `${window.location.origin}${window.location.pathname}#${SHARE_PARAM}=${await encodePlanner(state)}`;
        try {
            await navigator.clipboard.writeText(url);
            showToast("success", t("shareCopied"));
        } catch {
            // 剪貼簿被擋（非 https、權限）：放到網址列讓使用者自己複製
            history.replaceState(null, "", url);
            showToast("error", t("shareFailed"));
        }
    };

    useEffect(() => {
        if (!restored) return;
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(planner));
        } catch {
            // 存不進去不影響功能
        }
    }, [planner, restored]);

    const svtIds = planner.slots.flatMap((s) => (s ? [s.svtId] : []));
    const ceIds = planner.slots.flatMap((s) => (s && s.cfg.ceId !== null ? [s.cfg.ceId] : []));
    const data = useFgoData(svtIds, ceIds);

    const units = useMemo(
        () =>
            planner.slots.map((s): UnitSpec | null => {
                const raw = s && data.servants[s.svtId];
                if (!s || !raw) return null;
                const ce = s.cfg.ceId !== null ? data.equips[s.cfg.ceId] : undefined;
                try {
                    return buildUnit(raw, toUnitConfig(s.cfg, raw, ce));
                } catch {
                    return null;
                }
            }),
        [planner.slots, data.servants, data.equips],
    );

    // 同名從者（自己的＋助戰的、不同職階同名）要靠 #格子號 區分
    const unitNames = units.map((u) => u?.name);
    const tags = duplicateTags(unitNames);
    const labels = slotLabels(unitNames);

    const mysticCode = useMemo(() => {
        const raw = planner.mc && data.mysticCodes?.find((m) => m.id === planner.mc?.id);
        return raw && planner.mc ? buildMysticCode(raw, planner.mc.level) : undefined;
    }, [planner.mc, data.mysticCodes]);

    const run = useMemo(() => {
        if (!data.tables || !units.some(Boolean)) return null;
        return runPlanner({
            units,
            mysticCode,
            waves: planner.waves.map((w) => w.map(toEnemySpec)),
            turns: planner.turns,
            tables: data.tables,
            fieldTraits: planner.field,
            triggers: data.triggers,
        });
    }, [data.tables, units, mysticCode, planner.waves, planner.turns, planner.field, data.triggers]);

    const update = useCallback((patch: Partial<PlannerState>) => setPlanner((p) => ({ ...p, ...patch })), []);

    const setSlotCfg = (slot: number, cfg: SlotConfig) =>
        setPlanner((p) => ({ ...p, slots: p.slots.map((s, i) => (i === slot && s ? { ...s, cfg } : s)) }));

    const clearSlot = (slot: number) =>
        setPlanner((p) => ({
            ...p,
            slots: p.slots.map((s, i) => (i === slot ? null : s)),
            // 這格的技能與寶具指令一併拿掉
            turns: dropSlotRefs(p.turns, new Set([slot])),
        }));

    const pick = (id: number) => {
        if (!picker) return;
        const { kind, slot } = picker;
        setPicker(null);
        setPlanner((p) => ({
            ...p,
            slots: p.slots.map((s, i) => {
                if (i !== slot) return s;
                if (kind === "servant") {
                    // 換人時保留禮裝與助戰設定，等級回到預設（最高等級）
                    const base = s?.cfg ?? defaultSlotConfig();
                    return { svtId: id, cfg: { ...defaultSlotConfig(), ceId: base.ceId, ceLevel: base.ceLevel, ceMlb: base.ceMlb, support: base.support } };
                }
                return s ? { ...s, cfg: { ...s.cfg, ceId: id, ceLevel: 0 } } : s;
            }),
        }));
    };

    const reset = () => {
        if (!resetArmed) {
            setResetArmed(true);
            return;
        }
        setResetArmed(false);
        setPlanner(emptyPlanner());
    };

    if (data.failed) {
        return (
            <div role="alert" className="flex flex-col items-center gap-3 rounded-lg bg-white p-8 text-sm shadow-lg dark:bg-neutral-800">
                <p className="text-red-600 dark:text-red-400">{t("loadFailed")}</p>
                <button type="button" onClick={data.retry} className="rounded border border-neutral-300 px-4 py-1.5 dark:border-neutral-600">
                    {t("retry")}
                </button>
                <Toast toast={toast} />
            </div>
        );
    }

    if (!data.tables) {
        return (
            // 佔滿一個畫面高：資料到了之後，下面的說明與頁尾才不會在眼前被往下推
            <div className="flex min-h-svh items-start justify-center gap-2 py-16 text-sm text-neutral-500 dark:text-neutral-400">
                <Loader2 className="animate-spin text-primary-700 dark:text-primary-400" />
                {t("loading")}
                {/* 分享連結解析失敗的提示可能在資料載完前就出現 */}
                <Toast toast={toast} />
            </div>
        );
    }

    const renderSlot = (i: number) => {
        const slot = planner.slots[i];
        return (
            <PartySlot
                key={i}
                index={i}
                slot={slot}
                servant={slot ? data.servants[slot.svtId] : undefined}
                equip={slot && slot.cfg.ceId !== null ? data.equips[slot.cfg.ceId] : undefined}
                unit={units[i]}
                servantFailed={!!slot && data.failedServants.has(slot.svtId)}
                equipFailed={!!slot && slot.cfg.ceId !== null && data.failedEquips.has(slot.cfg.ceId)}
                onRetry={data.retry}
                tag={tags[i]}
                onPickServant={() => setPicker({ kind: "servant", slot: i })}
                onPickCe={() => setPicker({ kind: "ce", slot: i })}
                onChange={(cfg) => setSlotCfg(i, cfg)}
                onClear={() => clearSlot(i)}
            />
        );
    };
    const visibleTurns = run?.turns.length ?? 0;
    const sectionTitle = "text-lg font-semibold text-neutral-800 dark:text-neutral-100";

    return (
        <>
            <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                    <h2 className={sectionTitle}>{t("party")}</h2>
                    <div className="flex items-center gap-3">
                        <button type="button" onClick={() => setTeamsOpen(true)} className="flex items-center gap-1 py-2 text-xs text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-400">
                            <BookMarked size={14} />
                            {t("teams")}
                        </button>
                        <button type="button" onClick={() => share()} className="flex items-center gap-1 py-2 text-xs text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-400">
                            <Share2 size={14} />
                            {t("share")}
                        </button>
                        <button
                            type="button"
                            onClick={reset}
                            className={cn(
                                "flex items-center gap-1 text-xs",
                                resetArmed
                                    ? "rounded bg-red-600 px-2 py-2 text-white hover:bg-red-700"
                                    : "py-2 text-neutral-500 dark:text-neutral-400 hover:text-red-600 dark:hover:text-red-400",
                            )}
                        >
                            <RotateCcw size={14} />
                            {resetArmed ? t("resetArmed") : t("reset")}
                        </button>
                    </div>
                </div>
                <div className="grid gap-4 md:grid-cols-3">{planner.slots.slice(0, FRONT_SLOTS).map((_, i) => renderSlot(i))}</div>
                <details className="flex flex-col gap-3" open={planner.slots.slice(FRONT_SLOTS).some(Boolean)}>
                    <summary className="cursor-pointer text-sm font-medium text-neutral-700 dark:text-neutral-200">{t("backline")}</summary>
                    <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{t("backlineHint")}</p>
                    <div className="mt-3 grid gap-4 md:grid-cols-3">{planner.slots.slice(FRONT_SLOTS).map((_, k) => renderSlot(FRONT_SLOTS + k))}</div>
                </details>
                <div className="flex flex-wrap items-end gap-3 rounded-lg bg-white p-4 shadow-lg dark:bg-neutral-800">
                    <label className="flex min-w-48 flex-1 flex-col gap-0.5 text-xs text-neutral-600 dark:text-neutral-300">
                        {t("mysticCode")}
                        <select
                            value={planner.mc?.id ?? ""}
                            onChange={(e) => {
                                const id = Number(e.target.value);
                                update({ mc: e.target.value ? { id, level: planner.mc?.level ?? 10 } : null });
                            }}
                            className={cn(PUBLIC_INPUT, "w-full px-2 py-1")}
                        >
                            <option value="">{t("noMysticCode")}</option>
                            {data.mysticCodes?.map((m) => (
                                <option key={m.id} value={m.id}>
                                    {m.name}
                                </option>
                            ))}
                        </select>
                    </label>
                    {planner.mc && (
                        <label className="flex flex-col gap-0.5 text-xs text-neutral-600 dark:text-neutral-300">
                            {t("mcLevel")}
                            <select
                                value={planner.mc.level}
                                onChange={(e) => planner.mc && update({ mc: { id: planner.mc.id, level: Number(e.target.value) } })}
                                className={cn(PUBLIC_INPUT, "px-2 py-1")}
                            >
                                {Array.from({ length: 10 }, (_, i) => i + 1).map((v) => (
                                    <option key={v} value={v}>
                                        {v}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                </div>
            </section>

            <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                    <h2 className={sectionTitle}>{t("enemies")}</h2>
                    <button type="button" onClick={() => setImportOpen(true)} className="flex items-center gap-1 py-2 text-xs text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-400">
                        <Download size={14} />
                        {t("importQuest")}
                    </button>
                </div>
                {planner.quest && (
                    <div className="flex items-start justify-between gap-2 rounded-lg bg-primary-50 p-3 text-sm dark:bg-primary-900/30">
                        <div className="flex flex-col gap-1">
                            <p className="font-medium">{t("questImported", { name: planner.quest.name })}</p>
                            {planner.quest.region === "JP" && (
                                <p className="text-xs text-amber-700 dark:text-amber-400">{t(planner.quest.future ? "questFuture" : "questFromJp")}</p>
                            )}
                            {planner.quest.truncated.length > 0 && (
                                <p className="text-xs text-amber-700 dark:text-amber-400">
                                    {t("questTruncated", { waves: planner.quest.truncated.map((w) => w + 1).join(", ") })}
                                </p>
                            )}
                        </div>
                        <button type="button" onClick={() => update({ quest: null })} aria-label={t("clearQuest")} className="rounded p-1 text-neutral-500 dark:text-neutral-400 hover:bg-white/60 dark:hover:bg-neutral-800">
                            <X size={14} />
                        </button>
                    </div>
                )}
                <FieldPicker field={planner.field} onChange={(field) => update({ field })} />
                <EnemyWaves waves={planner.waves} onChange={(waves) => update({ waves })} />
            </section>

            <section className="flex flex-col gap-3">
                <h2 className={sectionTitle}>{t("turns")}</h2>
                {!run ? (
                    <p className="rounded-lg bg-white p-4 text-sm text-neutral-500 dark:text-neutral-400 shadow-lg dark:bg-neutral-800">{t("needServant")}</p>
                ) : (
                    <>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400">{t("worstNote")}</p>
                        {/* 開場被動（職階技能、附加技能、禮裝）裡未模擬的效果 */}
                        <WarningList warnings={run.initWarnings} partyName={(p) => labels[run.partyToSlot[p]] ?? ""} />
                        {run.turns.map((tr, i) => (
                            <TurnCard
                                key={i}
                                index={i}
                                plan={planner.turns[i]}
                                run={tr}
                                partyToSlot={run.partyToSlot}
                                units={units}
                                labels={labels}
                                tags={tags}
                                mysticCode={mysticCode}
                                onChange={(plan) => update({ turns: planner.turns.map((p, j) => (j === i ? plan : p)) })}
                                onRemove={planner.turns.length > 1 ? () => update({ turns: planner.turns.filter((_, j) => j !== i) }) : undefined}
                            />
                        ))}
                        {run.finished ? (
                            <p className="flex items-center gap-2 rounded-lg bg-primary-50 p-4 text-sm font-semibold text-primary-700 dark:bg-primary-900/30 dark:text-primary-300">
                                <CheckCircle2 size={18} />
                                {t("allCleared", { turns: visibleTurns })}
                            </p>
                        ) : (
                            visibleTurns === planner.turns.length && (
                                <button
                                    type="button"
                                    onClick={() => update({ turns: [...planner.turns, { skills: [], nps: [] }] })}
                                    className="flex items-center justify-center gap-1 rounded-lg border border-dashed border-neutral-300 py-3 text-sm text-neutral-600 hover:bg-white/50 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-800/50"
                                >
                                    <Plus size={16} />
                                    {t("addTurn")}
                                </button>
                            )
                        )}
                    </>
                )}
            </section>

            {importOpen && (
                <QuestImportModal
                    onClose={() => setImportOpen(false)}
                    onImport={(waves, quest, field) => {
                        setImportOpen(false);
                        update({ waves, quest, field });
                    }}
                />
            )}
            {teamsOpen && (
                <TeamPresetsModal
                    planner={planner}
                    mysticCodes={data.mysticCodes}
                    onApply={(team) => {
                        setTeamsOpen(false);
                        setPlanner((p) => applyTeam(p, team));
                        showToast("success", t("teamApplied", { name: team.name }));
                    }}
                    onShare={(team) => share(teamToPlanner(team))}
                    notify={showToast}
                    onClose={() => setTeamsOpen(false)}
                />
            )}
            <Toast toast={toast} />
            {pendingShare && (
                <ConfirmDialog
                    title={t("shareTitle")}
                    confirmLabel={t("shareReplace")}
                    cancelLabel={t("shareKeep")}
                    surface="public"
                    tone="primary"
                    onConfirm={() => {
                        setPlanner(pendingShare);
                        setPendingShare(null);
                    }}
                    onClose={() => setPendingShare(null)}
                >
                    {t("shareConfirm")}
                </ConfirmDialog>
            )}
            {picker && (
                <PickerModal
                    title={picker.kind === "servant" ? t("pickServant") : t("pickCe")}
                    load={picker.kind === "servant" ? loadServants : loadEquips}
                    withClassFilter={picker.kind === "servant"}
                    tagFilter={picker.kind === "ce" ? equipTagFilter : undefined}
                    kinds={picker.kind === "ce" ? EQUIP_KINDS : undefined}
                    onPick={pick}
                    onClose={() => setPicker(null)}
                />
            )}
        </>
    );
}
