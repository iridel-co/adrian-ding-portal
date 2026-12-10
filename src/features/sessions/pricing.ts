import { manilaToday } from "@/features/shared/time";

export type GroupDiscountTier = {
  id: "small_group" | "big_group";
  label: string;
  minApplicants: number;
  maxApplicants: number | null;
  percent: number;
};

/* Fixed group discounts. A booking of 1 to 4 applicants gets no discount. */
export const GROUP_DISCOUNT_TIERS: readonly GroupDiscountTier[] = [
  { id: "small_group", label: "Small group", minApplicants: 5, maxApplicants: 9, percent: 5 },
  { id: "big_group", label: "Big group", minApplicants: 10, maxApplicants: null, percent: 10 }
];

export type PriceRate = "regular" | "early_bird";

export type EarlyBirdState = "upcoming" | "active" | "ended";

/* The pricing fields of a workshop session. Dates are Manila "YYYY-MM-DD". */
export type SessionPricing = {
  priceCentavos: number;
  earlyBirdPriceCentavos: number | null;
  earlyBirdStartsOn: string | null;
  earlyBirdEndsOn: string | null;
};

export type Quote = {
  rate: PriceRate;
  unitCentavos: number;
  applicants: number;
  tier: GroupDiscountTier | null;
  subtotalCentavos: number;
  discountCentavos: number;
  totalCentavos: number;
};

export function groupTierFor(applicants: number) {
  return (
    GROUP_DISCOUNT_TIERS.find(
      (tier) =>
        applicants >= tier.minApplicants &&
        (tier.maxApplicants === null || applicants <= tier.maxApplicants)
    ) ?? null
  );
}

/* The early bird range relative to the Manila date of now, or null without an early bird rate. */
export function earlyBirdState(session: SessionPricing, now: Date = new Date()): EarlyBirdState | null {
  if (
    session.earlyBirdPriceCentavos === null ||
    session.earlyBirdStartsOn === null ||
    session.earlyBirdEndsOn === null
  ) {
    return null;
  }

  const today = manilaToday(now);
  if (today < session.earlyBirdStartsOn) return "upcoming";
  if (today > session.earlyBirdEndsOn) return "ended";
  return "active";
}

export function rateInEffect(session: SessionPricing, now: Date = new Date()): PriceRate {
  return earlyBirdState(session, now) === "active" ? "early_bird" : "regular";
}

/* Discount rounds half up to the nearest centavo, in integer math. */
export function quoteRate(unitCentavos: number, applicants: number) {
  const tier = groupTierFor(applicants);
  const subtotalCentavos = unitCentavos * applicants;
  const discountCentavos = tier ? Math.floor((subtotalCentavos * tier.percent + 50) / 100) : 0;

  return {
    unitCentavos,
    applicants,
    tier,
    subtotalCentavos,
    discountCentavos,
    totalCentavos: subtotalCentavos - discountCentavos
  };
}

export function quoteSession(session: SessionPricing, applicants: number, now: Date = new Date()): Quote {
  const rate = rateInEffect(session, now);
  const unitCentavos =
    rate === "early_bird" && session.earlyBirdPriceCentavos !== null
      ? session.earlyBirdPriceCentavos
      : session.priceCentavos;

  return { rate, ...quoteRate(unitCentavos, applicants) };
}

/* "5-9" or "10+". */
export function tierRangeLabel(tier: GroupDiscountTier) {
  return tier.maxApplicants === null
    ? `${tier.minApplicants}+`
    : `${tier.minApplicants}-${tier.maxApplicants}`;
}
