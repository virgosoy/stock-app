import type { PositionState } from "./positions";
import type { QuoteSnapshot } from "./quotes";

export interface PositionValuation {
  marketValueMilli: number | null;
  floatingPnlMilli: number | null;
}

export type PositionInput = Pick<
  PositionState,
  "instrumentId" | "quantity" | "costMilli"
>;

export interface PortfolioSummary {
  totalMarketValueMilli: number | null;
  totalFloatingPnlMilli: number | null;
  missingQuoteCount: number;
}

function hasUsableQuote(
  quote: QuoteSnapshot | undefined,
): quote is QuoteSnapshot & { lastMilli: number } {
  return Boolean(quote && quote.lastMilli !== null && quote.lastMilli > 0);
}

export function valuePosition(
  position: Pick<PositionState, "quantity" | "costMilli">,
  quote: QuoteSnapshot | undefined,
): PositionValuation {
  if (!hasUsableQuote(quote)) {
    return { marketValueMilli: null, floatingPnlMilli: null };
  }
  const marketValueMilli = quote.lastMilli * position.quantity;
  return {
    marketValueMilli,
    floatingPnlMilli: marketValueMilli - position.costMilli,
  };
}

export function summarizePositions(
  positions: PositionInput[],
  quotes: ReadonlyMap<string, QuoteSnapshot>,
): PortfolioSummary {
  let totalMarketValueMilli = 0;
  let totalFloatingPnlMilli = 0;
  let valuedCount = 0;
  let missingQuoteCount = 0;

  for (const position of positions) {
    if (position.quantity === 0) continue;
    const valuation = valuePosition(position, quotes.get(position.instrumentId));
    if (valuation.marketValueMilli === null) {
      missingQuoteCount += 1;
      continue;
    }
    valuedCount += 1;
    totalMarketValueMilli += valuation.marketValueMilli;
    totalFloatingPnlMilli += valuation.floatingPnlMilli ?? 0;
  }

  return {
    totalMarketValueMilli: valuedCount > 0 ? totalMarketValueMilli : null,
    totalFloatingPnlMilli: valuedCount > 0 ? totalFloatingPnlMilli : null,
    missingQuoteCount,
  };
}
