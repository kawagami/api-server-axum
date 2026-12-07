"use client";

import { useTranslations } from 'next-intl';
import type { ColonyState } from '../engine/state';
import { minuteOfDay } from '../engine/state';
import { fieldAt, HORIZON, SCENE_H, SCENE_W, sceneModel, tentAt, type Figure } from './scene';

/**
 * 殖民地全景（純裝飾，內容與下方清單相同）：建築依數量畫出來、殖民者站在正在做事的地方，
 * 天色跟著時間、地面跟著季節。只讀狀態，不改任何東西。
 */
export function ColonyScene({ state }: { state: ColonyState }) {
    const t = useTranslations('Colony');
    const m = sceneModel(state);
    const hour = minuteOfDay(state.tick) / 60;
    // 太陽 6:00 從左邊升起、20:00 落到右邊，中午最高
    const sunT = Math.min(1, Math.max(0, (hour - 6) / 14));
    const sun = { x: 30 + sunT * 340, y: 44 - Math.sin(sunT * Math.PI) * 30 };
    const winter = m.season === 'winter';

    return (
        <svg
            viewBox={`0 0 ${SCENE_W} ${SCENE_H}`}
            className="h-auto w-full rounded-xl border border-neutral-200 dark:border-neutral-700"
            role="img"
            aria-label={t('sceneLabel')}
        >
            <defs>
                <linearGradient id="colony-sky" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={m.sky[0]} />
                    <stop offset="1" stopColor={m.sky[1]} />
                </linearGradient>
                <linearGradient id="colony-ground" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={m.ground[0]} />
                    <stop offset="1" stopColor={m.ground[1]} />
                </linearGradient>
                <radialGradient id="colony-glow">
                    <stop offset="0" stopColor="#fbbf24" stopOpacity="0.55" />
                    <stop offset="1" stopColor="#fbbf24" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="colony-threat" x1="1" y1="0" x2="0" y2="0">
                    <stop offset="0" stopColor="#dc2626" stopOpacity="0.45" />
                    <stop offset="1" stopColor="#dc2626" stopOpacity="0" />
                </linearGradient>
            </defs>

            {/* 天空、日月、遠山 */}
            <rect width={SCENE_W} height={HORIZON + 2} fill="url(#colony-sky)" />
            {m.night ? (
                <g>
                    <circle cx={340} cy={24} r={9} fill="#f8fafc" />
                    <circle cx={344} cy={21} r={8} fill={m.sky[0]} />
                    {[[40, 18], [90, 34], [150, 14], [210, 28], [270, 12], [380, 40], [120, 52], [300, 46]].map(([x, y]) => (
                        <circle key={`${x}-${y}`} cx={x} cy={y} r={1} fill="#e2e8f0" />
                    ))}
                </g>
            ) : (
                <circle cx={sun.x} cy={sun.y} r={10} fill="#fde047" />
            )}
            <path d={`M0 ${HORIZON} L50 70 L95 84 L150 64 L210 82 L270 66 L330 80 L400 62 L400 ${HORIZON} Z`} fill={winter ? '#cbd5e1' : '#64748b'} opacity={0.35} />
            <rect y={HORIZON} width={SCENE_W} height={SCENE_H - HORIZON} fill="url(#colony-ground)" />

            {/* 伐木的樹、採石的石頭 */}
            {[14, 36, 58].map((x, i) => (
                <g key={x}>
                    <rect x={x - 2} y={104 + (i % 2) * 4} width={4} height={14} fill="#78350f" />
                    <path d={`M${x - 11} ${108 + (i % 2) * 4} L${x} ${80 + (i % 2) * 4} L${x + 11} ${108 + (i % 2) * 4} Z`} fill={winter ? '#e2e8f0' : '#166534'} />
                </g>
            ))}
            <ellipse cx={360} cy={120} rx={14} ry={9} fill="#9ca3af" />
            <ellipse cx={382} cy={124} rx={11} ry={7} fill="#6b7280" />
            <ellipse cx={372} cy={112} rx={8} ry={6} fill="#a8a29e" />

            {/* 農田 */}
            {Array.from({ length: m.fields }, (_, i) => {
                const f = fieldAt(i);
                return (
                    <g key={i}>
                        {/* 冬天：凍土上一層薄雪、剩下短短的殘株（白色畫在雪地上會看不見） */}
                        <rect x={f.x} y={f.y} width={20} height={14} rx={1} fill={winter ? '#8b6b4a' : '#7c4a1e'} />
                        {winter && <rect x={f.x} y={f.y} width={20} height={5} rx={1} fill="#ffffff" opacity={0.85} />}
                        {[4, 10, 16].map(dx => (
                            winter
                                ? <path key={dx} d={`M${f.x + dx} ${f.y + 12} L${f.x + dx} ${f.y + 8}`} stroke="#57534e" strokeWidth={1.5} strokeLinecap="round" />
                                : <path key={dx} d={`M${f.x + dx} ${f.y + 12} L${f.x + dx} ${f.y + 4}`} stroke={m.season === 'autumn' ? '#facc15' : '#22c55e'} strokeWidth={2} strokeLinecap="round" />
                        ))}
                    </g>
                );
            })}

            {/* 倉庫、研究台、工作台 */}
            {Array.from({ length: m.storehouses }, (_, i) => (
                <g key={i}>
                    <rect x={150 + i * 20} y={82} width={16} height={12} fill="#a16207" />
                    <path d={`M${148 + i * 20} ${83} L${158 + i * 20} ${75} L${168 + i * 20} ${83} Z`} fill="#713f12" />
                </g>
            ))}
            {m.researchBench && (
                <g>
                    <rect x={164} y={108} width={16} height={3} fill="#57534e" />
                    <rect x={166} y={111} width={2} height={6} fill="#57534e" />
                    <rect x={176} y={111} width={2} height={6} fill="#57534e" />
                    <circle cx={172} cy={105} r={3} fill="#38bdf8" />
                </g>
            )}
            {m.workbench && (
                <g>
                    <rect x={200} y={108} width={16} height={3} fill="#78350f" />
                    <rect x={202} y={111} width={2} height={6} fill="#78350f" />
                    <rect x={212} y={111} width={2} height={6} fill="#78350f" />
                    <rect x={205} y={103} width={6} height={3} fill="#9ca3af" />
                </g>
            )}
            {/* 等商隊來收的貨品箱 */}
            {Array.from({ length: m.crates }, (_, i) => {
                const x = 220 + (i % 2) * 8;
                const y = 110 - Math.floor(i / 2) * 7;
                return (
                    <g key={`crate${i}`}>
                        <rect x={x} y={y} width={7} height={7} fill="#b45309" stroke="#78350f" strokeWidth={0.6} />
                        <path d={`M${x} ${y} L${x + 7} ${y + 7}`} stroke="#78350f" strokeWidth={0.6} />
                    </g>
                );
            })}

            {/* 床（帳篷） */}
            {Array.from({ length: m.beds }, (_, i) => {
                const p = tentAt(i);
                return <path key={i} d={`M${p.x - 9} ${p.y} L${p.x} ${p.y - 12} L${p.x + 9} ${p.y} Z`} fill={i % 2 === 0 ? '#b45309' : '#92400e'} />;
            })}

            {/* 鐘樓：一層一段，蓋滿 5 層加屋頂和鐘 */}
            {Array.from({ length: Math.min(5, m.bellTower) }, (_, i) => (
                <rect key={i} x={312} y={102 - (i + 1) * 11} width={18} height={11} fill={i % 2 === 0 ? '#78716c' : '#a8a29e'} stroke="#57534e" strokeWidth={0.5} />
            ))}
            {m.bellTower >= 5 && (
                <g>
                    <path d="M309 47 L321 36 L333 47 Z" fill="#7f1d1d" />
                    <circle cx={321} cy={42} r={2.5} fill="#facc15" />
                </g>
            )}

            {/* 施工中的鷹架 */}
            {m.building && (
                <g stroke="#a16207" strokeWidth={1.5}>
                    <path d="M290 132 L290 112 M310 132 L310 112 M288 114 L312 114 M288 123 L312 123 M290 132 L310 114" />
                </g>
            )}

            {/* 營火 */}
            {m.campfire && (
                <g>
                    {m.fireLit && m.night && <circle cx={194} cy={128} r={26} fill="url(#colony-glow)" />}
                    <path d="M186 133 L202 129 M186 129 L202 133" stroke="#78350f" strokeWidth={3} strokeLinecap="round" />
                    {m.fireLit && <path d="M189 129 Q194 116 199 129 Z" fill="#f97316" className="motion-safe:animate-pulse" />}
                </g>
            )}

            {/* 木柵：沿著前緣，一座一段 */}
            {Array.from({ length: m.palisades }, (_, seg) => (
                <g key={seg} fill="#92400e">
                    {Array.from({ length: 11 }, (_, k) => <rect key={k} x={64 + seg * 72 + k * 6} y={150} width={3} height={9} />)}
                </g>
            ))}

            {/* 商隊、襲擊者、遠征路標 */}
            {m.caravan && (
                <g>
                    <rect x={356} y={132} width={26} height={10} fill="#a16207" />
                    <path d="M356 132 Q369 118 382 132 Z" fill="#fef3c7" />
                    <circle cx={361} cy={144} r={3} fill="#292524" />
                    <circle cx={377} cy={144} r={3} fill="#292524" />
                </g>
            )}
            {m.raid && (
                <g>
                    <rect x={330} y={HORIZON} width={70} height={SCENE_H - HORIZON} fill="url(#colony-threat)" />
                    {[384, 393, 375].map((x, i) => (
                        <g key={x} fill="#1c1917">
                            <circle cx={x} cy={96 + i * 3} r={3} />
                            <rect x={x - 2.5} y={99 + i * 3} width={5} height={8} />
                        </g>
                    ))}
                </g>
            )}
            {m.away > 0 && (
                <g>
                    <rect x={5} y={128} width={2} height={20} fill="#78350f" />
                    <path d="M7 129 L22 132 L7 136 Z" fill="#dc2626" />
                    <text x={10} y={156} fontSize={8} fill="#1c1917">×{m.away}</text>
                </g>
            )}

            {/* 冬天的雪、晚上變暗（營火光照在變暗之後） */}
            {winter && [[30, 20], [80, 50], [130, 30], [190, 60], [240, 22], [290, 54], [350, 34], [110, 80], [260, 84]].map(([x, y]) => (
                <circle key={`s${x}`} cx={x} cy={y} r={1.3} fill="#ffffff" opacity={0.9} />
            ))}

            {m.figures.map(f => <Person key={f.id} f={f} />)}

            {m.night && <rect width={SCENE_W} height={SCENE_H} fill="#0f172a" opacity={0.3} pointerEvents="none" />}
        </svg>
    );
}

