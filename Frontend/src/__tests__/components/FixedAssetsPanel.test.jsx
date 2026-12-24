import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import dayjs from 'dayjs';
import FixedAssetsPanel from '../../components/accounting/FixedAssetsPanel';
import accountingService from '../../services/accountingService';

vi.mock('../../services/accountingService', () => ({
  default: Object.fromEntries(['getFixedAssets', 'getFixedAssetOptions', 'getFixedAsset', 'addFixedAsset', 'updateFixedAsset', 'deleteFixedAsset', 'disposeFixedAsset', 'undoFixedAssetDisposal'].map((name) => [name, vi.fn()])),
}));
vi.mock('../../hooks/useCurrency', () => ({ useCurrency: () => ({ formatAmount: (v) => `GHS ${Number(v).toFixed(2)}` }) }));
vi.mock('../../hooks/useResponsive', () => ({ useResponsive: () => ({ isMobile: false }) }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ activeTenantId: 't1' }) }));

const van = {
  id: 'v1', name: 'Van', kind: 'vehicle', notes: null, origin: 'money', status: 'active', purchaseDate: '2026-01-10', booksDate: '2026-01-10', cost: 1200, salvageValue: 0,
  lifeYears: 5, openingDepreciation: 0, depreciation: 220, value: 980, monthlyCharge: 20, endsIn: '2030-12', disposalDate: null, proceeds: null, disposalGain: null,
};
const desk = { ...van, id: 'd1', name: 'Desk', kind: 'furniture', status: 'sold', value: 0, monthlyCharge: 0, endsIn: null, disposalDate: '2026-11-02', proceeds: 50, disposalGain: -30 };
const Page = ({ start }) => {
  const [open, setOpen] = useState(start);
  return <FixedAssetsPanel openAssetId={open} onOpenAsset={setOpen} />;
};
const show = (start = null) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page start={start} /></QueryClientProvider>);
const choose = async (label, option) => {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

Element.prototype.scrollIntoView = vi.fn();

describe('FixedAssetsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const ok = (data) => ({ data });
    accountingService.getFixedAssets.mockResolvedValue(ok({ assets: [van, desk], totals: { cost: 1200, depreciation: 220, value: 980, monthlyCharge: 20 } }));
    accountingService.getFixedAssetOptions.mockResolvedValue(ok({
      kinds: [{ key: 'vehicle', years: 5 }, { key: 'land', years: null }], money: [{ id: 'a1', name: 'Cash' }], expenses: [{ id: 'e1', name: 'Tools' }], equipment: [{ id: 'q1', name: 'Laptop', purchaseDate: '2026-02-01', cost: 900 }],
    }));
    accountingService.getFixedAsset.mockImplementation((id) => Promise.resolve(ok({ ...(id === 'd1' ? desk : van), entries: [{ id: 'j1', date: '2026-01-31', description: 'Depreciation for January 2026: Van', source: 'depreciation', amount: 20 }] })));
    ['addFixedAsset', 'updateFixedAsset', 'undoFixedAssetDisposal'].forEach((name) => accountingService[name].mockResolvedValue(ok({ id: 'v1' })));
    accountingService.deleteFixedAsset.mockResolvedValue(ok({ deleted: true }));
    accountingService.disposeFixedAsset.mockResolvedValue(ok({ id: 'v1', gain: 20 }));
  });

  it('lists what is in use and what is gone, with a loss in brackets', async () => {
    show();
    expect(await screen.findByText('Van')).toBeInTheDocument();
    expect(screen.getAllByText('GHS 980.00')).toHaveLength(2);
    expect(screen.getByText('(GHS 30.00)')).toBeInTheDocument();
  });

  it('adds one paid from an account', async () => {
    show();
    fireEvent.click(await screen.findByText('Add asset'));
    await screen.findByLabelText('From your Equipment page');
    type('Name', 'Truck');
    await choose('What is it?', 'Vehicle');
    expect(screen.getByLabelText('Years it will last')).toHaveValue(5);
    type('Date bought', '2026-03-05');
    type('What it cost', '6000');
    expect(screen.getByText('Save').closest('button')).toBeDisabled();
    await choose('Paid from', 'Cash');
    expect(screen.getByText(/About GHS 100.00 a month/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(accountingService.addFixedAsset).toHaveBeenCalledWith({
      name: 'Truck', notes: '', kind: 'vehicle', purchaseDate: '2026-03-05', cost: 6000, lifeYears: 5, salvageValue: 0, origin: 'money', accountId: 'a1',
    }));
  }, 20000);

  it('adds land already owned, filled in from Equipment', async () => {
    show();
    fireEvent.click(await screen.findByText('Add asset'));
    await screen.findByLabelText('From your Equipment page');
    await choose('From your Equipment page', 'Laptop');
    expect(screen.getByLabelText('What it cost')).toHaveValue(900);
    await choose('What is it?', 'Land');
    expect(screen.queryByLabelText('Years it will last')).not.toBeInTheDocument();
    await choose('How was it paid for?', 'Already owned before using these books');
    type('Count it from', '2026-01-01');
    expect(screen.getByText('It cannot count from before it was bought.')).toBeInTheDocument();
    type('Count it from', '2026-03-01');
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(accountingService.addFixedAsset).toHaveBeenCalledWith({
      name: 'Laptop', notes: '', kind: 'land', purchaseDate: '2026-02-01', cost: 900, lifeYears: null, salvageValue: 0, origin: 'owned', equipmentId: 'q1', booksDate: '2026-03-01', openingDepreciation: '',
    }));
  }, 20000);

  it('sells one', async () => {
    show('v1');
    expect(await screen.findByText('GHS 20.00, until December 2030')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Sell or remove'));
    await screen.findByText(/It is worth GHS 980.00 in your books/);
    type('What you got for it', '1000');
    await waitFor(() => expect(accountingService.getFixedAssetOptions).toHaveBeenCalled());
    await choose('Paid into', 'Cash');
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(accountingService.disposeFixedAsset).toHaveBeenCalledWith('v1', { type: 'sold', date: dayjs().format('YYYY-MM-DD'), proceeds: 1000, accountId: 'a1' }));
  }, 20000);

  it('edits the life, puts a sold one back, and deletes after asking', async () => {
    const first = show('v1');
    fireEvent.click(await screen.findByText('Edit'));
    type('Years it will last', '8');
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(accountingService.updateFixedAsset).toHaveBeenCalledWith('v1', { name: 'Van', notes: '', lifeYears: 8, salvageValue: 0 }));
    first.unmount();

    const second = show('d1');
    fireEvent.click(await screen.findByText('Put back in use'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByText('Put back in use'));
    await waitFor(() => expect(accountingService.undoFixedAssetDisposal).toHaveBeenCalledWith('d1'));
    second.unmount();

    show('v1');
    fireEvent.click(await screen.findByText('Delete'));
    expect(accountingService.deleteFixedAsset).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByText('Delete'));
    await waitFor(() => expect(accountingService.deleteFixedAsset).toHaveBeenCalledWith('v1'));
  }, 20000);

  it('says when there is nothing, and when it could not load', async () => {
    accountingService.getFixedAssets.mockResolvedValueOnce({ data: { assets: [], totals: { cost: 0, depreciation: 0, value: 0, monthlyCharge: 0 } } });
    const first = show();
    expect(await screen.findByText(/No fixed assets yet/)).toBeInTheDocument();
    first.unmount();
    accountingService.getFixedAssets.mockRejectedValueOnce(new Error('down'));
    show();
    fireEvent.click(await screen.findByText('Try again'));
    expect(await screen.findByText('Van')).toBeInTheDocument();
  });
});
