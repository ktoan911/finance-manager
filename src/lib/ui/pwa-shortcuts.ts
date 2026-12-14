/** D30: tham số URL của lối tắt PWA (manifest `shortcuts`). */
export const PWA_SHORTCUT_PARAM = "mo";
export const PWA_SHORTCUTS = ["them-chi", "chup-hoa-don"] as const;
export type PwaShortcut = (typeof PWA_SHORTCUTS)[number];

export function readPwaShortcut(search: string): PwaShortcut | null {
  const value = new URLSearchParams(search).get(PWA_SHORTCUT_PARAM);
  return (PWA_SHORTCUTS as readonly string[]).includes(value ?? "") ? (value as PwaShortcut) : null;
}
