export function inquiryProgrammes(inquiry: {
  program: string;
  programs?: string[] | null;
  alsoInterested?: string[];
}) {
  const primary = inquiry.programs?.[0] ?? inquiry.program;
  const additional = [...new Set([...(inquiry.programs?.slice(1) ?? []), ...(inquiry.alsoInterested ?? [])])]
    .filter(programme => programme !== primary);
  return { primary, additional };
}
