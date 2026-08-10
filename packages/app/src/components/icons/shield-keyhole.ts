import { createLucideIcon } from "lucide-react";

/**
 * Shield-keyhole — not shipped by lucide-react@0.577; hand-authored in lucide's
 * style (24 grid, stroke 2, round caps) so it behaves like any native lucide
 * icon (accepts size/className, honors currentColor). Shield outline + keyhole.
 */
export const ShieldKeyhole = createLucideIcon("ShieldKeyhole", [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "shield",
    },
  ],
  ["circle", { cx: "12", cy: "10", r: "1.6", key: "kh-hole" }],
  ["path", { d: "M12 11.6v3", key: "kh-stem" }],
]);
