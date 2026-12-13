import type { FeeParams, Side } from "./types";
import { roundDiv } from "./money";

export interface FeeResult {
  amountMilli: number;
  commissionCent: number;
  stampDutyCent: number;
  feeMilli: number;
  netMilli: number;
}

export function computeFees(
  side: Side,
  priceMilli: number,
  quantity: number,
  params: FeeParams,
): FeeResult {
  if (!Number.isInteger(priceMilli) || priceMilli <= 0) {
    throw new Error("价格必须大于 0");
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new Error("数量必须为正整数");
  }
  const amountMilli = priceMilli * quantity;
  const commissionCent = Math.max(
    roundDiv(amountMilli * params.commissionPpm, 10_000_000),
    params.minCommissionCent,
  );
  const stampDutyCent =
    side === "sell"
      ? roundDiv(amountMilli * params.stampDutyPpm, 10_000_000)
      : 0;
  const feeMilli = (commissionCent + stampDutyCent) * 10;
  const netMilli =
    side === "buy" ? amountMilli + feeMilli : amountMilli - feeMilli;
  return { amountMilli, commissionCent, stampDutyCent, feeMilli, netMilli };
}
