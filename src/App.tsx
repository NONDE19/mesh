import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { LayoutShell } from './components/LayoutShell';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SimulationProvider } from './context/SimulationContext';
import { ProfilePage, SettingsPage, UsersPage } from './pages/AdminAndSettingsPage';
import { AnalyticsPage, ReportsPage } from './pages/AnalyticsAndReportsPage';
import { DashboardPage } from './pages/DashboardPage';
import { DevicesPage } from './pages/DevicesPage';
import { GatewaysPage, RoutingPage } from './pages/GatewaysAndRoutingPage';
import { LoginPage } from './pages/LoginPage';
import { MobileMoneyPage } from './pages/MobileMoneyPage';
import { ScenariosPage } from './pages/ScenariosPage';
import { SimulatorPage } from './pages/SimulatorPage';
import { EventsPage, TransactionsPage } from './pages/TransactionsAndEventsPage';

function ProtectedRoute({
  children,
  adminOnly = false,
  allowedRoles,
}: {
  children: React.ReactNode;
  adminOnly?: boolean;
  allowedRoles?: Array<'ADMIN' | 'AGENT' | 'CUSTOMER' | 'OPERATOR'>;
}) {
  const { user } = useAuth();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (adminOnly && user.role !== 'ADMIN') {
    return <Navigate to="/dashboard" replace />;
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/dashboard" replace />;
  }
  return <LayoutShell>{children}</LayoutShell>;
}

function AppRoutes() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <LoginPage />} />
      <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
      <Route path="/simulator" element={<ProtectedRoute allowedRoles={['ADMIN', 'OPERATOR']}><SimulatorPage /></ProtectedRoute>} />
      <Route path="/mobile-money" element={<ProtectedRoute allowedRoles={['ADMIN', 'AGENT', 'CUSTOMER', 'OPERATOR']}><MobileMoneyPage /></ProtectedRoute>} />
      <Route path="/devices" element={<ProtectedRoute allowedRoles={['ADMIN', 'OPERATOR']}><DevicesPage /></ProtectedRoute>} />
      <Route path="/gateways" element={<ProtectedRoute allowedRoles={['ADMIN', 'OPERATOR']}><GatewaysPage /></ProtectedRoute>} />
      <Route path="/routing" element={<ProtectedRoute allowedRoles={['ADMIN', 'OPERATOR']}><RoutingPage /></ProtectedRoute>} />
      <Route path="/transactions" element={<ProtectedRoute allowedRoles={['ADMIN', 'AGENT', 'CUSTOMER', 'OPERATOR']}><TransactionsPage /></ProtectedRoute>} />
      <Route path="/events" element={<ProtectedRoute allowedRoles={['ADMIN', 'OPERATOR']}><EventsPage /></ProtectedRoute>} />
      <Route path="/scenarios" element={<ProtectedRoute allowedRoles={['ADMIN', 'OPERATOR']}><ScenariosPage /></ProtectedRoute>} />
      <Route path="/analytics" element={<ProtectedRoute allowedRoles={['ADMIN', 'OPERATOR']}><AnalyticsPage /></ProtectedRoute>} />
      <Route path="/reports" element={<ProtectedRoute allowedRoles={['ADMIN', 'OPERATOR']}><ReportsPage /></ProtectedRoute>} />
      <Route path="/users" element={<ProtectedRoute adminOnly><UsersPage /></ProtectedRoute>} />
      <Route path="/settings" element={<ProtectedRoute><SettingsPage /></ProtectedRoute>} />
      <Route path="/profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to={user ? '/dashboard' : '/login'} replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SimulationProvider>
          <AppRoutes />
        </SimulationProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
