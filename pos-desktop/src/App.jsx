import { useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ToastProvider, useToast } from '@/components/ui/toast';
import { AppProvider, useApp } from '@/context/AppContext';
import { CartProvider } from '@/context/CartContext';
import Layout from '@/components/Layout';
import SetupPage from '@/pages/SetupPage';
import LockPage from '@/pages/LockPage';
import SellPage from '@/pages/SellPage';
import SalesPage from '@/pages/SalesPage';
import CustomersPage from '@/pages/CustomersPage';
import DashboardPage from '@/pages/DashboardPage';
import ExpensesPage from '@/pages/ExpensesPage';
import ProductsPage from '@/pages/ProductsPage';
import ReportsPage from '@/pages/ReportsPage';
import SettingsPage from '@/pages/SettingsPage';

/** Messages the app sends on its own (a receipt that did not print, the drawer not opening). */
function Notices() {
  const toast = useToast();
  useEffect(() => window.absPos?.onNotice((notice) => {
    if (notice?.type === 'error') toast.error(notice.message);
    else toast.success(notice?.message);
  }), [toast]);
  return null;
}

function Screens() {
  const { status, error, session, isOwner } = useApp();
  if (error && !status) {
    return <div className="flex h-full items-center justify-center p-10 text-center text-lg text-red-700">{error.message}</div>;
  }
  if (!status) {
    return <div className="flex h-full items-center justify-center"><Loader2 className="h-10 w-10 animate-spin text-brand" /></div>;
  }
  if (!status.setupDone) return <SetupPage />;
  if (!session) return <LockPage />;
  return (
    <CartProvider key={session.id}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/sell" element={<SellPage />} />
          <Route path="/sales" element={<SalesPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          {isOwner ? (
            <>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/expenses" element={<ExpensesPage />} />
              <Route path="/products" element={<ProductsPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </>
          ) : null}
          <Route path="*" element={<Navigate to={isOwner ? '/dashboard' : '/sell'} replace />} />
        </Route>
      </Routes>
    </CartProvider>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppProvider>
        <Notices />
        <HashRouter>
          <Screens />
        </HashRouter>
      </AppProvider>
    </ToastProvider>
  );
}
