'use client';

import { useId, useState } from 'react';
import type { FormEvent } from 'react';

import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { MOST_DESCRIPTION_BYTES } from '../lib/stellar/escrow.ts';
import type { DealChange } from '../lib/stellar/escrow.ts';

import { amountProblemWords } from './amount-text.ts';
import { OutcomeLine } from './deal-card.tsx';
import type { ChangeOutcome } from './deal-card.tsx';
import { checkOpenDeal } from './trade-view.ts';
import type { OpenDealCheck } from './trade-view.ts';
import { descriptionProblemWords, sellerProblemWords } from './trade-words.ts';
import { WaitButton, useWait } from './wallet-card.tsx';
import type { ChangeStage } from './wallet-wait.ts';

/**
 * The buyer's form: the seller's wallet address, an amount of test XLM and a
 * short description. Pressing it moves the amount from the connected wallet
 * into the contract.
 *
 * What was typed is checked first, the way the contract will check it
 * (`checkOpenDeal` in `trade-view.ts`), and every problem shows under its own
 * field. The fields are cleared only after the network confirmed the deal; a
 * press that did not go through keeps the person's words. Every press first
 * takes the line about the last deal away, so an old "the deal is open" never
 * stands beside a new problem.
 */

type OpenChange = Extract<DealChange, { readonly kind: 'open' }>;

type Problems = Extract<OpenDealCheck, { readonly ok: false }>;

const NO_PROBLEMS: Problems = Object.freeze({ ok: false, seller: null, amount: null, description: null });

export function OpenDealForm(props: {
  readonly locale: Locale;
  /** The connected wallet, which becomes the buyer. */
  readonly wallet: string;
  readonly referee: string;
  /** A change is underway somewhere on the page: the button rests. */
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly outcome: ChangeOutcome | null;
  readonly outside: boolean;
  /** Opens the deal, reporting each step; answers whether the network confirmed it. */
  readonly onOpen: (change: OpenChange, onStage: (stage: ChangeStage) => void) => Promise<boolean>;
  /** The person pressed again: the line about the last deal leaves the form, whatever this press comes to. */
  readonly onTryAgain: () => void;
}) {
  const { locale, busy } = props;
  const ids = useId();
  const [seller, setSeller] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [problems, setProblems] = useState<Problems>(NO_PROBLEMS);
  const { wait, run } = useWait();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    props.onTryAgain();
    const check = checkOpenDeal({ seller, amount, description }, props.wallet, props.referee, locale);
    setProblems(check.ok ? NO_PROBLEMS : check);
    if (!check.ok) return;
    const opened = await run((onStage) => props.onOpen(check.change, onStage), props.onBusy);
    if (!opened) return;
    setSeller('');
    setAmount('');
    setDescription('');
  };

  const sellerWords = problems.seller === null ? null : sellerProblemWords(problems.seller, locale);
  const amountWords = problems.amount === null ? null : amountProblemWords(problems.amount, locale);
  const descriptionWords =
    problems.description === null ? null : descriptionProblemWords(problems.description, MOST_DESCRIPTION_BYTES, locale);

  return (
    <Card>
      <CardHeader>
        <h2 className="trade-card-title">{t('trade.openTitle', locale)}</h2>
        <CardDescription>{t('trade.openIntro', locale)}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="open-form" noValidate onSubmit={submit}>
          <Field className="open-form-wide" data-invalid={sellerWords !== null}>
            <FieldLabel htmlFor={`${ids}-seller`}>{t('trade.sellerLabel', locale)}</FieldLabel>
            <Input
              aria-invalid={sellerWords !== null}
              autoCapitalize="characters"
              autoComplete="off"
              disabled={wait !== null}
              id={`${ids}-seller`}
              onChange={(event) => setSeller(event.target.value)}
              spellCheck={false}
              value={seller}
            />
            <FieldDescription>{t('trade.sellerHint', locale)}</FieldDescription>
            {sellerWords === null ? null : <FieldError>{sellerWords}</FieldError>}
          </Field>
          <Field data-invalid={amountWords !== null}>
            <FieldLabel htmlFor={`${ids}-amount`}>{t('trade.amountLabel', locale)}</FieldLabel>
            <Input
              aria-invalid={amountWords !== null}
              autoComplete="off"
              disabled={wait !== null}
              id={`${ids}-amount`}
              inputMode="decimal"
              onChange={(event) => setAmount(event.target.value)}
              value={amount}
            />
            {amountWords === null ? null : <FieldError>{amountWords}</FieldError>}
          </Field>
          <Field data-invalid={descriptionWords !== null}>
            <FieldLabel htmlFor={`${ids}-description`}>{t('trade.descriptionLabel', locale)}</FieldLabel>
            <Input
              aria-invalid={descriptionWords !== null}
              autoComplete="off"
              disabled={wait !== null}
              id={`${ids}-description`}
              onChange={(event) => setDescription(event.target.value)}
              value={description}
            />
            <FieldDescription>{t('trade.descriptionHint', locale)}</FieldDescription>
            {descriptionWords === null ? null : <FieldError>{descriptionWords}</FieldError>}
          </Field>
          <div className="open-form-wide open-form-end">
            <WaitButton busy={busy} locale={locale} type="submit" wait={wait}>
              {t('trade.openAction', locale)}
            </WaitButton>
            <OutcomeLine locale={locale} outcome={props.outcome} outside={props.outside} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
