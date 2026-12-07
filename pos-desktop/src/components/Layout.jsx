import { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { BarChart3, Banknote, LayoutDashboard, Lock, Package, Settings, ShoppingBag, ShoppingCart, Users } from 'lucide-react';
import { LicenceBanner } from '@/components/LicencePanel';
import { useApp } from '@/context/AppContext';
import { cn } from '@/lib/utils';

/**
 * Simple Mode's menu (Frontend/src/config/simpleMode.js): big icons, each item its own colour.
 * Sell comes first because this is a till. Cashiers only get Sell, Sales and Customers.
 */
const NAV = [
  { to: '/sell', label: 'Sell', icon: ShoppingCart, tone: 'bg-lime-100 text-green-950 hover:bg-lime-200 [&_svg]:text-green-800', cashier: true },
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, tone: 'bg-sky-50 text-sky-900 hover:bg-sky-100 [&_svg]:text-sky-700' },
  { to: '/sales', label: 'Sales', icon: ShoppingBag, tone: 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100 [&_svg]:text-emerald-700', cashier: true },
  { to: '/expenses', label: 'Expenses', icon: Banknote, tone: 'bg-amber-50 text-amber-900 hover:bg-amber-100 [&_svg]:text-amber-700' },
  { to: '/customers', label: 'Customers', icon: Users, tone: 'bg-violet-50 text-violet-900 hover:bg-violet-100 [&_svg]:text-violet-700', cashier: true },
  { to: '/products', label: 'Products', icon: Package, tone: 'bg-orange-50 text-orange-900 hover:bg-orange-100 [&_svg]:text-orange-700' },
  { to: '/reports', label: 'Reports', icon: BarChart3, tone: 'bg-teal-50 text-teal-900 hover:bg-teal-100 [&_svg]:text-teal-700' },
  { to: '/settings', label: 'Settings', icon: Settings, tone: 'bg-slate-100 text-slate-900 hover:bg-slate-200 [&_svg]:text-slate-700' },
];

const OWNER_IDLE_MS = 10 * 60 * 1000;

/** Locks the owner's screen after 10 minutes untouched, so a cashier cannot use it. */
function useOwnerIdleLock(active, signOut) {
  useEffect(() => {
    if (!active) return undefined;
    let timer;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => signOut(), OWNER_IDLE_MS);
    };
    const events = ['pointerdown', 'keydown', 'wheel'];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [active, signOut]);
}

export default function Layout() {
  const { session, isOwner, signOut } = useApp();
  const location = useLocation();
  const fullBleed = location.pathname === '/sell';
  useOwnerIdleLock(isOwner, signOut);
  const items = NAV.filter((item) => isOwner || item.cashier);

  return (
    <div className="flex h-full flex-col">
      <LicenceBanner />
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Menu" className="flex w-[116px] shrink-0 flex-col gap-1.5 overflow-y-auto border-r border-border bg-card p-2">
          {items.map(({ to, label, icon: Icon, tone }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => cn(
                'flex flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 text-center text-[15px] font-semibold',
                isActive ? 'bg-brand text-white ring-2 ring-brand-lime [&_svg]:text-white' : tone,
              )}
            >
              <Icon className="h-8 w-8" />
              <span className="leading-snug">{label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            onClick={signOut}
            className="mt-auto flex flex-col items-center gap-0.5 rounded-xl bg-slate-900 px-2 py-2 text-white transition hover:bg-black"
            title="Lock the screen"
          >
            <Lock className="h-6 w-6" />
            <span className="text-sm font-semibold">Lock</span>
            <span className="w-full truncate text-xs text-white/70">{session?.name}</span>
          </button>
        </nav>
        <main className={cn('min-h-0 flex-1', fullBleed ? 'flex flex-col overflow-hidden' : 'overflow-y-auto p-6')}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
