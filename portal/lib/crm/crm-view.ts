/** Legacy Journey builder URLs open the visual Workflows builder. */
export function canonicalCRMView(view: string | null | undefined): string | null {
  if (!view) return null;
  return view === "journeys" ? "workflows" : view;
}
