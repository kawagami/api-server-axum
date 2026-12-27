import { useId, type ReactNode } from 'react';

const SHIELD = 'M20 2.5C26 5 32 6 37 5.5V23c0 10-7 16-17 20.5C10 39 3 33 3 23V5.5C8 6 14 5 20 2.5z';

/// 十個座位各一面盾：底色、分割、圖案三者都不同，色弱或只看輪廓也分得出來。
/// ⚠️ 只跟座位號有關，不能跟角色有關。底色避開正紅與正綠（桌上代表否決／贊成、壞人／好人）、圖案避開劍與皇冠（刺客、隊長）
const CRESTS: { field: string; art: ReactNode }[] = [
    { field: '#1e3a8a', art: <path d="M16.5 0h7v15H40v7H23.5v24h-7V22H0v-7h16.5z" fill="#fcd34d" /> },                              // 十字
    { field: '#b45309', art: <path d="M0 32 20 14l20 18v10L20 24 0 42z" fill="#1c1917" /> },                                              // 人字紋
    { field: '#6b21a8', art: <path d="M25 10a12 12 0 1 0 0 23 10 10 0 1 1 0-23z" fill="#f5f5f4" /> },                                     // 新月
    { field: '#115e59', art: <path d="M0 14q5-5 10 0t10 0 10 0 10 0M0 23q5-5 10 0t10 0 10 0 10 0M0 32q5-5 10 0t10 0 10 0 10 0" fill="none" stroke="#ccfbf1" strokeWidth="3.5" /> }, // 波浪
    { field: '#27272a', art: <path d="m20 9 3.3 8.5 9.2.5-7.2 5.7 2.4 8.9L20 27.6l-7.7 5 2.4-8.9L7.5 18l9.2-.5z" fill="#fbbf24" /> }, // 星
    { field: '#9a3412', art: <path d="M-2 4 4-2l40 40-6 8z" fill="#fef3c7" /> },                                                          // 斜帶
    { field: '#e7e5e4', art: <path d="M20 0h20v21H20zM0 21h20v25H0z" fill="#1e40af" /> },                                                 // 四分
    { field: '#0369a1', art: <path d="M11 34V20h-1v-8h4v3h4v-3h4v3h4v-3h4v8h-1v14h-6v-6a3 3 0 0 0-6 0v6z" fill="#f5f5f4" /> },             // 城塔
    { field: '#9d174d', art: <path d="M12.5 10a4.5 4.5 0 1 0 .01 0zM27.5 10a4.5 4.5 0 1 0 .01 0zM20 24a4.5 4.5 0 1 0 .01 0z" fill="#fcd34d" /> }, // 三圓
    { field: '#4d5d1e', art: <path d="M20 7 31 21.5 20 36 9 21.5zM20 15l-5 6.5 5 6.5 5-6.5z" fill="#fef9c3" fillRule="evenodd" /> }, // 菱形
];

/// 座位的騎士紋章。描邊顏色由 className 的 text-* 決定（隊員、目標、自己）
export function AvalonCrest({ seat, dashed, className }: { seat: number; dashed?: boolean; className?: string }) {
    const id = useId();
    const { field, art } = CRESTS[seat % CRESTS.length];
    return (
        <svg viewBox="0 0 40 46" aria-hidden="true" className={className}>
            <clipPath id={id}><path d={SHIELD} /></clipPath>
            <g clipPath={`url(#${id})`}>
                <rect width="40" height="46" fill={field} />
                {art}
                <path d="M20 0h20v46H20z" fill="#000" opacity="0.14" />
            </g>
            <path d={SHIELD} fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray={dashed ? '5 3' : undefined} />
        </svg>
    );
}
