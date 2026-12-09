import { fireEvent, screen } from '@testing-library/react';

/**
 * Opens Add it yourself the way a person does: the bottom bar's +, then
 * "Add it yourself" on the Add food sheet. Returns the screen's form.
 */
export async function openAddItem(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Add food' }));
  fireEvent.click(screen.getByRole('button', { name: /Add it yourself/ }));
  await screen.findByRole('heading', { name: 'Add it yourself' });
  return document.querySelector<HTMLElement>('form.add-form')!;
}
