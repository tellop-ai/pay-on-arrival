/**
 * What `alert-dialog.jsx` takes, for screens written in TypeScript.
 *
 * The kit's pieces are JavaScript, and TypeScript works out a JavaScript
 * piece's properties from the way it takes them apart, so it believes
 * `className` is required. This file says what the pieces this app uses
 * really take: the window that asks before a step that cannot be taken back,
 * its heading, its words and its two buttons. It describes the pieces and
 * changes nothing in them.
 */

import type { ComponentProps, JSX, ReactNode } from 'react';

import type { ButtonSize, ButtonVariant } from './button';

type DivProps = ComponentProps<'div'>;

export declare function AlertDialog(props: {
  /** Whether the window is open: the screen holds this. */
  readonly open?: boolean;
  /** Base UI: called when the window asks to open or close (Cancel, the Escape key). */
  readonly onOpenChange?: (open: boolean, details: unknown) => void;
  readonly children?: ReactNode;
}): JSX.Element;
export declare function AlertDialogContent(props: DivProps & { readonly size?: 'default' | 'sm' }): JSX.Element;
export declare function AlertDialogHeader(props: DivProps): JSX.Element;
export declare function AlertDialogFooter(props: DivProps): JSX.Element;
export declare function AlertDialogTitle(props: ComponentProps<'h2'>): JSX.Element;
export declare function AlertDialogDescription(props: ComponentProps<'p'>): JSX.Element;
/** The button that goes ahead: the kit's `Button`. It does not close the window itself. */
export declare function AlertDialogAction(
  props: ComponentProps<'button'> & { readonly variant?: ButtonVariant; readonly size?: ButtonSize },
): JSX.Element;
/** The button that closes the window and changes nothing. */
export declare function AlertDialogCancel(
  props: ComponentProps<'button'> & { readonly variant?: ButtonVariant; readonly size?: ButtonSize },
): JSX.Element;
