const DAY_MS = 86_400_000;
const parse = (date: string) => Date.parse(`${date}T00:00:00Z`);
const format = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** YYYY-MM-DD 的區間（兩端皆含）切成每段最多 `maxDays` 天，由近到遠 */
export function splitDateRange(from: string, to: string, maxDays: number): { from: string; to: string }[] {
    const out: { from: string; to: string }[] = [];
    const start = parse(from);
    for (let end = parse(to); end >= start; end -= maxDays * DAY_MS) {
        out.push({ from: format(Math.max(start, end - (maxDays - 1) * DAY_MS)), to: format(end) });
    }
    return out;
}
