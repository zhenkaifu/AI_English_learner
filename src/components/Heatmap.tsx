import { useMemo } from "react";

type Day = { day: string; count: number; wrong: number };

const CELL = 11;
const GAP = 3;

function color(count: number): string {
  if (count <= 0) return "bg-gray-100";
  if (count < 10) return "bg-emerald-200";
  if (count < 25) return "bg-emerald-400";
  return "bg-emerald-600";
}

/** GitHub-style activity heatmap: columns are weeks, rows are weekdays. */
export default function Heatmap({ days }: { days: Day[] }) {
  const weeks = useMemo(() => {
    if (days.length === 0) return [] as Day[][];
    // pad the front so the first day aligns to its weekday (Mon=0 … Sun=6)
    const first = new Date(days[0].day + "T00:00:00");
    const lead = (first.getDay() + 6) % 7;
    const padded: (Day | null)[] = [
      ...Array<null>(lead).fill(null),
      ...days,
    ];
    const out: (Day | null)[][] = [];
    for (let i = 0; i < padded.length; i += 7) {
      const col = padded.slice(i, i + 7);
      while (col.length < 7) col.push(null);
      out.push(col);
    }
    return out as Day[][];
  }, [days]);

  return (
    <div className="overflow-x-auto pb-1">
      <div className="flex gap-[3px]" style={{ minWidth: weeks.length * (CELL + GAP) }}>
        {weeks.map((week, wi) => (
          <div key={wi} className="flex flex-col gap-[3px]">
            {week.map((d, di) =>
              d ? (
                <div
                  key={di}
                  title={`${d.day} · 练习 ${d.count} 次${d.wrong ? ` · 错 ${d.wrong} 次` : ""}`}
                  className={`rounded-[3px] ${color(d.count)}`}
                  style={{ width: CELL, height: CELL }}
                />
              ) : (
                <div key={di} style={{ width: CELL, height: CELL }} />
              ),
            )}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-end gap-1 text-[10px] text-gray-400">
        少
        <span className="inline-block h-[10px] w-[10px] rounded-[3px] bg-gray-100" />
        <span className="inline-block h-[10px] w-[10px] rounded-[3px] bg-emerald-200" />
        <span className="inline-block h-[10px] w-[10px] rounded-[3px] bg-emerald-400" />
        <span className="inline-block h-[10px] w-[10px] rounded-[3px] bg-emerald-600" />
        多
      </div>
    </div>
  );
}
