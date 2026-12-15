'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

/**
 * One address drawn whole, with a button that copies it: the connected
 * wallet's (a seller gives it to a buyer), the referee's (both sides see
 * exactly who decides) and the test XLM's own (pasted on Tellop's Stellar
 * page before publishing).
 *
 * The whole address is always on screen, so it can be read and selected where
 * copying is not allowed (Tellop's preview, an old browser).
 */

/** How the last press of "Copy the address" ended, and for which address. */
type Copied = { readonly address: string; readonly ok: boolean };

export function CopyAddress({ address, locale }: { readonly address: string; readonly locale: Locale }) {
  const [copied, setCopied] = useState<Copied | null>(null);
  // A line about another address (the wallet was switched) is not shown for this one.
  const outcome = copied !== null && copied.address === address ? copied : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied({ address, ok: true });
    } catch {
      // Not allowed here: the address stays on screen to select.
      setCopied({ address, ok: false });
    }
  };

  return (
    <div className="copy-address">
      <p className="whole-address">{address}</p>
      <div>
        <Button onClick={() => void copy()} size="sm" variant="outline">
          {outcome !== null && outcome.ok ? <Check aria-hidden="true" data-icon="inline-start" /> : <Copy aria-hidden="true" data-icon="inline-start" />}
          {t('trade.copyAddress', locale)}
        </Button>
        <span aria-atomic="true" role="status">
          {outcome === null ? null : t(outcome.ok ? 'trade.copied' : 'trade.copyFailed', locale)}
        </span>
      </div>
    </div>
  );
}
