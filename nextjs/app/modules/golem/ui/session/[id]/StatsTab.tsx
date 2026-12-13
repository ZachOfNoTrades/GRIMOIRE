import { ExerciseHistoryEntry } from "../../../types/exercise";
import { HistoryRange } from "../../../utils/format";
import { ExerciseKind, EXERCISE_STAT_LABELS } from "../../../types/exerciseStat";
import { getExerciseStats } from "../../../utils/exerciseStats";
import ProgressionChart from "../../../components/ProgressionChart";
import StatCards from "../../../components/StatCards";

const rangeOptions: { value: HistoryRange; label: string }[] = [
  { value: "6m", label: "6 Months" },
  { value: "1y", label: "1 Year" },
  { value: "all", label: "All" },
  { value: "custom", label: "Date Range" },
];

interface StatsTabProps {
  history: ExerciseHistoryEntry[];
  kind: ExerciseKind;
  loading: boolean;
  range: HistoryRange;
  customStartDate: string;
  customEndDate: string;
  onRangeChange: (range: HistoryRange) => void;
  onCustomDateChange: (startDate: string, endDate: string) => void;
  onNavigateToSession?: (sessionId: string) => void;
}

export default function StatsTab({
  history,
  kind,
  loading,
  range,
  customStartDate,
  customEndDate,
  onRangeChange,
  onCustomDateChange,
  onNavigateToSession,
}: StatsTabProps) {

  // Work out the stat cards and chart for the chosen range
  const stats = getExerciseStats(history, range, kind);

  return (
    <div className="flex flex-col gap-3">

      {/* RANGE FILTER */}
      <div className="flex flex-col gap-2 px-1">

        {/* RANGE DROPDOWN */}
        <select
          value={range}
          onChange={(event) => onRangeChange(event.target.value as HistoryRange)}
          className="input-field !w-auto"
        >
          {rangeOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>

        {/* CUSTOM DATE PICKERS */}
        {range === "custom" && (
          <div className="flex items-center gap-2">

            {/* START DATE */}
            <input
              type="date"
              value={customStartDate}
              onChange={(event) => onCustomDateChange(event.target.value, customEndDate)}
              className="input-field flex-1"
            />

            {/* SEPARATOR */}
            <span className="text-secondary">to</span>

            {/* END DATE */}
            <input
              type="date"
              value={customEndDate}
              onChange={(event) => onCustomDateChange(customStartDate, event.target.value)}
              className="input-field flex-1"
            />
          </div>
        )}
      </div>

      {/* LOADING PLACEHOLDER */}
      {loading ? (
        <div className="flex justify-center items-center py-8">
          <p className="text-secondary">Loading stats...</p>
        </div>

        // EMPTY PLACEHOLDER
      ) : !stats ? (
        <div className="flex justify-center items-center py-8">
          <p className="text-secondary">No stats available.</p>
        </div>
      ) : (
        <>

          {/* STAT CARDS */}
          <StatCards cards={stats.cards} onSelectSession={onNavigateToSession} />

          {/* PROGRESSION CHART */}
          <ProgressionChart
            dataPoints={stats.chart.points}
            title={`${EXERCISE_STAT_LABELS[stats.chart.stat]} Progression`}
            unit={stats.chart.unit}
            formatValue={stats.chart.formatValue}
          />

          {/* INSUFFICIENT DATA NOTE */}
          {stats.chart.points.length === 1 && (
            <p className="text-secondary text-sm text-center">Chart requires 2+ time periods to display.</p>
          )}
        </>
      )}
    </div>
  );
}