/** 一個殖民者：站、坐、躺，頭上可能有記號（睡覺、受傷、罷工、虛弱、練武的棍子） */
function Person({ f }: { f: Figure }) {
    const { x, y, color } = f;
    return (
        <g>
            <title>{f.name}</title>
            {f.pose === 'lie' ? (
                <g>
                    <rect x={x - 7} y={y - 3} width={9} height={3.5} rx={1} fill={color} />
                    <circle cx={x + 4.5} cy={y - 1.5} r={2.6} fill="#fcd9b6" />
                </g>
            ) : (
                <g>
                    <circle cx={x} cy={y - (f.pose === 'sit' ? 9 : 12)} r={3} fill="#fcd9b6" />
                    <rect x={x - 2.5} y={y - (f.pose === 'sit' ? 6 : 9)} width={5} height={f.pose === 'sit' ? 5 : 7} rx={1} fill={color} />
                    {f.pose === 'stand' && <path d={`M${x - 1.5} ${y - 2} L${x - 2} ${y + 1} M${x + 1.5} ${y - 2} L${x + 2} ${y + 1}`} stroke="#374151" strokeWidth={1.2} />}
                </g>
            )}
            {f.mark === 'zzz' && <text x={x + 4} y={y - 8} fontSize={6} fill="#e2e8f0" fontWeight="bold">z</text>}
            {f.mark === 'hurt' && <path d={`M${x + 6} ${y - 11} L${x + 6} ${y - 5} M${x + 3} ${y - 8} L${x + 9} ${y - 8}`} stroke="#dc2626" strokeWidth={1.8} />}
            {f.mark === 'cloud' && <ellipse cx={x} cy={y - 19} rx={5} ry={2.5} fill="#64748b" />}
            {f.mark === 'weak' && <text x={x + 3} y={y - 6} fontSize={7} fill="#7f1d1d" fontWeight="bold">…</text>}
            {f.mark === 'stick' && <path d={`M${x + 3} ${y - 6} L${x + 8} ${y - 15}`} stroke="#78350f" strokeWidth={1.5} strokeLinecap="round" />}
        </g>
    );
}
