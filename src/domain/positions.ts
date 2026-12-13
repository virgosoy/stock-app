import type { OpeningPosition, Trade } from "./types";
import { roundDiv } from "./money";
import { computeFees } from "./fees";

export interface PositionState {
  instrumentId: string;
  quantity: number;
  costMilli: number;
  realizedMilli: number;
  unitCostMilli: number;
  tradeCount: number;
  historicalTradeCount: number;
}

export function latestOpeningByInstrument(
  openings: OpeningPosition[],
): Map<string, OpeningPosition> {
  const map = new Map<string, OpeningPosition>();
  for (const opening of openings) {
    const existing = map.get(opening.instrumentId);
    if (!existing || opening.effectiveAt > existing.effectiveAt) {
      map.set(opening.instrumentId, opening);
    }
  }
  return map;
}

export function sortTrades(trades: Trade[]): Trade[] {
  return [...trades].sort(
    (a, b) => a.tradedAt - b.tradedAt || a.createdAt - b.createdAt,
  );
}

export function isBackfilled(
  trade: Trade,
  opening: OpeningPosition | undefined,
): boolean {
  return Boolean(opening && trade.tradedAt < opening.effectiveAt);
}

export function derivePosition(
  instrumentId: string,
  trades: Trade[],
  opening?: OpeningPosition,
): PositionState {
  const sorted = sortTrades(trades.filter((t) => t.instrumentId === instrumentId));
  let quantity = opening?.quantity ?? 0;
  let costMilli = opening?.costMilli ?? 0;
  let realizedMilli = 0;
  let tradeCount = 0;
  let historicalTradeCount = 0;

  for (const trade of sorted) {
    if (opening && trade.tradedAt < opening.effectiveAt) {
      historicalTradeCount += 1;
      continue;
    }
    tradeCount += 1;
    const fees = computeFees(trade.side, trade.priceMilli, trade.quantity, {
      minCommissionCent: trade.minCommissionCent,
      commissionPpm: trade.commissionPpm,
      stampDutyPpm: trade.stampDutyPpm,
    });

    if (trade.side === "buy") {
      quantity += trade.quantity;
      costMilli += fees.amountMilli + fees.feeMilli;
    } else {
      const costRemoved =
        quantity > 0 ? roundDiv(costMilli * trade.quantity, quantity) : 0;
      realizedMilli += fees.amountMilli - fees.feeMilli - costRemoved;
      quantity -= trade.quantity;
      costMilli = quantity > 0 ? costMilli - costRemoved : 0;
      if (quantity <= 0) costMilli = 0;
    }
  }

  return {
    instrumentId,
    quantity,
    costMilli,
    realizedMilli,
    unitCostMilli: quantity > 0 ? roundDiv(costMilli, quantity) : 0,
    tradeCount,
    historicalTradeCount,
  };
}

export function deriveAllPositions(
  trades: Trade[],
  openings: OpeningPosition[],
): PositionState[] {
  const openingsByInstrument = latestOpeningByInstrument(openings);
  const ids = new Set<string>();
  for (const trade of trades) ids.add(trade.instrumentId);
  for (const opening of openings) ids.add(opening.instrumentId);
  return [...ids]
    .map((id) => derivePosition(id, trades, openingsByInstrument.get(id)))
    .filter((position) => position.quantity !== 0 || position.tradeCount > 0);
}
