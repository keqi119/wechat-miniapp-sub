import type {PointsCommand, PointsFeeLine, PointsLedger} from './ledger';

type Funding =
  | {kind: 'PAYMENT'; id: string; amountFen: number}
  | {kind: 'DEPOSIT_OFFSET'; id: string; amountFen: number; actualUseEvidenceId?: string};
export interface PointsBillProof {
  customerId: string;
  orderId: string;
  billStatus: string;
  amountFen: number;
  lines: readonly PointsFeeLine[];
  funding: readonly Funding[];
}
interface RefundAllocation {lineId: string; amountFen: number}
export interface PointsRefundProof {
  customerId: string;
  paymentId: string;
  id: string;
  amountFen: number;
  split?: readonly RefundAllocation[];
}
const amount = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 2_147_483_647;
const total = (values: readonly {amountFen: number}[]) => values.reduce((sum, row) => sum + row.amountFen, 0);

/** Internal projection of verified persisted funds, with the exact net payable fee partition. */
export function settledBillPointCommands(proof: PointsBillProof): PointsCommand[] {
  const {customerId, orderId, lines, funding, amountFen} = proof;
  if (proof.billStatus !== 'PAID' || !amount(amountFen) || !lines.length || lines.length > 32 || !funding.length || funding.length > 50 ||
    lines.some(line => line.orderId !== orderId || line.product !== lines[0].product || !amount(line.amountFen)) ||
    new Set(lines.map(line => line.id)).size !== lines.length || total(lines) !== amountFen ||
    funding.some(source => !source.id || !amount(source.amountFen)) ||
    new Set(funding.map(source => JSON.stringify([source.kind, source.id]))).size !== funding.length || total(funding) !== amountFen) return [];
  if (funding.some(source => source.kind === 'DEPOSIT_OFFSET' &&
    (!source.actualUseEvidenceId || lines.length !== 1 ||
      !(lines[0].feeKind === 'SUBSCRIPTION_RENT' || (lines[0].feeKind === 'BLIND_BOX_RETENTION_RENT' && lines[0].product === 'BLIND_BOX'))))) return [];
  if (lines.length > 1 && funding.length > 1) return [];

  return funding.flatMap(source => lines.map(line => ({
    kind: 'SETTLE' as const, customerId, line, sourceType: source.kind, sourceId: source.id,
    amountFen: lines.length === 1 ? source.amountFen : line.amountFen,
    ...(source.kind === 'DEPOSIT_OFFSET' ? {actualUseEvidenceId: source.actualUseEvidenceId} : {}),
  })));
}

/** A partial mixed refund requires apportioned CNY evidence. Undefined means there was no credited payment. */
export function refundedPointCommands(state: PointsLedger, proof: PointsRefundProof): PointsCommand[] | null {
  if (state.customerId !== proof.customerId || !amount(proof.amountFen)) return null;
  const receipts = state.settlements.filter(row => row.sourceType === 'PAYMENT' && row.sourceId === proof.paymentId);
  if (!receipts.length || receipts.every(row => !row.eligible)) return [];
  const remaining = receipts.map(row => ({lineId: row.lineId, amountFen: row.amountFen - row.refundedAmountFen}));
  const capacity = new Map(remaining.map(row => [row.lineId, row.amountFen]));
  const live = remaining.filter(row => row.amountFen > 0);
  const split = proof.split ?? (total(live) === proof.amountFen ? live :
    live.length === 1 ? [{lineId: live[0].lineId, amountFen: proof.amountFen}] : null);
  if (!split || !split.length || split.length > 32 || total(split) !== proof.amountFen ||
    new Set(split.map(row => row.lineId)).size !== split.length ||
    split.some(row => !amount(row.amountFen) || row.amountFen > (capacity.get(row.lineId) ?? 0))) return null;
  return split.map(row => ({
    kind: 'REFUND', customerId: proof.customerId, refundId: proof.id, lineId: row.lineId,
    sourceType: 'PAYMENT', sourceId: proof.paymentId, amountFen: row.amountFen,
  }));
}
