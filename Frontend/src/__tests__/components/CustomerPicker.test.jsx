import { useState } from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../hooks/useDebounce', () => ({ useDebounce: (value) => value }));
vi.mock('../../services/customerService', () => ({
  default: { getAll: vi.fn() },
}));

import customerService from '../../services/customerService';
import CustomerPicker from '../../components/CustomerPicker';

const loaded = [
  { id: 'c1', name: 'Mr Pablo', company: 'Abura D/A JHS', phone: '+233 244111222' },
  { id: 'c2', name: 'Bridget Dal-Silvera', phone: '0201234567' },
];
const older = { id: 'c9', name: 'Ama Mensah', company: 'Rascom Ventures', phone: '+233 244123456' };

function Harness({ onAddNew = vi.fn(), onChange = vi.fn() }) {
  const [value, setValue] = useState();
  return (
    <CustomerPicker
      value={value}
      onChange={(id, customer) => {
        setValue(id);
        onChange(id, customer);
      }}
      customers={loaded}
      onAddNew={onAddNew}
      searchQueryKey={['customers', 'test-picker', 't1']}
      placeholder="Select customer first"
    />
  );
}

const renderPicker = (props) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness {...props} />
    </QueryClientProvider>
  );

describe('CustomerPicker', () => {
  beforeEach(() => {
    customerService.getAll.mockReset();
    customerService.getAll.mockResolvedValue({ success: true, data: [] });
  });

  it('puts Add New Customer above the search box and the list', () => {
    const onAddNew = vi.fn();
    renderPicker({ onAddNew });
    fireEvent.click(screen.getByRole('combobox'));

    const add = screen.getByRole('button', { name: 'Add New Customer' });
    const searchBox = screen.getByLabelText('Search customers');
    const firstCustomer = screen.getByRole('option', { name: /Mr Pablo/ });
    expect(add.compareDocumentPosition(searchBox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(searchBox.compareDocumentPosition(firstCustomer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(add);
    expect(onAddNew).toHaveBeenCalledOnce();
  });

  it('filters the loaded customers by name as you type', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: 'bridget' } });

    const list = screen.getByRole('listbox');
    expect(within(list).getByText('Bridget Dal-Silvera')).toBeInTheDocument();
    expect(within(list).queryByText(/Mr Pablo/)).not.toBeInTheDocument();
  });

  it('finds a customer who is not loaded by asking the server, and picks them', async () => {
    customerService.getAll.mockResolvedValue({ success: true, data: [older] });
    const onChange = vi.fn();
    renderPicker({ onChange });
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: '0244123456' } });

    const option = await screen.findByRole('option', { name: /Ama Mensah \(Rascom Ventures\)/ });
    expect(customerService.getAll).toHaveBeenCalledWith({ search: '0244123456', limit: 20 });

    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith('c9', older);
    await waitFor(() =>
      expect(screen.getByRole('combobox')).toHaveTextContent('Ama Mensah (Rascom Ventures)')
    );
  });

  it('says so when nobody matches', async () => {
    renderPicker();
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: 'Zzz' } });

    expect(await screen.findByText('No customer found with that name or number')).toBeInTheDocument();
  });
});
