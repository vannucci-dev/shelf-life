import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { addDays, toLocalIsoDate } from '../domain';
import { ManualAddForm } from './ManualAddForm';

function form(onSubmit = vi.fn(async () => {})) {
  render(<ManualAddForm defaultLocation="fridge" onSubmit={onSubmit} />);
  return onSubmit;
}

describe('Add it yourself', () => {
  it('estimates a date from the name when there is none (Req 4.1)', async () => {
    const onSubmit = form();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Leftover curry' } });
    fireEvent.click(screen.getByRole('button', { name: 'More quantity' }));
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'portions' } });
    expect(screen.getByRole('note')).toHaveTextContent('We’ll estimate about 2 days');
    expect(screen.getByRole('note')).toHaveTextContent('Leftovers in the fridge.');

    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Leftover curry',
      location: 'fridge',
      source: 'manual',
      quantity: 2,
      unit: 'portions',
      category: 'leftovers',
      expiry_date: addDays(toLocalIsoDate(), 2),
      expiry_kind: 'estimated',
    });
  });

  it('takes the date from the pack, and asks for it once a date type is picked', async () => {
    const onSubmit = form();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mozzarella' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use by' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Add the date from the pack');
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Use by date'), { target: { value: '2099-01-05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));
    await vi.waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ expiry_date: '2099-01-05', expiry_kind: 'use_by' }),
      ),
    );
  });

  it('adds spices with no date, and names the place on the button', async () => {
    const onSubmit = form();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Smoked paprika' } });
    fireEvent.click(screen.getByRole('button', { name: 'Spices' }));
    expect(screen.getByRole('note')).toHaveTextContent('Fine for things that keep');
    fireEvent.click(screen.getByRole('button', { name: 'Add to Spice rack' }));
    await vi.waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ location: 'spice_rack', expiry_kind: 'none' }),
      ),
    );
  });

  it('needs a name', () => {
    const onSubmit = form();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Fridge' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give it a name.');
    expect(screen.getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
