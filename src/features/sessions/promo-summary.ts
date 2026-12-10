import { GROUP_DISCOUNT_TIERS, quoteRate, tierRangeLabel } from "@/features/sessions/pricing";
import { formatPesos } from "@/features/shared/money";

export type PromoCell = {
  applicants: number;
  totalCentavos: number;
  eachCentavos: number;
};

export type PromoRow = {
  id: "individual" | "small_group" | "big_group";
  label: string;
  earlyBird: PromoCell | null;
  regular: PromoCell;
};

function cell(unitCentavos: number, applicants: number): PromoCell {
  const { totalCentavos } = quoteRate(unitCentavos, applicants);
  return { applicants, totalCentavos, eachCentavos: Math.round(totalCentavos / applicants) };
}

/* One row for an individual and one per group tier, priced at each tier's minimum applicants. */
export function promoSummaryRows(regularCentavos: number, earlyBirdCentavos: number | null): PromoRow[] {
  const individual: PromoRow = {
    id: "individual",
    label: "Individual (1)",
    earlyBird: earlyBirdCentavos === null ? null : cell(earlyBirdCentavos, 1),
    regular: cell(regularCentavos, 1)
  };

  const groups = GROUP_DISCOUNT_TIERS.map(
    (tier): PromoRow => ({
      id: tier.id,
      label: `${tier.label} (${tierRangeLabel(tier)}) · ${tier.percent}% off`,
      earlyBird: earlyBirdCentavos === null ? null : cell(earlyBirdCentavos, tier.minApplicants),
      regular: cell(regularCentavos, tier.minApplicants)
    })
  );

  return [individual, ...groups];
}

/* "₱5,500", or "₱26,125 for 5 · ₱5,225 each" for a group. */
export function formatPromoCell(promo: PromoCell) {
  if (promo.applicants === 1) return formatPesos(promo.totalCentavos);
  return `${formatPesos(promo.totalCentavos)} for ${promo.applicants} · ${formatPesos(promo.eachCentavos)} each`;
}

/* "Saves ₱1,000 (15%) per person", or null when there is nothing to save. */
export function earlyBirdSavingText(regularCentavos: number | null, earlyBirdCentavos: number | null) {
  if (regularCentavos === null || earlyBirdCentavos === null) return null;

  const saving = regularCentavos - earlyBirdCentavos;
  if (saving <= 0 || regularCentavos === 0) return null;

  const percent = Math.round((saving * 100) / regularCentavos);
  return `Saves ${formatPesos(saving)} (${percent}%) per person`;
}

export const GROUP_DISCOUNT_NOTE = `Group discounts are fixed: ${GROUP_DISCOUNT_TIERS.map(
  (tier) => `${tier.percent}% off for ${tierRangeLabel(tier)} applicants`
).join(", ")}.`;
