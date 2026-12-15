import type { ReactNode } from 'react';

import type { DealStamp } from './trade-view.ts';

/**
 * A rubber stamp: a short word in a double frame, set a little askew. It
 * marks how a deal stands once it is more than simply open: "In dispute" in
 * the look's red, "Paid" in its blue, "Returned" in ink.
 *
 * It only draws. The word comes from `stampWords` in `trade-words.ts`, and
 * the colour and the frame from `globals.css` (`.stamp`), by `data-stamp`.
 */
export function Stamp({ kind, children }: { readonly kind: DealStamp; readonly children: ReactNode }) {
  return (
    <span className="stamp" data-stamp={kind}>
      {children}
    </span>
  );
}
