export function canPrintReport(online: boolean, loaded: boolean, failed: boolean, refreshing: boolean) {
  return online && loaded && !failed && !refreshing;
}

/** Never offer a partial preview for a server operation that spans all open ledgers. */
export function bulkReadiness(sources: Array<{ isError: boolean; isPending: boolean; fetchStatus: string }>) {
  if (sources.some((q) => q.isError)) return "error";
  if (sources.some((q) => q.isPending || q.fetchStatus !== "idle")) return "pending";
  return "ready";
}

export function groupTransfers<T extends { fromMemberId: string; toMemberId: string }>(rows: T[], viewerId?: string) {
  const personal = (tr: T) => tr.fromMemberId === viewerId || tr.toMemberId === viewerId;
  return [
    {
      heading: "settle.receipt.yourTransfers",
      rows: [
        ...rows.filter((tr) => tr.fromMemberId === viewerId),
        ...rows.filter((tr) => tr.toMemberId === viewerId && tr.fromMemberId !== viewerId),
      ],
    },
    {
      heading: rows.some(personal) ? "settle.receipt.rest" : "settle.whoHeading",
      rows: rows.filter((tr) => !personal(tr)),
    },
  ].filter((group) => group.rows.length > 0);
}
