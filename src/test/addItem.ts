import { fireEvent, screen } from '@testing-library/react';

/**
 * Opens the manual add form the way a person does: the bottom bar's +,
 * then "Add it yourself" on the Add food sheet. Returns the "Add item" dialog.
 */
export async function openAddItem(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Add food' }));
  fireEvent.click(screen.getByRole('button', { name: /Add it yourself/ }));
  return screen.getByRole('dialog', { name: 'Add item' });
}
