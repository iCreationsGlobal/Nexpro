import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, Loader2, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import customerService from '../services/customerService';
import { useDebounce } from '../hooks/useDebounce';
import { DEBOUNCE_DELAYS } from '../constants';

const SEARCH_LIMIT = 20;

export const customerLabel = (customer) =>
  customer?.company ? `${customer.name} (${customer.company})` : customer?.name || '';

const digitsOf = (value) => String(value ?? '').replace(/\D/g, '');

/** Quick match against customers already loaded, while the server search runs. */
const matchesLoaded = (customer, term) => {
  const text = term.toLowerCase();
  const fields = [customer.name, customer.company, customer.email, customer.phone];
  if (fields.some((field) => String(field ?? '').toLowerCase().includes(text))) return true;
  if (!/^\+?[\d\s\-().]+$/.test(term)) return false;
  const digits = digitsOf(term).replace(/^0+/, '');
  return digits.length >= 3 && digitsOf(customer.phone).includes(digits);
};

/**
 * Customer dropdown with Add New Customer at the top and a search box. Searching asks the
 * server too, so customers who are not in the loaded list (only the newest are loaded) can
 * still be found and picked.
 *
 * @param {object} props
 * @param {string} [props.value] - Selected customer id
 * @param {(id: string, customer: object) => void} props.onChange
 * @param {object[]} [props.customers] - Customers already loaded, shown before anything is typed
 * @param {object} [props.selectedCustomer] - The selected customer, when it may not be in `customers`
 * @param {() => void} [props.onAddNew] - Shows the Add New Customer button when given
 * @param {unknown[]} props.searchQueryKey - Query key prefix for search results (include the tenant and shop)
 * @param {string} [props.placeholder]
 */
export default function CustomerPicker({
  value,
  onChange,
  customers = [],
  selectedCustomer,
  onAddNew,
  searchQueryKey,
  placeholder = 'Select customer',
  disabled = false,
  invalid = false,
  id,
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(null);
  const term = search.trim();
  const debouncedTerm = useDebounce(term, DEBOUNCE_DELAYS.SEARCH);

  const { data: found = [], isFetching } = useQuery({
    queryKey: [...searchQueryKey, debouncedTerm],
    queryFn: async () => {
      const response = await customerService.getAll({ search: debouncedTerm, limit: SEARCH_LIMIT });
      return response?.data || [];
    },
    enabled: open && debouncedTerm.length > 0,
    staleTime: 30 * 1000,
  });

  const options = useMemo(() => {
    if (!term) return customers;
    const loaded = customers.filter((customer) => matchesLoaded(customer, term));
    if (debouncedTerm !== term) return loaded;
    const seen = new Set(loaded.map((customer) => customer.id));
    return [...loaded, ...found.filter((customer) => !seen.has(customer.id))];
  }, [customers, term, debouncedTerm, found]);

  const selected = value
    ? customers.find((customer) => customer.id === value)
      || [selectedCustomer, picked].find((customer) => customer?.id === value)
    : null;
  const searching = Boolean(term) && (debouncedTerm !== term || isFetching);

  const handleOpenChange = (next) => {
    setOpen(next);
    if (!next) setSearch('');
  };

  const choose = (customer) => {
    setPicked(customer);
    handleOpenChange(false);
    onChange?.(customer.id, customer);
  };

  const addNew = () => {
    handleOpenChange(false);
    onAddNew?.();
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={cn(
            'h-10 w-full justify-between font-normal border-border',
            invalid && 'border-destructive',
            !selected && 'text-muted-foreground'
          )}
        >
          <span className="truncate text-left">{selected ? customerLabel(selected) : placeholder}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-[280px] p-0">
        {onAddNew ? (
          <div className="border-b border-border p-1">
            <Button type="button" variant="ghost" className="w-full justify-start" onClick={addNew}>
              <Plus className="h-4 w-4 mr-2" />
              Add New Customer
            </Button>
          </div>
        ) : null}
        <div className="border-b border-border p-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search by name or phone"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-9 pl-8"
              aria-label="Search customers"
              autoFocus
            />
          </div>
        </div>
        <div className="max-h-64 overflow-y-auto p-1" role="listbox" aria-label="Customers">
          {options.length === 0 ? (
            <p className="flex items-center justify-center gap-2 py-6 text-center text-sm text-muted-foreground">
              {searching ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Searching...
                </>
              ) : term ? (
                'No customer found with that name or number'
              ) : (
                'No customers yet'
              )}
            </p>
          ) : (
            options.map((customer) => {
              const isSelected = customer.id === value;
              return (
                <button
                  key={customer.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => choose(customer)}
                  className={cn(
                    'flex w-full items-start gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted focus:bg-muted focus:outline-none',
                    isSelected && 'bg-muted'
                  )}
                >
                  <Check className={cn('mt-0.5 h-4 w-4 shrink-0', isSelected ? 'opacity-100' : 'opacity-0')} />
                  <span className="min-w-0">
                    <span className="block truncate text-foreground">{customerLabel(customer)}</span>
                    {customer.phone ? (
                      <span className="block text-xs text-muted-foreground">{customer.phone}</span>
                    ) : null}
                  </span>
                </button>
              );
            })
          )}
          {searching && options.length > 0 ? (
            <p className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Searching all customers...
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
