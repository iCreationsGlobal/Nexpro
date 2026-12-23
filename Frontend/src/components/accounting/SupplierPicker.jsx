import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import vendorService from '../../services/vendorService';
import useDebounce from '../../hooks/useDebounce';
import { useAuth } from '../../context/AuthContext';
import { showError } from '../../utils/toast';

/**
 * Search for a supplier (a vendor), or add a new one by name.
 * @param {{ id?: string, value: null | { id: string, name: string }, onChange: (supplier: object|null) => void, disabled?: boolean }} props
 */
const SupplierPicker = ({ id, value, onChange, disabled }) => {
  const { activeTenantId } = useAuth();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const term = useDebounce(text.trim(), 250);

  const { data, isFetching, isError } = useQuery({
    queryKey: ['vendors', activeTenantId, 'picker', term],
    queryFn: () => vendorService.getAll({ search: term, limit: 8, isActive: 'true' }),
    enabled: !value,
  });
  const matches = Array.isArray(data?.data) ? data.data : [];
  const isNew = text.trim() && !matches.some((vendor) => vendor.name.trim().toLowerCase() === text.trim().toLowerCase());

  const add = useMutation({
    mutationFn: () => vendorService.create({ name: text.trim() }),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['vendors'] });
      onChange(response.data);
    },
    onError: (error) => showError(error, 'Could not add that supplier'),
  });

  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
        <span className="min-w-0 truncate text-sm font-medium text-foreground">{value.name}</span>
        {!disabled && <Button type="button" variant="ghost" size="sm" onClick={() => { setText(''); onChange(null); }}>Change</Button>}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Input id={id} value={text} onChange={(event) => setText(event.target.value)} placeholder="Search suppliers, or type a new name" autoComplete="off" />
      <div className="max-h-48 overflow-y-auto rounded-md border border-border">
        {matches.map((vendor) => (
          <button key={vendor.id} type="button" onClick={() => onChange(vendor)} className="block w-full px-3 py-2 text-left text-sm text-foreground hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
            {vendor.name}{vendor.company && <span className="text-muted-foreground"> · {vendor.company}</span>}
          </button>
        ))}
        {!matches.length && !isNew && (
          <p className="px-3 py-2 text-sm text-muted-foreground">{isError ? 'Could not load suppliers.' : isFetching ? 'Loading…' : 'No suppliers yet. Type a name to add one.'}</p>
        )}
        {isNew && !isFetching && text.trim() === term && (
          <button type="button" disabled={add.isPending} onClick={() => add.mutate()} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-foreground hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
            <Plus className="h-4 w-4" />Add “{text.trim()}”
          </button>
        )}
      </div>
    </div>
  );
};

export default SupplierPicker;
