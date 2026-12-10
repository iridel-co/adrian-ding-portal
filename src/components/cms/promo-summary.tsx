import type { ReactNode } from "react";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  formatPromoCell,
  GROUP_DISCOUNT_NOTE,
  promoSummaryRows
} from "@/features/sessions/promo-summary";

type PromoSummaryProps = {
  regularCentavos: number | null;
  /* Null hides the early bird column. */
  earlyBirdCentavos: number | null;
};

export function PromoSummary({ regularCentavos, earlyBirdCentavos }: PromoSummaryProps) {
  if (regularCentavos === null) {
    return (
      <PromoSummaryFrame>
        <p className="text-sm text-muted-foreground">Add a regular price to see the promo summary.</p>
      </PromoSummaryFrame>
    );
  }

  const rows = promoSummaryRows(regularCentavos, earlyBirdCentavos);
  const hasEarlyBird = earlyBirdCentavos !== null;

  return (
    <PromoSummaryFrame>
      <div className="hidden overflow-hidden rounded-lg border sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Booking</TableHead>
              {hasEarlyBird && <TableHead>Early bird</TableHead>}
              <TableHead>Regular</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="whitespace-normal font-medium">{row.label}</TableCell>
                {row.earlyBird && (
                  <TableCell className="whitespace-normal tabular-nums">{formatPromoCell(row.earlyBird)}</TableCell>
                )}
                <TableCell className="whitespace-normal tabular-nums">{formatPromoCell(row.regular)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="flex flex-col divide-y rounded-lg border sm:hidden">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-col gap-1 px-3 py-2.5 text-sm">
            <span className="font-medium">{row.label}</span>
            {row.earlyBird && (
              <span className="tabular-nums">
                <span className="text-muted-foreground">Early bird: </span>
                {formatPromoCell(row.earlyBird)}
              </span>
            )}
            <span className="tabular-nums">
              <span className="text-muted-foreground">Regular: </span>
              {formatPromoCell(row.regular)}
            </span>
          </li>
        ))}
      </ul>

      <p className="text-xs text-muted-foreground">{GROUP_DISCOUNT_NOTE}</p>
    </PromoSummaryFrame>
  );
}

function PromoSummaryFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-muted-foreground">Promo summary</h3>
      {children}
    </div>
  );
}
