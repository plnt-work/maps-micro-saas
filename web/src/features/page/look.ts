/**
 * How much of a business's own colour its page shows.
 *
 * TEMPORARY. Three treatments are on offer while the look is being chosen;
 * `?look=plain|mark|tint` on the map page or the editor switches between
 * them. Once one is picked, delete the other two, this file's URL reading,
 * and (for "plain") the sign colour in the page document and its editor.
 *
 *   plain  no colour: black, white and cool grey only
 *   mark   the same, with a small letter tile in the business's colour
 *   tint   the same, with the top of the page washed in a faint tint of it
 */
export type Look = "plain" | "mark" | "tint";

const LOOKS: Look[] = ["plain", "mark", "tint"];

export const DEFAULT_LOOK: Look = "plain";

/** Whether a look uses the business's colour at all. */
export function usesColour(look: Look): boolean {
  return look !== "plain";
}

export function lookFromUrl(search: string = window.location.search): Look {
  const asked = new URLSearchParams(search).get("look") as Look | null;
  return asked && LOOKS.includes(asked) ? asked : DEFAULT_LOOK;
}
