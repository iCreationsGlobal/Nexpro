import dayjs from 'dayjs';
import { refreshBanking } from './bankingUi';

/** Shared by the fixed asset screens. */
export const ASSET_KINDS = {
  vehicle: 'Vehicle',
  equipment: 'Equipment or machine',
  computer: 'Computer or phone',
  furniture: 'Furniture or fittings',
  building: 'Building',
  land: 'Land',
  other: 'Something else',
};
export const kindLabel = (kind) => ASSET_KINDS[kind] || 'Asset';
export const statusLabel = (status) => ({ active: 'In use', sold: 'Sold', scrapped: 'Thrown away' }[status] || status);
export const monthLabel = (month) => dayjs(`${month}-01`).format('MMMM YYYY');
export const dayLabel = (date) => dayjs(date).format('D MMM YYYY');
export const today = () => dayjs().format('YYYY-MM-DD');
export const yearsLabel = (years) => (years ? `${years} ${years === 1 ? 'year' : 'years'}` : 'Does not lose value');

/** Adding, selling or removing an asset changes balances everywhere in the books. */
export const refreshAssets = (queryClient) => {
  queryClient.invalidateQueries({ queryKey: ['fixedAssets'] });
  refreshBanking(queryClient);
};
