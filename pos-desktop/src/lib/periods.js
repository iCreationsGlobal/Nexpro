import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';

// Weeks start on Monday, as in ABS Simple Mode.
dayjs.extend(isoWeek);

const range = (start, end) => ({ fromDate: start.format('YYYY-MM-DD'), toDate: end.format('YYYY-MM-DD') });

export const PERIODS = [
  { key: 'today', label: 'Today', summary: 'today', range: () => range(dayjs().startOf('day'), dayjs()) },
  { key: 'week', label: 'This week', summary: 'this week', range: () => range(dayjs().startOf('isoWeek'), dayjs().endOf('isoWeek')) },
  { key: 'month', label: 'This month', summary: 'this month', range: () => range(dayjs().startOf('month'), dayjs().endOf('month')) },
  {
    key: 'lastMonth',
    label: 'Last month',
    summary: 'last month',
    range: () => range(dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')),
  },
];

export const periodFor = (key) => PERIODS.find((p) => p.key === key) || PERIODS[0];
