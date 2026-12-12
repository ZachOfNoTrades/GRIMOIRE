import { EXERCISE_STAT_LABELS, LOWER_IS_BETTER_STATS, StatCardData } from "../types/exerciseStat";

interface StatCardsProps {
  cards: StatCardData[];
  onSelectSession?: (sessionId: string) => void; // Called with the session a card's best set came from when the card is clicked
}

// Show an exercise's stat cards in one row, two to a row when the row is narrow
export default function StatCards({ cards, onSelectSession }: StatCardsProps) {
  return (

    // STAT CARDS
    <div className="stat-section-pairs">
      <div className="stat-section">
        {cards.map((card) => (

          // STAT CARD
          <div
            key={card.stat}
            className={`stat-card ${onSelectSession ? "cursor-pointer" : ""}`}
            onClick={() => onSelectSession?.(card.sessionId)}
          >

            {/* LABEL */}
            <p className="stat-label">{EXERCISE_STAT_LABELS[card.stat]}</p>

            {/* VALUE + TREND */}
            <div className="flex flex-wrap items-baseline gap-x-2">
              <p className="stat-value">{card.value}</p>

              {/* TREND INDICATOR */}
              {card.trendPercent !== null && card.trendPercent !== 0 && (
                <span
                  className="text-xs font-medium"
                  style={{ color: (LOWER_IS_BETTER_STATS.has(card.stat) ? card.trendPercent < 0 : card.trendPercent > 0) ? "var(--alert-green-text)" : "var(--alert-red-text)" }} // Green when the stat moved the better way
                >
                  {card.trendPercent > 0 ? "+" : ""}{card.trendPercent}%
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
